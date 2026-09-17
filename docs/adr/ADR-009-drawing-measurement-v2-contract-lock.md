# ADR-009 Drawing, Durable Measurement and Rule Contract Lock (pack-14 Phase A)

## Status

Accepted for pack-14 Phase A on 2026-08-19. Contract lock only.

**This ADR ships no runtime behaviour.** Everything it decides is types, constants, default-off
flags and one corrected inventory. Pack-14's plan body states the boundary in its own words at
Phase A: _"No runtime or production activation."_ Nothing here authorizes a deployment, a
migration, or an `img:stream` removal. `NOT_READY` is unchanged.

## Scope

Decided here: domain ownership; the additive schema and index strategy; the Mongo transaction
requirement; Redis consumer groups; V1/V2 coexistence; rollback behaviour. Plus every correction
and owner ruling this phase was handed, each recorded with the file and line it was measured at.

Not decided here: anything Phase B and later build. This document is the fixed point they build
against, not a design for them.

## Owner rulings taken 2026-08-19 — DECIDED, do not re-open

### D15b — drawing is a base tool

The owner's words: _"drawing is not a feature that depends on a purchase or features like
analytics, lpr, watchlist, forensics etc. its an independent tool."_ Recorded in pack-13 as D15b
(commit `31e83123`).

**Consequence, binding on every later phase:**

- Drawing, zones and rules belong to **no module and no tier**. Every customer has them on any
  plan. There is no entitlement gate to write, and **the D15a fence must never withhold a drawing
  key from any tenant — a fence that does is a defect, not a tier.**
- The alert a crossed rule raises is likewise base. BILL-001 gives Alerts to every tier, so a rule
  firing needs no entitlement check either.
- What a customer buys, for the chain to produce anything at all, is the **per-camera AI on that
  camera**. No AI on a camera means no measurements arrive from it, so no rule on it can fire.
  That is a physical consequence of what was purchased, not a gate, and it needs no code.
- The **analytics module** remains what it was: the analytics screens and reports over stored
  measurements. Storing a measurement is base; charting a quarter of them is the module.

### Suspension stops outbound messages — and this is a LIVE DEFECT, not a refinement

Owner ruling: a suspended customer's alert **emails and WhatsApp messages must stop** while
suspended; alerts are **still recorded in-product**; reactivation **must not backfill a flood**.

This makes rider R6 owner-backed rather than inferred. It is recorded here as a **defect with a fix
owed in Phase E**, because measurement says no code anywhere gates the outbound path on tenant
lifecycle today:

- WhatsApp on staging is **live, not dry-run** —
  `deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml:960` `alerts-email-enabled: 'true'`,
  `:963` `alerts-whatsapp-provider: aisensy`, `:964` `alerts-notification-provider-mode: live`,
  `:969` `alerts-aisensy-dry-run: 'false'`. **Any test alert raised on staging sends a real message
  to a real phone.** Every later phase that raises a test alert must know this before it does.
- So a suspended customer keeps receiving WhatsApp messages and email today. Phase E closes it with
  the terminal `suppressed_by_policy` / `tenant_suspended` state R6 names, tested in both
  directions, with the no-backfill rule asserted rather than assumed.

### `count_zone` is a first-class alerting intent

Owner ruling: a counting zone **must** be able to raise an alert when the count crosses a
threshold. It is dead end to end today, and each of the four hops was measured:

| Hop             | State                                                                                              | Measured at                                                      |
| --------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Backend enum    | **accepts** `count_zone`                                                                           | `services/topology/src/models/ai-rule-criteria.model.ts:37`      |
| Drawing toolbox | **offers** it as a polygon tool                                                                    | `apps/web/components/drawing/VideoCanvasOverlay.tsx:150`, `:234` |
| Criteria panel  | **excludes** it — `ADVANCED_CRITERIA_INTENTS` is queue/dwell/restricted/lpr only                   | `apps/web/components/drawing/VideoCanvasOverlay.tsx:619-624`     |
| Evaluator       | **no branch** — `resolveAiRuleAlertType` never mentions `count_zone`, so it can only return `null` | `services/analytics/src/services/analytics.service.ts:1484-1513` |

**Sharpening worth carrying:** the measurement half is not dead. `analytics.service.ts:1335`
already resolves a `count_zone` event's value to `event.occupancy`. So a counting zone is measured
and stored today and simply can never become an incident. That is a smaller repair than "build
count_zone", and it means the V2 contracts in **this** phase carry `count_zone` as a first-class
alerting intent while the evaluator and panel work lands in its own later phase. **Do not design it
out.**

## Decisions

### 1. Domain ownership

Adopted from pack-14 §1 unchanged, because it matches where the data authorities already sit:

- **Topology** owns published geometry, measurement bindings, rule definitions and immutable
  revisions.
- **Redis Publisher Bridge** owns external transport validation and forwarding only.
- **Analytics** owns the durable measurement inbox, current state, history, rollups, rule
  evaluation state and incident episodes.
- **Alerts** owns the Alert Taxonomy, alert persistence, realtime publication and notification
  delivery jobs.
- **Operations Ledger** owns audit-grade configuration and incident records.
- **API Gateway** authenticates, resolves tenant, checks permissions, validates, routes and
  translates errors. Nothing else.

**Zones are not drawings, and conflating them builds the wrong migration.**
`services/analytics/src/models/zone.model.ts:14-37` is an axis-aligned rectangle
(`{x, y, width, height}`, all normalised 0–1) hung off a **`floorId`** — a floor-plan region. It
carries no camera, no calibration version and no intent. Drawing geometry lives somewhere else
entirely: on `camera_calibrations`. A migration that treats `zones` as the V1 of drawings would
migrate floor-plan rectangles into camera-space geometry.

### 2. Additive schema and index strategy

Every V2 collection, field and index is **added**; nothing existing is altered or dropped in this
programme. V1 collections keep their shape and their readers. Migrations are idempotent and
re-runnable. The nine new Analytics collections land in `TENANT_PURGE_OWNED_COLLECTIONS` and the
data-authority inventory **in the same PR that creates them** (R4) — see decision 7 for why that
rule needed its foundation repaired first.

**They enter both registries under their camelCase LOGICAL name, not their snake_case physical
name**, and this is stated here because R4's "same PR" rule otherwise lands on an unstated
translation and the first lane to try it picks one spelling and is wrong. Worked example, taken
from the pair that already exists rather than invented:
`libs/data-authority/src/database-authority.ts:210-218` names the physical collection
`runtime_config_topology_snapshots` in its comment and declares
`'runtimeConfigTopologySnapshots'` in `ownsCollectionsOrTables`, and
`libs/contracts/src/tenancy-commands.ts:1130` restates that same camelCase string. The two are
diffed against each other **by string equality** in `tools/contracts/tenancy-contract-set.test.mjs`,
so a lane that enters one spelling on one side goes red rather than half-registering a collection.

So `MEASUREMENT_V2_ANALYTICS_COLLECTIONS` in `libs/shared/src/domain/measurement-v2.ts` — which
holds the **physical** names, because it is the checklist of what Phase C creates in Mongo —
translates on the way in: `measurement_inbox` (physical) is declared as `'measurementInbox'`
(logical) in both registries, and likewise for the other eight.

Measured exception, recorded so nobody reads the convention as absolute: `tenancy` declares
`tenant_operations`, `tenant_create_requests` and `ai_integrations` in snake_case. It is the only
one of the fifteen owners that does. Follow the fourteen, not the one.

### 3. Mongo transactions are required — and R9's stated rationale is wrong twice

The requirement stands: Analytics commits inbox, state, rollups, episode changes and the business
outbox in one Mongo transaction, and acknowledges Redis only after it succeeds. **The gate R9 asks
for — `rs.status()` plus one real multi-document transaction on staging, recorded before Phase C
merges — also stands.**

Two of R9's supporting claims are false, and both are recorded because acting on them wastes a
lane:

- **R9 implies staging transactions are unproven. They are already mandatory and already running.**
  `services/topology/src/services/topology-sync-outbox.service.ts:37-63` runs
  `session.withTransaction` for every topology sync write and translates a standalone-Mongo failure
  into a 503. Its only escape hatch is
  `TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK` (`:213`), and
  `git grep -l "TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK" -- deploy` returns **nothing**. So
  every zone, site and camera write on staging already opens a transaction, and staging Mongo has
  been serving them.
- **R9's named "prime suspect" cannot be the cause of anything.** It attributes the historical IAM
  permission-save 500 to transactions. `services/iam/src/domain/iam.service.ts:1497`
  `withMongoTransaction` has **zero callers repo-wide** — the only match for the identifier is its
  own declaration. It never opened a transaction, so it never caused that 500. The IAM 500's real
  cause is still unattributed; this ADR closes the wrong lead rather than leaving it to be chased.

The gate's value therefore changes from "find out whether transactions work" to "record the
measurement, and find out whether the SIZE of the Phase C transaction is servable by a single-pod
`rs0`" — which is a genuinely open question the topology writes do not answer.

### 4. Redis consumer groups — this is a BUILD on the Analytics side, not an extend

The bridge half already exists and must not be rebuilt (see the R3 absorption map in pack-14).
**Analytics has no durable ingest at all**, and the plan body understates this in two places:

- **Pack-14 :693 is misleading.** It says `analytics:stream` "becomes an actual typed V2 stream
  rather than an optional perimeter alias". Analytics in fact consumes **four** stream keys —
  `analytics:perimeter`, `analytics:footfall`, `analytics:lnpr`, plus the optional
  `ANALYTICS_STREAM_KEY` — at `services/analytics/src/services/analytics.service.ts:305-323`, and
  the deploy side agrees (`deploy/k8s/base/analytics/analytics-service/configmap.yaml:68-71`). A
  one-stream V2 design must **absorb three real ones**, not rename one alias.
- **There is no durable ingest to extend.** `analytics.service.ts:477` is `let lastId = '$'` and
  `:481` is a plain `xread` — no consumer group, no persisted cursor. Accumulated events sit in
  in-memory buffers flushed every 500 ms (`:295` `FLUSH_INTERVAL_MS = 500`, `:418-420`). **An OOM
  loses the buffer AND resets the read position to `$`, so the lost window can never be re-read.**
  Both halves of pack-08's G2 — replay-on-restart and loss-on-crash — were fixed at the bridge and
  remain, unfixed and simultaneous, one hop later.

### 5. V1/V2 coexistence

V1 stays working for the whole programme, gated only by the flags in decision 6.

- `POST /ingest-api/api/topology/ai-rule-measurements` and the `ai-rule-criteria` GET/GET/POST
  routes are preserved, byte for byte, and this phase asserts the gateway route table is unchanged.
- V2 adds routes; it replaces none.
- `LEGACY_MEASUREMENT_ADAPTERS_ENABLED` keeps the V1 adapters alive independently of the V2
  switches, so a V2 rollback never requires a V1 redeploy.

**One route the plan assumes exists does not: there is no deactivate or delete for
`ai_rule_criteria`.** `services/api-gateway/src/api/topology/ai-rule-criteria.controller.ts` serves
`@Get(':registryId/ai-rule-criteria')` at `:24`, `@Get(':registryId/ai-rule-criteria/active/:calibrationVersion')`
at `:42` and `@Post(':registryId/ai-rule-criteria')` at `:57` — and nothing else. **A rule can be
created and superseded, never switched off.** The plan's `.../deactivate` routes are therefore NEW
BUILD in Phase B, not a proxy over something existing.

### 6. Feature flags — four, all default-off

| Flag                                  | Values                        | Default   |
| ------------------------------------- | ----------------------------- | --------- |
| `MEASUREMENT_V2_INGEST_ENABLED`       | boolean                       | **off**   |
| `MEASUREMENT_V2_RULE_ENGINE_MODE`     | `off` \| `shadow` \| `active` | **`off`** |
| `MEASUREMENT_V2_TENANT_ALLOWLIST`     | comma-separated tenants       | **empty** |
| `LEGACY_MEASUREMENT_ADAPTERS_ENABLED` | boolean                       | **on**    |

Read through one reader in `libs/shared` so no consumer can invent its own default. The reader
takes its environment as an argument rather than touching `process.env` at module load, because
that barrel is bundled into `apps/web`.

`LEGACY_MEASUREMENT_ADAPTERS_ENABLED` defaults **on** and that is deliberate: it is the only flag
whose off state removes working behaviour, so its safe default is the opposite of the others'. An
unset environment is the current product, exactly.

An empty `MEASUREMENT_V2_TENANT_ALLOWLIST` admits **no** tenant. Empty means none, never all — the
opposite reading is how an allowlist becomes a no-op the day someone forgets to set it.

### 7. R4's foundation was already wrong, and this phase repairs it

R4 requires new Analytics collections to land in `TENANT_PURGE_OWNED_COLLECTIONS` and the
data-authority inventory together. That rule is only worth anything if the inventory is currently
true. It is not:

- `libs/data-authority/src/database-authority.ts:91` declares analytics owns exactly three:
  `perimeters`, `perimeterEvents`, `analyticsRollups`. `libs/contracts/src/tenancy-commands.ts:1080`
  declares the same three for `analytics.tenant.purge`.
- **`analyticsRollups` has no model and no collection anywhere in the service.**
  `services/analytics/src/modules/shared-domain-imports.ts:22-36` registers thirteen models and
  `analyticsRollups` is not among them. The purge handler returns a hard-coded
  `analyticsRollups: 0` (`services/analytics/src/services/analytics-queries.service.ts:2841`) for
  the sole purpose of satisfying `readPurgeResult`'s shape check, and says so in its own comment at
  `:2807-2812`.

**This phase deletes the phantom** from the declaration, the purge contract and the handler
together, so all three agree on something true. `tools/contracts/tenancy-contract-set.test.mjs:339`
requires the purge list to be exactly the owner's declared set, so the three move as one or the
gate goes red — and that red would be correct.

**What this phase deliberately does NOT do, with the reason.** Analytics registers thirteen models
against two declared collections. Closing that gap is not a declaration edit: adding a name to
`ownsCollectionsOrTables` obliges the purge handler to really delete it, which is runtime behaviour
this phase is barred from. Worse, four of the undeclared models (`lnpr_events`,
`lpr_visit_sessions`, `lpr_vehicle_policies`, `lpr_purpose_catalog`) are already declared owned by
`lpr.tenant.purge` against the LPR service's own database, so declaring them here would make two
services authorities for the same logical collections — **the one-owner-per-collection invariant,
which the round-1 review found DOCUMENTED AND UNGUARDED.** An earlier draft of this paragraph
credited `tools/deploy/validate-mongodb-authority.test.mjs` with holding it. It does not, and
nothing else did either: that file asserts `ok`, a project name, an authority count and two phases;
`validate-mongodb-authority.mjs` never reads `ownsCollectionsOrTables`; and its subject
`vevyiz-tenants` is not a deploy target. The check now exists, in the file that already parses every
owner's list — `tools/contracts/tenancy-contract-set.test.mjs` goes red if one collection name is
declared under two service ids. The trunk records this at
`analytics-queries.service.ts:2814-2831`, including its live consequence: **a completed purge
answers `ok` for every owner while a deleted customer's number-plate text stays in
`veyviz_analytics`.** That is personal data under this repo's standing constraint. It needs a
data-authority decision, it is named here so it is not lost, and it is not smuggled into a
contracts-only phase.

### 8. Rollback

- Flags are the rollback. Set `MEASUREMENT_V2_RULE_ENGINE_MODE=off` for the cell, or remove a
  tenant from `MEASUREMENT_V2_TENANT_ALLOWLIST`, and the V2 engine stops deciding anything.
- V2 records are **retained** after a rollback, never deleted — they are the evidence for why the
  rollback happened.
- Because every V2 change is additive, a rollback is a flag flip plus, at worst, a chart revision.
  No V2 migration is ever reversed by a down-migration.
- Re-enabling V1 needs no redeploy: `LEGACY_MEASUREMENT_ADAPTERS_ENABLED` was never turned off.

## Further measured corrections carried into this ADR

Each of these contradicts something the plan body or an appendix asserts. A lane that believes the
document instead of the code builds the wrong thing, so each is recorded with where it was read.

| #   | The plan says                                                                | Measured truth                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | File:line                                                                                                                                                       |
| --- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Appendix #1: a queue-first **`else if`** silences a simultaneous crowd alert | **There is no `else if`.** `resolveAiRuleAlertType` is a sequence of independent early returns; queue-depth returns at `:1489` so the crowd branch at `:1496` is simply unreachable whenever queue also breaches. **The defect is real; the mechanism named is not** — a lane grepping for `else if` finds nothing and may conclude the defect was already fixed                                                                                                                                                                 | `services/analytics/src/services/analytics.service.ts:1480-1515`                                                                                                |
| 2   | Delivery truth is accepted / rejected / retrying                             | **A crashed delivery worker permanently silences a recipient.** A lease-expired job is marked `retry_dead` / `indeterminate` and then **excluded from re-claim by query** (`providerAcceptanceState: { $ne: 'indeterminate' }`), because no alerts adapter declares `supportsProviderIdempotency` — the only occurrence of `supportsProviderIdempotency: true` in the whole service is in a spec. The delivery-truth list needs **Indeterminate = a human must press resend**                                                    | `services/alerts/src/services/delivery-outbox.service.ts:106`, `:202`, `:729`; spec-only at `delivery-outbox.service.spec.ts:467`                               |
| 3   | Episode behaviour is a tightening of existing dedupe                         | **Alert dedupe hashes the timestamp.** `buildDedupeKey` canonicalises `{cameraId, ts, type, payload}` and SHA-256s it, so two byte-identical events one second apart are two different keys and two alerts. Episode behaviour is a **real behaviour change**, not a tightening, and must be planned and reviewed as one                                                                                                                                                                                                          | `services/alerts/src/app.service.ts:2557-2577`                                                                                                                  |
| 4   | (unstated)                                                                   | **Dead code.** `services/analytics/src/services/operations-ledger-rule-engine.ts` is byte-identical to the operations-ledger service's own copy and is imported by nothing except its own spec. Delete it in whichever phase next touches that directory; do not extend it                                                                                                                                                                                                                                                       | `git diff` against `services/operations-ledger/src/domain/operations-ledger-rule-engine.ts`, and `git grep operations-ledger-rule-engine -- services/analytics` |
| 5   | Appendix #7: the criteria readback defect "is real"                          | **PLAUSIBLE BUT UNPROVEN, and it is recorded as `investigated-and-unanswered` rather than asserted.** `apps/web`'s jest cannot import a `.tsx` at all (`jsx: preserve`, `testMatch: **/*.spec.ts`, no jsdom — a standing residue in `context/CURRENT_TASK.md`), so the claim that a 4,177-line component silently substitutes component defaults over a saved rule **cannot be proven or disproven from here**. Phase B must prove it in Playwright before claiming a fix, and must not cite this ADR as evidence that it exists | `apps/web/components/drawing/VideoCanvasOverlay.tsx`                                                                                                            |

## Baseline recorded at branch point (R-A2: record failures, weaken nothing)

Branched from `integration/mtp` at `31e83123`. Nothing below was fixed, adopted or hidden.

- `contracts:check` — **green**, 328 commands, catalog current.
- `tools/deploy/audit-helm-runtime-bundle-parity.mjs --enforce` — **green**, `exactMatch: true` and
  `byteDelta: 0` for both the default and cost-cell profiles.
- **Pre-existing trunk red, and its mechanism.** Running
  `helm-staging-availability.test.mjs` + `terraform-artifact-registry-cleanup.test.mjs` +
  `terraform-out-of-band-record.test.mjs` reports `tests 48 / pass 36 / **fail 0** / todo 12` and
  **exits 0** — while twelve subtests carry real assertion failures. The mechanism is node:test's
  `todo` classification: a failing subtest declared `todo` is counted as `todo`, never as `fail`,
  and does not affect the exit code. Of the twelve, **ten genuinely assert-fail** (four HPA-at-
  container-limit cases in `helm-staging-availability`, six heredoc-parsing holes across the two
  terraform gates) and two currently pass while still annotated. Each carries a written reason —
  `# unfixed: raising the limit is a production change, owner decision` and
  `# reverted 2026-08-14: closing this made the T4-7 gate looser` — so this is a **deliberate trunk
  convention, not rot**. It is recorded here because `deploy:config:test` printing `fail 0` over a
  genuinely red gate is exactly the shape that gets mistaken for green, and pack-14 must not adopt
  it for its own gates. **R7's rule applies instead: an unrun gate reports UNRUN — never green,
  never skipped-as-pass.**

## What Phase A does NOT prove

Stated plainly, because a contracts lock reads like progress and proves almost nothing about the
product:

- **No measurement has ever travelled a V2 path.** No normalizer, no inbox, no consumer group, no
  transaction. The schemas compile; nothing has parsed a real frame.
- **No defect listed in this ADR is fixed.** `count_zone` still cannot raise an alert. Crowd is
  still unreachable behind queue. Analytics still reads from `$` and still loses its buffer on OOM.
  A suspended customer still receives real WhatsApp messages. Each is measured, written down and
  scheduled — none is repaired.
- **The four flags gate nothing yet**, because there is no V2 code path for them to gate. They are
  a lock on the names and the defaults, so that Phase C cannot quietly choose different ones.
- **Nothing is deployed and nothing changes on the cell.** Public routes are asserted unchanged.
  The only runtime-adjacent edit in the whole phase is the removal of a purge key that was always
  the literal `0`.

## What Phase B does NOT close either

- **FOUR collections, not three.** `drawing_geometry_revisions`, `measurement_binding_revisions`,
  `drawing_rule_revisions` **and `measurement_config_projection_outbox`** — the model header and
  both purge declarations have always said four; a delivery report and one commit subject said
  three. Corrected here rather than left to be re-derived, because the outbox is precisely the
  collection an incomplete purge would leave behind.
- **THE ELEVEN GATEWAY ROUTES HAVE NO PURPOSE-BUILT `/web-api/topology/...` PROXY — but they ARE
  reachable from a browser, and the first version of this line said the opposite.** What holds:
  `apps/web/app/web-api/topology/` holds `cameras/` and nothing else, and `apps/web` contains no
  reference to `drawing-rules`, `measurement-bindings` or `drawing-geometry` anywhere — **no screen
  calls them.** What that does NOT establish, and what round 4 measured:
  `apps/web/app/web-api/[...path]/route.ts` is an **allow-by-default catch-all**.
  `resolveUpstreamBase` sends `path[0] === 'topology'` to `TOPOLOGY_API_BASE`, and `forward` builds
  `${upstreamBase}/api/${path.join('/')}` for **any** authenticated path. There is no route
  allowlist, and the only 404 is an empty path. So
  `GET /web-api/topology/cameras/:registryId/measurement-config-projection` really does arrive at
  the controller this phase added, under `@Roles('admin','viewer')` plus
  `topology.ai_rule_criteria.read`. **This strengthens rather than weakens the decision to take the
  write off the projection read: a viewer can reach that route, so a read that wrote a durable row
  was a viewer-triggered write.** The recorded REASON is corrected here, not the conclusion —
  the next lane reads this document and would otherwise inherit a false premise. Changing the BFF is
  a separate concern and deliberately not this lane's. §2.1 asks for "equivalent
  `/web-api/topology/...` proxies", and
  Phase B's own exit criteria are about what an operator sees on a screen — selecting a rule
  hydrating every control, switching camera with unsaved changes, "Create Alert Type" opening
  `/en/settings`. **Phase B is therefore server-complete and product-incomplete: it is not closed
  until the UI lane lands.** The twelfth route, `drawing-rule.alert-type-references`, is
  deliberately internal and gets no proxy.
- **No transaction here has run against a replica set.** The topology suite's `withTransaction` is
  a fake that snapshots and restores an in-memory store. It models a re-run callback and a
  competing commit, so it proves the SERVICE re-checks; it proves nothing about Mongo. Rider R9's
  `rs.status()` plus one real multi-document transaction on staging is still owed, and it is owed
  before Phase C merges.
- **The projection is written and nothing reads it.** Analytics has no consumer for
  `measurement_config_projection_outbox`; Phase C builds that. Until then the durable rows
  accumulate and the only reader is the live `measurement-config-projection.read` route.

### Seeding a tenant admitted after its rules were drawn is TOPOLOGY'S, and this is what runs

Recorded because two lanes were each about to leave it to the other, and then because the first
answer was a function nobody called. Activation and deactivation write the outbox, so a tenant
admitted before anyone drew is covered. A tenant admitted **afterwards** has revisions and no row,
and nothing sweeps them — its first handover would wait for its next edit, which may be never.

**The mechanism, by name and file:** `DrawingRevisionsService.onApplicationBootstrap`, in
`services/topology/src/services/drawing-revisions.service.ts`. Nest calls it; nothing has to
remember to. It reads the admitted tenants out of `MEASUREMENT_V2_TENANT_ALLOWLIST`, collects every
`(camera, calibration version)` that tenant has an active binding or rule on, and calls
`seedProjectionIfMissing` for each — through the same `projectConfiguration` writer as every other
row, so the sequence and shape cannot drift from the ones activation writes. Per camera, so one
missing camera row cannot cost the rest of the tenant its handover.

**The previous answer seeded on the projection READ, and nothing in the product calls that read.**
No screen calls it and Phase C drains the outbox on a timer. (It is nonetheless reachable from a
browser through the BFF catch-all — see the correction above — which is exactly why the write had to
come off it: a VIEWER could otherwise trigger a durable write.) A seeder the product never calls is
the same hole with a function in front of it — and "Phase C must not build a seeder", which is what
this section used to say, is a prohibition on the other lane rather than a mechanism. **That sentence is withdrawn. Phase C needs
no seeder because topology already seeds at boot, not because it was told not to.**

**Boot is the right trigger and the reason is measurable.** Admission is
`MEASUREMENT_V2_TENANT_ALLOWLIST`, which reaches the process as `envFrom` a ConfigMap. Kubernetes
snapshots that at container start, so `process.env` cannot change without a restart — "a tenant
becomes admitted" and "this process starts with that tenant listed" are the same moment, and a
poller would re-ask a question whose answer only changes at boot. Changing the value changes the
ConfigMap checksum the topology Deployment carries, which is what rolls the pod.

**That flag did not reach topology at all until 2026-08-20, and the effect was total.** Both
admission keys shipped on `analytics-service-config` only; `topology-service-config` carried
neither, and the topology container takes its whole environment from that one `envFrom`. So
`isMeasurementV2EnabledForTenant` answered false for every tenant on every cell and **no projection
row had ever been writable by anything** — the switch that turns the handover on sat on a ConfigMap
that cannot reach the service it gates. Both keys are now in the kustomize source and in both
rendered bundles, and `helm-runtime-chart.test.mjs` asserts them per ConfigMap rather than on
analytics alone. Only the admission pair: topology reads neither the rule-engine mode nor the
legacy-adapter switch, and a switch a service ignores is a decoy for whoever throws it next.

**THE HOOK STARTS THE SWEEP AND RETURNS. It does not await it, and that is a hard constraint rather
than a preference.** Measured in the installed framework in round 4:
`@nestjs/microservices/nest-microservice.js` runs `listen()` -> `registerModules()` ->
`await callInitHook()` -> `await callBootstrapHook()` -> **and only then** `this.server.listen(...)`.
Anything `onApplicationBootstrap` awaits therefore holds topology's TCP port **closed**. The rendered
probe is `tcpSocket: http`, `initialDelaySeconds: 15`, `periodSeconds: 20`, no `failureThreshold` so
the default 3 applies: **kubelet kills the pod about 75 seconds after start if the port is still
shut.** The scan is unbounded by tenant size, and a slow Mongo costs `bufferTimeoutMS` (10s by
default) per failed scan — eight admitted tenants is 80 seconds on its own. An awaited sweep would
therefore CrashLoopBackOff the **entire topology service** — cameras, sites, calibrations, occupancy,
MQTT ACL rendering — over a measurement handover none of them depend on. Before this sweep existed,
topology started and served with Mongo down; `void`-ing the sweep keeps that true. Nothing waits on
completion: Phase C's drainer re-ticks every 5s forever, and each camera is its own transaction.

**A failed sweep is no longer silent.** It retries a failed scan once — free, because the failure
already cost a 10-second buffer window, so the retry is a fresh one rather than the same instant —
and it always logs one summary line naming how many admitted tenants it swept and how many targets
it considered. "Ran and found nothing" and "never ran at all" used to be the same pod log.

Three limits, stated rather than discovered later. A camera with nothing active is not seeded,
because the sweep produces no target for it at all — the guard that used to sit inside the seeder
was unreachable and is deleted (round 4), since every target derives from an active binding or rule
that `collectActiveSet` reads back under the same filter. Two replicas booting together can both
find no row and both write, leaving two equivalent rows at different sequence numbers — harmless,
because a reader takes the newest, and not worth a lock on a once-per-boot path. And if Mongo is
unreachable for longer than both attempts allow, the sweep logs and the seed waits for the next
restart; each camera is its own transaction, so nothing is left half-written.

**Operational consequence of the flag being a rendered LITERAL rather than a Helm value:** admitting
a tenant is a **source edit plus a bundle regeneration plus a full deploy**, not an operator toggle.
`MEASUREMENT_V2_TENANT_ALLOWLIST` is written into the kustomize base and both rendered bundles as a
literal, so there is no `--set` for it and no console switch. That is consistent with the boot
trigger — the value only changes when the pod restarts anyway — but it must not be described to an
operator as something they can turn on.

### `projectionSeq` on a READ is the durable handover's, never a new one

`measurement-config-projection.read` used to answer the counter's value on its first call — when it
still seeded — and a hardcoded `1` on every later one. Measured on one route, one camera, one
version, two calls apart: `2` then `1`. A consumer that keeps the newest sequence per
`(tenant, camera, calibration version)` and refuses anything older, which is what Phase C's
`applyProjection` does, then took `1` and refused every camera that had ever had a real handover.

The read now reports the newest stored `projectionSeq` for that exact key, served by the existing
`{tenantId, registryId, calibrationVersion, projectionSeq: -1}` index, and falls back to `1` only
when there is genuinely no durable row yet — the contract's floor, which a consumer applies first.
Dropping the field instead was considered and rejected: the schema requires a positive integer, so
removing it would be a wire change.

**The read also no longer writes anything.** It is `@Roles('admin','viewer')` and §2.1 gives a
viewer read-only controls; the boot sweep removes the only reason a read ever wrote a durable row.

### The projection caps are enforced at the ACTIVATION DOOR, not only by the parse

`MEASUREMENT_V2_LIMITS.maxProjectionSetSize` caps each of the projection's three arrays. While a
tenant is admitted that enforces itself badly — the parse throws inside the activation transaction,
which rolls back, so the save is refused with an unreadable "invalid measurement configuration
projection". While a tenant is NOT admitted `projectConfiguration` returns before it parses
anything, so a camera could accumulate past the cap unnoticed; admit that tenant afterwards and
every edit fails, **deactivation included**, because switching one off still rebuilds a set that is
over the cap. The camera could not be brought back under it in either direction.

`assertProjectionHasRoom` therefore refuses at the activation door, inside the transaction and
deliberately NOT flag-gated: the accumulation is what has to be impossible, not the projection of
it. It is conservative by at most one on `geometries`. A camera whose stored set is already over
the cap stays unprojectable — no such camera exists, since all four flags ship off in every profile
and no cell has ever admitted a tenant, and the real repair is a paging contract for the projection,
which belongs to the phase that gives it one.

## Carried out of round 4 and NOT fixed here

Four records. All were measured while closing this phase, all are outside this lane's blast
radius, and all are written down here because this is the document the next lane reads.

### Deploy note: Phase B must not admit a tenant before Phase C ships, or Phase C's own index drop becomes cosmetic

Phase B (this branch) declares `index: true` directly on `projectionSeq`
(`services/topology/src/models/drawing-revisions.model.ts:197-198`), on top of the two compound
indexes already covering it (`{tenantId, projectionSeq}` unique, `{tenantId, registryId,
projectionSeq: -1}`). Phase C removes that standalone declaration as redundant, because at the point
Phase C is written the outbox collection **has never held data in any deployed cell** — flagged by
the Phase C verifier while sweeping its own branch, and carried here because it constrains this
branch's deploy order too.

**Mongoose's `autoIndex` only ever ADDS indexes it finds in the schema; it never drops one that a
later schema no longer declares.** So the ordering matters: if Phase B ships and admits even one
tenant to `MEASUREMENT_V2_TENANT_ALLOWLIST` before Phase C deploys, the first write triggers
`autoIndex` and the standalone `projectionSeq` index gets built for real. When Phase C later removes
the declaration, the physical index does not go away — Mongo does not drop an index just because the
schema stopped naming it — and Phase C's ADR claim of an index-count saving becomes cosmetic on that
cell from that point on, correct only in the source and wrong on the wire. **Deploy order: Phase C
before Phase B admits any tenant, or the saving Phase C claims is provably false the day it ships.**

### Deploy note: the purge contract widened by four collections — safe in one rollout order, not the other

`TENANT_PURGE_OWNED_COLLECTIONS['topology.tenant.purge']` (`libs/contracts/src/tenancy-commands.ts`)
and topology's own `PURGED_COLLECTIONS` (`services/topology/src/services/tenant-purge.service.ts`)
both grow from seven names to eleven in this same change. `readPurgeResult`
(`services/tenancy/src/purge/tenant-purge.ts`) passes a reply carrying MORE keys than its declared
list and refuses one missing ANY key on it — verified by reading the function, not assumed. During
the deploy window where the tenancy pod and the topology pod are not yet on the same image: if
**topology rolls to this image first**, its reply already carries all eleven keys while tenancy is
still checking the old seven-name list — the four new keys are extras `readPurgeResult` ignores, so
this order is harmless throughout. If **tenancy rolls first**, it already expects eleven names while
an old topology pod's reply only carries seven — `readPurgeResult` returns `undefined` and that purge
step is refused. Neither order loses anything: a refused step parks with a fault code rather than
reporting a false success, and a re-drive once both pods have rolled succeeds.

### The ConfigMap drift that produced F0 is a CLASS, and there are four more instances

F0 — topology reading two admission keys that shipped only on `analytics-service-config` — is not a
one-off. **Nothing in this repository checks that a key a service's source reads is present on that
service's OWN rendered ConfigMap.** A sweep of all 33 rendered ConfigMaps against every service's
`process.env` reads found four more of the same shape:

| service       | key it reads                                    | where the key actually renders           | consequence                                                                                               |
| ------------- | ----------------------------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `analytics`   | `CAMERA_ONLINE_THRESHOLD_MS`                    | `topology-service-config` only (`60000`) | analytics silently uses its coded `15000`, so **two services answer "is this camera online" differently** |
| `recordings`  | `GCS_ALERTS_BUCKET`                             | alerts + gateway configs                 | the recording-media bucket allowlist never contains the alerts bucket; fails closed, three call paths     |
| `iam`         | `IAM_KEYCLOAK_RETRIES`                          | `api-gateway-core-config` (`'2'`)        | iam retries once, not twice                                                                               |
| `api-gateway` | `NEXT_PUBLIC_API_BASE`, `APP_HOST`, `TURN_USER` | web / iam / signaling configs            | device-bootstrap payload fields always `undefined`; dormant TURN fallback                                 |

**Do not fix these inside a measurement-V2 lane.** The lane that closes them should close the
structural cause rather than the four symptoms: a gate that derives each service's `process.env`
reads from its own source and asserts they appear on its own rendered ConfigMap — the same
derive-from-source shape `helm-runtime-chart.test.mjs` now uses for the four measurement-V2
switches, generalised. Each symptom fixed alone leaves the next one to be found by accident, which
is how F0 was found.

### For Phase C: `applyProjection` refuses an EQUAL sequence, and that is only safe today

`applyProjection` keeps the newest `projectionSeq` per `(tenant, camera, calibration version)` and
refuses anything at or below it. An equal sequence carrying **different content** is therefore
discarded indistinguishably from a stale replay. That is fine while the outbox is the only producer
— every row it writes takes a fresh number from the counter — and it becomes live the day anything
feeds `readProjection`'s OUTPUT back in, because the read reports the newest **stored** sequence
rather than consuming a new one. Two reads of a camera whose active set changed between them carry
the same number and different content. Phase C owns the decision; this is the notice.
