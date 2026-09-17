MANDATORY CROSS-ENGINE RE-REVIEW, round 2. You reviewed this branch read-only and returned `changes-required` with five HIGH and four MEDIUM. Claude has now closed the six assigned to it. Read-only again; do not write files.

This worktree is on `mtp/l1-platform-routes`. The work is now COMMITTED. Review `git diff origin/integration/mtp...HEAD` and `git log --oneline origin/integration/mtp...HEAD`.

What the implementer claims, per your findings:

1. HIGH breaker/404 -> closed with a `recordFailure: countsAgainstBreaker` classifier (platform-tenants.service.ts:375, classifier :466-478) excluding owner 4xx and unserved-handler while retaining transport/timeouts.
2. HIGH active-kid -> closed with a NEW `activeKidEnvKey` parameter on the shared signer (internal-service-jwt.ts:43, consumed :226-229).
3. HIGH ring grammar -> closed with a NEW `strictKeyRing: true` option (internal-service-jwt.ts:264-303, declared :53) that mirrors the tenancy verifier's grammar.
5. HIGH collapsed transport failures -> closed at the service (platform-tenants.service.ts:435-445, helper :108-116) mapping unserved -> 502 and exhausted transport -> 503. It deliberately did NOT touch `problem.filter.ts`.
6. MEDIUM override incoherence -> it SPLIT the answer: it REMOVED `_ISSUER`, `_AUDIENCE`, `_SUBJECT` from `services/tenancy/src/operator-assertion.ts:331-333` on the grounds that nothing anywhere sets them and each one, if set, refused every approval; and it KEPT `_MAX_TTL_SEC`, making the gateway read the ceiling and mint `min(120, configured)`.
7. MEDIUM malformed filter -> closed with `TENANT_ID_PATTERN.test()` at tenancy-command.controller.ts:137.
4, 8, 9 -> report-only by instruction.

JUDGE HARDEST ON THESE:

A. **Finding 6 removed three documented configuration knobs from a MERGED, enforcing verifier.** `docs/platform/multi-tenant-provisioning/delivery/contract-requests/l1-3.md` part 1 documents `_ISSUER`, `_AUDIENCE` and `_SUBJECT` as supported optional overrides. Verify the implementer's factual claim that nothing in the repository sets them (search root-anchored, and across `origin/mtp/*` lane branches, not just the trunk). Then judge: is removing them correct, or does it break a documented contract another cell might rely on? Does the doc need updating in this same change? Is there any deployment shape — a differently-named cell, a second gateway — where a fixed issuer/audience/subject is wrong?

B. **`internal-service-jwt.ts` is a SHARED gateway file with other callers.** Two new options were added to it (`activeKidEnvKey`, `strictKeyRing`). Enumerate every existing caller and confirm each is unaffected by the defaults. A shared signer changed for one consumer that silently alters another's behaviour is the defect shape this repo has paid for before.

C. **Finding 5 was closed at the service, not at the filter.** The implementer argues the four origins are already distinguishable as 404/502/503/504 and that carrying a machine-readable `code` would mean widening `problem.filter.ts`, which deliberately deletes `code` for status >= 500 and has a test pinning that. Judge whether status-code-only distinction genuinely satisfies RCA class 2 at this boundary, or whether a caller needs the code. Also verify its claim that the mapping survives `ProblemDetailsFilter` unchanged — it says it tested through the real filter.

D. **The breaker classifier is the highest-risk change here.** Verify it cannot be inverted: can any genuine downstream outage now be classified as "does not count", leaving the breaker permanently closed while tenancy is down? Enumerate what `countsAgainstBreaker` returns false for and check each against a real failure mode. A breaker that never opens is as bad as one that opens too easily, and it fails in the direction nobody notices.

E. **An observability leak the implementer flagged itself:** `recordApiGatewayDownstreamCommandFailure` still fires for legitimate 404s, so the failure metric overstates tenancy failures even though the breaker no longer counts them. Judge severity — is a metric that reports normal operation as failure an RCA class 2 instance in the observability plane, or acceptable?

F. **A stale build artifact bit this lane and it is not a repo change.** The implementer reports `libs/internal-rpc/dist` was stale — the `recordFailure` hook existed in source but not in the built artifact that api-gateway and jest resolve — so `pnpm --filter @veyviz/internal-rpc build` was required first. `dist` is gitignored. Judge whether anything in the repo protects the next lane from compiling green against an old signature, and whether that deserves a gate.

G. **Test counts rose (api-gateway 878->892, tenancy 228->231). Verify nothing was deleted or weakened.** Spot-check the specs the fixes touched, especially the `KNOWN LIMITATION` test that was replaced. Also verify the implementer's own report that one new test leaked `process.env` and poisoned a neighbour until wrapped in try/finally — confirm the fix is real and no other new test has the same shape.

Binding rules: RCA class 1 heavy client at module scope; class 2 failure rendered as success/empty, absent/refused/unreachable distinguishable AT ORIGIN; class 3 gate that fails open, or a gate weakened without its rule moving in the same PR; class 4 config that changes nothing. Human and machine authentication are separate systems; a machine identity must never stand in for a human approving a tenant. Lane ownership: `services/api-gateway/src/api/platform/**`, `services/api-gateway/src/common/internal-service-jwt.ts`, `services/tenancy/**`. NOT `libs/**`, NOT `tools/**`, NOT `src/dto/**`.

Deliverables:
1. Verdict: `approve` | `changes-required` | `block`.
2. Per round-1 finding 1-9: genuinely closed / not closed / report-only, with file:line.
3. Explicit answers to A-G, one short paragraph each.
4. Any NEW finding the fixes introduced, with severity and file:line.
5. Which findings you could not verify by execution, so they can be test-confirmed.
6. If nothing at a severity, say so. Do not pad.

Be adversarial. A round-2 review that rubber-stamps round-1's fixes is worthless.
