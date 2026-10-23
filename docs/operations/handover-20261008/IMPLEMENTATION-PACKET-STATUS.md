# Original implementation plan: packet-by-packet continuation

This covers every packet in the 1 October implementation plan, not just the 22
unclosed acceptance families. The source baseline is consolidated release checkpoint
`e2e1b053e61e839f22c180da9da90ea1fac4afcf`. The original packet contracts, file leases,
dependencies and hard invariants remain in
`artifacts/workflow-recovery-20261001/IMPLEMENTATION-AND-RECOVERY-PLAN.md` section 6.

The status below distinguishes retained evidence from obligations still unproved.
It does not promote a family pass into staging acceptance of an entire packet.

| Packet | Intended implementation                                     | Retained source/evidence position                                                                              | Remaining obligation                                                                                                                                                                                                                                               |
| ------ | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| G0     | Requirement ledger and release-proof gate                   | All 133 families are in the ledger and full appendix; source/history/draft maps now consolidated               | Maintain one current ledger; validate expanded required cases, environment/SHA, roles, artifacts and no skipped/mocked promotion; B01/B04/B05 and transfer receipt remain required                                                                                 |
| G1     | Shared connected fixtures/auth/owner clients                | Native owners, genuine checkpoints and qualified isolated W06/AI/Analytics/Reports fixtures exist              | Repair partial permission session bootstrap and stale admissions, establish fresh current preimages, use disjoint scopes and original approved capabilities; main/cold proofs still open                                                                           |
| D0     | Frozen Drawing/worker/intake contract                       | Drawing, machine-rule and AI families have retained controlled qualifications; decision/contract source exists | Preserve immutable geometry/rule identity, reviewed revision/hash, compatibility and strict intake during integration; C01/C07/C08 and permission/native variants remain                                                                                           |
| D1     | Persistent usable Drawing editor                            | Retained 21/21 Drawing family evidence and maintained overlay/client changes                                   | Do not repeatedly redo unchanged editor cases; prove outstanding whole-chain retry/role/concurrency/device behavior under C/P families, reopen only named regressions                                                                                              |
| D2     | One canonical rule writer and compatibility projection      | Maintained revision/projection/evaluator chain and local machine-rule/AI qualifications                        | No dual authority or live one-off patch; verify current full-chain exact revision/hash across save/reload, intake and downstream consumers, including rollback                                                                                                     |
| D3     | Per-rule detections, incident grouping/evidence/effects     | Controlled MR/AI/DA qualifications retained; Alerts unauthorized read mutation fixed and integrated            | Corrected runtime plus complete C01/C07/C08/P01/P02 proof; denied reads must preserve rows, repeated/late events cannot duplicate effects or mix rules                                                                                                             |
| I1     | Snapshot/delta/readiness and real wake/recovery             | 11/11 retained AI families, registered-machine TLS/capability and local real mock protocol                     | Keep MQTT wake plus HTTPS snapshot/delta/apply/callback, recovery polling and true readiness; finish integrated machine/human/soak paths without manual wake substitutes                                                                                           |
| L1     | Durable LPR decisions/policies/history/evidence             | 9/10 LPR families, scoped enqueue authorization and consumer proxy clarification                               | LP10 real roles/direct commands/policies, allowed owner readback and unchanged denial state; C02 plus playback/permission/native journeys                                                                                                                          |
| N1     | Durable notification outbox/retry/provider correlation      | 8/9 notification families and exact N09 message approvals retained                                             | Complete actual N09 after corrected healthy runtime: exact recipient policy/media/event, provider registration/header, authenticated callback where supported, receipts/confirmation and truthful UI; uncertain acceptance stops retries                           |
| M1     | Watchlist, Recordings and Face Search owners                | W06 and all W/F families have bounded local qualifications; playback retry fixes integrated                    | V02/V05/V08 multi-entry playback/access/native lifecycle; C03/C05/C06 integrated search/match-to-alert/report and wrong-role denials                                                                                                                               |
| A1     | Truthful scoped Analytics aggregation/filters               | 10/10 retained Analytics families; source and actual owner/cold qualifications preserved                       | Full current role/direct-route/cross-feature consumers remain; distinguish zero/unavailable/stale/partial, use Alerts incident authority, never invent occupancy/density                                                                                           |
| R1     | Frozen report run/facts/artifact identity across consumers  | Retained qualified report run/snapshot/retry/preview/byte-identity work                                        | Corrected runtime customer exports, current access/revocation and integrated report chains; document exact immutable run/PDF bytes and attachment identity                                                                                                         |
| R2     | Source-backed site facts and claims                         | Owner adapters include scoped LPR, Watchlist, recording and audit facts; retained report-family qualifications | R18 fresh customer PDF completeness and warnings; current source coverage/permissions, captured vs observed/historical status and owner gaps remain truthful                                                                                                       |
| R3     | Metric-aware projections and legacy/shadow/owner transition | Maintained owner projection/fact selection and local qualifications retained                                   | Keep fail-closed owner mode and explicit compatibility selection. Existing 12 summary tests lack the projection fixture dependency; repair that test fixture, not owner security or fallback semantics. Reconcile divergence/rollback without destructive backfill |
| R4     | Forecast with chronological golden backtest                 | R17 lifecycle/inadequate-history/seasonal/holdout/frozen Web-PDF/cold qualifications retained                  | Preserve method/train-holdout/horizon/error/interval metadata; never infer whole-product release from historical forecast proof; R08 unknown metric/unavailable historical counts contract remains                                                                 |
| R5     | Validated generated claims or deterministic fallback        | Retained report summaries/claims/injection/unsupported-fact/malformed/timeout qualifications                   | Reuse frozen evidence references; no authoritative values from generated prose. R18 must present all required customer facts without repeated caveats or misleading claims                                                                                         |
| G2     | Independent dynamic/role/RTL/keyboard/native tests          | All 133 oracles retained; 111 historical family passes and 22 open entries mapped                              | Execute every open sequence plus its applicable expanded variants; actual native app, screen-reader, concurrency, recovery and soak. Global expanded-case count is not certified and must not be invented                                                          |

## Source orientation for the next owner

These are starting locations, not instructions to replace an entire module:

| Domain                                | Maintained source                                                                                                                  |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Drawing Web                           | `apps/web/components/drawing/VideoCanvasOverlay.tsx`; Gateway `src/api/topology/` routes                                           |
| Snapshot/delta/AI state               | `services/topology/`; `services/runtime-config-controller/`; shared contracts                                                      |
| Strict intake/rules/measurements      | Corresponding maintained owner/intake services and `libs/contracts/`; use the original D2/D3 trace and current exact routes        |
| MQTT wake/client bridge               | `services/mqtt-bridge/src/index.ts`; registered client source in local `AI_MOCKS/testing_v2`                                       |
| Incident owner/read denial            | `services/alerts/src/app.service.ts`; `app.service.alert-list.spec.ts`; maintained native regression under `tools/quality/`        |
| Human permissions/scoped realtime     | `services/api-gateway/src/auth/permissions.guard.ts`; `src/api/iam/`; `src/ws/realtime-ws.service.ts`; Web `lib/access-control.ts` |
| LPR                                   | `services/lpr/src/domains/`; Web LNPR hooks/page                                                                                   |
| Watchlist/Face Search                 | `services/watchlist/`; `services/forensics/`; Web Forensics routes and owner adapters                                              |
| Recording owner                       | `services/recordings/src/domains/recordings/`; `src/services/recordings.service.ts`                                                |
| Native playback                       | `apps/mobile/src/redesign-v2/more/RecordingPlayerScreen.tsx`                                                                       |
| Analytics/Dashboard                   | Existing Analytics owner, Gateway routes, Web Analytics and Dashboard components                                                   |
| Reports facts/render/owner projection | `services/reports/src/services/`; `report-incident-projection.service.ts`; `src/modules/reports.module.ts`; Dockerfile             |
| Reports stale test fixture            | `services/reports/src/services/__fixtures__/reports-service.fixture.ts`                                                            |
| Build/sign/Helm integration           | `tools/deploy/`; `deploy/helm/veyviz-hub/`; staged candidate copies remain outside active source                                   |

For unfamiliar source, retrieve bounded structural context from the existing Archex
index, then read original callers/contracts. Imports/rankings, old notes and this table
do not prove runtime behavior. Preserve existing modules, owner transactions, strict
schemas, genuine auth and supported media contracts.

## Release and completion phases

The original state progression is planned → reproduced → implemented → focused
verified → owner integrated → local connected → staging verified → accepted.
Record the actual achieved phase for each packet. A failed, blocked, skipped or
prepared operation stays in that state until its required proof exists.

Application rollout, post-rollout regression, compatible rollback and full cross-owner
journeys remain incomplete. This handover and source consolidation do not complete
the implementation plan merely because related isolated families are recorded Pass.
