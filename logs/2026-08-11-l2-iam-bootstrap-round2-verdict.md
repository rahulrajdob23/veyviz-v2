# mtp/l2-iam-bootstrap - round-2 cross-engine re-review (codex sol, read-only, xhigh)

Run 2026-08-11 from E:/vw/l2-identity against tip cae5eee7. Codex transcript was 913 KB; this
is the final verdict block, verbatim. Verdict: changes-required, one HIGH + three new MEDIUM.

Verdict: `changes-required`

No files changed.

## Blocking finding

HIGH — revision fence skipped on `unchanged` roles. [tenant-role-bootstrap.service.ts](<E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.ts:233>) bypasses `upsertRole` whenever permissions/name/description match; [plannedOutcome](<E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.ts:469>) ignores `entitlementRevision`. Reachable A→B→A race:

1. Revision A roles stored.
2. Older B RPC remains in flight after claim loss.
3. Successor reads revision A again, sees both roles “unchanged,” performs no CAS, reports revision A operation successful.
4. Older B RPC writes afterward because stored fence predates B.
5. No successor retry remains. `entitlement_revision_superseded` never fires.

Transient failure between role writes can leave roles stamped at different revisions while successor operation already reports success. Existing test is sequential newer-then-older, so it cannot expose this race: [tenant-role-bootstrap.service.spec.ts](<E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:417>).

Fix: revision mismatch must force CAS/stamp even when permissions match. Only same permissions plus same revision qualifies as `unchanged`.

## Round-1 disposition

| # | Status | Evidence |
|---|---|---|
| 1 | Genuinely closed | Required input/snapshot revision: [billing-entitlements.ts](<E:/vw/l2-identity/libs/contracts/src/billing-entitlements.ts:264>), [snapshot schema](<E:/vw/l2-identity/libs/contracts/src/billing-entitlements.ts:299>), exact equality: [tenant-role-bootstrap.service.ts](<E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.ts:422>). |
| 2 | Not closed | CAS exists at [iam.service.ts](<E:/vw/l2-identity/services/iam/src/domain/iam.service.ts:1308>), but unchanged roles bypass it at [tenant-role-bootstrap.service.ts](<E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.ts:233>). Race above survives. |
| 3 | Report-only | L0 contract ownership deviation remains, orchestrator-authorized: [iam-commands.ts](<E:/vw/l2-identity/libs/contracts/src/iam-commands.ts:20>). Shared-command functional half closed at IAM [controller](<E:/vw/l2-identity/services/iam/src/iam.controller.ts:93>) and tenancy [adapter](<E:/vw/l2-identity/services/tenancy/src/identity-provisioner.ts:38>). |
| 4 | Report-only | Required L0 entitlement-contract and generated-catalog edits remain: [billing-entitlements.ts](<E:/vw/l2-identity/libs/contracts/src/billing-entitlements.ts:264>), [internal-command-catalog.ts](<E:/vw/l2-identity/libs/contracts/src/generated/internal-command-catalog.ts:124>). |
| 5 | Genuinely closed | Unconfigured, unreachable, refused separated at origin: [reason codes](<E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.ts:105>), [reader handling](<E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.ts:372>). |
| 6 | Genuinely closed | Closed body allowlist: [iam.controller.ts](<E:/vw/l2-identity/services/iam/src/iam.controller.ts:103>). |
| 7 | Genuinely closed | UUID validation and durable audit use: [tenant-role-bootstrap.service.ts](<E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.ts:207>), [audit record](<E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.ts:323>). Grammar drift remains separate finding below. |
| 8 | Genuinely closed | Reserved-key guard before writes: [iam.service.ts](<E:/vw/l2-identity/services/iam/src/domain/iam.service.ts:2793>); zero-write proof: [tenant-role-bootstrap.service.spec.ts](<E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:634>). |

## A–F

**A.** No-session fall-through exists: [iam.service.ts](<E:/vw/l2-identity/services/iam/src/domain/iam.service.ts:1458>) returns `handler()` at line 1465. Delete/insert comment at lines 1347–1352 matches behavior: outside transaction, only duplicate-key is swallowed. Supported module normally provides the transaction outbox at [iam.module.ts](<E:/vw/l2-identity/services/iam/src/iam.module.ts:60>) and refuses unusable transaction topology at [live-reader-security-outbox.service.ts](<E:/vw/l2-identity/services/iam/src/domain/live-reader-security-outbox.service.ts:117>). Still insufficient: each role is a separate transaction, and `unchanged` bypasses the fence entirely. Saga explicitly admits abandoned RPC bodies keep running at [tenant-operation.engine.ts](<E:/vw/l2-identity/services/tenancy/src/tenant-operation.engine.ts:832>). Finding 2 remains open.

**B.** Structural claim verified. Scanner recognizes only string literals or dotted members at [generate-architecture-inventory.mjs](<E:/vw/l2-identity/tools/architecture/generate-architecture-inventory.mjs:271>) and [line 301](<E:/vw/l2-identity/tools/architecture/generate-architecture-inventory.mjs:301>). Bare decorators remain at [iam.controller.ts](<E:/vw/l2-identity/services/iam/src/iam.controller.ts:122>), lines 133 and 144. All three commands are absent from generated catalog. Pre-existing HIGH class-3 hole: regeneration and `contracts:check` agree with the same incomplete inventory, so both stay green. Detection requires manual decorator-versus-catalog reconciliation, count regression, or the implementer’s targeted 293→292 mutation. Existing comment already admits it at [iam.controller.ts](<E:/vw/l2-identity/services/iam/src/iam.controller.ts:48>).

**C.** Breaking shared field, narrow current blast radius. Search run across `origin/integration/mtp` plus all 27 `origin/mtp/*` refs:

`git grep -E 'ResolvedEntitlementSnapshot|resolveEntitlementSnapshot|entitlementResolverInputSchema|entitlementResolutionSchema|EntitlementResolution'`

No runtime producer exists. Outside contract implementation, only [recurring-billing-entitlements.test.mjs](<E:/vw/l2-identity/tools/contracts/recurring-billing-entitlements.test.mjs:106>) calls resolver on trunk/lane refs. Current lane additionally consumes resolution in IAM and manually constructs snapshots in its new spec. Every future or out-of-repo producer must add required field; change is genuinely breaking despite small current blast radius.

**D.** Verified. Requested `git diff --stat -- libs/contracts/src/generated/internal-command-catalog.ts` returned empty. Read-only in-memory regeneration produced `INVENTORY_SEMANTIC_MATCH`, 293 patterns, and `CATALOG_BYTE_MATCH`. Writer command not invoked.

**E.** Static round-2 declaration counts:

- IAM package: 181→192; runtime claim 189→200 has same +11.
- `tenant-role-bootstrap.service.spec.ts`: 17→26.
- `iam.controller.spec.ts`: 15→17.
- Tenancy package: 210→211; runtime claim 213→214 has same +1.
- `iam-identity-provisioner.spec.ts`: 20→21.
- Contracts file: 17→18.

No test declaration deleted. One assertion narrowed from total audit silence to no `iam.role.upsert`; necessary for new correlation audit, while zero-role-write property remains. User/password assertions refactored into equivalent predicate plus mutation test. Exact runtime totals and eleven observed red/green mutations remain execution-unverified.

**F.** Direct IAM→tenancy source import would violate service boundary. Byte-copying grammar is not sufficient boundary discipline. Regexes are identical today at [tenant.model.ts](<E:/vw/l2-identity/services/tenancy/src/models/tenant.model.ts:29>) and [tenant-role-bootstrap.service.ts](<E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.ts:151>), but no parity gate exists. They can silently drift. Shared wire grammar belongs in `libs/contracts`.

## New findings introduced by fixes

- MEDIUM — revision fence caller-controlled. [iam.service.ts](<E:/vw/l2-identity/services/iam/src/domain/iam.service.ts:1268>) reads `entitlementRevision` from generic role input despite comment claiming only bootstrap supplies it. Raw internal paths reach it through [iam.controller.ts](<E:/vw/l2-identity/services/iam/src/iam.controller.ts:307>) and demo bootstrap at [iam.service.ts](<E:/vw/l2-identity/services/iam/src/domain/iam.service.ts:952>). An internal caller can stamp an arbitrarily high revision and prevent authoritative entitlement convergence. Pass fence as private method option or dedicated bootstrap-only method.

- MEDIUM — duplicate-key reason misclassified. CAS catch treats every duplicate as “newer revision” at [iam.service.ts](<E:/vw/l2-identity/services/iam/src/domain/iam.service.ts:1323>), but schema also has unique `(tenantId,name)` at [iam-role.model.ts](<E:/vw/l2-identity/services/iam/src/models/iam-role.model.ts:38>). A permanent name collision becomes retryable `entitlement_revision_superseded`. Re-read role and prove higher revision, or inspect exact failing index.

- MEDIUM — duplicated aggregate grammar can drift. See F.

## Execution gaps

Orchestrator must confirm:

- IAM 200, tenancy 214, contracts 18.
- Eleven mutation red/green observations.
- Real Mongo replica-set CAS behavior and duplicate-index discrimination.
- A→B→A overlapping saga test, including failure between two role writes.
- Generic role input cannot control revision fence after fix.
- Nest TCP preservation of reader 4xx as terminal refusal.
