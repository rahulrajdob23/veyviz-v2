# LPR secondary effects: bounded actual-owner checks

Parent runs these serially from `E:/vw/veyviz-mobile-app-v2`. Preparation agent launched no tests, builds, services or browsers. All fixture databases use UUID names on the existing owned Mongo replica set at port51469. Fixtures and uniquely named success/failure receipts are retained. Latest JSON pointers are conveniences; preserve each original baseline receipt before rerunning a repaired source build.

The original matrix LP05 requires successful durable decisions while secondary effects are unavailable, no disabled Ledger activity, and recoverable truthful secondary outcomes. LP06 requires claim-crash/replay/concurrent-actor and visit-disappearance/closure behavior. These checks do not establish entire LP05/LP06 acceptance, external delivery, physical worker abort/restart, physical gate control or manager verification.

## Serial commands

Compiled Shared, LPR, Alerts, Topology and Analytics are required. Parent controls builds and runtime scheduling.

```powershell
# Source repair verification. Shared must build before checking runtime taxonomy.
rtk proxy node node_modules/typescript/bin/tsc -p libs/shared/tsconfig.build.json
rtk proxy node --test libs/shared/src/domain/alert-type.test.mjs
# cwd services/lpr
rtk proxy node ../../node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/domains/lpr-authority.service.spec.ts
# cwd repository
rtk proxy node node_modules/typescript/bin/tsc -p services/lpr/tsconfig.build.json

# Independently bounded decisive checks; archive original latest baseline JSON first.
rtk proxy node artifacts/workflow-recovery-20261001/execution/lpr-effects/escalation-real-mongo.cjs
rtk proxy node artifacts/workflow-recovery-20261001/execution/lpr-effects/analytics-lease-real-mongo.cjs

# New after-repair lost-ACK check and remaining recovery/conflict cases.
rtk proxy node artifacts/workflow-recovery-20261001/execution/lpr-effects/escalation-lost-ack-real-mongo.cjs
rtk proxy node artifacts/workflow-recovery-20261001/execution/lpr-effects/recovery-conflicts-real-mongo.cjs
```

Each runner closes only its own loopback apps/clients/connections. No database drop, customer purge, staging mutation, real message or deployment. The deletion race invokes supported tenant purge only for a newly created isolated fixture tenant; its deleted fixture documents are counted in the receipt, not confused with retained real records.

## Decisive baseline and after checks

`escalation-real-mongo.cjs` uses unchanged compiled LPR authority/controller escalation, actual Alerts TCP controller/service/AppService, actual Topology camera reads, actual default taxonomy loader, source/daily/incident/journal/change records and actual Alerts workflow outbox. The external notifier leaf throws. Cold independent Mongo reads require one durable source Alert and one `alerts.alert.created.v1` handoff, then cold same-key replay preserves action/source/daily identity. No broadcast ACK is taken as persistence proof. Parent executed the baseline and observed a recorded trusted decision with `notificationIntent:emitted`, actual `alerts.notify` ACKtrue, but source/workflow/daily counts0. Cold retry reused the emitted receipt and never repaired handoff.

`escalation-lost-ack-real-mongo.cjs` is a separately named after-repair variant. It discards only the first actual `alerts.create` response **after** owner persistence. Cold exact retry calls the owner create route again with the same stored intent ID. It requires pending-before-replay, one native action, one source Alert, one daily detection, one workflow row and preserved action identity. It does not fabricate a receiver response or assert actual provider delivery.

`analytics-lease-real-mongo.cjs` creates the summary through actual native decision/controller/outbox calls and uses actual authenticated Analytics TCP controller/service and unique Mongo facts. It separates active exclusive lease, expired same-event reclaim, a genuine old receiver ACK that arrives after reclaim, and a genuine old refusal that arrives after reclaim. Stale writers must modify0 and leave the replacement lease processing; real receiver replay must retain one fact. If a baseline stale failure corrupts the new lease, recovery uses another actual claim and real ACK rather than seeding completion. Parent independently reproduced both stale ACK/failure modifying1 against reclaimed attempt2.

`recovery-conflicts-real-mongo.cjs` additionally checks all six decisions, pending escalation while Alerts is unavailable, failed Analytics dispatch then fresh owner/connection dispatcher convergence, escalation lease exclusivity/reclaim with stale failed-writer fencing, stable-key double-click, two authenticated actors, native Analytics causation per durable actor action, and disappearance after load but before decision write. Alerts outage is a loopback refusal seam that returns no success. Analytics success is delegated to the actual owner. Claim crash is an explicit stop after the owner claim method; clock advancement is labeled, not a claimed physical process crash. Default client factory observations delegate to the real factory and never substitute responses.

## Frozen source repair and scope

The source lease covers only existing `services/lpr/src/domains/lpr-authority.service.ts`/`.spec.ts`, shared `libs/shared/src/domain/alert-type.ts`, and new adjacent native test `alert-type.test.mjs`. Earlier mode-only policy repair was preserved.

The escalation delivery now calls actual `alerts.create` with stable stored intent ID, stored visit camera ID, decision event time and **exact** `lpr_visit_escalated` type/mapping. It requires an exact unsuppressed returned owner ID before claim completion. Zero-match token completion never reports emitted in the local receipt. A new default taxonomy entry keeps visit escalation distinct from `lpr_authority_flagged`; no stronger authority notification or gate claim is introduced. The actual owner still controls configured category/severity and validates camera/taxonomy. Unit checks cover durable ID, empty/wrong/broadcast/suppressed response refusal, pending retry with unchanged intent ID and no matched claim completion. Shared native check validates the precise escalation taxonomy and preserves the distinct authority key.

Shared runtime default-list consumers requiring this change are Alerts known-key/default/category/maintenance maps and Web taxonomy labels/categories/default/settings classification. Rebuild affected LPR, Alerts and Web images once host runtime is recovered. Watchlist reads only `watchlist_match`; Analytics reads only `cameras_offline`, so adding this key changes neither lookup result. Gateway rebuilds belong to the parent's separate repairs.

Source repair hashes at freeze:

| File | SHA256 |
|---|---|
| LPR authority source | `e9eee95c451692d21149114558f5e63d928ed9ea7e4ec9dd4ee34c53e844db74` |
| LPR authority focused spec (typing correction) | `e038a3c47d12bbcedc15b7eb6f2b1abf9cd8fa992bec16f9d91719acb723a79c` |
| Shared alert-type source | `1265781bf61d8eb0b7082211b2d225ece8d951ac1a9b8fa76bc2e74eef1be1f6` |
| Shared native taxonomy check | `28fd406bdad325406c44b0dd7c7c0e77a460d83f7f612eb7b67528215fbeb648` |

Receipts capture explicitly loaded owner source/dist and artifact hashes. `prepared-source-hashes.json` also includes shared source/dist so source versus compiled taxonomy is visible. Prepared hashes are observations, not proof of freshness or execution. The three original runners/helper were frozen during parent's baseline runs and remain unchanged by this preparation.

## Remaining source findings and precise limitations

- **Autonomous escalation recovery:** current pending intent delivery is only called inline or on exact decision replay. Module wiring has Analytics dispatcher but no escalation retry worker. The cold retry proof cannot satisfy restart-without-human-replay; do not claim an autonomous worker exists. Minimal future design should reuse the same pending intent/claim/token/actual-create delivery path rather than introduce an unrelated notification store. Define tenant polling bounds and native module wiring before edits.
- **Distinct actor Analytics causation:** authority idempotency is tenant+visit+principal+caller key, but write-controller generic outbox uses the raw caller key alone within tenant, and summary causation derives that generic event. Two legitimate actors sharing a client key can save distinct native actions yet collapse the downstream summary. The prepared concurrency case asserts two summaries and may expose this independently; write-controller source remains unleased/read-only. Minimal repair would derive decision command/summary causation from the trusted persisted action ID while preserving exact-retry identity, not trust body actor fields.
- **Visit closure:** native commands expose no close/delete visit lifecycle action, and loaded visit status is not part of the decision write predicate. Supported tenant purge proves disappearance only. Do not seed status=closed or claim closure acceptance. A real owner closure API and expected revision/status conflict rule are prerequisites for that variant.
- **Decision and local effect enqueue seam:** controller records native decision before generic/summary append, without one transaction. A local append failure may reject the caller after a durable action. This is distinct from remote Analytics outage and needs its own baseline before any cross-file source repair.
- **Disabled Ledger:** native authority/dispatcher have no Ledger integration or effect records. The runner leaves it unconfigured, observes real client construction and relevant pending rows/actions, and invents no feature flag or Ledger API claim.
- **Real notification durability:** actual source Alert/workflow handoff is proved separately from delivery outbox/provider worker/channel receipts. Controlled notifier success/failure does not establish real delivery, external WhatsApp/email or worker recovery.
- **Receipt semantics:** emitted denotes accepted owner handoff, not provider delivery. Declines keep the durable decision and pending effect; missing data and unsupported behavior remain explicit.

Exact source anchors (line numbers may shift with parent's separate lease edits): LPR authority `recordVisitDecision202`, delivery418, claim440, mark474, escalation506; native write-controller decision171, summary257 and key resolver384; native outbox claim74/publish94/failure107; Analytics dispatcher62/104. Alerts domain create198 versus notify418; AppService create656, persisted new workflow1219 versus ephemeral handleAlert3435–3558, workflow writer3671. Default taxonomy addition shared alert-type285. No product source change outside the explicit lease.
