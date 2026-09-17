# Pack 04 — First-Admin Invitation and Credential Delivery

**Outcome:** the moment a tenant finishes provisioning, its first administrator receives
an invitation email with a one-time link, sets their own password, and lands in their
workspace — on web and on the phone. No password is ever generated for, stored for, or
sent to a human by the platform.

**Depends on:** Pack 03 (fires as the saga's final step), Phase 0 email enablement.
**Blocks:** Pack 09 (a signup that can't deliver credentials isn't self-service).

## Current state (verified in this repo, 2026-08-04)

**No runtime user-creation or invitation code exists anywhere.**

- `services/iam/src/clients/keycloak-admin.service.ts` has `listUsers`,
  `discoverTenantsByUserEmail`, session logout, `disableUser`, `deleteUser` — **no
  `createUser`, no invite, no password reset**.
- The IAM microservice exposes no create/invite/reset command
  (`services/iam/src/iam.controller.ts:311-416` — list/discover/sessions/disable/delete
  only).
- The web "register" page is Keycloak's hosted registration behind
  `kc_action: 'register'` (`apps/web/app/[locale]/register/register-client.tsx:36-43`),
  and the bootstrap script sets `registrationAllowed: false` on every realm
  (`deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml:416`).
- The only thing that creates users today is the Helm bootstrap Job, which POSTs
  `/admin/realms/{realm}/users` and `/reset-password` with `temporary: false`
  (`keycloak-prod-bootstrap.yaml:639,668`). Its password reset is gated by
  `if (created || !preserveExistingPasswords)` (`:667`), controlled by
  `keycloakBootstrap.preserveExistingPasswords` → env
  `KEYCLOAK_BOOTSTRAP_PRESERVE_EXISTING_PASSWORDS` (`:41`). **The
  "every upgrade resets three named passwords" defect recorded in the task log is now a
  values change, not a rebuild** — but the default must be verified and flipped (WI-6).

**Every customer notification channel is off, deliberately:**

- Production values (`veyviz-product-premium-shared-cost.yaml:741-780`):
  `report-email-enabled: 'false'`, `alerts-email-enabled: 'false'`,
  `alerts-notification-provider-mode: no-send`, `alerts-aisensy-dry-run: 'true'`; the
  comment block states only the in-app inbox is live.
- ~~Staging values (`veyviz-staging-premium-shared-cost.yaml:751-784`): provider mode
  `live` and AiSensy dry-run off, but `report-email-enabled: 'false'`,
  `alerts-email-enabled: 'false'`, empty `alerts-smtp-user` and empty
  `smtp-from-address` — **staging has no sender identity at all**.~~
  **SUPERSEDED 2026-08-14 (session 18): staging DOES have a sender identity.** The same values file
  now carries `report-email-enabled: 'true'` (:953), `alerts-email-enabled: 'true'` (:957),
  `alerts-smtp-user: product.services@veyviz.com` (:962) and
  `smtp-from-address: product.services@veyviz.com` (:977). The SMTP credentials are present as
  `runtimeSecretValueOverrides` in the operator's private config and as **five live Secret Manager
  secrets** under the `veyviz-staging-premium-cell-` prefix (`alerts-smtp-password`,
  `iam-keycloak-smtp-hash-key`, `keycloak-smtp-password`, `reports-smtp-pass`, `reports-smtp-user`),
  enumerated over the full 126-secret list rather than a trimmed one. Register row **O-4** withdrew
  this as an owner item on 2026-08-12. **The remaining gap, stated exactly: no email has been sent
  from staging, and no realm in the running Keycloak carries an `smtpServer` block. Configuration is
  present; delivery is unproven.**
- SMTP relay is Brevo (`smtp-relay.brevo.com`); the password rides Secret Manager via
  External Secrets (`templates/gke-secret-sync.yaml:30-31,59-60,108-109`).
- Push is `no-send` with no FCM/APNs/Expo credentials anywhere
  (`apps/mobile/eas.json` has no push vars) — invitation delivery is **email-only** for
  the foreseeable future.

## Work items

### WI-1 — Phase-0 email enablement (owner + engineering, staging first)

- ~~Owner: a real sender identity for staging (Brevo sender + SPF/DKIM records at the DNS
  host — same Hostinger dependency that blocks staging DNS overall).~~
  **SUPERSEDED 2026-08-14 (session 18): not an owner item and never was.** The Brevo sender identity
  (`product.services@veyviz.com`) and its credentials are in place; register **O-4** records the
  withdrawal. What is still owed is engineering's, not the owner's: one proven end-to-end email.
- Engineering: populate the staging SMTP values, run the existing SMTP preflight
  tooling, and prove one end-to-end email before any invitation code is written.
- Production channels stay off until the owner authorizes them; the invitation feature
  ships dark there.

### WI-2 — Keycloak user provisioning capability

Extend `KeycloakAdminService` with `createUser` (enabled, email, required action
`UPDATE_PASSWORD`) and invitation-link issuance. Two mechanisms, pick per environment:

1. **Keycloak execute-actions email** — Keycloak sends its own action-token link.
   Requires realm SMTP config per tenant realm (the bootstrap script already writes
   realm config; add the SMTP block).
2. **Product-sent invitation** (recommended) — the platform generates the Keycloak
   action token (admin API), wraps it in a product-branded email via the alerts email
   path, and controls expiry/resend/revoke itself.

New IAM commands (`iam.users.create`, `iam.users.invite`) → regenerate the internal
command catalog; expose to the saga through an internal gateway endpoint guarded by
`InternalServiceGuard`, exactly like the existing
`/internal/iam/demo-access-bootstrap` (`services/api-gateway/src/api/internal/iam-bootstrap.controller.ts:50-57`).

### WI-3 — Invitation aggregate (in `services/tenancy`)

`Invitation { tenantId, email, role, status: pending|accepted|expired|revoked,
expiresAt, sentAt, resendCount, createdByOperationId }`. Resend regenerates the token
and invalidates the old link; revoke kills it. Every transition audited to
policy-audit. The saga's activation step requires `status: pending` at minimum (tenant
can be ACTIVE before the human clicks; the readiness reason shows "invitation not yet
accepted").

### WI-4 — Invitation email

- Product-branded template in `en` + `ar`; no password, no token in logs; link TTL
  ≤ 72 h.
- The email states the tenant name, the inviter (Veyviz or operator), and nothing else
  sensitive.

### WI-5 — Phone sign-in for a fresh tenant

Mobile availability and native login are env-allowlisted today
(`MOBILE_API_V1_ALLOWED_TENANTS`, `MOBILE_NATIVE_CREDENTIAL_LOGIN_ALLOWED_TENANTS` —
`services/api-gateway/src/api/mobile/mobile-availability.guard.ts:84-91`,
`mobile-auth.service.ts:218,270-274,469-474`, rendered from
`mobileApi.*` values). Pack 03's runtime catalog carries these flags per tenant; this
work item verifies a freshly provisioned tenant can sign in on the phone with zero
deploys. Per AUTH-001 the allowlist decision itself is a product-policy change — the
runtime mechanism must land with an explicit owner sign-off recorded.

### WI-6 — Make the bootstrap Job converge-only

- Set `keycloakBootstrap.preserveExistingPasswords: true` in every committed values file
  (verify the chart default; if absent, default it true in `values.yaml`).
- New tenants provisioned by the saga get **no** bootstrap-password users at all — the
  first admin arrives only via invitation. The Job remains for cell bootstrap
  (primary realm, system clients) and legacy tenants.

## Repo gates this pack will trip

- `contracts:catalog` / `contracts:check` (new IAM commands).
- `check:i18n` (email templates + any UI strings).
- Helm parity for the values changes (SMTP staging, preserveExistingPasswords).

## Verification

- Staging end-to-end: provision tenant → email arrives (real inbox) → set password →
  web workspace loads → phone signs in. Timed; this is the tail of the 10-minute SLA.
- Negative: expired link refused; revoked invitation refused; resent link invalidates
  the previous one; no credential material in any log line (grep-based test on the
  saga's log output).
- Upgrade drill: run a Helm upgrade on staging; assert no existing user's password
  changes (the defect the task log recorded).

## Added 2026-08-11 — self-service password reset (enterprise-readiness gap)

The plan covered the FIRST admin's invitation and nothing after it. A locked-out user on
day 30 had no path back in except calling us — nothing in the repo resets a password
(recorded fact). New WI: **forgot-password flow** through the same gateway broker as
sign-in (AUTH-001 — no browser handoff), email-delivered time-boxed reset link, rate-limited
per IP + per account, fail-closed, delivery-truth states (a failed reset email is shown as
failed, never silent), en+ar. Works for every tenant user, not only admins.
