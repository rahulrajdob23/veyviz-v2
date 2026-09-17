 one NVR: signup → enrol
docs\platform\multi-tenant-provisioning\delivery\04-lane-handoffs.md-134-→ discover → match → video arriving → calibrate → AI live; identity-chain negatives;
docs\platform\multi-tenant-provisioning\delivery\04-lane-handoffs.md-135-laptop-sleep honesty drill.
--
docs\platform\multi-tenant-provisioning\delivery\04-lane-handoffs.md-163-**Read pack 13 § 5 before writing a single adapter line.** The merged `PaymentProvider`
docs\platform\multi-tenant-provisioning\delivery\04-lane-handoffs.md-164-is one-off only — no subscription, no mandate, no renewal, no cancellation. Building a
docs\platform\multi-tenant-provisioning\delivery\04-lane-handoffs.md-165-Razorpay adapter against it produces a product that can charge a customer exactly once.
docs\platform\multi-tenant-provisioning\delivery\04-lane-handoffs.md-166-The fix is additive (`RecurringPaymentProvider extends PaymentProvider` + five events),
docs\platform\multi-tenant-provisioning\delivery\04-lane-handoffs.md:167:goes through L0, and is a **sol-implements / opus-reviews** pairing.
docs\platform\multi-tenant-provisioning\delivery\04-lane-handoffs.md-168-
docs\platform\multi-tenant-provisioning\delivery\04-lane-handoffs.md-169-**Two non-negotiables on this path:** a customer landing on the success URL proves
docs\platform\multi-tenant-provisioning\delivery\04-lane-handoffs.md-170-nothing — only a signature-verified webhook written to the inbox before any side effect
docs\platform\multi-tenant-provisioning\delivery\04-lane-handoffs.md-171-may activate or renew; and subscription events must be applied by **provider timestamp
docs\platform\multi-tenant-provisioning\delivery\04-lane-handoffs.md-172-with an idempotency key, never by arrival order** (a `renewal_succeeded` arriving after
docs\platform\multi-tenant-provisioning\delivery\04-lane-handoffs.md-173-a `mandate_revoked` must not reactivate a tenant).
docs\platform\multi-tenant-provisioning\delivery\04-lane-handoffs.md-174-
docs\platform\multi-tenant-provisioning\delivery\04-lane-handoffs.md:175:**Gate bundle:** L0 bundle + integration-hub + dispatcher builds/tests + container-boot
docs\platform\multi-tenant-provisioning\delivery\04-lane-handoffs.md-176-proof on first merge.
docs\platform\multi-tenant-provisioning\delivery\04-lane-handoffs.md-177-**Done:** webhook forgery/replay **and out-of-order** drills green per adapter (a
docs\platform\multi-tenant-provisioning\delivery\04-lane-handoffs.md-178-`renewal_succeeded` arriving after a `mandate_revoked` must not reactivate); ledger
docs\platform\multi-tenant-provisioning\delivery\04-lane-handoffs.md-179-property test (no activation without a recorded payment); the SMTP-kill drill shows
--
docs\platform\multi-tenant-provisioning\delivery\04-lane-handoffs.md-206-getting it wrong costs a business customer their input credit. Validate the 15-character
docs\platform\multi-tenant-provisioning\delivery\04-lane-handoffs.md-207-format and check digit locally; do not block signup on a GSTN API call. A grant a customer
docs\platform\multi-tenant-provisioning\delivery\04-lane-handoffs.md-208-holds is shown to that customer with its reason and end date; hiding it invites the
docs\platform\multi-tenant-provisioning\delivery\04-lane-handoffs.md-209-support ticket that starts "why did my cameras stop".
docs\platform\multi-tenant-provisioning\delivery\04-lane-handoffs.md:210:**Gate bundle:** L0 bundle + web lint/tests + i18n + rate-limit/abuse tests.
docs\platform\multi-tenant-provisioning\delivery\04-lane-handoffs.md-211-**Done:** G7: ten consecutive staged drills, P95 ≤ 10 min recorded (this is what makes
docs\platform\multi-tenant-provisioning\delivery\04-lane-handoffs.md-212-the promise sayable); kill-switch, unverified-email, and full-cell negatives.
docs\platform\multi-tenant-provisioning\delivery\04-lane-handoffs.md-213-
docs\platform\multi-tenant-provisioning\delivery\04-lane-handoffs.md-214-## L9 — Mobile

2026-08-11T12:53:38.552785Z ERROR codex_models_manager::manager: failed to renew cache TTL: missing field `base_instructions` at line 94 column 5
exec
"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command "rtk proxy powershell -NoProfile -Command \"Get-Content 'docs/platform/multi-tenant-provisioning/delivery/04-lane-handoffs.md' | Select-Object -Skip 28 -First 42\"" in E:\vw\review-routes
 succeeded in 679ms:

## L1 â€” Tenancy control plane

**Mission:** packs 01 + 03 (saga engine + catalog projection; identity steps execute in
L2's services via RPC) **+ pack 13 WI-1/2/3/4/9/11 â€” the plan catalogue, the entitlement
resolver, the snapshot, its projection surface, grants, and the lapse ladder.**

**Pack 13 is not optional polish and its P0 is one line:** `tenancy.service.ts:420`
accepts any non-empty string as `planId`, so today `planId: "banana"` provisions a
tenant. `entitlementRevision` (`tenant.model.ts:73`) is a counter with no snapshot behind
it â€” `libs/contracts/src/tenancy-commands.ts:124` already names "the single-writer
entitlement snapshot (WI-5)" that nothing computes. Build the catalogue and the resolver
before anything else in this lane consumes `planId`. **`resolveEntitlement` is opus work
at xhigh with a sol review** â€” its precedence order (holds remove, grants only add,
subscription, plan) is the whole security argument, and a grant that could reduce a limit
or lift a compliance hold is a data-loss bug wearing a pricing hat.

**Owner decisions taken 2026-08-09 and binding on this lane:** there is **no free tier**
â€” only monthly and yearly subscriptions, so seed no free plan. Grace is **3 days**, then
everything stops. Free access exists **only** as a super-admin grant
(`platform.subscriptions.grant`), trial or sponsored, with a **configurable, mandatory
end date** â€” a perpetual grant must not be expressible.

**WI-12 is a cross-pack correction this lane owns:** pack 06 WI-2 (certificates refused,
not revoked, on suspend) is correct; pack 11 rule 2 said "revokes" and has been corrected
in the document. Implement the pack 06 semantics. With a 3-day grace, revoking device
certificates on non-payment means re-enrolling every box â€” an engineer visit per site to
recover from an expired card.
**Key intrinsics:** collections and state machines exactly as pack 01 WI-2/WI-3 (states,
operation fields, claim/lease copied from the IAM outbox pattern); import-parity test
(tenancy DB â†’ projection == today's Helm helpers, field-for-field) is the keystone
proof; consumer switchovers one flag per consumer in pack 03 WI-4 order, and the
reports rule + chart validator update ride the same PR (C2/C11).
**Consumes:** L2 handlers (`iam.keycloak.ensure-*`, `iam.tenant.bootstrap-roles`),
L0 contract set. **Provides:** `tenancy.catalog.get` + the shared cached client spec
(implemented by L0 in libs/shared).
**Gate bundle:** L0 bundle + `pnpm --filter @veyviz/tenancy build && pnpm --filter @veyviz/tenancy test` + `pnpm run check:tenant-isolation` + helm parity (`node tools/deploy/audit-helm-runtime-bundle-parity.mjs --enforce`) + the container-boot proof on first merge.
**Done:** G1 then G3 evidence: staged failure-injection matrix green; duplicate-create
idempotent; kill-and-resume at every step; four imported tenants byte-identical
projection.

## L2 â€” Identity & IAM

exec
"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command "rtk proxy rg -n \"kind that is not a rejection|arrange.*, not.*reject|malformed row RESOLVES|validation used to run\" services\\api-gateway\\src\\api\\platform\\platform-tenants.service.spec.ts" in E:\vw\review-routes
 succeeded in 332ms:
292:   * `arrange`, not `reject`: the malformed row RESOLVES. That row is the point of round 5 —
293:   * validation used to run after `call` returned, so the breaker had already recorded a success

exec
"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command "rtk proxy powershell -NoProfile -Command \"Get-Content 'services/api-gateway/src/api/platform/platform-tenants.service.spec.ts' | Select-Object -Skip 275 -First 25\"" in E:\vw\review-routes
 succeeded in 793ms:

  /* -------------------------------------------------------------------------------------------
   * One row per error kind, with BOTH answers stated â€” and several answer differently.
   * That difference is the whole point: the breaker asks "is tenancy sick?", the counter asks
   * "did the caller's command fail?". Round 2 made the counter record every rejection (inflating
   * it with ordinary 404s); round 3 over-corrected and made it borrow the breaker's predicate,
   * which hid unserved commands, internal 401/403, 408 and 429 â€” every one a failure the operator
   * suffered, all of which reach the browser as a 5xx. Collapsing the two predicates back into one
   * fails a named row here whichever direction it is collapsed in.
   *
   * ROUND 5 widened it to the BOUNDARIES rather than only the middle. The rows added here are the
   * ones the earlier table left untested: 401 and 408 (the other side of the `call-refused` line),
   * 409 (the other member of `domain-refusal`, which had only ever been proved through 404), an
   * owner-stated 500 and a real timeout (both `owner-fault` by two different routes), and the kind
   * that is not a rejection at all â€” a reply that arrives intact and cannot be used.
   *
   * `arrange`, not `reject`: the malformed row RESOLVES. That row is the point of round 5 â€”
   * validation used to run after `call` returned, so the breaker had already recorded a success
   * and the telemetry catch never ran, while the operator got a 502.
   * ---------------------------------------------------------------------------------------- */
  const CLASSIFICATION_TABLE = [
    {
      kind: 'an unserved command â€” no @MessagePattern on the owner',
      arrange: () =>
        upstreamRejects(

exec
"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command "rtk proxy rg -n \"ROUND 5 widened|owner-stated 500|malformed row RESOLVES|validation used to run after\" services\\api-gateway\\src\\api\\platform\\platform-tenants.service.spec.ts; rtk proxy rg -n \"assertInternalRpcTenantConsistency\\(request\\)|return executeInternalRpc|createNestTcpInternalRpcTransport\" services\\api-gateway\\src\\common\\internal-rpc-client.ts" in E:\vw\review-routes
 succeeded in 396ms:
286:   * ROUND 5 widened it to the BOUNDARIES rather than only the middle. The rows added here are the
289:   * owner-stated 500 and a real timeout (both `owner-fault` by two different routes), and the kind
292:   * `arrange`, not `reject`: the malformed row RESOLVES. That row is the point of round 5 —
293:   * validation used to run after `call` returned, so the breaker had already recorded a success
373:      kind: 'an owner-stated 500',
54:export function createNestTcpInternalRpcTransport(
58:    assertInternalRpcTenantConsistency(request);
73:  assertInternalRpcTenantConsistency(request);
75:  return executeInternalRpc<TResponse>(
76:    createNestTcpInternalRpcTransport(client),

codex
Verdict: `changes-required`

Round-5 findings:

- MEDIUM — genuinely closed. Validation rejects at [platform-tenants.service.ts:416](E:/vw/review-routes/services/api-gateway/src/api/platform/platform-tenants.service.ts:416). `executeInternalRpc` catches at [execute.ts:87](E:/vw/review-routes/libs/internal-rpc/src/execute.ts:87), skips `recordSuccess()` at `:85`, then records failure at `:94`.
- LOW — genuinely closed. Provenance corrected at [l1-6.md:6](E:/vw/review-routes/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l1-6.md:6) and `:59-62`. Rename complete: no remaining `l1-4` references; other lanes genuinely own `l1-4` and `l1-5`.

New/open findings:

- LOW — tenant-consistency preflight now poisons downstream breaker. `sendNestTcpInternalRpc` previously checked outside execution at [internal-rpc-client.ts:73](E:/vw/review-routes/services/api-gateway/src/common/internal-rpc-client.ts:73); new path reaches only transport check at `:58`. Five gateway-created mismatches can open shared breaker despite zero downstream sends. Fix: preserve preflight outside `executeInternalRpc`.
- LOW, class-3 — restored classification remains deletion-proof green. Branch at [platform-tenants.service.ts:569](E:/vw/review-routes/services/api-gateway/src/api/platform/platform-tenants.service.ts:569) has no direct classifier assertion. Add direct classification test; policy maps need not diverge.
- LOW — stale test commentary still says malformed response is not a rejection and validation runs after `call()` at [platform-tenants.service.spec.ts:289](E:/vw/review-routes/services/api-gateway/src/api/platform/platform-tenants.service.spec.ts:289). False at final tip.

A. Yes. All five validators pass through `sendAndValidate`. Recognized malformed reply rejects before `recordSuccess()` and reaches catch at `execute.ts:87`; failure records at `:94`. Timeout winning also skips success. Banked failures no longer clear.

B. No contract request owed. “Response-validator hook” is sloppy terminology, but transport already includes non-network tenant validation. Decorating its promise so it resolves only with usable `T` fits existing operation boundary. Full usable-response attempt consuming timeout budget is coherent. Cast at `:416-417` is type smell, not stealth L0 contract change.

C. Observable delta: mismatching call still fails closed before `client.send`; no cross-tenant request or leak. New behavior: mismatch classifies as `owner-fault`, increments downstream-failure telemetry, adds breaker failure, and after five incidents blocks every platform-tenancy route with `503 CIRCUIT_OPEN` for 30 seconds. Incorrect classification: gateway programming error treated as tenancy sickness.

D. Verifier’s reading controls. At `20bbd43d`, green 70/70 primarily proved round headline row unreachable, not deletion acceptable. Current external behavior stayed equivalent only because both `malformed-reply` and `owner-fault` rows equal `true`. Named classification is intended invariant; deletion-proof green is class-3 coverage hole. Directly test classifier result—do not manufacture policy divergence.

E. Executable branch restored byte-for-byte: same three lines, same position before unserved/status classification. Surrounding comments changed. No semantic change versus `35a6fca3`; `20bbd43d` temporarily changed internal classification to `owner-fault`.

F. No assertion deleted or weakened. Spec diff removes five stale comment lines plus `opensBreaker: false`, replaces with `true`, then adds one test. Banked-failures test seeds four failures, supplies malformed fifth, then requires next call be `CIRCUIT_OPEN`; moving validation outside makes it red, so it detects reset regression. It cannot uniquely distinguish internal `0` from retained `4`; table row separately guards non-count policy. Static delta supports 918→919, but execution remains unverified.

G. Exact scope: renamed contract request, platform service, platform service spec. Nothing else. `libs/internal-rpc` tree hash identical at both tips: `1394838c0c5598cebfe6fe36224bb8ba5b031d67`.

Execution needed: focused 70-test spec, full API Gateway 919/919 across 116 suites, claimed tenancy 231/231, build/lint, and mutation proofs. Both root and gateway `node_modules` absent, so none runnable here. Static `git diff --check` passed; worktree clean.
tokens used
223,428
Verdict: `changes-required`

Round-5 findings:

- MEDIUM — genuinely closed. Validation rejects at [platform-tenants.service.ts:416](E:/vw/review-routes/services/api-gateway/src/api/platform/platform-tenants.service.ts:416). `executeInternalRpc` catches at [execute.ts:87](E:/vw/review-routes/libs/internal-rpc/src/execute.ts:87), skips `recordSuccess()` at `:85`, then records failure at `:94`.
- LOW — genuinely closed. Provenance corrected at [l1-6.md:6](E:/vw/review-routes/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l1-6.md:6) and `:59-62`. Rename complete: no remaining `l1-4` references; other lanes genuinely own `l1-4` and `l1-5`.

New/open findings:

- LOW — tenant-consistency preflight now poisons downstream breaker. `sendNestTcpInternalRpc` previously checked outside execution at [internal-rpc-client.ts:73](E:/vw/review-routes/services/api-gateway/src/common/internal-rpc-client.ts:73); new path reaches only transport check at `:58`. Five gateway-created mismatches can open shared breaker despite zero downstream sends. Fix: preserve preflight outside `executeInternalRpc`.
- LOW, class-3 — restored classification remains deletion-proof green. Branch at [platform-tenants.service.ts:569](E:/vw/review-routes/services/api-gateway/src/api/platform/platform-tenants.service.ts:569) has no direct classifier assertion. Add direct classification test; policy maps need not diverge.
- LOW — stale test commentary still says malformed response is not a rejection and validation runs after `call()` at [platform-tenants.service.spec.ts:289](E:/vw/review-routes/services/api-gateway/src/api/platform/platform-tenants.service.spec.ts:289). False at final tip.

A. Yes. All five validators pass through `sendAndValidate`. Recognized malformed reply rejects before `recordSuccess()` and reaches catch at `execute.ts:87`; failure records at `:94`. Timeout winning also skips success. Banked failures no longer clear.

B. No contract request owed. “Response-validator hook” is sloppy terminology, but transport already includes non-network tenant validation. Decorating its promise so it resolves only with usable `T` fits existing operation boundary. Full usable-response attempt consuming timeout budget is coherent. Cast at `:416-417` is type smell, not stealth L0 contract change.

C. Observable delta: mismatching call still fails closed before `client.send`; no cross-tenant request or leak. New behavior: mismatch classifies as `owner-fault`, increments downstream-failure telemetry, adds breaker failure, and after five incidents blocks every platform-tenancy route with `503 CIRCUIT_OPEN` for 30 seconds. Incorrect classification: gateway programming error treated as tenancy sickness.

D. Verifier’s reading controls. At `20bbd43d`, green 70/70 primarily proved round headline row unreachable, not deletion acceptable. Current external behavior stayed equivalent only because both `malformed-reply` and `owner-fault` rows equal `true`. Named classification is intended invariant; deletion-proof green is class-3 coverage hole. Directly test classifier result—do not manufacture policy divergence.

E. Executable branch restored byte-for-byte: same three lines, same position before unserved/status classification. Surrounding comments changed. No semantic change versus `35a6fca3`; `20bbd43d` temporarily changed internal classification to `owner-fault`.

F. No assertion deleted or weakened. Spec diff removes five stale comment lines plus `opensBreaker: false`, replaces with `true`, then adds one test. Banked-failures test seeds four failures, supplies malformed fifth, then requires next call be `CIRCUIT_OPEN`; moving validation outside makes it red, so it detects reset regression. It cannot uniquely distinguish internal `0` from retained `4`; table row separately guards non-count policy. Static delta supports 918→919, but execution remains unverified.

G. Exact scope: renamed contract request, platform service, platform service spec. Nothing else. `libs/internal-rpc` tree hash identical at both tips: `1394838c0c5598cebfe6fe36224bb8ba5b031d67`.

Execution needed: focused 70-test spec, full API Gateway 919/919 across 116 suites, claimed tenancy 231/231, build/lint, and mutation proofs. Both root and gateway `node_modules` absent, so none runnable here. Static `git diff --check` passed; worktree clean.
