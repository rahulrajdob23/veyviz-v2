0-  /**
1171-   * Writes the reserved cell onto the aggregate ONCE, and refuses to move a tenant between cells.
1172-   *
1173-   * Same compare-and-set shape as `enterLifecycleState`, for the same reason: two collections and no
1174-   * transaction, so the CAS answer is the only place a second writer is visible at all. `$exists:
1175-   * false` is what makes the write happen exactly once — a re-run after a worker died mid-step
1176-   * matches nothing, writes nothing, re-reads, and finds the cell it was about to write. That is the
1177-   * whole idempotency story; the step needs no memory of its own.
1178-   *
1179-   * A DIFFERENT cell already on the row is NOT an overwrite. The tenant's realm, databases, media
1180-   * and network policy all live in the cell it was first placed in, and rewriting the pointer moves
1181-   * none of them: it only makes the record name a cell the data is not in, with `project-catalog`
1182-   * and `verify` then aimed at the wrong one. Nothing a retry does changes the configured value
1183-   * either — that takes a deploy — so the operation is PARKED on that deploy
1184-   * (`CONFIGURATION_BLOCKED_CODES`) rather than failed, and resumes if the configuration is put
1185-   * back. It used to be terminal `FAILED`, which the claim query never selects again.
1186-   *
1187-   * `provisioningEpoch` IS THE FENCE. `lifecycleState` is in the filter beside it — a
1188-   * compare-and-set should be made on everything the write was decided from — but it CANNOT be the
1189-   * fence and never could: the configuration park moves the tenant to `PROVISIONING_FAILED` and the
1190-   * recheck that recovers it moves it straight back to `PROVISIONING`, which is exactly the value a
1191-   * stale filter is looking for. An ordinary retryable failure and its retry do the same. A value
1192-   * that legitimately returns to a previous value fences nothing; that is ABA, and it made the
1193-   * previous version of this comment overstate what the lifecycle clause closed.
1194-   *
1195-   * The epoch only ever moves FORWARD. `abandonAttempt` advances it on every disposition that gives
1196-   * an attempt up — the ordinary failure and the configuration park alike — so a write issued during
1197-   * attempt N cannot land once attempt N has been abandoned, whatever the lifecycle state happens to
1198-   * read at that moment.
1199-   *
1200-   * RESIDUE, WRITTEN AS INTERLEAVINGS RATHER THAN AS A BOUND. Five rounds of this lane declared a
1201-   * bound by reasoning about what the fence prevents, and every one of them was disproved by an
1202-   * interleaving nobody had drawn — including the sentence that used to end this paragraph, "one
1203-   * lost operation, never a wrong cell on a tenant", which is FALSE. Two interleavings remain. Each
1204-   * is pinned by a test that constructs it; neither is closed by anything in this file.
1205-   *
1206-   *   (1) A ZOMBIE CAN FAIL A LIVE OPERATION. A worker that read generation E, whose `$inc` has been
1207-   *   in flight for longer than a full lease, can still advance E -> E+1 once, at any later time,
1208-   *   PROVIDED nobody else has already advanced E. A successor that also read E and has not yet
1209-   *   committed its `reserveCell` then misses and its operation fails `tenantStateDiverged`,
1210-   *   non-retryable. Nothing else reads the epoch and no worker can advance a generation it never
1211-   *   read, so this costs at most one operation per generation and cannot cascade.
1212-   *
1213-   *   (2) A CELL THIS DEPLOYMENT DID NOT CHOOSE CAN PERSIST ON THE AGGREGATE. W0 reads generation E
1214-   *   while the configured cell is A, re-proves its claim and issues `reserveCell(A)`. W1 replaces
1215-   *   it and reads the SAME generation E, now under configuration B — the epoch has not moved,

[35m[3mexec[0m[0m
[1m"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command "rtk rg -n '"'^function copy|structuredClone'"\\(value\\)|snapshot\\(document|findOne:|updateOneSync' services/tenancy/src/testing/fake-mongo.ts; rtk rg -n \"test\\('a placement recorded|test\\('a resumed placement|assert\\.deepEqual\\(ran|stepResult\\(operations, 'provision-identity'|attemptCount, 0\" services/tenancy/src/tenant-operation.engine.spec.ts; rtk rg -n '"'^'"\\s*await this\\.abandonAttempt|\\"'$inc: '"\\{ provisioningEpoch|state: TENANCY_OPERATION_STATES.waitingConfiguration|nextAttemptAt: new Date\\(now|getTime\\(\\) \\+ PARKED_RECHECK_MS' services/tenancy/src/tenant-operation.engine.ts; rtk git status --short --branch"[0m in E:\vw\review-placement
[32m succeeded in 2045ms:[0m
60:function copy<T>(value: T): T {
62:    return structuredClone(value);
91:      // made EVERY filter miss. `updateOneSync` then reported matchedCount 0, which the service
217:  snapshot(document: FakeDocument): FakeDocument {
244:  updateOneSync(
278:        return collection.findSync(filter).map((document) => collection.snapshot(document));
280:    findOne: (filter: FakeDocument = {}) =>
297:      exec: async () => collection.updateOneSync(filter, update),
664:  assert.equal(row.attemptCount, 0, 'a recheck must not spend the retry budget');
753:    assert.equal(stepResult(operations, 'provision-identity')?.state, TENANCY_STEP_STATES.failed);
1499:  assert.equal(row.attemptCount, 0, 'a missing ConfigMap key must not spend the attempt budget');
1550:  assert.equal(storedOperation(operations).attemptCount, 0);
1687:  assert.equal(storedOperation(operations).attemptCount, 0, 'a deploy fault spends no attempt');
1713:test('a placement recorded in one cell is re-proved before a successor runs the next step', async () => {
1756:  assert.deepEqual(ran, [], 'no step may run in a cell the tenant does not live in');
1766:    stepResult(operations, 'provision-identity')?.detailSafe,
1776:  assert.equal(storedOperation(operations).attemptCount, 0, 'a deploy fault spends no attempt');
1795:  assert.deepEqual(ran, ['provision-identity'], 'the deploy alone unblocks it, with no mutation');
1803:test('a resumed placement in the cell this deployment is configured for drives straight on', async () => {
1828:  assert.deepEqual(ran, ['provision-identity'], 'the resume is not blocked by its own guard');
2850:    assert.equal(stepResult(operations, 'provision-identity')?.state, TENANCY_STEP_STATES.failed);
906:            { state: TENANCY_OPERATION_STATES.waitingConfiguration, nextAttemptAt: { $lte: now } },
1068:          await this.abandonAttempt(operation.operationId, tenant, step);
1460:      nextAttemptAt: new Date(now.getTime() + PARKED_RECHECK_MS),
1544:        { $inc: { provisioningEpoch: 1 } },
1576:    await this.abandonAttempt(operation.operationId, tenant, step);
## HEAD (no branch)


[2m2026-08-11T13:32:07.725259Z[0m [31mERROR[0m [2mcodex_models_manager::manager[0m[2m:[0m failed to renew cache TTL: missing field `base_instructions` at line 94 column 5
[35m[3mexec[0m[0m
[1m"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command "rtk rg -n 'PARKED_RECHECK_MS|attemptCount: -1|tenantStateDiverged|placementCellDiverged' services/tenancy/src/tenant-operation.engine.ts | Select-Object -First 80"[0m in E:\vw\review-placement
[32m succeeded in 1530ms:[0m
101:  tenantStateDiverged: 'tenancy_tenant_state_diverged',
158:   * Split out of `tenantStateDiverged`, which now means only what its detail always said: two
163:  placementCellDiverged: 'tenancy_placement_cell_diverged',
174: * `tenantStateDiverged` is deliberately NOT here. Two writers racing on the lifecycle state is not
181:  TENANCY_OPERATION_ERROR_CODES.placementCellDiverged,
205:  placementCellDiverged: 'placement_cell_diverged',
541: * wrote — two writers, not a configuration disagreement. It takes `tenantStateDiverged` and stays
553:      ? TENANCY_OPERATION_ERROR_CODES.placementCellDiverged
554:      : TENANCY_OPERATION_ERROR_CODES.tenantStateDiverged,
556:      ? TENANCY_DETAIL_CODES.placementCellDiverged
804:const PARKED_RECHECK_MS = 30_000;
1164:      TENANCY_OPERATION_ERROR_CODES.tenantStateDiverged,
1209:   *   committed its `reserveCell` then misses and its operation fails `tenantStateDiverged`,
1219:   *   and parks on `placementCellDiverged`. A stays on the aggregate.
1305:        ? TENANCY_OPERATION_ERROR_CODES.placementCellDiverged
1306:        : TENANCY_OPERATION_ERROR_CODES.tenantStateDiverged,
1308:        ? TENANCY_DETAIL_CODES.placementCellDiverged
1460:      nextAttemptAt: new Date(now.getTime() + PARKED_RECHECK_MS),
1461:      $inc: { attemptCount: -1 },
1549:        `${TENANCY_OPERATION_ERROR_CODES.tenantStateDiverged}: worker ${this.workerId} could not advance the provisioning fence on tenant ${tenant.id} from generation ${tenant.provisioningEpoch ?? 0}; re-proving the claim before recording the failure`,

[2m2026-08-11T13:32:14.460808Z[0m [31mERROR[0m [2mcodex_models_manager::manager[0m[2m:[0m failed to renew cache TTL: missing field `base_instructions` at line 94 column 5
[35m[3mexec[0m[0m
[1m"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command "rtk rg -n \"tenantModel\" services/tenancy/src --glob '"'!**/*.spec.ts'"'"[0m in E:\vw\review-placement
[32m succeeded in 940ms:[0m
services/tenancy/src\tenant-operation.engine.ts:837:    private readonly tenantModel: Model<TenantEntity>,
services/tenancy/src\tenant-operation.engine.ts:945:    let tenant = (await this.tenantModel
services/tenancy/src\tenant-operation.engine.ts:1149:    const result = await this.tenantModel
services/tenancy/src\tenant-operation.engine.ts:1157:    const current = (await this.tenantModel
services/tenancy/src\tenant-operation.engine.ts:1262:    const result = await this.tenantModel
services/tenancy/src\tenant-operation.engine.ts:1292:    const current = (await this.tenantModel
services/tenancy/src\tenant-operation.engine.ts:1540:    const advanced = await this.tenantModel
services/tenancy/src\tenant-operation.engine.ts:1560:    await this.tenantModel
services/tenancy/src\tenancy.service.ts:72:    private readonly tenantModel: Model<TenantEntity>,
services/tenancy/src\tenancy.service.ts:126:    const documents = await this.tenantModel.find().sort({ slug: 1 }).lean().exec();
services/tenancy/src\tenancy.service.ts:141:    const document = (await this.tenantModel.findOne({ id }).lean().exec()) as TenantEntity | null;
services/tenancy/src\tenancy.service.ts:182:    const result = await this.tenantModel
services/tenancy/src\tenancy.service.ts:379:      const created = await this.tenantModel.create({
services/tenancy/src\tenancy.service.ts:396:      const held = (await this.tenantModel

[35m[3mcodex[0m[0m
## Verdict: `approve`

Round-6 HIGH genuinely closed. W1 derives the skipped placement at [engine.ts:962](E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:962), skips `reserve-placement`, then rejects A-versus-B at [engine.ts:989](E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:989), before lifecycle movement or cell-local work.

**A.** Exact interleaving closes: W0 records placement success; W1 sees the flagged successful result, skips it at line 972, then `assertConfiguredCell` throws on step 4 at line 989 before `step.run` at line 998. For flagged steps, skip detection and `placementSkipped` use the same first matching result, so they cannot disagree. Qualification: no guard runs when every step already succeeded, but no cell-local body remains. Tables lacking the flag remain the declared ceiling.

**B.** Both rejected alternatives justified. `reserve-placement` enters `PROVISIONING`; [tenant-lifecycle.ts:37](E:/vw/review-placement/services/tenancy/src/tenant-lifecycle.ts:37) permits `VERIFYING → ACTIVE|PROVISIONING_FAILED`, not `PROVISIONING`, so unconditional rerun would fail. The test at [spec.ts:1671](E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.spec.ts:1671) has no successful prior placement, leaving `placementSkipped=false`; it still reaches `reserveCell`, so the new guard does not shadow it. “Never both live” holds for the current production table; the generic step interface could construct otherwise, but no production table does.

**C.** Bound survives current-tree angles. Real container environment cannot change mid-process; only tests mutate `process.env`. Current workspace has one `cellId` writer, fenced by `$exists:false` at [engine.ts:1285](E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:1285), so the snapshot cannot become stale through current code. This is code-ownership, not schema immutability—future migration writers must revisit it. No flagged step leaves the guard unarmed, as declared. Successful placement with no `cellId` takes terminal `tenantStateDiverged` at [engine.ts:549](E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:549). Additional angle: if every later result is already `SUCCEEDED`, finalization occurs without revalidation; safe because no remaining step or cell-local side effect executes.

**D.** Epoch-per-recheck is noisy, not harmful. Each park performs one generation-fenced increment at [engine.ts:1543](E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:1543), making older writes less likely to match. “At most once per generation” remains meaningful; each recheck deliberately starts from the new generation. BSON-double precision becomes theoretical near `2^53`—roughly 8.6 billion years at one increment per 30 seconds. No practical fencing or overflow defect.

**E.** Mutation evidence is sound, with one wording correction. Removing the guard makes the divergence test fail while the matching control stays green. Removing the equality return makes the matching control fail, but also fails the first test’s recovery phase at [spec.ts:1795](E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.spec.ts:1795); therefore mutations are not strictly one-test-each. Failure patterns still distinguish “never fires” from “fires on everything.” Fake Mongo deep-copies at [fake-mongo.ts:60](E:/vw/review-placement/services/tenancy/src/testing/fake-mongo.ts:60) and snapshots at line 217; no pointer-alias proof defect.

**F.** Verified statically: exactly two `test(...)` declarations added, zero removed. Diff is 251 insertions and zero deletions; no assertion deleted or weakened. Static suite delta supports 236 → 238. Runtime execution unavailable as stated.

**G.** Scope clean. Commit changes only `tenant-operation.engine.ts` and its spec. Nothing outside the allowed three-file boundary; `models/tenant.model.ts` unchanged.

Declared-item rulings:

- Untested `tenantStateDiverged` limb: **acceptable documented ceiling**. Defensive, fail-closed path unreachable through the current sole writer protocol.
- Mis-flagged `blockingPlacementStep`: **acceptable documented ceiling**. Test-only fixture; all its uses run an unfinished placement, where the flag cannot affect `placementSkipped`.
- Epoch advance every recheck: **acceptable documented ceiling**. Operational churn only; no meaningful fencing degradation.

New functional findings: none. Informational accuracy note only: equality-return mutation reddens both new tests, not exclusively the matching-cell test.
[2mtokens used[0m
119,103
## Verdict: `approve`

Round-6 HIGH genuinely closed. W1 derives the skipped placement at [engine.ts:962](E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:962), skips `reserve-placement`, then rejects A-versus-B at [engine.ts:989](E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:989), before lifecycle movement or cell-local work.

**A.** Exact interleaving closes: W0 records placement success; W1 sees the flagged successful result, skips it at line 972, then `assertConfiguredCell` throws on step 4 at line 989 before `step.run` at line 998. For flagged steps, skip detection and `placementSkipped` use the same first matching result, so they cannot disagree. Qualification: no guard runs when every step already succeeded, but no cell-local body remains. Tables lacking the flag remain the declared ceiling.

**B.** Both rejected alternatives justified. `reserve-placement` enters `PROVISIONING`; [tenant-lifecycle.ts:37](E:/vw/review-placement/services/tenancy/src/tenant-lifecycle.ts:37) permits `VERIFYING → ACTIVE|PROVISIONING_FAILED`, not `PROVISIONING`, so unconditional rerun would fail. The test at [spec.ts:1671](E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.spec.ts:1671) has no successful prior placement, leaving `placementSkipped=false`; it still reaches `reserveCell`, so the new guard does not shadow it. “Never both live” holds for the current production table; the generic step interface could construct otherwise, but no production table does.

**C.** Bound survives current-tree angles. Real container environment cannot change mid-process; only tests mutate `process.env`. Current workspace has one `cellId` writer, fenced by `$exists:false` at [engine.ts:1285](E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:1285), so the snapshot cannot become stale through current code. This is code-ownership, not schema immutability—future migration writers must revisit it. No flagged step leaves the guard unarmed, as declared. Successful placement with no `cellId` takes terminal `tenantStateDiverged` at [engine.ts:549](E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:549). Additional angle: if every later result is already `SUCCEEDED`, finalization occurs without revalidation; safe because no remaining step or cell-local side effect executes.

**D.** Epoch-per-recheck is noisy, not harmful. Each park performs one generation-fenced increment at [engine.ts:1543](E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:1543), making older writes less likely to match. “At most once per generation” remains meaningful; each recheck deliberately starts from the new generation. BSON-double precision becomes theoretical near `2^53`—roughly 8.6 billion years at one increment per 30 seconds. No practical fencing or overflow defect.

**E.** Mutation evidence is sound, with one wording correction. Removing the guard makes the divergence test fail while the matching control stays green. Removing the equality return makes the matching control fail, but also fails the first test’s recovery phase at [spec.ts:1795](E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.spec.ts:1795); therefore mutations are not strictly one-test-each. Failure patterns still distinguish “never fires” from “fires on everything.” Fake Mongo deep-copies at [fake-mongo.ts:60](E:/vw/review-placement/services/tenancy/src/testing/fake-mongo.ts:60) and snapshots at line 217; no pointer-alias proof defect.

**F.** Verified statically: exactly two `test(...)` declarations added, zero removed. Diff is 251 insertions and zero deletions; no assertion deleted or weakened. Static suite delta supports 236 → 238. Runtime execution unavailable as stated.

**G.** Scope clean. Commit changes only `tenant-operation.engine.ts` and its spec. Nothing outside the allowed three-file boundary; `models/tenant.model.ts` unchanged.

Declared-item rulings:

- Untested `tenantStateDiverged` limb: **acceptable documented ceiling**. Defensive, fail-closed path unreachable through the current sole writer protocol.
- Mis-flagged `blockingPlacementStep`: **acceptable documented ceiling**. Test-only fixture; all its uses run an unfinished placement, where the flag cannot affect `placementSkipped`.
- Epoch advance every recheck: **acceptable documented ceiling**. Operational churn only; no meaningful fencing degradation.

New functional findings: none. Informational accuracy note only: equality-return mutation reddens both new tests, not exclusively the matching-cell test.
