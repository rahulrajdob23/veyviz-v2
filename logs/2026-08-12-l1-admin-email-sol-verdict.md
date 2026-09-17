# mtp/l1-admin-email (88ae1ccd) — codex gpt-5.6-sol verdict (read-only, xhigh)

Reviewed from E:/vw/review-l2-inv pinned at 88ae1ccd · 2026-08-12 · verdict: changes-required
Raw run: E:/vw/.review-scratch/l1-admin-email-verdict.txt (1235479 bytes)

## Verdict

changes-required

No. Literal `88ae1ccd` tree lacks IAM invitation handlers, so dispatch fails loudly with `tenancy_identity_command_unserved`; it does not silently pass. After merging onto integration, handlers exist and current IAM sends to normalized stored address. Still, lane cannot guarantee “exactly one invitation to exactly that address”: retries may send multiple emails—only one link remains redeemable—and malformed successful replies can falsely record dispatch.

## Findings

- HIGH — successful reply is not bound to requested address. Any object containing `success: true` passes without validating echoed `tenantId`, `email`, `role`, or `status`. Existing test even accepts `{ success: true, status: 'pending' }`. A skewed reply naming another address—or no address—records `invitation_dispatched` silently. Validate complete reply against request. [iam-identity-provisioner.ts:619](</E:/vw/review-l2-inv/services/tenancy/src/iam-identity-provisioner.ts:619>), [iam-identity-provisioner.spec.ts:718](</E:/vw/review-l2-inv/services/tenancy/src/iam-identity-provisioner.spec.ts:718>)

- HIGH — pre-change DRAFT becomes unrecoverable, not merely conflicted. Old key fails fingerprint comparison; new key cannot adopt because `createIdempotencyKey` differs, then loses to slug uniqueness. No operator retry works. This strands the DRAFT until database repair. Fingerprint inclusion is correct—the alternative risks inviting the wrong person—but upgrade handling/backfill or explicit cleanup is required. [tenancy.service.ts:371](</E:/vw/review-l2-inv/services/tenancy/src/tenancy.service.ts:371>), [tenancy.service.ts:449](</E:/vw/review-l2-inv/services/tenancy/src/tenancy.service.ts:449>), [tenancy.service.ts:457](</E:/vw/review-l2-inv/services/tenancy/src/tenancy.service.ts:457>)

- HIGH — unknown IAM reason is logged verbatim. Unmapped reason is, by definition, outside tenancy’s safe allowlist, yet interpolation writes it directly to logs. A later IAM/provider error containing recipient or credential material leaks it. Log mapped code only; sanitize unknown text. [iam-identity-provisioner.ts:191](</E:/vw/review-l2-inv/services/tenancy/src/iam-identity-provisioner.ts:191>), [iam-identity-provisioner.ts:627](</E:/vw/review-l2-inv/services/tenancy/src/iam-identity-provisioner.ts:627>)

- LOW — `express` ruling: lane’s nuanced claim is correct. Tests can pass through pnpm’s hoisted layout, but `express` remains undeclared despite runtime imports. Installer-layout dependency remains real. [package.json:32](</E:/vw/review-l2-inv/services/api-gateway/package.json:32>), [main.spec.ts:1](</E:/vw/review-l2-inv/services/api-gateway/src/main.spec.ts:1>)

- LOW — generator workaround is correct; generator defect needs `tools/architecture` owner. Scanner applies regex to raw TypeScript, including comments. Removing decorator-shaped comment avoids false ownership without weakening gate; proper fix is comment stripping or AST parsing. [generate-architecture-inventory.mjs:300](</E:/vw/review-l2-inv/tools/architecture/generate-architecture-inventory.mjs:300>)

- `WAITING_CONFIGURATION` parking is correct. Due rows are reclaimed every 30 seconds, so deploy or mounted-secret correction clears it automatically. No separate sweep needed. [tenant-operation.engine.ts:1376](</E:/vw/review-l2-inv/services/tenancy/src/tenant-operation.engine.ts:1376>), [tenant-operation.engine.ts:1997](</E:/vw/review-l2-inv/services/tenancy/src/tenant-operation.engine.ts:1997>)

- Unmapped refusal behavior is bounded, not infinite: eight attempts, then `tenancy_attempts_exhausted`, retaining `invitation_reply_malformed`. All current IAM reasons are mapped; future permanent reason would still require manual recovery. LOW under owner’s bar because no current reply reaches default. [tenant-operation.engine.ts:1267](</E:/vw/review-l2-inv/services/tenancy/src/tenant-operation.engine.ts:1267>), [tenant-operation.engine.ts:2115](</E:/vw/review-l2-inv/services/tenancy/src/tenant-operation.engine.ts:2115>)

- Separate `AdministratorInvitation` seam is right. It keeps human data out of realm/client/role converge requests. Required-at-door/optional-in-schema is fail-loud, but pre-change recovery remains finding above.

- Credential review: no password, action token, client secret, or invitation URL enters tenancy storage, operation evidence, request errors, or normal logs. Tenancy sends email, role, operation ID, actor, and existing internal-service token; Keycloak owns token minting and mailing. Unknown-reason logging is sole leak path found.

- Mutation labels are honest: M23/M24 fail during TypeScript compilation before tests execute. Archive reports 26 mutations, 0 GREEN, 0 ERROR; self-test detects one planted GREEN and one application ERROR.

- No `node_modules` exists in root, tenancy, or gateway. I did not rerun tests, typecheck, or gates. Reviewed archived outputs only; no pod, Keycloak, SMTP, inbox, or live delivery proof.
