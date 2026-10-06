# MR01 / MR07: admission result and remaining observable

Candidate: `f9a4c75787188da33fb32c012a7eed80cc393eea`. Family acceptance remains open. No product source, build, ledger, shared helper, identity/grant/certificate, original business data or provider changed.

## MR01

Actual native registered-authority MAIN and separate COLD both exit 0, three checks each. The retained CurrentUser DPAPI certificate/key matches the native unrevoked certificate, valid through October 3, 2027. The retained tenant has exactly one registered active client, `worker-applying`, with `topology_sync` and `calibration_readiness` purposes and their corresponding runtime permissions. It has zero active clients with `ai_rule_measurements_ingest` / `topology.ai_rule_measurements.ingest`.

Receipts: `MR01-retained-authority-main-20261005.json`, `MR01-retained-authority-cold-20261005.json`. Runner: `MR01-retained-authority-readonly.cjs` (syntax check passed). Each PG connection enforced `default_transaction_read_only=on`; registry row digest, retained DPAPI bytes and source/dist pins remained exact. All pools closed; peak process RSS was recorded in each receipt (MAIN 80 MiB). No business-runtime listener or host infrastructure restart occurred.

First missing access: an already authorized measurement-purpose service-client certificate and its native camera grant, admitted for an owned business namespace. This finding is scoped to the retained registered tenant/database; it does not assert all other databases or external identities lack such access. The existing four O1 native-owner vectors remain narrower evidence because they assign a synthetic principal instead of authenticating an authorized measurement publisher.

The historical `drawing/MR01-authority-native-tail.cjs` would create a new registry client/certificate and IAM role/binding. Its saved automatic approval rejection occurred before process launch. It was not retried, modified, or indirectly executed here.

## MR07

Literal oracle: crash after durable detection before outbox acknowledgement, replay, then reconcile the exact detection/incident across owner, grouped/raw API, browser and native notification intent/effect.

Known current source supports an independently isolated internal replay without issuing a machine identity: `MeasurementV2OutboxService.drainOnce` claims a pending row, uses authenticated Alerts TCP, accepts only exact owner acknowledgement identity, and reclaims an expired sending lease after 30 seconds. `AppService.replayRuleEpisodeDetection` verifies the durable canonical payload/incident, re-enqueues workflow events and replays opening notifications. These are source facts, not a crash test or acceptance result.

Retained `owners/alerts-rule-episode-real-mongo.json` proves an owner commit plus lost response and duplicate incident receipt. It lacks the same Analytics unacknowledged outbox/recreated sender and actual UI. Retained N01 supplies a native notification/outbox/provider/UI chain for a different alert, but `N01-SAME-ALERT.md` and its runner explicitly use a synthetic human session. It cannot be substituted as the actual user observation of the crashed/replayed MR07 detection.

First missing executable connection: a candidate-bound, same-ID crash/reclaim/read packet with an admitted genuine browser viewer outside A02/W06 human-flow allowances. A disjoint internal replay alone could add partial evidence; it cannot close the full matrix oracle. No unrelated notification receipt, synthetic `req.user`, mocked peer certificate, seventh W06 flow or A02 allowance was used. No MR07 runtime, clone, replay or provider call was started during this scoped pass.

Continue with the existing native outbox and notification helpers only once the same detection can reach an admitted viewer. Root owns acceptance qualification and ledger changes.
