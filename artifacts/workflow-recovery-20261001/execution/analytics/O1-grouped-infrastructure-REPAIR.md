# Narrow grouped infrastructure repair

Exact source lease: Gateway AnalyticsService/spec and Alerts AppService/incident-analytics spec only. Native before bytes are retained in `O1-grouped-infrastructure-source-before/`; the four corresponding `O1-grouped-*.diff` artifacts isolate this change from prior dirty work.

Gateway requests the existing `alerts.stats` incident view with finite server-local current-day start/current time, all five prior severity values and server-resolved camera scope. Principal-less scope defaults to the existing grouped-queue fail-closed empty array. The controller, Web period hint, public input shape and raw Alerts statistics path are unchanged.

Alerts adds floor/category and zone/category facets after native incident grouping, before category counting. The independent full facet results are returned in the existing infrastructure-merger shape; the truncated50 item sample is never used. Original grouped totals/breakdowns/buckets/item semantics and legacy rawstats consumers remain unchanged.

Focused checks passed37 tests: Gateway21 plus Alerts grouped/rawstats16. Logs `O1-grouped-gateway-focused.log` and `O1-grouped-alerts-focused.log`. New checks pin explicit grouped request/window/severity/scope, exact incident-before-category grouping and no item limit, full category rows, and authoritative empty category groups. Existing empty-owner, missing-owner, transport-failure and rawstats tests pass.

Root native Alerts and Gateway builds completed successfully. The new after manifest advances exactly two source/dist pairs and requires all remaining286 unchanged/fresh; original288 records stay immutable. Current after browser execution awaits root's shared Web build and narrowly reviewed support fingerprint advancement. The original21-check failing boundary receipt remains the baseline. The after test retains the independent four-grouped-incidents oracle and real-clock Dashboard3/Analytics4 period observation; this repair does not make those endpoints identical or close A01 automatically.

Frozen source hashes:

| File | SHA256 |
|---|---|
| Gateway AnalyticsService | 2e20ec4a7782234ff267e4cf42b49d8fe8c383da91e145ff222e9369d5083808 |
| Gateway adjacent spec | 1055d1f576cfab2d08dc7a6478d88310910b3f2d1985f369901fd85dfd687d4b |
| Alerts AppService | e525da84bef8f9e73c4d122cd2ef8d26aab89aedeb32cfb0b9c8991c561d2cd3 |
| Alerts incident-analytics spec | e08c09531006626268c7c2212c55fae389903b5e0f195b8146bf2bb976fc6de5 |

No shared library/schema/migration, new API or provider send is introduced. Real-time/device/deployed acceptance is not claimed.

## Actual after proof

`O1-period-boundary-after-2026-10-02T20-59-54.087Z-b4dbbe3d-f9f7-461f-bb25-21ec9df62c0b.json` passed21/21 checks, SHA256 `da8bc5c75903489fa2bcfae503a4991f2deb69bbf631e21785370986cd9c2aae`. The actual visible module now reads `Operational · agent-O1 (4)` and native `grouped_incidents` groups4, while seven raw source detections remain seven. Analytics' native link contains those four exact incident IDs. No product responses were fabricated.

Its independent `-cold.json` reader passed whole exact seven-source/four-incident/nine-history/seven-journal/one-daily equality after actual browser reads, with all required native BSON Dates intact. Original O1 steps, replay, criteria, timestamps and original source membership assertions remain unchanged. Actual current Web `umMT45tK4q-1YirBqZNQi`, native288 two reviewed pair advancements, and Web13 only reviewed unrelated LPR/build-support advancements remained stable. Resources closed21:00:24.028Z without cleanup errors.

The period issue is deliberately still visible: Dashboard `[1790965800000,1790974800000]` has3incidents/6detections, while Analytics `[1790965800000,1790974821323]` has4incidents/7detections; the extra source is at1790974801000. The21.323second end difference is not waived and A01 is not promoted. Existing consumer controls cannot express an identical arbitrary literal interval; read-only capability findings are in `A01-identical-period-SUPPORTED-CONTROLS.md`. Root review and a separate source lease are required for any period-input change.
