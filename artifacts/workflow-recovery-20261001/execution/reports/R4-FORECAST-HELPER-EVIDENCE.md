# R4 deterministic helper checkpoint — 2026-10-02

Exclusive new-file scope: `services/reports/src/services/report-forecast.ts` and `report-forecast.spec.ts`. Existing Reports integration, shared contracts, rendering and Web files were not edited by this tranche. Implementation uses installed Ponytail with assigned Sol6.1 high; no dependency restore or new framework.

## Frozen method

Metric is daily detection count in detections, not daily unique incidents. Require an explicit site/timezone, captured instant, fixed owner revision, watermark and complete local-day coverage under the same identity. Require 84 consecutive local-calendar days ending at the last complete day before capture. A sparse row is zero only under the supplied complete owner authority; missing/partial authority, stale coverage, mixed revision, duplicate/out-of-order day, invalid/unsafe count or partial current local day returns unavailable.

Root froze candidate weekday mean over all preceding complete weeks. Baselines are lag7 and fixed trailing7-day mean. Four held-out origins are indices56/63/70/77; every prediction sees only preceding values. Candidate pooled MAE must be no worse than both baselines. Ties pass but claim no demonstrated gain. Failure returns unavailable and never switches the model.

First56 days calibrate all horizons using daily past-only origins from index7. Per-horizon finite sample counts49/48/47/46/45/44/43. Empirical90% absolute-error bands use rankceil(.9*(n+1)), at least20 finite errors, no extrapolation beyond samples. Four held-out covered/total counts per horizon are reported; these do not validate90% coverage. Lower count bounds clamp at zero and point estimates retain precision. Final accepted forecast can use all84 observations. Method, quality, bands, scope, completeness and held-out diagnostics are copied and recursively frozen.

## Evidence

- First failure: helper absent, `r4-forecast-baseline-fail.log`.
- Focused final13/13 passed, `r4-forecast-final.log`. Goldens: complete zero/constant; exact weekly pattern; noisy weekly candidate points1/11/21/31/41/51/61 and exact rank/radius; step refusal against both baseline MAE22.5; held-out mutation cannot change method/calibration; finite interval rank/minimum/excess-rank; missing authority/current day/revision/day order; authority-only zero filling; spring23-hour/autumn25-hour local calendar days; immutable copied result; unsafe/negative counts.
- Isolated in-memory implementation mutations (no product source mutation): replace weekday candidate with lag7, and extend calibration through84 instead of56. Both golden oracles detect divergence; baseline passes. `r4-forecast-oracle-mutations.json` records detected mutations and numeric differences.
- Owned diff whitespace check passed. Reports build result is in `r4-reports-build.log`.

## Integration boundary

API: `buildDailyDetectionForecast(DailyDetectionForecastInput)` returning a frozen `DailyDetectionForecast`. Every result includes method, scope, quality, calibration and coverage; available results have7 forecast points, unavailable results include reason and no points. The caller must obtain completeness/revision/watermark from the actual history owner and preserve the result in the report's immutable snapshot. This helper cannot prove authority merely from supplied labels.

Actual84-day owner history acquisition, runtime render/HTML/PDF, approved additive frozen shared contract, old-run replay and browser proof are not established by these pure tests. Do not mark usable forecast available for an incomplete real owner history. No live backfill, rollout, customer mutation or external message occurred.
