# R3/R4 bounded Astra-medium packet

Canonical implementation-plan R3 is summary migration; R4 is deterministic forecast. Older analysis numbers differ. No new R3/R4 code applied; review before persistence/cross-owner/methodology change.

## Current source

`services/reports/src/services/report-incident-projection.service.ts` readFacts synchronizes fixed revision/watermark, reads transactional projection and hourly/daily buckets. applyChanges handles correction/reassign/delete; recoverFromSnapshot bounded transactional replacement; source-version mismatch recomputes. `models/incident-projection.model.ts` unique tenant/event identities and dimension/timezone/hour/day/incident/version buckets+cursor. Whole-window incidents derive unique membership, never summed bucket incident counts. Existing projection spec covers gaps/corrections/DST/partial repair; real Mongo abort-after-projection/before-cursor variants still required.

`services/reports/src/services/reports.service.ts` readIncidentFacts uses projection or old journal fallback; buildTemplateData separately reads legacy occupancy, alert queue details, live states and new owner aggregates. No per-family legacy/shadow/owner selector or named divergence ledger. Frozen snapshot fast path precedes owner reads and must remain unchanged across source-mode changes.

LPR/Watchlist/Recordings read summaries expose retained aggregates/scope/capture but no pinned durable event IDs/correction/deletion feed/completeness watermark. Their hourly/daily persistent caches would be unsafe. Current tenant-wide inventories, latest-level gauges, percentiles and per-camera unions are nonadditive. Legacy sampled occupancy cannot become verified measured history.

Reports README120/140 explicitly disables forecasts; exact source/shared-contract/Web search finds no algorithm/backtest/forecast metadata. Incident daily history is the only versioned owner count history here. Completeness and sufficient length must precede forecasting.

## Proposed R3 tranche

Pure per-family reconciliation helper and source-selection audit, first incident detection/incident membership only. Modes legacy/shadow/owner, default preserves current owner behavior; no automatic fallback on owner failure. Frozen old runs retain mode/provenance/values.

Shadow diagnostics record metric/unit/scope/interval/timezone/source version/capture/watermark/coverage plus member-ID differences. Compare only equal semantics/consistent snapshot evidence; legacy raw rows versus grouped incidents are named semantic divergence. Missing ID/watermark proof yields not_comparable, never equality from coincident totals. Current/period metrics remain distinct.

Retain legacy collections; only new runs use changed mode. Existing incident transaction repair unchanged; add real Mongo abort/cursor/recovery/overflow readback. Other families explicitly gate persistent summaries on future owner feed leases, direct owner aggregates meanwhile. No additive gauge/coverage shortcuts.

Review: approve incident-only reconciliation + named other-family prerequisites, or require new owner feeds first? Proposed legacy rows without incident ID: not_comparable, never invent grouping IDs. Exact files under current lease: existing Reports service/projection/model/spec, new report-source-reconciliation.ts/spec. Additive frozen audit metadata `libs/shared/src/domain/report-contract.ts` requires parent lease. No user-facing mode selector without reviewed gateway contract.

## Proposed R4 methodology

Initially forecast daily incident detection counts by event time for one site, frozen membership/owner revision. Require84 consecutive complete local-calendar days, unique canonical day keys, nonnegative safe counts, one fixed source version/revision, explicit timezone; refuse partial/gaps/unsynchronized corrections. Historical scope follows saved owner dimensions, not current topology alone. Do not forecast sampled occupancy/current inventories/gauge sums/media pointers.

Predeclared weekly seasonal-naive lag7, seven-day horizon. Initial56 training days and last28 held out; four rolling7-day origins each uses only preceding observations. Report MAE/bias against last-value and training-mean baselines. No holdout parameter fitting/model choice. Output only after declared acceptance criterion (proposed MAE no worse than both baselines).

Intervals: empirical absolute-error quantile from rolling training origins only, freeze level/calibration range/sample count and observed heldout coverage. Sparse/degenerate calibration produces unavailable interval or explicit point-only quality, no fabricated uncertainty. Astra to settle minimum calibration sample count/quantile/acceptance. Insufficient history remains Forecast unavailable.

Freeze status/reason, metric/unit/scope/method/version, train/holdout/calibration ranges, origin/horizon/day keys, MAE/bias/baselines, interval method/level/bounds/coverage/sample count, watermark/completeness/quality. Summary may select computed sentence IDs only. Old runs unchanged.

Tests: hand-computed constant/weekly/step/trend histories; missing/partial/duplicate/order/DST23/25-hour day; unsafe/negative/allzero counts; training mutation changes result; heldout mutation cannot change trained method/calibration; sparse uncertainty; deterministic replay/frozen old run. Deliberately mutate lag/boundary to prove golden oracle fails. Actual84-day owner history/rendered/browser proof separate.

Exact proposed files: new services/reports/src/services/report-forecast.ts/spec+independent fixture; additive optional shared frozen forecast contract requires parent lease; service/renderers after pure methodology approval. No forecast from current-day facts or retained partial histories.
