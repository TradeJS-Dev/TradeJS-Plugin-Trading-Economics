import type { Row } from './protocol';

const series = {
  USACIRM: {
    type: 'us.cpi',
    metric: 'core_cpi_mom',
    unit: 'percent',
    slug: 'core-inflation-rate-mom',
  },
  USACPPIM: {
    type: 'us.pce',
    metric: 'core_pce_mom',
    unit: 'percent',
    slug: 'core-pce-price-index-mom',
  },
  'NFP TCH': {
    type: 'us.employment',
    metric: 'nonfarm_payrolls_change',
    unit: 'jobs',
    slug: 'non-farm-payrolls',
  },
  FDTR: {
    type: 'us.fomc.decision',
    metric: 'target_rate_upper',
    unit: 'percent',
    slug: 'interest-rate',
  },
} as const;
export const tickers = Object.keys(series);

function text(v: unknown) {
  return typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '';
}
export function identify(value: unknown) {
  const key = text(value);
  return Object.hasOwn(series, key)
    ? series[key as keyof typeof series]
    : undefined;
}

// Calendar timestamps without an offset are UTC. Reject date rollover and
// partial timestamps instead of letting the local time zone guess a date.
function utc(input: unknown) {
  const value = text(input);
  if (
    !/^\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d{1,7})?)?Z?)?$/.test(value)
  )
    return null;
  const t = Date.parse(
    value.length === 10 ? value : value.replace(' ', 'T').replace(/Z?$/, 'Z'),
  );
  return Number.isSafeInteger(t) &&
    t >= 0 &&
    new Date(t).toISOString().slice(0, 10) === value.slice(0, 10)
    ? t
    : null;
}
const localDay = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function normalize(raw: unknown, unit: string, jobs: boolean) {
  const value = text(raw).replace(/^−/, '-');
  const match = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*([Kk%]?)$/.exec(value);
  if (!match) return null;
  const suffix = match[2];
  const n = Number(match[1]);
  if (!Number.isFinite(n)) return null;
  if (!jobs) return suffix === '%' || (!suffix && unit === '%') ? n : null;
  if (suffix === '%') return null;
  const count = n * (suffix || unit === 'K' || unit === 'Thousand' ? 1000 : 1);
  return Number.isSafeInteger(count) ? count : null;
}

export function parseRow(input: unknown, backfill: boolean): Row | null {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw Error('Invalid calendar row');
  const item = input as Record<string, unknown>;
  const ticker = text(item.Ticker);
  const indicator = identify(ticker);
  if (!indicator || item.Country !== 'United States') return null;
  const id = text(item.CalendarId ?? item.CalendarID);
  const date = utc(item.Date);
  const ref = utc(item.ReferenceDate);
  const meeting = ticker === 'FDTR';
  const unit = text(item.Unit);
  const jobs = indicator.unit === 'jobs';
  const frequency = text(item.Frequency).toLowerCase();
  if (
    !/^\d+$/.test(id) ||
    date === null ||
    (!meeting && ref === null) ||
    (frequency &&
      !(
        meeting ? ['meeting', 'irregular', 'daily'] : ['monthly', 'mom', 'm']
      ).includes(frequency)) ||
    (jobs
      ? !['', 'K', 'Thousand', 'Jobs', 'jobs'].includes(unit)
      : !['', '%'].includes(unit)) ||
    /(?:YoY|QoQ|annual)/i.test(text(item.Category))
  )
    return null;
  const period = meeting
    ? ref === null
      ? id
      : new Date(ref).toISOString().slice(0, 10)
    : new Date(ref!).toISOString().slice(0, 7);
  const confirmed = text(item.DateSpan) === '0' && text(item.Date).length > 10;
  const actual = normalize(item.Actual, unit, jobs);
  const cancelled = /^cancel(?:l)?ed$/i.test(text(item.Status));
  const state = cancelled
    ? 'cancelled'
    : actual === null
      ? 'scheduled'
      : 'published';
  const lastUpdate = utc(item.LastUpdate);
  return {
    subject: 'global',
    kind: 'event',
    key: id,
    scheduledAt: date,
    state,
    publishedAt: state === 'published' ? date : null,
    ...(backfill
      ? {
          provenance: 'reconstructed',
          availableAt: Math.max(date, lastUpdate ?? 0),
        }
      : { provenance: 'observed' }),
    value: {
      calendarId: id,
      ticker,
      period,
      confirmed,
      eventDay:
        text(item.Date).length === 10 ? text(item.Date) : localDay.format(date),
      lastUpdate,
      unit,
      actual,
      forecast: normalize(item.Forecast, unit, jobs),
      rawActual: text(item.Actual),
      rawForecast: text(item.Forecast),
      teForecast: text(item.TEForecast),
      previous: text(item.Previous),
      revised: text(item.Revised),
    },
  };
}
