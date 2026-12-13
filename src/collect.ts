import { parseRow, tickers } from './calendar';
import type { DataRequest, CollectorIO, Page, Values } from './protocol';

export const day = 86400000;
export const datasetId = 'trading-economics.calendar';
export const resources = {
  calendar: {
    url:
      'https://api.tradingeconomics.com/calendar/ticker/' +
      tickers.map(encodeURIComponent).join(','),
    dateRangePath: true as const,
    auth: {
      header: 'Authorization',
      env: 'TRADEJS_DATA_TRADING_ECONOMICS_API_KEY',
    },
  },
};

export function parseParams(value: unknown): Values {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length
  )
    throw Error('Expected empty calendar parameters');
  return {};
}
export function planCollection(
  now = Date.now(),
  confirmedReleases: readonly number[] = [],
) {
  if (!Number.isSafeInteger(now) || now < day)
    throw Error('Invalid calendar time');
  const start = Math.floor(now / day) * day;
  let nextCheckAt = now + day;
  for (const time of confirmedReleases) {
    if (!Number.isSafeInteger(time) || time < 0)
      throw Error('Invalid release time');
    for (const check of [time - 10 * 60000, time + 60000]) {
      if (check > now && check < nextCheckAt) nextCheckAt = check;
    }
  }
  return {
    jobs: [
      {
        dataset: datasetId,
        subjects: ['global'],
        from: start - day,
        to: start + 3 * day,
        params: {},
        operation: 'sync' as const,
        maxRequests: 1,
      },
    ],
    nextCheckAt,
  };
}
export async function* collect(
  request: DataRequest,
  io: CollectorIO,
): AsyncGenerator<Page> {
  const { signal, subjects, from, to, operation } = request;
  parseParams(request.params);
  if (
    subjects.length !== 1 ||
    subjects[0] !== 'global' ||
    request.cursor !== null ||
    !Number.isSafeInteger(from) ||
    from < 0 ||
    !Number.isSafeInteger(to) ||
    to <= from ||
    !Number.isSafeInteger(request.maxRequests) ||
    request.maxRequests < 1
  )
    throw Error('Expected a bounded global calendar request');
  // Keep the four series well below the calendar response limit. Plan the
  // request count before spending any of the operator's quota.
  const window = 90 * day;
  if (Math.ceil((to - from) / window) > request.maxRequests)
    throw Error('Insufficient calendar request budget');
  const backfill = operation === 'backfill';
  for (let start = from; start < to; start += window) {
    signal.throwIfAborted();
    const end = Math.min(to, start + window);
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let body = '';
    for await (const part of io.read({
      resource: 'calendar',
      dateRange: { from: start, to: end },
      query: { f: 'json' },
    })) {
      signal.throwIfAborted();
      body += decoder.decode(part, { stream: true });
    }
    let data: unknown;
    try {
      data = JSON.parse(body + decoder.decode());
    } catch {
      throw Error('Malformed calendar response');
    }
    if (!Array.isArray(data) || data.length >= 1000)
      throw Error('Incomplete calendar response');
    const rows: Page['rows'] = [];
    const seen = new Set<string>();
    for (const entry of data) {
      const row = parseRow(entry, backfill);
      if (!row || row.scheduledAt < start || row.scheduledAt >= end) continue;
      if (seen.has(row.key)) throw Error('Ambiguous calendar revisions');
      seen.add(row.key);
      rows.push(row);
    }
    yield {
      rows,
      coverage: [
        {
          subject: 'global',
          from: start,
          to: end,
          ...(backfill
            ? { provenance: 'reconstructed', availableAt: start }
            : { provenance: 'observed' }),
        },
      ],
      complete: end === to,
      cursor: end === to ? null : String(end),
    };
  }
}
