import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import {
  copyFileSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { calendar } from './fixtures.mjs';
import { setTimeout as wait } from 'node:timers/promises';

test('archives the forecast independently and replays the first actual in observe mode', async (t) => {
  // The host and plugin use only public package entry points. Run as a separate process.
  const plugin = resolve(import.meta.dirname, '..');
  const framework =
    process.env.TRADEJS_FRAMEWORK_REPOSITORY_ROOT ||
    resolve(plugin, '../investing');
  const host = createRequire(join(framework, 'package.json'));
  const root = mkdtempSync(join(tmpdir(), 'tradejs-trading-economics-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  process.env.PROJECT_CWD = root;
  process.env.PG_POOL_MAX = '1';
  process.env.PGOPTIONS = '-c search_path=pg_temp';
  const { closeTimescalePool } = host('@tradejs/infra/timescale/client');
  t.after(() => closeTimescalePool());
  const {
    collectProvider,
    prepareDataSnapshot,

    createDataPlan,
    resolveDataFrame,
  } = host('@tradejs/node/dataProviders');
  const { readProviderArchive } = host('@tradejs/infra/dataProviders');
  const scope = join(root, 'node_modules', '@tradejs');
  mkdirSync(scope, { recursive: true });
  symlinkSync(plugin, join(scope, 'plugin-trading-economics'), 'dir');
  symlinkSync(
    join(framework, 'node_modules', '@tradejs', 'types'),
    join(scope, 'types'),
    'dir',
  );
  const contract = join(root, 'host-contract.mts');
  copyFileSync(join(import.meta.dirname, 'host-contract.mts'), contract);
  execFileSync(
    process.execPath,
    [
      createRequire(import.meta.url).resolve('typescript/bin/tsc'),
      '--strict',
      '--target',
      'ES2022',
      '--module',
      'NodeNext',
      '--noEmit',
      contract,
    ],
    { cwd: root, stdio: 'inherit' },
  );
  writeFileSync(
    join(root, 'tradejs.config.cjs'),
    "module.exports={dataProviders:['@tradejs/plugin-trading-economics']}",
  );

  const { planCollection, observeInputs } = createRequire(
    join(root, 'package.json'),
  )('@tradejs/plugin-trading-economics');
  const { importNewsArchive, readNewsArchive } = host(
    '@tradejs/infra/timescale/client',
  );
  process.env.TRADEJS_DATA_TRADING_ECONOMICS_API_KEY = 'fixture-only';
  const [job] = planCollection().jobs;
  const query = { ...job, projectRoot: root };
  const run = (opts = {}) => collectProvider({ ...query, ...opts });
  const archive = (snapshot) =>
    readProviderArchive({
      ...query,
      scope: snapshot.scope,
      schemaVersion: 1,
      subject: 'global',
      snapshot,
    });
  const read = async (snapshot, at, options = {}, manifest) => {
    const plan = await createDataPlan(root, 'BTCUSDT', manifest, {
      inputs: observeInputs,
      snapshot,
      ...options,
    });
    return resolveDataFrame(plan, at);
  };
  await importNewsArchive({ schemaVersion: 1, events: [], coverage: [] });
  const release = Date.now() + 1500;
  let data = [{ ...calendar, Date: new Date(release).toISOString() }];
  const http = t.mock.method(globalThis, 'fetch', async (url, { headers }) => {
    assert.equal(headers.get('Authorization'), 'fixture-only');
    assert.equal(url.host, 'api.tradingeconomics.com');
    assert.match(
      url.pathname,
      /^\/calendar\/ticker\/USACIRM,USACPPIM,NFP%20TCH,FDTR\/\d{4}-\d\d-\d\d\/\d{4}-\d\d-\d\d$/,
    );
    assert.equal(url.search, '?f=json');
    return Response.json(data);
  });
  const a = await run();
  assert.equal(a.updates, 1);
  const records = await archive(a.snapshot);
  const [forecast] = records.rows;
  assert.ok(forecast.availableAt < release);
  assert.deepEqual(records.coverage[0].confirmedKeys, ['101']);
  assert.equal(
    (await read(a.snapshot, forecast.availableAt - 1)).decision.inputs[
      job.dataset
    ].status,
    'unavailable',
  );
  const before = await read(a.snapshot, forecast.availableAt);
  assert.equal(
    before.decision.inputs[job.dataset].newsComparison.enriched
      .coreCpiSurprisePp,
    null,
  );
  assert.equal(
    before.decision.inputs[job.dataset].newsComparison.enriched.upcomingType,
    'us.cpi',
  );
  assert.deepEqual(before.news, []);
  assert.deepEqual(before.signalDecision.inputs, {});
  const repeat = await run();
  assert.equal(repeat.updates, 0);
  assert.equal((await archive(repeat.snapshot)).coverage.length, 2);
  await wait(Math.max(0, release - Date.now() + 10));
  data = [{ ...data[0], Actual: '0.3%', Forecast: '0.8%' }];
  const b = await run();
  const actual = (await archive(b.snapshot)).rows.at(-1);
  assert.ok(actual.availableAt > release);
  const decisionTime = actual.availableAt;
  const frame = await read(b.snapshot, decisionTime);
  const compare = frame.decision.inputs[job.dataset].newsComparison;
  assert.equal(compare.baseline.coreCpiSurprisePp, null);
  assert.ok(Math.abs(compare.enriched.coreCpiSurprisePp - 0.1) < 1e-8);
  assert.deepEqual(frame.providers, {});
  assert.deepEqual(frame.news, []);
  assert.deepEqual(frame.signalDecision.inputs, {});
  data = [{ ...data[0], Actual: '0.4%' }];
  const c = await run();
  const last = (await archive(c.snapshot)).rows.at(-1);
  assert.equal(last.value.actual, 0.4);
  const corrected = (await read(c.snapshot, last.availableAt)).decision.inputs[
    job.dataset
  ].newsComparison;
  assert.equal(
    corrected.enriched.coreCpiSurprisePp,
    compare.enriched.coreCpiSurprisePp,
  );
  assert.ok(
    corrected.enriched.minutesSinceRelease >=
      compare.enriched.minutesSinceRelease,
  );
  const input = { ...observeInputs[0], mode: 'optional' };
  const manifest = {
    contextRequirements: { dataProviders: [{ ...input, fields: [] }] },
  };
  await assert.rejects(
    read(c.snapshot, last.availableAt, { inputs: [input] }, manifest),
    /Undeclared/,
  );
  manifest.contextRequirements.core = ['news'];
  const active = await read(
    c.snapshot,
    last.availableAt,
    { inputs: [input] },
    manifest,
  );
  assert.equal(active.news.length, 1);
  assert.equal(active.news[0].events.length, 3);
  assert.ok(active.news[0].cacheKey);
  assert.equal(
    active.signalDecision.inputs[job.dataset].newsComparison,
    undefined,
  );
  const original = await readNewsArchive(
    last.availableAt,
    job.from,
    job.to,
    true,
  );
  assert.deepEqual(original.events, []);
  const calls = http.mock.callCount();
  const replay = await read(c.snapshot, decisionTime, {
    expected: new Map([[decisionTime, frame.decision]]),
  });
  assert.deepEqual(replay.decision, frame.decision);
  assert.equal(http.mock.callCount(), calls);

  const fact = { metric: 'core_cpi_mom', period: '2026-01', unit: 'percent' };
  const event = {
    eventId: 'bls-1',
    revision: 1,
    provider: 'bls',
    type: 'us.cpi',
    url: 'https://bls.gov/',
    status: 'published',
    precision: 'minute',
    timeZone: 'America/New_York',
    eventDay: new Date(release).toISOString().slice(0, 10),
    provenance: 'observed',
    scheduledAt: release,
    publishedAt: release,
    availableAt: decisionTime,
    facts: [{ ...fact, actual: 0.3 }],
  };
  await importNewsArchive({
    schemaVersion: 1,
    coverage: [],
    events: [
      event,
      {
        ...event,
        revision: 2,
        availableAt: last.availableAt,
        facts: [{ ...fact, actual: 0.4 }],
      },
    ],
  });
  const time = last.availableAt + 100;
  assert.equal(
    (await readNewsArchive(time, job.from, job.to)).events.length,
    1,
  );
  assert.equal(
    (await readNewsArchive(time, job.from, job.to, true)).events.length,
    2,
  );
  const withOfficial = await read(c.snapshot, time);
  assert.deepEqual(
    withOfficial.decision.inputs[job.dataset].newsComparison.conflicts,
    [],
  );
  assert.ok(
    Math.abs(
      withOfficial.decision.inputs[job.dataset].newsComparison.enriched
        .coreCpiSurprisePp - 0.1,
    ) < 1e-8,
  );
});
