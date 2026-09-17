# Pack 05 — Platform RBAC, JIT Support Access, Audited Tenant Entry

**Outcome:** Veyviz staff have real platform roles with granular permissions; entering a
customer tenant requires a reason, an approval where policy demands it, and a time-boxed
grant; every action records both the operator and the tenant acted upon; access expires
by itself. No staff member is ever modelled by copying their user into customer realms
again.

**Depends on:** Pack 01. **Gates:** every write action in Pack 02's portal and every
destructive action in Pack 06.

## Current state (verified)

- **No cross-tenant principal exists**: every IAM binding carries exactly one tenantId
  (`iam-principal-binding.model.ts:13`); there is no "all tenants" scope value; every
  service health contract hardcodes `crossTenantVisibilityClaimed: false`
  (`libs/contracts/src/health/health-contract.ts:48`).
- The documented super-admin practice is **per-realm rebinding** of the same human
  (`docs/architecture/phase-12o-admin-superadmin-rbac-readiness.md:22-59`) — N realms,
  N users, N bindings. This pack retires that practice for staff.
- Coarse roles come from Keycloak JWT claims via string membership
  (`roles.guard.ts:16-37`); fine-grained permissions come from IAM bindings resolved by
  `{tenantId, principalType, principalId}` (`iam.service.ts:1949-1956`) — the two are
  linked only by naming convention.
- The reserved `platform` governance tenant already gates the global permission catalog
  (`iam.service.ts:767-787`) — the natural home for platform-scope bindings (C3).
- Audit sinks exist: policy-audit's per-tenant hash chain
  (`policy-audit-runtime.service.ts:59-63`) and IAM already records role mutations
  through it (`iam.service.ts:1173-1179`).
- Session control primitives exist: `iam.user-sessions.logout` / `logout-all` commands
  and tenant-scoped `session_revocations`.

## Work items

### WI-1 — Platform permission set and roles

- Seed into the `platform` IAM tenant (through the existing catalog-governance path):
  `platform.tenants.view/create/approve/suspend/delete`,
  `platform.entitlements.manage`, `platform.placement.manage`,
  `platform.support_access.request/approve`, `platform.break_glass.execute`,
  `platform.ai.manage`, `platform.redis_publishers.manage`, `platform.audit.view`,
  `platform.operations.retry`.
- Roles (bindings in the `platform` tenant, principals from the **operator realm**
  only): platform-viewer, tenant-provisioner, support-engineer, security-admin,
  ai-operator, entitlement-admin, incident-commander, break-glass-approver.
- Gateway: `/api/platform/**` resolves permissions against `tenantId: 'platform'`
  for operator-realm principals; customer-realm principals get 404 on the whole area.

### WI-2 — Support-access grants (JIT)

`SupportAccessGrant` in tenancy: `principalId`, `tenantId`, `scope`
(read-only | admin | named permission set, optional site/camera narrowing), `reason`,
`ticketRef`, `approvedBy`, `startsAt`, `expiresAt` (≤ policy max, default short),
`revokedAt`. Owner decision **D6** sets defaults: approval quorum (self-approve for
read-only vs. second-person for admin), max duration, whether the tenant sees grants.
Tenant aggregate carries `supportAccessPolicy` so a customer contract can demand
stricter rules per tenant.

Step-up: grant issuance requires fresh authentication (Keycloak re-auth / max-age
check on the operator token).

### WI-3 — Acting-tenant assertion

- The gateway mints a short-lived internal assertion when an operator with an active
  grant selects a tenant: `{operatorSub, actingTenantId, grantId, permissions,
  scopeNarrowing, exp, jti}`. TTL minutes; renewed silently while the grant lives;
  dies with the grant.
- Downstream tenant resolution accepts this assertion as the tenant source for the
  request — the operator's home identity is **never** rewritten and no user is created
  in the customer realm.
- Audit: policy-audit entries gain `actorPrincipal` + `effectiveTenant` + `grantId` for
  every action taken under an assertion. (Additive schema change to the policy-audit
  entry — coordinate with its hash chain.)
- Session cut: revoking the grant revokes the assertion jti (gateway-side denylist with
  TTL = assertion TTL), so access ends mid-session, not at next login.

### WI-4 — Portal UX

- Tenant entry dialog: reason + ticket reference mandatory; shows scope and expiry.
- Permanent banner while acting in a tenant: operator name, tenant, expiry countdown,
  "leave now". Strings en+ar.
- Grant queue for approvers (Pack 02's operations queue gains this).

### WI-5 — Retire per-realm staff rebinding

Migration: enumerate staff bindings in customer tenants (IAM query), replace with
platform roles + standing or JIT grants per policy, delete the per-realm staff users.
The phase-12o practice doc gets a superseded banner pointing here.

## Repo gates this pack will trip

- C14 (new grant/assertion commands). `check:tenant-isolation:*`: the acting-tenant
  path is exactly the kind of shape the source gate polices — add rules asserting the
  assertion is validated (signature, expiry, jti) before it can set a request tenant,
  and that no code path accepts a client-supplied `actingTenantId` header without it.
- Policy-audit schema change is cross-service — additive only.

## Verification

- No grant → 403 with stable code on every tenant-scoped read via the portal.
- Grant expiry mid-session → next request refused; UI banner reflects it ≤ 30 s.
- Audit query for a drill session shows every action with both identities and the
  grant id, hash chain intact.
- A customer-realm admin cannot request, approve, or hold any platform permission
  (negative proof per role).
- Wrong-tenant write under a read-only grant refused.
