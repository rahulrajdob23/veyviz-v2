# Attachment Product Behavior Validation - 2026-07-06

Branch: `codex/product-readiness-integration`

Head at validation start: `825a30ed fix(product-readiness): close active tenant media ops lanes`

Scope: validate the behavior described in `C:\Users\rahul\.codex\attachments\ceb72b5d-de79-4b9c-9e73-ab67601620a2\pasted-text.txt` against current source and safe focused tests. This did not deploy, mutate live data, run Terraform apply, run Helm upgrade/install, or send provider traffic.

## Result

Overall source/mock validation result: `PASS_WITH_LIVE_PROOF_GAPS`.

The attachment is older than the current branch in several places. Items it described as future or not complete are now present in source and covered by focused tests:

- Analytics has an AI queue rules panel with queue breach counts and filters by site, zone, camera, rule intent, rule ID, geometry ID, and calibration.
- Alerts detail shows structured AI-rule provenance.
- Alerts export includes AI-rule provenance fields.
- LPR has explicit one-time visit decisions and decision history.
- One-time LPR visit decisions do not mutate durable vehicle policy.
- Operations Ledger can resolve queue breach exceptions in browser proof.
- Operations Ledger has replay-safe/dedupe/dead-letter/outbox tests for queue and LPR decision events.
- Settings owns LPR purpose catalog and LPR alert taxonomy; LPR page owns day-to-day plate policy and visit decisions.
- Forensics UI/API/worker contract supports job submission/status/callback result shape and truthful disabled-processor state.

## Section Status

| Attachment section                                                              | Status                                             | Evidence                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Queue breaches today                                                         | `PASS_SOURCE_AND_MOCK`                             | Analytics UI panel in `apps/web/app/[locale]/analytics/page.tsx:1597`; queue API in `services/api-gateway/src/api/analytics/analytics.controller.ts:201`; browser proof `analytics-queue-breaches.spec.ts` passed.                                                                            |
| 2. Manager marks Resolved                                                       | `PASS_SOURCE_AND_MOCK`                             | Operations Ledger decision UI and queue breach resolve browser proof passed in `operations-ledger-ui.spec.ts`.                                                                                                                                                                                |
| 3. LPR denied entry / authorized by manager                                     | `PASS_SOURCE_AND_MOCK`                             | Decisions include `denied_entry`, `authorized_once`, `authorized_by_manager`, `false_read`, `escalated`, `resolved` in `apps/web/app/[locale]/lnpr/page.tsx:121` and `services/lpr/src/domains/lpr-authority.service.ts:25`.                                                                  |
| 4. Authorized by manager must not update Product Settings/global policy         | `PASS_SOURCE_AND_MOCK`                             | LPR runtime test proves denied/authorized-once decisions do not mutate vehicle policy. Browser proof includes "authorized users record visit decisions without changing vehicle policy".                                                                                                      |
| 5. Product Settings LPR ownership                                               | `PASS_SOURCE`                                      | Settings renders `LprSettingsSection` in `apps/web/app/[locale]/settings/page.tsx:384` and section starts at `apps/web/app/[locale]/settings/page.tsx:475`; per-plate operations remain in LPR page.                                                                                          |
| 6. After-hours governance / reduced false escalation / compliance / human trail | `PASS_SOURCE_AND_UNIT`; `LIVE_E2E_GAP`             | Rule engine has maintenance override behavior in `services/analytics/src/services/operations-ledger-rule-engine.ts:219`; focused analytics tests passed. Full live chain from drawing/AI event to report was not run in this check.                                                           |
| 7. Alerts taxonomy vs provenance                                                | `PASS_SOURCE_AND_MOCK`                             | Alerts uses taxonomy plus `buildAiRuleAlertProvenance` in `apps/web/app/[locale]/alerts/page.tsx:1677`; Web provenance tests passed.                                                                                                                                                          |
| 8. Operations Ledger event contract                                             | `PASS_SOURCE_AND_UNIT`; `ARCHITECTURE_GAP_REMAINS` | Replay path at `services/analytics/src/services/operations-ledger.service.ts:523`; queue event type at `services/analytics/src/services/operations-ledger.service.ts:941`; analytics tests passed. Dedicated independent Ledger stream/service extraction remains intentionally out of scope. |
| 9. Forensics UI-to-AI contract                                                  | `PASS_SOURCE_AND_MOCK`; `LIVE_AI_EXCLUDED`         | Worker constructor and dispatch contract in `services/forensics/src/workers/forensics-dispatch.worker.ts:32`; disabled health state in `services/forensics/src/health/forensics-health.controller.ts:120`; API Gateway, Forensics worker/health, and browser mock tests passed.               |
| 10. Guardrails                                                                  | `PASS`                                             | No deployment/live mutation performed. Only a stale Forensics worker spec was updated to match the current constructor.                                                                                                                                                                       |
| 11-14. Parallel workstream prompt/integration order                             | `N/A_OPERATIONAL_PLAN`                             | These are planning instructions, not runtime behavior. Current branch already contains the implemented workstreams tested above.                                                                                                                                                              |

## Tests Run

- `pnpm --filter @veyviz/web test -- ai-rule-alert-summary lnpr alert-taxonomy --runInBand`
  - Passed: 4 suites, 29 tests.
- `pnpm --filter @veyviz/api-gateway test -- analytics lpr forensics --runInBand`
  - Passed: 6 suites, 43 tests.
- `pnpm --filter @veyviz/analytics test -- operations-ledger operations-ledger-rule-engine analytics.service analytics-queries --runInBand`
  - Passed: 7 suites, 131 tests.
  - Note: Jest reported one worker forced exit after tests passed.
- `pnpm --filter @veyviz/lpr test -- lpr-authority --runInBand`
  - Passed: 1 suite, 6 tests.
- `pnpm --filter @veyviz/reports test -- reports.service report-template --runInBand`
  - Passed: 4 suites, 33 tests.
- `pnpm --filter @veyviz/forensics test -- forensics-dispatch forensics-health --runInBand`
  - Initially failed because the spec constructed `ForensicsDispatchWorker` with the old 3-argument signature.
  - Fixed the stale spec mock only.
  - Passed after fix: 2 suites, 7 tests.
- `pnpm --filter @veyviz/web exec playwright test tests/e2e/analytics-queue-breaches.spec.ts tests/e2e/operations-ledger-ui.spec.ts tests/e2e/lnpr.spec.ts tests/e2e/forensics.spec.ts --project=chromium --reporter=line`
  - Passed: 27 browser tests.
  - Note: local web server emitted expected local auth Redis unavailable warnings and BFF upstream fetch failures for unstubbed background calls; tested flows still passed.

## Remaining Gaps

- Full live business-chain UAT was not run here:
  - drawing rule -> AI event -> alert -> analytics -> ledger -> report;
  - LPR plate -> policy -> visit decision -> ledger -> report;
  - Forensics job -> external processor callback -> result -> audit.
- Live Forensics AI remains excluded until external processor configuration and callback proof exist.
- Dedicated Operations Ledger service/stream extraction remains a long-term architecture item, not a missing in-phase behavior.
- This validation is source/mock-focused. It does not claim production GO.

## Notes

- No secrets were printed or committed.
- No production data was mutated.
- The only code change made during this validation was the stale Forensics worker spec update so the existing processor contract could be verified.
