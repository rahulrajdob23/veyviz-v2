```json
{
  "verdict": "changes-required",
  "reviewedTip": "ba47ed04",
  "branchTip": "98e91a83",
  "worktree": "E:/vw/l1-catalog",
  "gatesMeasuredBySynthesizer": {
    "tenancyTestSuite": "RED. `node scripts/run-tests.mjs` in E:/vw/l1-catalog/services/tenancy at the branch tip: exit 1, `tests 290 / pass 289 / fail 1`. Worktree clean, unfiltered, written from a direct run (not rtk).",
    "internalCommandCatalog": "GREEN at the branch tip. `node tools/contracts/check-internal-command-catalog.mjs` -> exit 0, 296 commands, catalog current. RED at ba47ed04 alone (0 occurrences of component-status.report in the generated catalog).",
    "mongooseMinimizeProbe": "Ran a probe inside services/tenancy against mongoose 8.19.1 using the same @Schema options as tenant-catalog-state.model.ts. Insert payload drops content.reportCatalog entirely; updateOne $set keeps it."
  },
  "findings": [
    {
      "id": "F1",
      "severity": "HIGH",
      "rcaClass": "class 3 (the one gate that pins where a create dies is the one left broken) + a false gate claim in the commit message",
      "title": "The reviewed tip fails its own service's test suite. The commit implemented step 6 and did not touch the test that asserts step 6 is a stub",
      "location": "services/tenancy/src/tenant-operation.engine.spec.ts:568-602 (NOT in the diff) against services/tenancy/src/tenant-operation.engine.ts:760-876",
      "evidence": "Measured, not read off the commit: `node scripts/run-tests.mjs` in services/tenancy at the branch tip exits 1 with `tests 290 / pass 289 / fail 1`. The failing test is `an unimplemented step fails the operation decisively and never reports success`, AssertionError `actual 'tenancy_catalog_publisher_unavailable'` vs `expected 'tenancy_step_not_implemented'`. `git show --stat ba47ed04 -- services/tenancy/src/tenant-operation.engine.spec.ts` is EMPTY, and the pre-rebase commit 75dfd4f9 did not touch it either, so this lane was never green on any base. spec:579 still asserts the failing step is `project-catalog`, spec:588 still asserts `failureDetailSafe === 'catalog_projection_not_implemented'` — a string that exists nowhere in services/ or libs/ any more — and spec:599 still asserts `verify` never ran.",
      "whatBreaks": "Merging this leaves `pnpm --filter @veyviz/tenancy test` exiting 1 on the trunk. Worse than the red: the service's only assertion about WHERE a tenant create dies now pins step 6 and a deleted detail code, so the trunk loses the fact the next lane (P1 blocker 4, `verify`) has to build against. The failure also shows the harness wires no catalog, so the first assertion to fire is `requireCatalog`'s refusal (engine.ts:613-620), not the not-implemented path — the test would prove `an unwired publisher fails`, which step.spec.ts:207 already covers, rather than the invariant its own header at spec:558-563 states.",
      "suggestedFix": "Re-aim the test at `verify` (engine.ts:861-866), exactly as its own comment at spec:560-563 records it being re-aimed at `project-catalog` when step 3 became real: expect step `verify`, detail `verificationCanaryNotImplemented`, and `activate` absent. Wire a catalog into the harness so the assertion is about not-implemented rather than not-wired, and extend the succeeded-steps list to include `project-catalog`.",
      "mergedFrom": ["operator"]
    },
    {
      "id": "F2",
      "severity": "HIGH",
      "rcaClass": "class 1 (validated content reported stored, stored content differs) + class 3 (the double cannot model minimize, so both idempotency tests pass over it)",
      "title": "Mongoose `minimize` deletes the whole `reportCatalog` surface from the FIRST published catalog, so the stored document is not the one that was validated and the content-idempotency guarantee is false in production",
      "location": "services/tenancy/src/models/tenant-catalog-state.model.ts:18 (@Schema, no `minimize: false`); services/tenancy/src/catalog/tenant-catalog.projection.ts:106; services/tenancy/src/catalog/tenant-catalog.service.ts:185-204",
      "evidence": "Measured against mongoose 8.19.1 in this worktree, with a probe built from the same @Schema options and the real projection content. Insert payload (the `stateModel.create` path at service.ts:193): `reportCatalog` is ABSENT — `{'acme-corp': {}}` collapses to `{}` and is then itself removed. Update payload (the `updateOne` $set at service.ts:206-217): `reportCatalog` survives. Root cause at the source: mongoose lib/model.js:358-360 serializes an insert with `toObject(saveToObjectOptions)`; saveToObjectOptions does not set `minimize`, so lib/document.js:3837 falls back to the schema default `true` and lib/document.js:3919 runs `minimize(ret)`; lib/helpers/query/castUpdate.js has no minimize, which is why the two paths differ. `reportCatalog` is a REQUIRED key of the schema this lane validates against (libs/shared/src/domain/tenant-catalog-projection.ts:215). The divergence at projection.ts:100-106 exists specifically to keep that key PRESENT so the superRefine rule cannot fire — and storage silently removes it.",
      "whatBreaks": "The first publish on any cell records `catalog:revision-1` on the operation timeline as evidence that a schema-validated catalog was stored, over a stored document the same `safeParse` would refuse. Then the comparison at service.ts:185 reports a change nobody made, so an unchanged tenant set republishes to a NEW revision — precisely the failure the commit message names as the reason the publish is content-idempotent (`a component that acknowledged N would be re-checked against N+1, forever`). Two tests assert the property that is false in production and pass because `fake-mongo`'s insert does not minimize: catalog/tenant-catalog.service.spec.ts:88 ('an unchanged tenant set republishes to the SAME revision, with no write') and catalog/tenant-catalog.step.spec.ts:341 ('re-driving project-catalog republishes idempotently and re-stamps the same revision'). Same class as the placement lane's fake-mongo aliasing incident: green because the double is kinder than the driver.",
      "suggestedFix": "`@Schema({ collection: 'tenant_catalog_state', versionKey: false, timestamps: true, minimize: false })`. A test against the double cannot see this, so the check has to run against the real schema object with no server: build `new StateModel({...})`, call `toObject()` with mongoose's internal save options, and assert the result still parses under `tenantCatalogProjectionSchema` (or at minimum that `content.reportCatalog` survives). Mutation: remove `minimize: false` and it must go red.",
      "mergedFrom": ["concurrency"]
    },
    {
      "id": "F3",
      "severity": "MEDIUM",
      "rcaClass": "class 4 (a general write seam that pins nothing) + a regression against two declared engine invariants",
      "title": "`stampTenant` adds a general `Partial<TenantEntity>` write from inside a step body, contradicting the two comments that say it cannot exist, and an abandoned worker can still issue it and move `desiredConfigurationRevision` backwards",
      "location": "services/tenancy/src/tenant-operation.engine.ts:409 (the new context field), :797 and :856 (callers), :1604-1606 (the write), against :415-426 and :1489-1496",
      "evidence": "engine.ts:415-421 states `reserveCellId` is 'The ONLY field a step may cause to be written onto the tenant aggregate, and the whole write seam', and gives the reason: a general patch 'would let any step now or later rewrite lifecycleState behind the state machine, or slug behind the unique index, with no review point'. Line 409 is `stampTenant?: (patch: Partial<TenantEntity>) => Promise<void>` — exactly that patch. engine.ts:1494-1496 states an abandoned body 'keeps running... but this worker performs no FURTHER side effect and records nothing'; `withRenewedLease` (:1506-1536) races the body against the heartbeat and does not cancel it, so a stalled worker's continuation still reaches :797/:856 and issues `tenantModel.updateOne({id}, {$set: patch})` at :1605 with no claim re-proof — the same hole the placement lane closed for `reserveCell` one commit earlier by putting `renewOrAbandon` at :1189 immediately before that write. :1598-1600 claims 'a later number is the value that should win'; the code is an unconditional $set, so a delayed older write wins. Interleaving: W0 publishes N and stalls; lease expires; W1 takes over, another create has changed the content, W1 publishes N+1 and stamps N+1; W0's continuation then stamps N.",
      "whatBreaks": "A tenant's `desiredConfigurationRevision` is left below the catalog revision its own create published, permanently, with nothing detecting it. Bounded today and stated honestly: the operator console cannot show the difference, because `observedConfigurationRevision` has exactly one writer (:856), which is unreachable while `CATALOG_REQUIRED_COMPONENTS` is `[]` (catalog/tenant-catalog.service.ts:42, no provider for the token in tenancy.module.ts), so apps/web/lib/platform/operator-portal.ts:198 renders 'configuration behind' either way.",
      "suggestedFix": "Make the write monotonic in its own filter (`{ id, desiredConfigurationRevision: { $lt: revision } }`) so a stale write loses, or route it through the same `renewOrAbandon` re-proof `reserveCell` gets. Either way correct engine.ts:415-426 and :1494-1496 — as written they are now the two most misleading comments in the file.",
      "mergedFrom": ["concurrency", "operator"]
    },
    {
      "id": "F4",
      "severity": "MEDIUM",
      "rcaClass": "class 3",
      "title": "Both duplicate-key recovery branches — the concurrency the two unique indexes and the boot refusal exist for — are unreachable from any test",
      "location": "services/tenancy/src/catalog/tenant-catalog.service.ts:200-203 and :287-290",
      "evidence": "`grep -rn 'isDuplicateKey|11000|duplicate' services/tenancy/src/catalog/*.spec.ts` returns nothing. Neither `publish`'s 'Somebody else minted the first catalog' re-drive nor `recordComponentStatus`'s read-then-insert collision is exercised by any of the 13 service-spec tests or the 6 step-spec tests. The boot refusal that guards those same indexes IS tested three ways (service.spec.ts:319, :324, :333); the race it protects is tested zero ways.",
      "whatBreaks": "If `isDuplicateKey` does not recognise the error shape this mongoose/driver pair actually throws, the first catalog publish under two replicas throws raw out of `publish` instead of re-driving, and the create fails at step 6 with an unclassified error rather than converging. Nothing in the repo would catch that before it happened on a real replica set — and this lane has no live proof of any kind.",
      "suggestedFix": "Drive `publish` through a state model whose `findOne` answers null once while the row already exists, so `create` collides and the `continue` is observed; same shape for `recordComponentStatus`. `testing/fake-mongo.ts:270-274` already enforces unique indexes, so no new machinery is needed.",
      "mergedFrom": ["tests"]
    },
    {
      "id": "F5",
      "severity": "LOW",
      "rcaClass": "an undeclared ceiling on a path the next lane opens",
      "title": "The catalog is published before `activate` and nothing republishes after, so a tenant that reaches ACTIVE is published as PROVISIONING and never enters `keycloakAllowedTenants` — and the ceiling is recorded only in a design log, not beside the code",
      "location": "services/tenancy/src/tenant-operation.engine.ts:761-762, :776 (the only publish), :869-876 (`activate`, no publish); services/tenancy/src/catalog/tenant-catalog.projection.ts:121, :134-136",
      "evidence": "`enterState` is applied before the body (engine.ts:1157-1163), so `publish` at :776 reads the subject tenant as PROVISIONING. `activate` at :869-876 returns a detail code and nothing else. projection.ts:134-136 filters `keycloakAllowedTenants` to `lifecycleState === 'ACTIVE'`. Kept at LOW because no create can reach `activate` at this tip — `verify` at :866 is `notImplementedStep`, which throws non-retryably (:627-631) — and nothing in the repository reads the catalog (no `tenancy.catalog.get` handler; catalog/tenant-catalog.service.ts:84-89 declines to serve it deliberately).",
      "whatBreaks": "Nothing today. What is owed now is the marker: the lane's two `ponytail:` comments (catalog/tenant-catalog.service.ts:167 and :336) do not name this gap, and the step comment at engine.ts:768-772 declares the catalog inert without saying that a tenant's own create will never add it to the allowlist. The lane that gives `verify` a body inherits this with no warning in the source.",
      "suggestedFix": "One `ponytail:` line at engine.ts:869-876 naming the ceiling and the upgrade (republish at `activate`, or a republish triggered by any lifecycle change).",
      "mergedFrom": ["saga", "tests", "operator"]
    },
    {
      "id": "F6",
      "severity": "LOW",
      "rcaClass": "class 4 (computed, typed, propagated, never read) compounding class 2",
      "title": "The projection's refusal reasons are discarded, so a terminal platform-wide block names neither the tenant nor the field — and the only thing keeping that branch unreachable is a length bound that lives in another package",
      "location": "services/tenancy/src/catalog/tenant-catalog.projection.ts:146-154; services/tenancy/src/catalog/tenant-catalog.service.ts:52 and :182; services/tenancy/src/tenant-operation.engine.ts:777-783",
      "evidence": "`issues` has no production reader — only the projection that builds it, the service type, the service return, and two specs. `TenancyStepError` (engine.ts:389-398) carries only code/detailSafe/retryable and calls `super(code)`, so even the Error message is the bare code. `liveTenants()` (service.ts:341-344) is `find({})`, so one incoherent row refuses every future create terminally (`retryable: false`). Reachability checked at the line: the only sender of `tenancy.tenant.create` is services/api-gateway/src/api/platform/platform-tenants.service.ts:220, behind `max(200)` at platform-tenants.dto.ts:82; the projection's bound is `max(200)` at libs/shared/src/domain/tenant-catalog-projection.ts:51. Tenancy's own door enforces neither — tenancy.service.ts:534 is non-blank only, models/tenant.model.ts:60-61 has no `maxlength`. So the branch is unreachable today only because two independently maintained `200` literals in two packages happen to agree, with nothing pinning them.",
      "whatBreaks": "The moment a second writer exists (the pack 01 WI-2 import the engine's own comment anticipates), a single over-long display name wedges every subsequent create at step 6 with `catalog_projection_incoherent` and no field named anywhere.",
      "suggestedFix": "Interpolate `published.issues` into the thrown error or log it once, and put the length bound on the owner's own door so reachability stops depending on the gateway DTO.",
      "mergedFrom": ["saga", "contract", "operator"]
    },
    {
      "id": "F7",
      "severity": "LOW",
      "rcaClass": "false documentation about an operator-visible surface",
      "title": "\"self-clearing\" is false: nothing that can run today writes `observedConfigurationRevision`, so the \"configuration behind\" badge is permanent",
      "location": "services/tenancy/src/tenant-operation.engine.ts:826-833 (the claim) vs :855-856 (the only writer)",
      "evidence": "`observedConfigurationRevision` is written at exactly one place in the whole repo, engine.ts:856, inside the branch that runs only when `acks.required.length > 0`. `CATALOG_REQUIRED_COMPONENTS` is `[]` (catalog/tenant-catalog.service.ts:42) and tenancy.module.ts provides no `CATALOG_REQUIRED_COMPONENTS_TOKEN`, so `acksFor` returns at :239 and the step takes the :825 branch and returns. apps/web/lib/platform/operator-portal.ts:198 is `observed < desired`.",
      "whatBreaks": "The comment tells the next reader the badge clears itself once a consumer acknowledges. It cannot — the acknowledging path is unreachable until someone edits a source constant. Every tenant this saga creates renders 'configuration behind' forever, and the operator has no in-product way to tell that from a genuine convergence lag.",
      "suggestedFix": "Delete the words 'self-clearing' and say it clears only when a consumer is migrated AND a name is added to `CATALOG_REQUIRED_COMPONENTS`.",
      "mergedFrom": ["operator"]
    },
    {
      "id": "F8",
      "severity": "LOW",
      "rcaClass": "class 3 (a self-test that is half tautological, and a mutation proof stating a mutation that cannot go red)",
      "title": "The test that keeps the guard allowlist CLOSED drives the reader with the reader's own list, and its stated mutation cannot redden it",
      "location": "services/tenancy/src/tenancy-command.controller.spec.ts:1572-1574 (the claim) and :1591-1595 (the loop); tools/security/check-tenant-isolation-source.mjs:1601-1605",
      "evidence": "spec:1591 is `for (const guard of CLASS_LEVEL_GUARDS)`, feeding the reader the same list the reader consults, so a bogus name added to that list is accepted by both sides and the loop cannot fail. The comment at :1573-1574 says 'Remove TenantScopedCommandGuard from CLASS_LEVEL_GUARDS and the second half goes red' — removing a name removes an iteration, and a removed iteration cannot fail; what actually reddens is the real-source scan at :1499-1517, which the same sentence also claims. The `NotAGuard` half at :1590 is genuine (a hardcoded literal). The .mjs comment's 'a name added to one and not the other turns one of them red' is true only once a controller actually carries the drifted name; neither reader inspects the other's list.",
      "whatBreaks": "Nothing is fail-open at any point on that timeline — the real-source scan still reports an unguarded controller — which is why this is LOW. The cost is a mutation proof that a future round will trust and that does not hold.",
      "suggestedFix": "Assert the closed list itself (`assert.deepEqual(CLASS_LEVEL_GUARDS, ['PlatformCommandGuard','TenantScopedCommandGuard'])`) and probe with hardcoded names; correct both comments.",
      "mergedFrom": ["isolation"]
    },
    {
      "id": "F9",
      "severity": "LOW",
      "rcaClass": "class 3, leading to class 2",
      "title": "The `reportedAt` refusal has no test — delete it and the suite stays green",
      "location": "services/tenancy/src/tenant-scoped-command.controller.ts:81-86; gap at services/tenancy/src/tenant-scoped-command.controller.spec.ts:78-116",
      "evidence": "The test is named 'refuses four ways', its mutation-proof list at spec:81-88 enumerates four guards (component, state, revision ceiling, tenant), and the body makes five `assert.rejects` calls — none for `reportedAt`. The handler has six refusal points. Every refusal fixture trips an earlier guard and the well-formed fixture at spec:118 carries a valid timestamp, so deleting controller.ts:81-86 leaves the suite green.",
      "whatBreaks": "An invalid `reportedAt` becomes an Invalid Date handed to `recordComponentStatus`, which is a mongoose cast failure on a `required: true` Date prop — the caller gets a 500 where the handler was written to return a 400 naming the field.",
      "suggestedFix": "One `assert.rejects` on `report({ reportedAt: 'not-a-date' })` matching /ISO 8601/, and correct the 'four' count in the comment and the test name.",
      "mergedFrom": ["tests"]
    },
    {
      "id": "F10",
      "severity": "LOW",
      "rcaClass": "class 3",
      "title": "`Math.min` over the applied revisions is untested — `Math.max` passes every test in the lane",
      "location": "services/tenancy/src/tenant-operation.engine.ts:854",
      "evidence": "The only test that reaches this line, catalog/tenant-catalog.step.spec.ts:235, constructs the service with a single required component (`['reports']`), so min and max over a one-element array are identical. Unreachable in production anyway while the required set is empty, which is why it is LOW rather than MEDIUM.",
      "whatBreaks": "Nothing today. Once a second required component exists, `Math.max` would report a tenant converged on the strength of the component that is furthest ahead.",
      "suggestedFix": "One step test with `required: ['reports','analytics']` where reports acks revision 2 and analytics acks revision 1 over a published revision 1, asserting `observedConfigurationRevision === 1`.",
      "mergedFrom": ["tests"]
    },
    {
      "id": "F11",
      "severity": "LOW",
      "rcaClass": "false documentation about a test double, in the exact area a previous lane was burned",
      "title": "`readState`'s \"A COPY, never the stored document\" comment is false about the double it names, and deleting the copy reddens nothing",
      "location": "services/tenancy/src/catalog/tenant-catalog.service.ts:319-333 vs services/tenancy/src/testing/fake-mongo.ts:217-219 and :280-285",
      "evidence": "The comment says 'the in-memory test double hands back the live one'. It does not: fake-mongo's `findOne` returns `collection.snapshot(found)` and `snapshot` is `copy(document)`. Both sides hand back a copy, so the re-wrap at :332 defends against a behaviour neither store has.",
      "whatBreaks": "Nothing executes differently. It is worth one line because the placement lane's sharpest finding was a fake that aliased where real Mongo would not, and a comment asserting the opposite of the current double will mislead the next person debugging that class of question.",
      "suggestedFix": "Correct the comment to say both sides hand back a copy and the construction is for shape, or keep the claim and prove it with a state model whose `findOne` deliberately returns the live document.",
      "mergedFrom": ["tests"]
    },
    {
      "id": "F12",
      "severity": "LOW",
      "rcaClass": "(synthesizer) a commit message asserting gate results its own diff does not support",
      "title": "Two gate claims in the commit message are false at the commit they describe",
      "location": "commit ba47ed04 message vs libs/contracts/src/generated/internal-command-catalog.ts and services/tenancy test run",
      "evidence": "`contracts:guardrails 0`: `git show ba47ed04:libs/contracts/src/generated/internal-command-catalog.ts | grep -c component-status.report` returns 0, so the new @MessagePattern at tenant-scoped-command.controller.ts:54 was ungoverned and `contracts:check` was red at that commit. The follow-up commit 98e91a83 regenerates it (2 occurrences) and `node tools/contracts/check-internal-command-catalog.mjs` is green at the branch tip (296 commands, exit 0, clean worktree). `tenancy 215 -> 248, all from unfiltered runs`: measured 290 tests / 289 pass / 1 fail at the branch tip (F1); the 248 figure was taken against the pre-placement, pre-routes trunk, and even there the engine spec test was already broken by this lane, since neither ba47ed04 nor the pre-rebase 75dfd4f9 touched it.",
      "whatBreaks": "A merger who trusts the message merges a lane whose own service suite is red. Third occurrence in this programme of a commit message asserting something its diff does not do.",
      "suggestedFix": "Merge the BRANCH TIP 98e91a83, never ba47ed04 alone — the catalog regeneration is correctly its own commit. Fix F1, then re-measure the full bundle on the merge RESULT and rewrite the message's gate block from that run.",
      "mergedFrom": ["contract", "synthesizer"]
    }
  ],
  "completeness": [
    "(synthesizer) Two files in the diff were cited by no lens. Both verified benign: services/tenancy/src/index.ts (+33/-1, pure re-exports of the new guard, controller, catalog service, projection and two models — no behaviour), and services/tenancy/src/tenancy.service.ts (+2, adds TENANCY_ERROR_CODES.tenantScopeRequired, which IS read at platform-command.guard.ts:44, so it is not a class-4 dead constant).",
    "(synthesizer) services/tenancy/src/platform-command.guard.ts (+19) is purely additive — `requirePlatformScope` is byte-unchanged, so the already-merged routes lane's platform controller is untouched by this diff.",
    "(synthesizer) models/tenant-component-status.model.ts: the compound unique index is declared at :50 and proved at boot; `detail` is deliberately not a column and that omission is tested at tenant-scoped-command.controller.spec.ts:139. Nothing owed.",
    "(synthesizer) libs/contracts is NOT in this diff (`git show --stat ba47ed04 -- libs/contracts/` is empty), so the panel's 'TenantComponentStatus is written and never read' item is against trunk code and is dropped rather than charged to this lane. Recording it so it is not re-raised: at this tip the type and the handler match field for field, and typing the handler parameter as that contract would narrow `typeof observedRevision !== 'number'` (controller.ts:73) to `never`, turning a live wire-boundary guard into a branch the compiler believes is dead.",
    "(synthesizer) Governance item, not a code finding, and the same one context/CURRENT_TASK.md already flags: this lane writes tools/security/check-tenant-isolation-source.mjs, which is in no column of the ownership matrix (l7-1.md:124). The commit declares it and files contract request l1-12, but no L0/L10 ruling has been given. That is an open merge gate independent of the findings above.",
    "(synthesizer) No live proof of anything in this lane. Every number is node:test against fake-mongo. F2 is the direct consequence: the one behaviour that only a real driver exhibits is the one behaviour the suite gets wrong."
  ]
}
```