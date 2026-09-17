ootstrap.service.spec.ts:1077:  it('does NOT retry a MongoInvalidArgumentError, even carrying that label', async () => {
services/iam/src\domain\tenant-role-bootstrap.service.spec.ts:1088:  it('does NOT retry a plain Error carrying a hand-attached errorLabels array', async () => {
services/iam/src\domain\tenant-role-bootstrap.service.spec.ts:1101:  it('does NOT retry an unlabelled MongoError, which is what a duplicate key inside a transaction is', async () => {

exec
"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command "rtk proxy rg --stats --count-matches \"\\b(it|test)(\\.each)?(?:<["'^>]+>)?'"\\s*\\(\" services/iam/src -g \"*.spec.ts\"" in E:\vw\review-l2
 succeeded in 292ms:
services/iam/src\migration\migrate-topology-iam.spec.ts:5
services/iam/src\main.spec.ts:1
services/iam/src\iam.controller.spec.ts:17
services/iam/src\clients\policy-audit.client.spec.ts:3
services/iam/src\clients\live-reader-security-event.transport.spec.ts:3
services/iam/src\clients\keycloak-admin.service.spec.ts:17
services/iam/src\domain\authorization-snapshot-signer.spec.ts:3
services/iam/src\clients\internal-token.spec.ts:2
services/iam/src\domain\iam.authorization.scope.spec.ts:4
services/iam/src\clients\configured-live-reader-security-event.transport.spec.ts:1
services/iam/src\domain\iam.built-in-roles.spec.ts:3
services/iam/src\domain\iam.role-permissions.spec.ts:14
services/iam/src\domain\iam.bootstrap.spec.ts:2
services/iam/src\domain\iam.reserved-permissions.spec.ts:19
services/iam/src\domain\live-reader-security-outbox.dispatcher.spec.ts:4
services/iam/src\domain\tenant-role-bootstrap.service.spec.ts:37
services/iam/src\domain\iam.device-runtime.spec.ts:2
services/iam/src\domain\session-revocations.service.spec.ts:3
services/iam/src\domain\live-reader-security-outbox.service.spec.ts:18
services/iam/src\domain\live-reader-security-event.spec.ts:4
services/iam/src\domain\iam.bindings.spec.ts:9
services/iam/src\domain\keycloak-provisioner.service.spec.ts:40

211 matches
210 matched lines
22 files contained matches
22 files searched
0 bytes printed
240968 bytes searched
0.001867 seconds spent searching
0.009693 seconds total

exec
"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command 'rtk proxy rg --stats --count-matches "''^'"\\s*(it|test)(\\.each)?(?:<["'^>]+>)?'"\\s*\\(\" services/iam/src -g \"*.spec.ts\"" in E:\vw\review-l2
 succeeded in 1948ms:
services/iam/src\migration\migrate-topology-iam.spec.ts:5
services/iam/src\main.spec.ts:1
services/iam/src\domain\tenant-role-bootstrap.service.spec.ts:35
services/iam/src\domain\iam.device-runtime.spec.ts:2
services/iam/src\iam.controller.spec.ts:17
services/iam/src\domain\session-revocations.service.spec.ts:3
services/iam/src\domain\live-reader-security-event.spec.ts:4
services/iam/src\domain\iam.built-in-roles.spec.ts:3
services/iam/src\domain\live-reader-security-outbox.dispatcher.spec.ts:4
services/iam/src\domain\authorization-snapshot-signer.spec.ts:3
services/iam/src\domain\live-reader-security-outbox.service.spec.ts:18
services/iam/src\clients\policy-audit.client.spec.ts:3
services/iam/src\domain\iam.authorization.scope.spec.ts:4
services/iam/src\domain\iam.bindings.spec.ts:9
services/iam/src\domain\iam.bootstrap.spec.ts:2
services/iam/src\clients\internal-token.spec.ts:2
services/iam/src\domain\iam.reserved-permissions.spec.ts:19
services/iam/src\domain\keycloak-provisioner.service.spec.ts:36
services/iam/src\clients\configured-live-reader-security-event.transport.spec.ts:1
services/iam/src\clients\live-reader-security-event.transport.spec.ts:3
services/iam/src\domain\iam.role-permissions.spec.ts:13
services/iam/src\clients\keycloak-admin.service.spec.ts:17

204 matches
204 matched lines
22 files contained matches
22 files searched
0 bytes printed
240968 bytes searched
0.009997 seconds spent searching
0.092024 seconds total

exec
"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command "rtk proxy rg -n \"settled\\.map|const outcomes|outcomes\\.some|for \\(const failure|for \\(const success|expect\\(roleIds|The repair\" services/iam/src/domain/tenant-role-bootstrap.service.spec.ts" in E:\vw\review-l2
 succeeded in 1483ms:
391:    expect(roleIds()).toEqual([TENANT_BOOTSTRAP_ROLE_IDS.admin, TENANT_BOOTSTRAP_ROLE_IDS.viewer]);
477:    expect(settled.map((entry) => entry.status)).toEqual(['fulfilled', 'fulfilled']);
478:    const outcomes = settled.flatMap((entry) =>
487:    expect(outcomes.some((outcome) => outcome.success)).toBe(true);
489:    for (const failure of outcomes.filter((outcome) => !outcome.success)) {
503:    for (const success of outcomes.filter((outcome) => outcome.success)) {
513:    expect(roleIds()).toEqual([TENANT_BOOTSTRAP_ROLE_IDS.admin, TENANT_BOOTSTRAP_ROLE_IDS.viewer]);
519:    // The repair, run rather than asserted in prose: the saga re-drives and it converges. Without
550:    expect(roleIds()).toEqual([]);
566:    expect(roleIds()).toEqual([]);
578:    expect(roleIds()).toEqual([]);
608:    expect(roleIds()).toEqual([]);
835:    expect(roleIds()).toEqual([]);
857:    expect(roleIds()).toEqual([]);
902:    expect(roleIds()).toEqual([]);

exec
"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command "rtk proxy powershell -NoProfile -Command '"'$lines = Get-Content -LiteralPath "services/iam/src/domain/tenant-role-bootstrap.service.ts"; $lines[395..474]'"'" in E:\vw\review-l2
 succeeded in 1368ms:
      );
      return { reason: TENANT_ROLE_BOOTSTRAP_REASONS.readerUnreachable };
    }

    // Parsed with the contract's own schema, never trusted: the reader is another service, and an
    // unreadable answer is not weaker evidence of an entitlement than a good one, it is none.
    const parsed = entitlementResolutionSchema.safeParse(answer);
    if (!parsed.success) {
      return { reason: TENANT_ROLE_BOOTSTRAP_REASONS.snapshotMalformed };
    }
    const resolution = parsed.data as EntitlementResolution;

    if (resolution.status === 'unresolved') {
      // Every read failure permanent -> a 4xx the saga stops on. Any of them retryable -> reported
      // as an incomplete run so the saga re-drives it. Never a grant, in either direction.
      if (resolution.failures.every((failure) => !failure.retryable)) {
        throw new BadRequestException(TENANT_ROLE_BOOTSTRAP_REASONS.snapshotUnresolved);
      }
      return { reason: TENANT_ROLE_BOOTSTRAP_REASONS.snapshotUnresolved };
    }

    // A snapshot for another tenant or another plan is not this tenant's entitlement, whatever it
    // says. Permanent for this request, so it is a refusal rather than a retry.
    if (resolution.snapshot.tenantId !== realm || resolution.snapshot.planId !== planId) {
      throw new BadRequestException(TENANT_ROLE_BOOTSTRAP_REASONS.snapshotMismatch);
    }

    // The third half of the pointer, and until `resolvedEntitlementSnapshotSchema` gained
    // `entitlementRevision` it was the one nobody could check: this service asked for revision N,
    // was free to be handed N-1, and applied it while reporting success. Exact equality, because
    // an older snapshot is a stale answer and a newer one is an answer to somebody else's
    // question â€” neither is the grant this call was authorised to make.
    if (resolution.snapshot.entitlementRevision !== entitlementRevision) {
      throw new BadRequestException(TENANT_ROLE_BOOTSTRAP_REASONS.snapshotRevisionMismatch);
    }

    return { capabilities: resolution.snapshot.entitlements.capabilities };
  }
}

/**
 * capabilities -> permission keys -> the two roles. Exported for the spec that pins the mapping,
 * and pure so that pinning it needs no database.
 */
export function deriveRoleSpecs(capabilities: readonly string[]): RoleSpec[] {
  const pool = new Set<string>();
  for (const capability of capabilities) {
    const entry = CAPABILITY_PACK_CATALOG_BY_ID[capability];
    // Unknown means IAM cannot say what the tenant paid for. Skipping it would silently grant LESS
    // than the plan and report success â€” the same class of lie as granting more.
    if (!entry) throw new BadRequestException(TENANT_ROLE_BOOTSTRAP_REASONS.capabilityUnknown);
    if (!isHumanPack(entry)) continue;
    for (const permission of entry.permissions) pool.add(permission);
  }

  const adminPermissionIds = [...pool].sort();
  const viewerPermissionIds = adminPermissionIds.filter(isReadAction);
  // Two empty roles reported as a successful bootstrap is an operator being told the tenant is
  // ready when nobody in it can do anything. Refuse and name it.
  if (!adminPermissionIds.length || !viewerPermissionIds.length) {
    throw new BadRequestException(TENANT_ROLE_BOOTSTRAP_REASONS.capabilityGrantsNothing);
  }

  return [
    {
      id: TENANT_BOOTSTRAP_ROLE_IDS.admin,
      name: TENANT_BOOTSTRAP_ROLE_IDS.admin,
      description: 'Tenant administrator, derived from the plan entitlement snapshot',
      permissionIds: adminPermissionIds,
    },
    {
      id: TENANT_BOOTSTRAP_ROLE_IDS.viewer,
      name: TENANT_BOOTSTRAP_ROLE_IDS.viewer,
      description: 'Tenant read-only viewer, derived from the plan entitlement snapshot',
      permissionIds: viewerPermissionIds,
    },
  ];
}

/**

exec
"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command "rtk proxy rg -n \"await expect\\(service\\.bootstrapRoles\\(request\\)\\)\\.resolves|expect\\(revisionFor|expect\\(permissionsFor\\(TENANT_BOOTSTRAP_ROLE_IDS\\.viewer\" services/iam/src/domain/tenant-role-bootstrap.service.spec.ts" in E:\vw\review-l2
 succeeded in 440ms:
393:    expect(permissionsFor(TENANT_BOOTSTRAP_ROLE_IDS.viewer)).toEqual(VIEWER_PERMISSIONS);
515:    expect(permissionsFor(TENANT_BOOTSTRAP_ROLE_IDS.viewer)).toEqual(VIEWER_PERMISSIONS);
516:    expect(revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).toBe(REVISION);
517:    expect(revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.viewer)).toBe(REVISION);
522:    await expect(service.bootstrapRoles(request)).resolves.toEqual({
560:    await expect(service.bootstrapRoles(request)).resolves.toEqual({
572:    await expect(service.bootstrapRoles(request)).resolves.toEqual({
651:    expect(revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).toBe(8);
663:    expect(revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).toBe(8);
684:    expect(revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).toBe(3);
696:    expect(revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).toBe(7);
697:    expect(revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.viewer)).toBe(7);
712:    expect(revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).toBe(7);
713:    expect(revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.viewer)).toBe(7);
767:    expect(revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).toBeUndefined();
775:    expect(revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).toBe(REVISION);
826:    await expect(service.bootstrapRoles(request)).resolves.toEqual({
896:    await expect(service.bootstrapRoles(request)).resolves.toEqual({

2026-08-11T12:56:12.626286Z ERROR codex_models_manager::manager: failed to renew cache TTL: missing field `base_instructions` at line 94 column 5
codex
## Verdict

`approve`

## Round-6 MEDIUM

Genuinely closed at [tenant-role-bootstrap.service.spec.ts:487](/E:/vw/review-l2/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:487).

Both-failure results remain fulfilled promises, so the status assertion at [line 477](/E:/vw/review-l2/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:477) passes and execution reaches the new assertion. It then fails before either per-outcome loop or the final-state checks at [lines 513–522](/E:/vw/review-l2/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:513). Thus both limbs close: zero successes are rejected, and dirty fake residue cannot rescue that scenario through final-state or `unchanged` assertions.

### A. Placement

Correct. `outcomes` is computed at lines 478–481; assertion executes at line 487; failure loop starts at 489; success loop starts at 503. Earlier status assertion does not short-circuit both-failure because both service calls resolve with `success: false`.

### B. Invariant

Correct for a healthy-server racing pair. Service performs one initial read at [tenant-role-bootstrap.service.ts:229](/E:/vw/review-l2/services/iam/src/domain/tenant-role-bootstrap.service.ts:229), then processes admin and viewer in order through separate role transactions. Legitimate routes: follower reads after leader commits, producing two successes; overlapping writes yield `WriteConflict`/`TransientTransactionError`, driver retry converges, again permitting two successes; unlabelled duplicate key makes one caller retryable-false while the competing writer completes, producing one success. A caller losing admin stops, leaving the winner unopposed on viewer. A caller losing viewer implies another caller reached and won—or successfully retried—that viewer write. No contention-only route produces zero successes.

### C. Dirty residue

Closed for the reported defect. With zero successes, line 487 stops execution before residue reaches lines 513–522. Dirty artifacts may still exist in this imperfect fake alongside one failure, but they no longer independently establish convergence: a surviving success must account exactly for both resources at lines 503–508. No equivalent ungated round-6 scenario remains.

### D. Throwaway proof

Claimed red is believable. Coherent schedule: one call loses admin on duplicate permissions; other completes admin, writes viewer, then patched wrapper throws; both bootstrap results become false while fake maps retain both roles. New assertion necessarily goes red; commenting it out permits failure loops, final state, and re-drive to pass.

Caveat: throwing after awaited public `iam.upsertRole` returns models a post-method failure, not literally an error inside an aborting Mongo transaction. It proves the zero-success hole, but not rollback behavior by itself. Deleted harness means exact patch, console output, red run, and green control cannot be independently reproduced. Acceptable here: committed assertion is the durable regression and directly expresses the invariant. No class-3 gap.

### E. Static count and diff

Verified: parent is `07b48be5`; one file; one hunk; seven insertions; one added `expect`; zero deletions; no assertion weakened. IAM contains 22 spec files and 204 declaration sites; two `it.each` tables expand to three and six cases, yielding 211 tests. No `it()`/`test()` changed, so 211 → 211 statically.

### F. Cardinality

Not restored. Diff asserts only `.some(success)`. No winner/loser counts, empty-loser result requirement, or exact admin failed resource. Existing failure check permits either admin or viewer; successful replies must contain both resources, which is completeness—not race cardinality.

### G. Scope

Only `services/iam/src/domain/tenant-role-bootstrap.service.spec.ts` changed. Worktree is clean, detached at exact tip `59d9cfd2`.

## New findings

None.

## Execution still needed

Jest, 22-suite result, and build exit 0 remain unverified because dependencies are absent. Exact observed Mongo cardinality still requires synchronized first-ever bootstraps against a real MongoDB 7 replica set. Deleted mutation harness means later readers cannot verify its implementation, exact red/green outputs, or reported `roleIds`; they can verify only that the described schedule is mechanically possible and that the added assertion rejects both-failure outcomes.
tokens used
154,768
## Verdict

`approve`

## Round-6 MEDIUM

Genuinely closed at [tenant-role-bootstrap.service.spec.ts:487](/E:/vw/review-l2/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:487).

Both-failure results remain fulfilled promises, so the status assertion at [line 477](/E:/vw/review-l2/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:477) passes and execution reaches the new assertion. It then fails before either per-outcome loop or the final-state checks at [lines 513–522](/E:/vw/review-l2/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:513). Thus both limbs close: zero successes are rejected, and dirty fake residue cannot rescue that scenario through final-state or `unchanged` assertions.

### A. Placement

Correct. `outcomes` is computed at lines 478–481; assertion executes at line 487; failure loop starts at 489; success loop starts at 503. Earlier status assertion does not short-circuit both-failure because both service calls resolve with `success: false`.

### B. Invariant

Correct for a healthy-server racing pair. Service performs one initial read at [tenant-role-bootstrap.service.ts:229](/E:/vw/review-l2/services/iam/src/domain/tenant-role-bootstrap.service.ts:229), then processes admin and viewer in order through separate role transactions. Legitimate routes: follower reads after leader commits, producing two successes; overlapping writes yield `WriteConflict`/`TransientTransactionError`, driver retry converges, again permitting two successes; unlabelled duplicate key makes one caller retryable-false while the competing writer completes, producing one success. A caller losing admin stops, leaving the winner unopposed on viewer. A caller losing viewer implies another caller reached and won—or successfully retried—that viewer write. No contention-only route produces zero successes.

### C. Dirty residue

Closed for the reported defect. With zero successes, line 487 stops execution before residue reaches lines 513–522. Dirty artifacts may still exist in this imperfect fake alongside one failure, but they no longer independently establish convergence: a surviving success must account exactly for both resources at lines 503–508. No equivalent ungated round-6 scenario remains.

### D. Throwaway proof

Claimed red is believable. Coherent schedule: one call loses admin on duplicate permissions; other completes admin, writes viewer, then patched wrapper throws; both bootstrap results become false while fake maps retain both roles. New assertion necessarily goes red; commenting it out permits failure loops, final state, and re-drive to pass.

Caveat: throwing after awaited public `iam.upsertRole` returns models a post-method failure, not literally an error inside an aborting Mongo transaction. It proves the zero-success hole, but not rollback behavior by itself. Deleted harness means exact patch, console output, red run, and green control cannot be independently reproduced. Acceptable here: committed assertion is the durable regression and directly expresses the invariant. No class-3 gap.

### E. Static count and diff

Verified: parent is `07b48be5`; one file; one hunk; seven insertions; one added `expect`; zero deletions; no assertion weakened. IAM contains 22 spec files and 204 declaration sites; two `it.each` tables expand to three and six cases, yielding 211 tests. No `it()`/`test()` changed, so 211 → 211 statically.

### F. Cardinality

Not restored. Diff asserts only `.some(success)`. No winner/loser counts, empty-loser result requirement, or exact admin failed resource. Existing failure check permits either admin or viewer; successful replies must contain both resources, which is completeness—not race cardinality.

### G. Scope

Only `services/iam/src/domain/tenant-role-bootstrap.service.spec.ts` changed. Worktree is clean, detached at exact tip `59d9cfd2`.

## New findings

None.

## Execution still needed

Jest, 22-suite result, and build exit 0 remain unverified because dependencies are absent. Exact observed Mongo cardinality still requires synchronized first-ever bootstraps against a real MongoDB 7 replica set. Deleted mutation harness means later readers cannot verify its implementation, exact red/green outputs, or reported `roleIds`; they can verify only that the described schedule is mechanically possible and that the added assertion rejects both-failure outcomes.
