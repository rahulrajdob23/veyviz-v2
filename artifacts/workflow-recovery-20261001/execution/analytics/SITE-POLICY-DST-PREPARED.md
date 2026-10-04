# A06 native site policy / DST business windows

Independent host runtime authorized for this worker; root source/dist frozen. Exact command from repository root:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/analytics/site-policy-dst-connected-owner.cjs
```

Requires existing Mongo51469 replica set, workspace dependencies/current compiled owners and retained synthetic camera input `execution/reports/r3-r4-real-owner.json`. No Web shared port, PostgreSQL, Redis, Docker, deployment or provider send. Dynamic loopback ports and fresh UUID tenant isolate writes in the existing default Analytics database (native reader requires it); fixtures retained, no drop/cleanup. Global permission catalog keys are native-model insert-only definitions preserving existing rows. Identity middleware, initial native role/binding and camera/site schema inputs are synthetic; no live OIDC/mTLS session claim. Policy-audit leaf records inputs locally only.

Actual Gateway SitesController/SitesService PUT, native RolesGuard/PermissionsGuard/PermissionsResolver and IAM site-scoped role authorize topology.sites.write. Actual Topology IamAuthorizationClient independently calls native IAM before SitesService executes its Mongo transaction and appends the site sync event. Expected version0 becomes1. The administrator does not bypass permissions and supplies no owner attribution/effective time. Named process Date fixture sets owner write time2026-10-30T00:00:00Z; native policy effectiveFrom/confirmedBy/version/source are independently checked. Host/server clocks remain unchanged. Actual no-Drawing camera source remains empty; no fake counts, calibration, readiness, coverage or computed boundaries are stored.

Static golden literals (no expected result computed through product calendar helpers):

| UTC instant | Business date | Start inclusive | End exclusive | Duration ms |
| --- | --- | --- | --- | --- |
| 2026-11-01T03:59:59.999Z | 2026-10-31 | Oct31T04:00Z | Nov1T04:00Z | 86400000 |
| 2026-11-01T04:00:00Z | 2026-11-01 | Nov1T04:00Z | Nov2T05:00Z | 90000000 |
| 2026-11-01T05:30:00Z | 2026-11-01 | Nov1T04:00Z | Nov2T05:00Z | 90000000 |
| 2026-11-01T06:30:00Z | 2026-11-01 | Nov1T04:00Z | Nov2T05:00Z | 90000000 |
| 2026-11-02T04:59:59.999Z | 2026-11-01 | Nov1T04:00Z | Nov2T05:00Z | 90000000 |
| 2026-11-02T05:00:00Z | 2026-11-02 | Nov2T05:00Z | Nov3T05:00Z | 86400000 |

Every literal is2026, timezoneAmerica/New_York, midnight day start, boundaryDisambiguation earlier, timePolicyVersion1. Actual Gateway Analytics current-facts HTTP reads resolve native IAM camera scope, then actual Analytics/Topology policy/window owners. Named per-request fixture clock preserves native Date BSON types. Six dates are observed both hot and after closing/recreating native Topology/Analytics/IAM connections/owners plus Gateway clients over the same persisted policy/bindings. No response fulfillment or boundary creation. Independent cold site row must remain exactly unchanged; actual native site-policy sync event Date fields and no-Drawing collections are checked.

Denominator13 HTTP observations and15 planned checks: one write,12 hot/cold golden dates, one cold persistence/no-Drawing check, one native event/BSON check. All raw HTTP responses and owner event/policy rows retained before golden evaluation. Native policy-write authorization callback is observed passively; no IAM decision is substituted. Private process tokens are memory-only and omitted from receipts.

All199 previous reviewed records unchanged plus4 newly loaded native source/dist pairs: Gateway sites controller/service/dto common, Topology iam-authorization.client. Exact hash/source-dist freshness and harness/notes guards run before/after; no Web/Drawing pin or blind refresh.180s watchdog, bounded startup/HTTP/query/cleanup, unique immutable timestamp/UUID receipt and explicit owned client/app/connection closure. No unrelated process kill or product/shared/helper edits/builds. This tests policy write and DST business-window boundaries only; event aggregation/bucketing, report interval/forecast/render behavior, schedule DST, ambiguous non-midnight policy starts, stale policy edits and full A06/family acceptance remain separate.

Actual independent execution PASS: `site-policy-dst-connected-owner-2026-10-02T16-50-22.176Z-745ac270-2c3d-4665-af0a-0491ca819234.json`, all15 checks/13HTTP observations, exit0. Runner SHA46ccbd704bc4d2c055ce6fd596896033cadace2b0d9a20fd059af066b6f3a73b;203 source/dist/support guard records remained fresh/stable. Native Topology IAM policy authorization callback returnedtrue, policy version1 persisted,25-hour window exact, repeated-hour instants same date/window, cold owner connections same policy/windows and zero calibration/readiness. Native site event BSON Date check passed. Original prepared-notes SHA9180fc657d89e6dfe096c9031df812994448461bf8b113efa1abc3b73934d54f is recorded as the executed preparation; this outcome paragraph was added after clean owned cleanup, with no rerun or source/helper edits. The event aggregation/report/schedule/non-midnight ambiguity gaps above remain explicit.
