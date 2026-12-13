import { identify } from './calendar';
import { collect, day, datasetId, parseParams, resources } from './collect';
import type { Reader } from './protocol';
export { planCollection } from './collect';

const provider = 'trading-economics' as const;
function project({ rows, asOf, subject, coverage = [] }: Reader) {
  const checks = coverage.filter(
    (c) => c.subject === subject && c.availableAt <= asOf,
  );
  const recent = new Set(
    checks.flatMap((c) =>
      asOf - c.availableAt <= day ? (c.confirmedKeys ?? []) : [],
    ),
  );
  const events = rows.flatMap((row) => {
    if (
      row.kind !== 'event' ||
      row.subject !== subject ||
      row.availableAt > asOf ||
      (row.publishedAt !== null && row.publishedAt > asOf)
    )
      return [];
    const { ticker, period, eventDay, actual, forecast, confirmed } = row.value;
    const series = identify(ticker);
    if (
      !series ||
      typeof period !== 'string' ||
      typeof eventDay !== 'string' ||
      (forecast !== null && typeof forecast !== 'number') ||
      (row.state === 'published' && typeof actual !== 'number')
    )
      throw Error('Invalid calendar observation');
    const { metric, type, unit, slug } = series;
    const measurement = { metric, period, unit };
    const precise =
      confirmed === true &&
      (row.state !== 'scheduled' ||
        asOf - row.availableAt <= day ||
        recent.has(row.key));
    return [
      {
        provider,
        type,
        eventId: row.key,
        revision: row.revision,
        url: 'https://tradingeconomics.com/united-states/' + slug,
        timeZone: 'America/New_York' as const,
        eventDay,
        status: row.state,
        precision: precise ? ('minute' as const) : ('day' as const),
        scheduledAt: precise ? row.scheduledAt : null,
        publishedAt: precise ? row.publishedAt : null,
        availableAt: row.availableAt,
        provenance: row.provenance,
        ...(row.proof ? { proof: row.proof } : {}),
        release: { ...measurement, forecast },
        ...(row.state === 'published' && typeof actual === 'number'
          ? { facts: [{ ...measurement, actual }] }
          : {}),
      },
    ];
  });
  return {
    schemaVersion: 2 as const,
    events,
    coverage: checks.map(({ from, to, availableAt, provenance, proof }) => ({
      provider,
      start: from,
      end: to,
      availableAt,
      provenance,
      ...(proof ? { proof } : {}),
    })),
  };
}
const dataset = {
  id: datasetId,
  kind: 'news' as const,
  schemaVersion: 1,
  projectionVersion: 1,
  subject: { kind: 'global' as const },
  lookbackMs: day,
  lookaheadMs: day,
  maxAgeMs: day,
  revisionHistory: true as const,
  resources,
  parseParams,
  collect,
  project,
};
export const dataProviderEntries = [
  { id: provider, apiVersion: 1 as const, datasets: [dataset] },
];
export const observeInputs = [
  {
    dataset: datasetId,
    schemaVersion: 1,
    projectionVersion: 1,
    mode: 'observe' as const,
    params: {},
  },
];
