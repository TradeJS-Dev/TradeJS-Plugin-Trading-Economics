import assert from 'node:assert/strict';
import test from 'node:test';
import {
  dataProviderEntries,
  observeInputs,
  planCollection,
} from '@tradejs/plugin-trading-economics';
import { calendar } from './fixtures.mjs';

const [ds] = dataProviderEntries[0].datasets;
const day = 86400000;
const t = Date.parse(calendar.Date + 'Z');
const [job] = planCollection(t).jobs;
const request = { ...job, cursor: null, signal: new AbortController().signal };
const read = async (data, overrides = {}, calls = []) => {
  const pages = [];
  for await (const page of ds.collect(
    { ...request, ...overrides },
    {
      async *read(q) {
        calls.push(q);
        const bytes = new TextEncoder().encode(
          typeof data === 'string' ? data : JSON.stringify(data),
        );
        yield bytes.slice(0, 7);
        yield bytes.slice(7);
      },
    },
  ))
    pages.push(page);
  return pages;
};
const row = async (overrides = {}) =>
  (await read([{ ...calendar, ...overrides }]))[0].rows[0];
function project(rows, asOf = t, coverage = []) {
  return ds.project({ rows, asOf, subject: 'global', coverage }, {});
}
const observe = (r, availableAt, revision = 1) => ({
  ...r,
  availableAt,
  observedAt: availableAt,
  revision,
});

test('requests four US series through a bounded host resource and plans daily refreshes', async () => {
  assert.equal(observeInputs[0].mode, 'observe');
  assert.equal(ds.kind, 'news');
  assert.equal(ds.revisionHistory, true);
  assert.equal(ds.resources.calendar.auth.header, 'Authorization');
  assert.equal(
    ds.resources.calendar.url,
    'https://api.tradingeconomics.com/calendar/ticker/USACIRM,USACPPIM,NFP%20TCH,FDTR',
  );
  assert.equal(planCollection(t).nextCheckAt, t + day);
  assert.equal(planCollection(t - 3600000, [t]).nextCheckAt, t - 600000);
  assert.equal(planCollection(t - 600000, [t]).nextCheckAt, t + 60000);
  assert.equal(planCollection(t + 60000, [t]).nextCheckAt, t + 60000 + day);
  assert.throws(() => planCollection(t, [NaN]));
  assert.throws(() => ds.parseParams({ apikey: 'xyz' }));
  const calls = [];
  const [page] = await read([calendar], {}, calls);
  assert.equal(page.complete, true);
  assert.deepEqual(calls, [
    {
      resource: 'calendar',
      query: { f: 'json' },
      dateRange: { from: job.from, to: job.to },
    },
  ]);
  assert.equal(page.coverage[0].provenance, 'observed');
  assert.equal(page.rows[0].availableAt, undefined);
  assert.equal(
    page.rows[0].value.lastUpdate,
    Date.parse(calendar.LastUpdate + 'Z'),
  );
  const historical = await read([calendar], { operation: 'backfill' });
  assert.equal(historical[0].rows[0].provenance, 'reconstructed');
  assert.equal(historical[0].coverage[0].provenance, 'reconstructed');
});
test('retains the forecast audit trail separately from actuals and does not invent an actual', async () => {
  const a = await row();
  assert.equal(a.value.calendarId, '101');
  assert.equal(a.value.teForecast, '0.5%');
  assert.equal(a.value.previous, '0.1%');
  assert.equal(a.value.revised, '0.0%');
  assert.equal(a.value.forecast, 0.2);
  assert.equal(a.value.actual, null);
  assert.equal(a.scheduledAt, t);
  assert.equal(a.publishedAt, null);
  const b = await row({ Actual: '0.3%', Forecast: '0.8%' });
  const rows = [observe(a, t - 600000), observe(b, t + 60000, 2)];
  const before = project(rows, t + 59999);
  assert.equal(before.events.length, 1);
  assert.equal(before.events[0].facts, undefined);
  assert.equal(before.events[0].release.forecast, 0.2);
  const after = project(rows, t + 60000);
  assert.deepEqual(after.events[1].facts, [
    { metric: 'core_cpi_mom', period: '2026-01', unit: 'percent', actual: 0.3 },
  ]);
  assert.equal(after.events[1].publishedAt, t);
  assert.equal((await row({ Forecast: '' })).value.forecast, null);
  assert.equal((await row({ Actual: '0%' })).value.actual, 0);
});
test('converts only the allowed units and explicit US codes', async () => {
  const jobs = await row({
    Ticker: 'NFP TCH',
    Actual: '175K',
    Forecast: '160K',
    Unit: 'K',
  });
  assert.equal(jobs.value.actual, 175000);
  assert.equal(jobs.value.actual - jobs.value.forecast, 15000);
  assert.equal(project([observe(jobs, t)]).events[0].facts[0].unit, 'jobs');
  assert.equal(
    (await row({ Ticker: 'NFP TCH', Actual: '−7.5K', Unit: '' })).value.actual,
    -7500,
  );
  assert.equal(
    (await row({ Ticker: 'NFP TCH', Actual: '0.5', Unit: 'Jobs' })).value
      .actual,
    null,
  );
  const rate = await row({
    Ticker: 'FDTR',
    ReferenceDate: null,
    Actual: '4.50%',
    Forecast: '4.25%–4.50%',
  });
  assert.equal(rate.value.actual, 4.5);
  assert.equal(rate.value.period, calendar.CalendarId);
  assert.equal(rate.value.forecast, null);
  assert.equal(
    project([observe(rate, t)]).events[0].facts[0].metric,
    'target_rate_upper',
  );
  const pce = await row({ Ticker: 'USACPPIM', Actual: '0.3' });
  assert.equal(
    project([observe(pce, t)]).events[0].facts[0].metric,
    'core_pce_mom',
  );
  for (const invalid of [
    { Date: '' },
    { Date: '2026-02-31T12:00:00' },
    { ReferenceDate: '' },
    { Country: 'Canada' },
    { Ticker: 'CPI' },
    { Category: 'Core Inflation Rate YoY' },
    { Frequency: 'Quarterly' },
    { Unit: 'K' },
    { CalendarId: '' },
  ])
    assert.equal(await row(invalid), undefined);
  assert.equal(
    (
      await read([
        calendar,
        { ...calendar, Ticker: 'CPURNSA', CalendarId: '102' },
      ])
    )[0].rows.length,
    1,
  );
});
test('preserves local days across DST and versions a reschedule and cancellation by CalendarId', async () => {
  const local = async (date) => {
    const start = Date.parse(date + 'Z');
    return (
      await read([{ ...calendar, Date: date }], {
        from: start,
        to: start + day,
      })
    )[0].rows[0].value.eventDay;
  };
  assert.equal(await local('2026-03-08T04:30:00'), '2026-03-07');
  assert.equal(await local('2026-03-09T04:30:00'), '2026-03-09');
  assert.equal(await local('2026-11-02T04:30:00'), '2026-11-01');
  const original = await row();
  const moved = await row({ Date: '2026-02-13T14:30:00Z' });
  const cancelled = await row({ Status: 'Cancelled' });
  assert.equal(original.key, moved.key);
  assert.equal(moved.scheduledAt, t + 3600000);
  assert.equal(cancelled.state, 'cancelled');
  assert.deepEqual(
    project([
      observe(original, t - 3),
      observe(moved, t - 2, 2),
      observe(cancelled, t - 1, 3),
    ]).events.map((e) => e.status),
    ['scheduled', 'scheduled', 'cancelled'],
  );
});
test('requires a recent confirmation for countdowns and exact times for reactions', async () => {
  const initial = observe(await row(), t - day - 1);
  const check = {
    from: t - day,
    to: t + day,
    subject: 'global',
    availableAt: t - 1,
    provenance: 'observed',
    confirmedKeys: [initial.key],
  };
  assert.equal(project([initial], t - 1).events[0].precision, 'minute');
  assert.equal(project([initial]).events[0].scheduledAt, null);
  assert.equal(project([initial], t, [check]).events[0].scheduledAt, t);
  for (const stale of [
    { ...check, confirmedKeys: [] },
    { ...check, availableAt: t + 1 },
    { ...check, subject: 'other' },
  ])
    assert.equal(project([initial], t, [stale]).events[0].scheduledAt, null);
  for (const item of [
    { DateSpan: 1 },
    { Date: '2026-02-13' },
    { DateSpan: '' },
  ]) {
    const maybe = observe(await row({ ...item, Actual: '0.3%' }), t);
    const event = project([maybe]).events[0];
    assert.equal(event.precision, 'day');
    assert.equal(event.scheduledAt, null);
    assert.equal(event.publishedAt, null);
  }
});
test('fails closed on truncated, conflicting or malformed responses, cancellation and insufficient budget', async () => {
  for (const data of [
    '[',
    {},
    [null],
    [calendar, calendar],
    Array(1000).fill(calendar),
  ])
    await assert.rejects(read(data));
  const calls = [];
  const to = job.from + 91 * day;
  await assert.rejects(read([], { to }, calls), /budget/);
  await assert.rejects(read([], { signal: AbortSignal.abort() }, calls));
  assert.equal(calls.length, 0);
  const pages = await read([calendar], { to, maxRequests: 2 }, calls);
  assert.equal(calls.length, 2);
  assert.equal(pages[0].coverage[0].to, pages[1].coverage[0].from);
  assert.equal(pages[0].complete, false);
  assert.equal(pages[1].complete, true);
  assert.equal(pages[1].rows.length, 0);
  assert.equal(await row({ Date: new Date(job.to).toISOString() }), undefined);
});
