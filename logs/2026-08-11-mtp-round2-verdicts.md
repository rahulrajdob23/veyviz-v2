# Round-2 re-reviews, 2026-08-11 (codex sol, read-only)

Both `changes-required`. Routes: all five round-1 HIGH genuinely closed, 2 MEDIUM open.
Placement: the HIGH is NARROWED, not closed, and one mutation proof passes for the wrong reason.

---

## mtp/l1-platform-routes

# Verdict: `changes-required`

In-scope: CRITICAL 0, HIGH 0, MEDIUM 2, LOW 0.  
Report-only unresolved: HIGH 1, MEDIUM 2.  
`git diff --check` passed.

## Round-1 findings

1. **Genuinely closed — HIGH.** Breaker classifier wired at [platform-tenants.service.ts:375](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.ts:375), implemented at [platform-tenants.service.ts:466](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.ts:466). Six-404 and transport mutation tests: [platform-tenants.service.spec.ts:193](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.spec.ts:193), [platform-tenants.service.spec.ts:221](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.spec.ts:221).

2. **Genuinely closed — HIGH.** `activeKidEnvKey` declared at [internal-service-jwt.ts:43](/E:/vw/l1-tenancy/services/api-gateway/src/common/internal-service-jwt.ts:43), consumed at [internal-service-jwt.ts:226](/E:/vw/l1-tenancy/services/api-gateway/src/common/internal-service-jwt.ts:226), explicitly selected at [platform-tenants.service.ts:308](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.ts:308). Forensics-kid negative test: [platform-tenants.service.spec.ts:658](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.spec.ts:658).

3. **Genuinely closed — HIGH.** Strict parser at [internal-service-jwt.ts:264](/E:/vw/l1-tenancy/services/api-gateway/src/common/internal-service-jwt.ts:264), enabled at [platform-tenants.service.ts:312](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.ts:312). Gateway/verifier tables cover bare, empty and duplicate entries at [platform-tenants.service.spec.ts:705](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.spec.ts:705) and [tenancy-command.controller.spec.ts:618](/E:/vw/l1-tenancy/services/tenancy/src/tenancy-command.controller.spec.ts:618).

4. **Report-only; unresolved — HIGH.** New handlers exist at [tenancy-command.controller.ts:109](/E:/vw/l1-tenancy/services/tenancy/src/tenancy-command.controller.ts:109) and [tenancy-command.controller.ts:132](/E:/vw/l1-tenancy/services/tenancy/src/tenancy-command.controller.ts:132), but generated catalog still jumps directly from tenant commands at [internal-command-catalog.ts:273](/E:/vw/l1-tenancy/libs/contracts/src/generated/internal-command-catalog.ts:273). L0 regeneration still required.

5. **Genuinely closed — HIGH.** Unserved → 502 and exhausted transport → 503 at [platform-tenants.service.ts:435](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.ts:435). Real-filter test preserves 404/502/503/504 at [platform-tenants.service.spec.ts:863](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.spec.ts:863).

6. **Not closed — MEDIUM.** TTL half is fixed at [platform-tenants.service.ts:344](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.ts:344). Issuer/audience/subject “fix” breaks the merged contract: verifier ignores them at [operator-assertion.ts:322](/E:/vw/l1-tenancy/services/tenancy/src/operator-assertion.ts:322), while [l1-3.md:66](/E:/vw/l1-tenancy/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l1-3.md:66) still promises coherent overrides.

7. **Genuinely closed — MEDIUM.** Canonical grammar enforced before Mongo at [tenancy-command.controller.ts:137](/E:/vw/l1-tenancy/services/tenancy/src/tenancy-command.controller.ts:137), with malformed/oversized cases at [tenancy-command.controller.spec.ts:268](/E:/vw/l1-tenancy/services/tenancy/src/tenancy-command.controller.spec.ts:268).

8. **Report-only; unresolved — MEDIUM.** Unfiltered query remains platform-wide at [tenancy.service.ts:229](/E:/vw/l1-tenancy/services/tenancy/src/tenancy.service.ts:229), while serializer still omits `tenantId` at [tenancy.service.ts:612](/E:/vw/l1-tenancy/services/tenancy/src/tenancy.service.ts:612).

9. **Report-only; unresolved — MEDIUM.** Scanner recognizes only direct `.send({cmd:…})` at [generate-architecture-inventory.mjs:323](/E:/vw/l1-tenancy/tools/architecture/generate-architecture-inventory.mjs:323). Existing wrapper-based `tenancy.tenant.list` still has no gateway sender at [internal-command-catalog.ts:1708](/E:/vw/l1-tenancy/libs/contracts/src/generated/internal-command-catalog.ts:1708).

## A–G

**A.** Searched HEAD, `origin/integration/mtp`, and all 27 `origin/mtp/*` tips from repository root. No runtime/deployment assignment of the three full keys exists; only the new test mentions them at [tenancy-command.controller.spec.ts:684](/E:/vw/l1-tenancy/services/tenancy/src/tenancy-command.controller.spec.ts:684). That factual claim is true but insufficient. Removing merged, documented capability without changing the contract is wrong. A differently named cell need not change claims, but a distinct gateway or trust domain can legitimately require distinct issuer/audience/subject. Either implement coherent gateway-side reads or retire the contract and documentation in the same change.

**B.** Two signer callers exist: platform at [platform-tenants.service.ts:300](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.ts:300) and Forensics at [forensics.service.ts:158](/E:/vw/l1-tenancy/services/api-gateway/src/api/forensics/forensics.service.ts:158). Platform opts into both new settings. Forensics passes neither, retaining the existing Forensics active-kid key and permissive grammar. Default parser behavior is byte-semantically unchanged: empty entries skipped, bare secrets and duplicate kids accepted. No cross-caller regression found.

**C.** Status-only distinction satisfies the named RCA boundary: 404 absent, 502 unserved, 503 exhausted transport, 504 timeout. `ProblemDetailsFilter` preserves `HttpException` status while scrubbing 5xx detail at [problem.filter.ts:112](/E:/vw/l1-tenancy/services/api-gateway/src/common/problem.filter.ts:112). No client code is required for those four cases. Stable codes become necessary only if callers must distinguish multiple different 502 causes.

**D.** Classifier returns false only for breaker’s own open refusal, Nest’s no-handler response, and extracted 400–499. Genuine socket errors have no HTTP status and count; timeout is 504 and counts; owner 5xx counts. No outage inversion found. No-handler exclusion is correct because one missing route must not disable every route sharing the breaker. Timeout and owner-5xx breaker opening lack direct mutation tests, though source behavior is correct.

**E.** **MEDIUM, RCA class 2 in observability.** Every caught rejection records a downstream failure at [platform-tenants.service.ts:378](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.ts:378), including ordinary 404 and conflict responses. Counter explicitly claims downstream failures at [metrics.ts:107](/E:/vw/l1-tenancy/services/api-gateway/src/common/metrics.ts:107). Normal domain outcomes therefore inflate failure telemetry. No alert rule using this counter was found, preventing HIGH severity. Record only unhealthy outcomes or split domain refusals into a separate outcome metric.

**F.** Partial protection only. Root recursive builds, `libs:typecheck`, and the gateway Dockerfile build internal RPC first; [Dockerfile:26](/E:/vw/l1-tenancy/services/api-gateway/Dockerfile:26) is correct. Focused gateway `test`/`build` scripts have no dependency prebuild, and [mobile.yml:92](/E:/vw/l1-tenancy/.github/workflows/mobile.yml:92) runs them after a clean install without building internal RPC. Stale local `dist` can compile/test the wrong implementation; a clean runner can fail for missing output. **MEDIUM report-only gate gap.** Add dependency build/freshness enforcement before focused gateway checks.

**G.** Static review found one removed test: the intentional `KNOWN LIMITATION`; it was replaced by stronger positive and mutation tests. Declaration counts rose controller `3→12`, gateway service `12→35`, tenancy controller `33→42`, tenancy service `13→22`. The reported env cleanup is real: `try/finally` at [tenancy-command.controller.spec.ts:693](/E:/vw/l1-tenancy/services/tenancy/src/tenancy-command.controller.spec.ts:693). Other new env mutations are reset by enclosing `beforeEach` or cleanup helpers. No deleted or weakened assertion found.

## Execution gaps

Read-only constraint prevented builds, Jest, tenancy tests, contract generation, and fresh-clone gate simulation. Therefore not execution-confirmed:

- Claimed `892/892` and `231/231`.
- Breaker behavior, active-kid isolation, strict-ring parity.
- Four wire statuses through the actual runner.
- Test environment isolation.
- Stale-`dist` failure on a clean checkout.

Only static inspection, all-ref search, caller enumeration, and `git diff --check` executed.
tokens used
192,641
# Verdict: `changes-required`

In-scope: CRITICAL 0, HIGH 0, MEDIUM 2, LOW 0.  
Report-only unresolved: HIGH 1, MEDIUM 2.  
`git diff --check` passed.

## Round-1 findings

1. **Genuinely closed — HIGH.** Breaker classifier wired at [platform-tenants.service.ts:375](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.ts:375), implemented at [platform-tenants.service.ts:466](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.ts:466). Six-404 and transport mutation tests: [platform-tenants.service.spec.ts:193](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.spec.ts:193), [platform-tenants.service.spec.ts:221](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.spec.ts:221).

2. **Genuinely closed — HIGH.** `activeKidEnvKey` declared at [internal-service-jwt.ts:43](/E:/vw/l1-tenancy/services/api-gateway/src/common/internal-service-jwt.ts:43), consumed at [internal-service-jwt.ts:226](/E:/vw/l1-tenancy/services/api-gateway/src/common/internal-service-jwt.ts:226), explicitly selected at [platform-tenants.service.ts:308](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.ts:308). Forensics-kid negative test: [platform-tenants.service.spec.ts:658](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.spec.ts:658).

3. **Genuinely closed — HIGH.** Strict parser at [internal-service-jwt.ts:264](/E:/vw/l1-tenancy/services/api-gateway/src/common/internal-service-jwt.ts:264), enabled at [platform-tenants.service.ts:312](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.ts:312). Gateway/verifier tables cover bare, empty and duplicate entries at [platform-tenants.service.spec.ts:705](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.spec.ts:705) and [tenancy-command.controller.spec.ts:618](/E:/vw/l1-tenancy/services/tenancy/src/tenancy-command.controller.spec.ts:618).

4. **Report-only; unresolved — HIGH.** New handlers exist at [tenancy-command.controller.ts:109](/E:/vw/l1-tenancy/services/tenancy/src/tenancy-command.controller.ts:109) and [tenancy-command.controller.ts:132](/E:/vw/l1-tenancy/services/tenancy/src/tenancy-command.controller.ts:132), but generated catalog still jumps directly from tenant commands at [internal-command-catalog.ts:273](/E:/vw/l1-tenancy/libs/contracts/src/generated/internal-command-catalog.ts:273). L0 regeneration still required.

5. **Genuinely closed — HIGH.** Unserved → 502 and exhausted transport → 503 at [platform-tenants.service.ts:435](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.ts:435). Real-filter test preserves 404/502/503/504 at [platform-tenants.service.spec.ts:863](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.spec.ts:863).

6. **Not closed — MEDIUM.** TTL half is fixed at [platform-tenants.service.ts:344](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.ts:344). Issuer/audience/subject “fix” breaks the merged contract: verifier ignores them at [operator-assertion.ts:322](/E:/vw/l1-tenancy/services/tenancy/src/operator-assertion.ts:322), while [l1-3.md:66](/E:/vw/l1-tenancy/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l1-3.md:66) still promises coherent overrides.

7. **Genuinely closed — MEDIUM.** Canonical grammar enforced before Mongo at [tenancy-command.controller.ts:137](/E:/vw/l1-tenancy/services/tenancy/src/tenancy-command.controller.ts:137), with malformed/oversized cases at [tenancy-command.controller.spec.ts:268](/E:/vw/l1-tenancy/services/tenancy/src/tenancy-command.controller.spec.ts:268).

8. **Report-only; unresolved — MEDIUM.** Unfiltered query remains platform-wide at [tenancy.service.ts:229](/E:/vw/l1-tenancy/services/tenancy/src/tenancy.service.ts:229), while serializer still omits `tenantId` at [tenancy.service.ts:612](/E:/vw/l1-tenancy/services/tenancy/src/tenancy.service.ts:612).

9. **Report-only; unresolved — MEDIUM.** Scanner recognizes only direct `.send({cmd:…})` at [generate-architecture-inventory.mjs:323](/E:/vw/l1-tenancy/tools/architecture/generate-architecture-inventory.mjs:323). Existing wrapper-based `tenancy.tenant.list` still has no gateway sender at [internal-command-catalog.ts:1708](/E:/vw/l1-tenancy/libs/contracts/src/generated/internal-command-catalog.ts:1708).

## A–G

**A.** Searched HEAD, `origin/integration/mtp`, and all 27 `origin/mtp/*` tips from repository root. No runtime/deployment assignment of the three full keys exists; only the new test mentions them at [tenancy-command.controller.spec.ts:684](/E:/vw/l1-tenancy/services/tenancy/src/tenancy-command.controller.spec.ts:684). That factual claim is true but insufficient. Removing merged, documented capability without changing the contract is wrong. A differently named cell need not change claims, but a distinct gateway or trust domain can legitimately require distinct issuer/audience/subject. Either implement coherent gateway-side reads or retire the contract and documentation in the same change.

**B.** Two signer callers exist: platform at [platform-tenants.service.ts:300](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.ts:300) and Forensics at [forensics.service.ts:158](/E:/vw/l1-tenancy/services/api-gateway/src/api/forensics/forensics.service.ts:158). Platform opts into both new settings. Forensics passes neither, retaining the existing Forensics active-kid key and permissive grammar. Default parser behavior is byte-semantically unchanged: empty entries skipped, bare secrets and duplicate kids accepted. No cross-caller regression found.

**C.** Status-only distinction satisfies the named RCA boundary: 404 absent, 502 unserved, 503 exhausted transport, 504 timeout. `ProblemDetailsFilter` preserves `HttpException` status while scrubbing 5xx detail at [problem.filter.ts:112](/E:/vw/l1-tenancy/services/api-gateway/src/common/problem.filter.ts:112). No client code is required for those four cases. Stable codes become necessary only if callers must distinguish multiple different 502 causes.

**D.** Classifier returns false only for breaker’s own open refusal, Nest’s no-handler response, and extracted 400–499. Genuine socket errors have no HTTP status and count; timeout is 504 and counts; owner 5xx counts. No outage inversion found. No-handler exclusion is correct because one missing route must not disable every route sharing the breaker. Timeout and owner-5xx breaker opening lack direct mutation tests, though source behavior is correct.

**E.** **MEDIUM, RCA class 2 in observability.** Every caught rejection records a downstream failure at [platform-tenants.service.ts:378](/E:/vw/l1-tenancy/services/api-gateway/src/api/platform/platform-tenants.service.ts:378), including ordinary 404 and conflict responses. Counter explicitly claims downstream failures at [metrics.ts:107](/E:/vw/l1-tenancy/services/api-gateway/src/common/metrics.ts:107). Normal domain outcomes therefore inflate failure telemetry. No alert rule using this counter was found, preventing HIGH severity. Record only unhealthy outcomes or split domain refusals into a separate outcome metric.

**F.** Partial protection only. Root recursive builds, `libs:typecheck`, and the gateway Dockerfile build internal RPC first; [Dockerfile:26](/E:/vw/l1-tenancy/services/api-gateway/Dockerfile:26) is correct. Focused gateway `test`/`build` scripts have no dependency prebuild, and [mobile.yml:92](/E:/vw/l1-tenancy/.github/workflows/mobile.yml:92) runs them after a clean install without building internal RPC. Stale local `dist` can compile/test the wrong implementation; a clean runner can fail for missing output. **MEDIUM report-only gate gap.** Add dependency build/freshness enforcement before focused gateway checks.

**G.** Static review found one removed test: the intentional `KNOWN LIMITATION`; it was replaced by stronger positive and mutation tests. Declaration counts rose controller `3→12`, gateway service `12→35`, tenancy controller `33→42`, tenancy service `13→22`. The reported env cleanup is real: `try/finally` at [tenancy-command.controller.spec.ts:693](/E:/vw/l1-tenancy/services/tenancy/src/tenancy-command.controller.spec.ts:693). Other new env mutations are reset by enclosing `beforeEach` or cleanup helpers. No deleted or weakened assertion found.

## Execution gaps

Read-only constraint prevented builds, Jest, tenancy tests, contract generation, and fresh-clone gate simulation. Therefore not execution-confirmed:

- Claimed `892/892` and `231/231`.
- Breaker behavior, active-kid isolation, strict-ring parity.
- Four wire statuses through the actual runner.
- Test environment isolation.
- Stale-`dist` failure on a clean checkout.

Only static inspection, all-ref search, caller enumeration, and `git diff --check` executed.

---

## mtp/l1-placement

# Verdict: `changes-required`

## Findings

- HIGH — lease fencing not closed. `renewOrAbandon` prevents writes initiated after claim loss, and lifecycle CAS blocks delayed writes after a successor moves tenant state. But configuration successor parks before `failOperation`, leaving tenant `PROVISIONING`. An already-issued stale placement write can therefore commit after successor records `WAITING_CONFIGURATION`. Documented residue is narrower than actual residue. [engine.ts:929](/E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.ts:929), [engine.ts:962](/E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.ts:962), [engine.ts:1087](/E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.ts:1087), [engine.ts:1097](/E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.ts:1097).

- MEDIUM — configuration block rendered as ordinary in-progress tenant. Park path deliberately leaves lifecycle `PROVISIONING`; operator inventory classifies that as in-flight, while only `PROVISIONING_FAILED` receives attention treatment. Operation record is honest, primary tenant surface is not. [engine.spec.ts:1516](/E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.spec.ts:1516), [tenant-inventory-workspace.tsx:19](/E:/vw/merge-preview/apps/web/components/platform/tenant-inventory-workspace.tsx:19).

- MEDIUM — renewal mutation test still contains live-object trap. Successor’s fake-Mongo lifecycle update mutates same object held by stalled engine. Removing renewal makes stale engine use successor’s new `PROVISIONING_FAILED` value, causing CAS to match—unlike real Mongo, where stale snapshot remains `PROVISIONING` and CAS misses. Test falsely attributes protection to renewal. [engine.spec.ts:1725](/E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.spec.ts:1725), [engine.spec.ts:1754](/E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.spec.ts:1754), [fake-mongo.ts:83](/E:/vw/merge-preview/services/tenancy/src/testing/fake-mongo.ts:83), [fake-mongo.ts:227](/E:/vw/merge-preview/services/tenancy/src/testing/fake-mongo.ts:227).

No LOW findings.

## Round-1 closures

1. HIGH lease fencing — not closed. Narrowed substantially, but configuration-park successor leaves wider residual described above.

2. MEDIUM absent-vs-malformed — genuinely closed. Emptiness precedes schema validation; distinct code/detail pairs survive at source. [engine.ts:451](/E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.ts:451), [engine.ts:479](/E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.ts:479), [engine.ts:154](/E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.ts:154), [engine.ts:205](/E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.ts:205).

3. MEDIUM recovery path — genuinely closed mechanically. `WAITING_CONFIGURATION` is reclaimable, current claim is refunded, stale failures cleared, and fixed configuration resumes without database mutation. New truthfulness and fencing defects remain. [engine.ts:76](/E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.ts:76), [engine.ts:833](/E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.ts:833), [engine.ts:962](/E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.ts:962), [engine.ts:1260](/E:/vw/merge-preview/services/tenancy/src/tenant-operation.engine.ts:1260).

## A–G

A. Only narrowed. Ordinary failure does tenant CAS before operation write at `1286–1304`, so lifecycle fence covers that direction. Configuration park at `962–974` bypasses that path. Delayed write can commit after successor parks, not merely before successor touches tenant.

B. Contract state is plain `string`; verified across trunk plus all 27 `origin/mtp/*` refs. No exhaustive switch or external `TENANCY_OPERATION_STATES` consumer found. Claim/refund/recheck behavior is correct. No separate sweep exists. Operator visibility is incomplete because tenant inventory only sees `PROVISIONING`.

C. Indefinite `PROVISIONING` is not honest on current operator surface: it reads as active work. Divergence parking prevents relocation and can recover after configuration reversion, but can also park forever when nobody reverts it. Durable blocker detail helps only consumers reading operation timeline.

D. Trap was real: exact downstream 409 code could previously select free infinite parking. `authored` closes it. RPC serialization cannot preserve `TenancyStepError` prototype; IAM adapter reconstructs local errors using its own fixed classifications, not remote code. In-process tenancy code can construct the class; that is service-authored.

E. No test deletion found. Two existing tests were rewritten around newly real placement behavior and retain stronger assertions. Static declarations rise by ten, matching claimed 214→224 runtime delta. Absent/malformed proofs remain at `1558` and `1601`. Claimed intermediate 219 and executed counts cannot be independently reproduced from committed history.

F. Final lifecycle-CAS test correctly replaces stored object at `1803`. Stalled-worker test does not: successor update flows through fake Mongo’s in-place mutation and changes stalled engine’s reference. Therefore not every new second-writer test escaped trap.

G. Dated correction at `90–96` accurately narrows impact to re-driven placement. Old `placement_not_implemented` comparison at `102–111` accurately describes pre-lane behavior. File is new in this commit, so no prior committed file history existed; old sentence is preserved inside note. “Loudly, visibly” claim remains overstated because inventory renders blocked tenant as in-progress.

## Not execution-verified

No Jest/test commands run. Could not independently verify 214/219/224 executions, pass status, timer behavior, or mutation-test outcomes. Static diff, branch readers, fake harness semantics, and test preservation reviewed. Branch is currently behind `origin/integration/mtp` by three code-neutral context/log commits; requested three-file triple-dot diff remains unchanged.
