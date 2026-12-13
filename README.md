# Trading Economics for TradeJS

[По-русски](README.ru.md)

Compare the first observed US release with the last market forecast available strictly before publication. For example, 175K jobs against 160K expected gives +15,000 jobs. Corrections stay in the archive and leave the initial surprise intact.

| US release                         | Trading Economics ticker | TradeJS field          | Unit              |
| ---------------------------------- | ------------------------ | ---------------------- | ----------------- |
| Monthly core CPI                   | `USACIRM`                | `coreCpiSurprisePp`    | percentage points |
| Monthly core PCE price index       | `USACPPIM`               | `corePceSurprisePp`    | percentage points |
| Nonfarm payrolls                   | `NFP TCH`                | `payrollsSurpriseJobs` | jobs              |
| Upper bound of the Fed target rate | `FDTR`                   | `policyRateSurprisePp` | percentage points |

## Start with observations

Build the package with Node.js 24 and Yarn 4. Use a [TradeJS](https://github.com/TradeJS-Dev/TradeJS) build that supports ADR 0012 and a PostgreSQL archive. TradeJS 3.1.30 predates this integration.

```sh
corepack enable
yarn install --immutable
yarn checks
yarn pack -o tradejs-plugin-trading-economics-0.1.0.tgz
```

1. In a test Project, run `yarn add file:../tradejs-plugin-trading-economics/tradejs-plugin-trading-economics-0.1.0.tgz`.
2. In `tradejs.config.ts` add `'@tradejs/plugin-trading-economics'` to `dataProviders`. Set a stable `dataProviderScope` unique to this project and license.
3. Import `observeInputs` from the package and assign it to the candle strategy's `dataInputs`. Read `decision.inputs['trading-economics.calendar'].newsComparison` to compare `baseline` and `enriched` features when coverage is available. The strategy continues to receive its original news.

## Collect the calendar

Confirm your right to store forecasts and revisions before collecting. Pass `TRADEJS_DATA_TRADING_ECONOMICS_API_KEY` only to the collector. The [ticker request](https://docs.tradingeconomics.com/economic_calendar/ticker/) uses the [Authorization header](https://docs.tradingeconomics.com/get_started/authentication/). The first command below that calls TradeJS spends API quota. The second reads local coverage.

```sh
today=$(node -p 'Math.floor(Date.now()/86400000)*86400000')
from=$((today - 86400000))
to=$((today + 3 * 86400000))
yarn exec tradejs data:sync --dataset trading-economics.calendar --subjects global --from "$from" --to "$to" --maxRequests 1
yarn exec tradejs data:coverage --dataset trading-economics.calendar --subjects global --from "$from" --to "$to"
```

Use `snapshot` from the report to repeat a decision. Check `gaps` for missing intervals. Dates use UTC milliseconds with an exclusive upper bound. Large requests split at 90 days. The budget includes retries.

`planCollection(now)` returns one job and the next daily check. When quota permits, pass confirmed release times in milliseconds as the second argument. The helper also suggests checks ten minutes before and one minute after each release. The caller schedules them.

## Interpret the result

- A [calendar snapshot](https://docs.tradingeconomics.com/economic_calendar/snapshot/) captures what is visible when collected. Only `Forecast` supplies consensus. An empty value, a range, or a forecast first seen with the actual yields no surprise. See the [calendar schema](https://docs.tradingeconomics.com/economic_calendar/schema/).
- Official first values and timing take precedence for the same metric and reporting period or meeting. Check `conflicts` for disputed releases. Estimated times and schedules unconfirmed for over 24 hours have no minute countdown. BTC reaction requires a complete post-release 15-minute candle.
- `data:backfill` reads reconstructed history for diagnostics only. A date range alone cannot establish when a forecast was available. Verify the [historical archive](https://docs.tradingeconomics.com/economic_calendar/point-in-time/) against known revisions and confirm license terms before relying on historical first values.
- For active enrichment, the strategy manifest must include `'news'` in `contextRequirements.core` and declare `trading-economics.calendar` in `contextRequirements.dataProviders` with `schemaVersion: 1`, `projectionVersion: 1` and `fields: []`. Use an explicit `optional` or `required` binding. Remove the binding and stop collection to restore the baseline. The scoped archive remains available for replay.

## Integration test

Run from a Project with a test PostgreSQL connection in `.env`. Set the path to the built framework. The test uses synthetic HTTP responses and temporary database tables.

```sh
export TRADEJS_FRAMEWORK_REPOSITORY_ROOT=/path/to/TradeJS
node --env-file=.env --test ../tradejs-plugin-trading-economics/test/archive.integration.mjs
```

[MIT license](LICENSE)
