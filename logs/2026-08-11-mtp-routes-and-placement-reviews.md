# Cross-engine reviews round 3, 2026-08-11 (codex sol, read-only, xhigh)

## mtp/l1-platform-routes - changes-required, 5 HIGH / 4 MEDIUM

Verdict: `changes-required`

No CRITICAL findings. Five HIGH, four MEDIUM. No LOW findings.

## Findings

1. HIGH — legitimate 404s open shared circuit breaker  
   [platform-tenants.service.ts](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.ts:301), [platform-tenants.service.spec.ts](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.spec.ts:190)

   `recordFailure` is not supplied despite L0’s hook now existing. Five well-formed requests for absent tenants/operations count as failures; sixth request gets `503 CIRCUIT_OPEN`. Shared breaker then blocks list, create, get, approve, and operation reads. An operator with view permission can deny tenant creation/approval by requesting five unknown UUIDs.

   Minimal fix: supply a classifier excluding owner 4xx and “no matching handler” failures while retaining transport/timeouts. Replace “KNOWN LIMITATION” test with six consecutive 404s remaining 404, plus transport mutation proving breaker still opens.

   RCA class 2.

2. HIGH — tenancy active-kid override is incomplete  
   [platform-tenants.service.ts](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.ts:255), [internal-service-jwt.ts](/E:/vw/l1-tenancy/services/api-gateway/src/common/internal-service-jwt.ts:201)

   Route reads correct tenancy variable only when set. When absent—which specification permits—it passes `undefined`; helper then reads `FORENSICS_SERVICE_JWT_ACTIVE_KID`. With tenancy single-secret configuration, JWT receives forensics `kid`, while tenancy verifier has no `kid`, so every approval becomes 502. With a ring, minting fails or selects an unintended coincidentally matching key.

   Minimal fix: add an `activeKidEnvKey`/“disable default lookup” parameter to common signer and explicitly select `TENANCY_OPERATOR_ASSERTION_ACTIVE_KID`. Test with forensics active kid set and tenancy active kid absent.

3. HIGH — signer and verifier accept different key-ring grammars  
   [platform-tenants.service.ts](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.ts:253), [internal-service-jwt.ts](/E:/vw/l1-tenancy/services/api-gateway/src/common/internal-service-jwt.ts:230), [operator-assertion.ts](/E:/vw/l1-tenancy/services/tenancy/src/operator-assertion.ts:387)

   `TENANCY_OPERATOR_ASSERTION_SECRETS=bare-secret` is accepted by gateway parser and rejected wholesale by tenancy. Deployment remains healthy; first approval fails with 502. Empty entries and duplicate kids also differ.

   Minimal fix: shared strict parsing semantics or strict signer option matching tenancy exactly. Add cross-parser tests using identical raw ring strings.

   RCA class 4.

4. HIGH — generated command catalog is stale; stated reason for skipping regeneration is false  
   [tenancy-command.controller.ts](/E:/vw/l1-tenancy/services/tenancy/src/tenancy-command.controller.ts:109), [tenancy-command.controller.ts](/E:/vw/l1-tenancy/services/tenancy/src/tenancy-command.controller.ts:126), [internal-command-catalog.ts](/E:/vw/l1-tenancy/libs/contracts/src/generated/internal-command-catalog.ts:273)

   New literal `@MessagePattern` handlers are discoverable. Generated catalog contains neither `tenancy.operation.get` nor `.list`. `pnpm run contracts:check` regenerates architecture inventory first, then will report catalog stale.

   Minimal fix: L0 companion regeneration of architecture inventory and internal command catalog. `libs/**` cannot be edited by this lane.

5. HIGH — raw transport failures can collapse into “command unserved”  
   [platform-tenants.service.ts](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.ts:357), [problem.filter.ts](/E:/vw/l1-tenancy/services/api-gateway/src/common/problem.filter.ts:29)

   Exhausted `ECONNRESET`/`EPIPE` failures are recognized as retryable but not as downstream-unreachable by the global filter. They become generic HTTP 500. Nest’s “no matching message handler” path also becomes generic HTTP 500. Two distinct origin failures therefore produce the same wire result.

   Minimal fix: normalize exhausted transport errors to stable 503 and unserved commands to a distinct 502/code before the global filter. Test through `ProblemDetailsFilter`, not only service exceptions.

   RCA class 2.

6. MEDIUM — documented verifier overrides cannot be configured coherently  
   [platform-tenants.service.ts](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.ts:56), [operator-assertion.ts](/E:/vw/l1-tenancy/services/tenancy/src/operator-assertion.ts:322)

   Gateway hardcodes issuer, audience, subject, and 120-second TTL. Tenancy supports `_ISSUER`, `_AUDIENCE`, `_SUBJECT`, and a lower `_MAX_TTL_SEC`. Any coherent deployment override currently makes the verifier reject every gateway assertion; `_MAX_TTL_SEC=60` is one direct example.

   Minimal fix: read matching tenancy-prefixed settings in gateway and choose TTL no greater than configured maximum, or remove the documented override contract.

   RCA class 4.

7. MEDIUM — malformed tenant filters become successful empty timelines  
   [tenancy-command.controller.ts](/E:/vw/l1-tenancy/services/tenancy/src/tenancy-command.controller.ts:130), [tenancy.service.ts](/E:/vw/l1-tenancy/services/tenancy/src/tenancy.service.ts:226)

   Any nonblank `forTenantId`, including `not-a-tenant`, reaches Mongo and normally returns `[]`. Invalid identifier and genuinely empty timeline collapse.

   Minimal fix: validate `forTenantId` against `TENANT_ID_PATTERN` before service call; test nonblank malformed and oversized values.

   RCA class 2.

8. MEDIUM — platform-wide operation list removes tenant attribution  
   [tenancy.service.ts](/E:/vw/l1-tenancy/services/tenancy/src/tenancy.service.ts:607), [tenancy.service.spec.ts](/E:/vw/l1-tenancy/services/tenancy/src/tenancy.service.spec.ts:394)

   `listOperations()` returns operations from every tenant, but serializer deliberately strips `tenantId`. Caller receives a successful platform-wide queue with no way to associate records with target tenants.

   Minimal fix: L0 contract change adding `tenantId` to operation records, then serialize it; alternatively require `forTenantId` and remove unfiltered behavior.

   RCA class 2.

9. MEDIUM — catalog generator cannot see real wrapper-based gateway dependencies  
   [generate-architecture-inventory.mjs](/E:/vw/l1-tenancy/tools/architecture/generate-architecture-inventory.mjs:323), [generate-internal-command-catalog.mjs](/E:/vw/l1-tenancy/tools/contracts/generate-internal-command-catalog.mjs:65)

   Implementer’s narrower claim is true: generator records only direct `.send({cmd: ...})`, so longstanding `tenancy.tenant.list` has `gatewaySenders: []`. That is a generator defect: dependency gate cannot see calls through `sendNestTcpInternalRpc`/the local `call()` wrapper.

   Minimal fix: AST/data-flow discovery or an explicit declared-command source consumed by generator, plus mutation test proving a wrapper-based sender appears. A reviewer otherwise notices only by comparing live call sites against generated `gatewaySenders`; `contracts:check` cannot catch its own blind scanner.

   RCA class 3.

## Four mismatch answers

1. Secret env names: **Yes.** Route overrides both `secretEnvKey` and `secretsEnvKey` with tenancy names.

2. Active kid: **Not completely.** Correct variable is read when present; when absent, helper falls back to `FORENSICS_SERVICE_JWT_ACTIVE_KID`. HIGH finding 2.

3. `_FILE` hydration: **Outside L1 ownership; deferral is scope-correct but unresolved.** [main.ts](/E:/vw/l1-tenancy/services/api-gateway/src/main.ts:45) needs L0 work. Adding names alone is insufficient if file mounts must outrank existing env values, because current hydration skips files when env already exists.

4. Ring grammar: **Not surfaced.** Gateway starts and signs; tenancy rejects. Failure appears on first approval as 502, not during deployment/startup.

## Verifier match

Default configuration matches issuer, audience, subject, purpose, 120-second TTL, `tenantId: platform`, path-bound `targetTenantId`, permission, and `requestedBy.principalType: user`. Configured override mismatch remains finding 6.

Current HTTP guard chain blocks machine identities: global `OidcGuard` always populates `principalType`; `requireHumanOperator` rejects `client` and `device`. `PlatformRealmGuard` does not prove personhood—it checks only operator realm.

## Other judgments

- Body `actorId`: refusing with 400 is correct. Silent ignore would misrepresent accepted intent. Field-by-field payload construction remains load-bearing if pipe wiring changes or service is called directly.
- Idempotency: client-required key is correct. No console create screen exists, so no current console retry path. Same-body HTTP retries reuse the key; a future console must persist it per intent. Even a fresh key with the same slug cannot mint a second tenant because tenancy enforces unique normalized slug, though same-operation retry semantics would be lost.
- DTO placement: correct under lane ownership. Local placement is preferable to editing forbidden `src/dto/**`.
- Changed out-of-lane files: none. Nine working-tree paths; all under `api/platform/**` or `services/tenancy/**`.

## Execution gaps

No Jest, TypeScript build, or contract-generation gate run—read-only review. Therefore findings 1–9 were statically verified, not execution-confirmed. Highest-value confirmations:

- Forensics active kid set + tenancy active kid absent.
- Bare/duplicate/empty tenancy ring end-to-end.
- Six 404s through one service instance.
- `ECONNRESET`, `EPIPE`, no-handler, circuit-open through global problem filter.
- `pnpm run contracts:check` in writable tree.
- Non-UUID `forTenantId` returning 400 rather than `[]`.

`git diff --check` passed.

---

## mtp/l1-placement - changes-required, 1 HIGH / 2 MEDIUM

# Verdict: `changes-required`

Severity count: CRITICAL 0 · HIGH 1 · MEDIUM 2 · LOW 0.

## Findings

1. **HIGH — Placement write escapes lease fencing. RCA class 2.**  
   [tenant-operation.engine.ts:819](E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.ts:819), [tenant-operation.engine.ts:827](E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.ts:827), [tenant-operation.engine.ts:953](E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.ts:953)

   `withRenewedLease` ends before `reserveCell` starts. A delayed worker can lose its lease, a successor can claim and record failure, then the stale worker’s unfenced tenant CAS can still land. During cell-config skew, stale cell can win; operation can say “unconfigured, nothing reserved” while tenant later contains a cell.

   Minimal fix: fence claim verification and tenant reservation atomically—Mongo transaction or durable fencing token. Keeping heartbeat alive through `reserveCell` helps but does not fully stop an already-issued delayed write. Add delayed-CAS/two-worker/different-cell mutation test.

2. **MEDIUM — Malformed configuration is falsely reported as absent. RCA class 2.**  
   [tenant-operation.engine.ts:393](E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.ts:393), [tenant-operation.engine.ts:398](E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.ts:398), [tenant-operation.engine.spec.ts:1475](E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.spec.ts:1475)

   Missing value and schema rejection share `tenancy_placement_cell_unconfigured` / `placement_cell_not_configured`. A present 201-character value therefore sends operator looking for missing wiring instead of invalid configuration. Test pins this conflation.

   Minimal fix: separate absent/blank from malformed; add `placementCellInvalid` error/detail and assert terminal disposition plus stored detail.

3. **MEDIUM — Terminal placement refusals have no supported recovery path.**  
   [tenant-operation.engine.ts:404](E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.ts:404), [tenant-operation.engine.ts:737](E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.ts:737), [tenant-operation.engine.ts:1168](E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.ts:1168), [tenancy.service.ts:227](E:/vw/merge-preview/services/tenancy/src/tenancy.service.ts:227), [tenancy.service.ts:407](E:/vw/merge-preview/services/tenancy/src/tenancy.service.ts:407)

   Absent or divergent cell marks operation `FAILED`; claim query never selects `FAILED`. Fixing configuration and retrying same idempotency key returns same failed operation. New key hits existing slug conflict. Recovery requires direct database mutation.

   Minimal fix: authorized operator requeue command, or durable configuration-blocked state that resumes without burning attempts. Pin missing-config → configure → explicit-retry recovery.

## Points 1–7

1. **Write seam:** narrow; it can write only `cellId`, not arbitrary fields. Atomic `$exists:false` CAS prevents two stored cell values. Same-cell rerun writes nothing. Lease placement is wrong: CAS runs after heartbeat ends, though still inside step `try`, so ordinary exceptions attach to `reserve-placement`.

2. **Tenant refresh:** yes for `cellId`. Assignment occurs at [line 827](E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.ts:827); successful CAS returns updated copy at [line 957](E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.ts:957); idempotent CAS miss returns reread aggregate at [line 963](E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.ts:963).

3. **Rewritten specs:** implementer count is wrong—only two behavior tests were rewritten.

   - `an unimplemented step...` at [line 568](E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.spec.ts:568): stronger for generic stub-failure rule; now proves five earlier steps succeed and later steps remain untouched.
   - `an approval that arrives...` at [line 681](E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.spec.ts:681): stronger; now proves persisted placement before stopping at identity.
   - No third failure test existed. Step-order test at [line 542](E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.spec.ts:542) is unchanged; identity section changed comments only.

   Least confidence: first rewrite, because it changes subject from placement stub to catalog stub, though its generic invariant remains stronger. Diff adds five `test(...)` declarations and removes zero. Absolute `213 → 218` not execution-confirmed; checkout is behind current `origin/integration/mtp`.

4. **RCA class 2:** absent/malformed never return success, empty, or retryable outage. Malformed is wrongly labeled absent. Normal Mongo throw becomes retryable `tenancy_unexpected_step_error` via [line 1255](E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.ts:1255); same-cell success requires a completed CAS response plus successful reread. Delayed post-lease write remains Finding 1.

5. **Config behavior:** proven, not absence-only. Configured test stores exact value at [line 1414](E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.spec.ts:1414); absent and malformed tests prove opposite behavior after module import. No RCA class 4. Nothing under `deploy/` supplies key.

6. **Divergence:** relocation refusal is correct; recovery is not. Existing completed tenants do not automatically break—claim ignores completed operations and succeeded placement steps are skipped at [line 797](E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.ts:797). Only re-driven placement hits divergence. Contract request’s “every tenant” statement at [l1-4.md:66](E:/vw/merge-preview/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l1-4.md:66) is overstated. Affected operation is permanently wedged without database intervention.

7. **Dead code:** `placementNotImplemented` has zero code references. Literal `placement_not_implemented` still exists at [l1-4.md:74](E:/vw/merge-preview/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l1-4.md:74), so zero-reference claim is false. No migration or gate pins legacy value. Existing records remain readable because stored detail fields are plain strings; whitelist only governs new writes.

Scope: only `services/tenancy/**` plus allowed contract request. No `libs/**` or `deploy/**` edits.

Execution gaps: no test runner or build executed. Findings 1–3 need targeted test confirmation. Only read-only inspections and `git diff --check` ran; diff check passed.
