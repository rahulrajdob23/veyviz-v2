# MR01/MR03 two-rule connected owner runner and MR04 threshold boundaries

The original four-case runner passed in the parent's immutable receipt `two-rule-frame-alerts-2026-10-02T12-32-22.140Z-0af2b4da-648a-4900-a556-af0c0e47d016.json`. That exact runner is preserved as `two-rule-frame-alerts-before-boundaries.cjs`, SHA-256 `f5aafed8307ea86d3ed18976043dea8d20e7a299e2f328d5513f663cd2d97660`. The added boundary cases are prepared only; no further runtime acceptance is claimed. Parent owns serial execution.

From `E:/vw/veyviz-mobile-app-v2`:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/drawing/two-rule-frame-alerts-real-owner.cjs
```

Requires existing replica-set Mongo at `mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal`, installed root dependencies and fresh host outputs for Gateway, Analytics, Alerts, Topology and shared. No PostgreSQL, Redis, Docker, credentials, external worker, browser, deployment or external notification is required. TCP/HTTP endpoints bind only ephemeral loopback ports. The runner does not start database engines or drop retained databases.

The nine isolated UUID Mongo databases are `workflow_two_rules_<32hex>` (51 characters), each with its own tenant, camera and service-client fixture. Actual `AlertTypesService.create` creates one synthetic threshold Alert Type for both rules. Initial camera/site documents are synthetic input records. The compiled `projectionFixture()` supplies distinct queue-depth and occupancy bindings on one geometry; native `MeasurementConfigProjectionService.project/read` validates/persists the projection and supplies the frame's exact rule targets, revision/hash and observation metadata. This proves execution of a validated projection; the Drawing publication/compilation journey has separate receipts.

| Sequence | Queue depth / occupancy | Independent cold openings |
|---|---|---|
| Neither | 0 / 0 | 0 |
| Queue only | 12 / 0 | 1 queue rule |
| Crowd only | 0 / 20 | 1 crowd rule |
| Both | 12 / 20 | 2 separate rule/episode/incident identities |

Those original four sequences retain their `gte` configured predicates and all existing replay, strict-publisher and targeted-clear controls. The five new independent projections explicitly configure supported `gt` predicates before native owner publication, matching the matrix's queue >10 / crowd >15 table. The native evaluator supports `gte` and `gt` separately; equality under the old `gte` configuration would correctly open both and is not relabeled as a failure. Each receipt records its actual comparison and thresholds.

| Additional strict `gt` sequence | Queue depth / occupancy | Independent cold openings |
|---|---|---|
| Both below | 9 / 14 | 0 |
| Both equal | 10 / 15 | 0 |
| Queue just above | 11 / 15 | 1 queue rule |
| Crowd just above | 10 / 16 | 1 crowd rule |
| Both just above | 11 / 16 | 2 separate rule/episode/incident identities |

The two bindings are independent supported measurement kinds, with thresholds 10 and 15 respectively. No contradictory duplicate observation is used to manufacture crowd-only. Sensor values are synthetic and do not prove physical inference accuracy. Both rules use the same geometry, camera, Alert Type and source timestamp. The added cases cover comparison boundaries only; schedule timezone, cooldown/reset, process-crash and full MR04 acceptance remain separate gates.

Actual `AiRuleMeasurementsController` HTTP schema/guard and `AiRuleMeasurementsService` route into the actual Analytics TCP controller. Ingress transaction readback proves authenticated fixture publisher, inbox/current/history rows, episodes and pending durable open intents before Alerts receives anything. The default `MeasurementV2OutboxService.drainOnce()` transports each persisted intent via internal-token-authenticated TCP to the actual Alerts domain and AppService. An independent Mongo connection verifies the accepted ACK against native source Alert, incident, daily totals, journal and change rows, plus correct type/severity and distinct identities. Product success responses are never substituted.

Each exact HTTP replay must return duplicate with identical cold detection/intent/episode/incident facts and no further delivery/leaf effect. The both case additionally refuses a publisher override through the native strict HTTP schema before any inbox write. A fresh queue-only targeted false frame then closes the queue episode through the actual durable close command. Crowd remains active with the same incident, episode and detection facts. Explicit queue-only targeting avoids implicit sibling observation. Closure is lifecycle-only: it creates no detection journal/change row or notification. Legacy quiet-time grouping is outside this oracle.

Synthetic principal middleware and permissions/camera grants are controlled boundaries; the `service-client-mtls` principal label does not prove certificate authentication or Device Identity. Native Topology TCP camera/site lookups remain real. Storage is disabled, and notification/workflow downstream leaves are capped by exact expected call counts in local arrays. Provider delivery and durable notification workflow persistence remain unproved here.

Preflight checks 28 frozen source SHA-256 pins (including the actual comparison evaluator) and requires selected compiled files to be at least as new as source. It records source/dist/harness hashes and refuses any source/dist change during execution. Missing/stale output causes a preflight failure; parent should rebuild the named owner rather than bypass the guard. Unique timestamp/UUID receipts and stage files retain failures and fixtures; no fixed latest receipt is overwritten. Per-stage deadlines, 55-second sequence budgets and a 360-second process watchdog bound execution.

Preparation verification: `node --check` passed; source/dist freshness inspection found zero stale files. No owner, test, build, browser or server was launched during preparation. Runtime findings should determine MR01/MR03 progression; this artifact alone is not a family pass.
