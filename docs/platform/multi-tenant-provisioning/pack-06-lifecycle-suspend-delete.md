# Pack 06 — Lifecycle: Suspend, Reactivate, Delete, Retention

**Outcome:** suspending a tenant actually stops everything — human logins, phone
sessions, connector publishing, Redis publishing, AI ingest — within a stated SLA, and
can be cleanly reversed. Deletion is two-phase with retention holds, per-service purges,
and an immutable audit trail that survives the tenant.

**Depends on:** Pack 03 (lifecycle state + catalog projection), Pack 05 (who may do
this), Pack 07 WI-4 + Pack 08 WI-4 (fast machine-path revocation).

## Current state (verified)

- **Nothing checks tenant lifecycle anywhere** (C9): `OidcGuard` derives the tenant from
  the realm and proceeds; there is no suspended state to check.
- Enforcement primitives that do exist: Keycloak realm disable (admin API);
  `iam.user-sessions.logout/logout-all` commands + tenant-scoped `session_revocations`;
  device-identity certificate revocation; redis publisher revoke.
- Propagation is slow where it exists (C10): mTLS status cache worst case 10 min;
  Redis ACL sweep 60 s timer, unverified, no event trigger. Both get push paths in
  Packs 07/08 — this pack consumes them.
- Tenant data lives across 13+ per-service authorities
  (`libs/data-authority/src/database-authority.ts:28-264`) plus IAM, Keycloak
  (Cloud SQL), policy-audit (Postgres, hash-chained), and object storage. There is no
  per-tenant purge anywhere.
- A whole-database restore drill exists (`tools/deploy/run-mongodb-restore-drill.mjs`);
  **per-tenant restore inside shared databases does not** — it is selective import,
  which is materially harder. Owner decision **D5** (retention/deletion SLAs, legal
  hold) shapes how much of it we promise.

## Work items

### WI-1 — Central lifecycle enforcement (humans)

- The catalog projection (Pack 03) carries `lifecycleState`; the gateway checks it in
  `OidcGuard` after tenant resolution: `SUSPENDED`/`DELETION_*` → 403 with stable code
  `tenant_suspended` (web and mobile render a proper screen — new strings en+ar; the
  mobile availability guard returns its existing 404 shape for never-provisioned
  tenants, but suspended must be distinguishable server-side while staying
  non-enumerable to outsiders).
- Suspend saga step order: set state → projection observed by gateway (ack) → Keycloak
  realm disabled → `iam.user-sessions.logout-all` → verify a live session token is
  refused.

### WI-2 — Machine-path cutoff

- Device/service-client: per-tenant suspension flag in device-identity honored by
  certificate-status resolution + push cache invalidation (Pack 07 WI-4). Certificates
  are **not** revoked on suspend (reactivation must not require vendor re-onboarding);
  they are refused while suspended.
- Redis publishers: lifecycle disables all tenant publishers → event-driven ACL
  reconcile (Pack 08 WI-4) → verify XADD refused.
- AI runtime: `pauseIntegration` through the Pack 07 adapter **[cross-repo]**.
- Ingest negative proof: synthetic publish attempts on every machine surface must fail
  post-suspend (this is the acceptance test, not a dashboard claim).

**Stated SLA (commit in docs and tests):** humans blocked ≤ 60 s from state change;
machine ingest refused ≤ 120 s. Both numbers derive from the push-invalidation work;
without Packs 07/08 they are 10 min / next-sweep — do not ship suspend before those.

### WI-3 — Reactivate

Reverse order, verified: state → projection → realm enabled → publishers re-enabled →
device flag cleared → positive canary (Pack 03 WI-5 subset) before the state shows
`ACTIVE` again.

### WI-4 — Delete with retention

```
ACTIVE → DELETION_REQUESTED → FROZEN (suspend semantics) → RETENTION_HOLD
      → PURGE_APPROVED (second person, platform.tenants.delete) → PURGING → DELETED
```

- Per-owner purge: every authority service implements `"<service>.tenant.purge"`
  (tenantId-scoped delete of its collections/tables/prefixes + object-store prefixes),
  idempotent, reporting counts. New commands → catalog regen (C14). Enumerate from
  `SERVICE_DATABASE_AUTHORITIES` so none is forgotten; add a completeness test that
  diffs the authority list against implemented purge commands.
- Keycloak realm delete; device-identity certificates revoked for real; Redis users
  removed; secrets cleaned; DNS/external routes (Tier D only).
- **Survivors:** the tenancy tombstone (id, slug, lifecycle history), policy-audit's
  hash chain, and operation records. Policy-audit and the tombstone are explicitly
  excluded from purge; document this as the compliance answer, not an oversight.
- Backups: recovery-point notes recorded on the operation (which nightly archives span
  the tenant's life); restore-after-purge is **not promised** unless D5 buys the
  selective-import work — say so in the operator UI.

### WI-5 — Plan/module changes as desired-state revisions

Entitlement snapshot revision → catalog projection → consumers observe → verification
of newly enabled modules → revision active. Downgrades that remove modules behave like
partial suspension of that module (surface hidden + ingest for it refused), with data
retained per policy.

## Repo gates this pack will trip

C14 (purge + lifecycle commands); `check:tenant-isolation:*` rules for every purge
implementation (a purge that forgets its tenant filter is the worst bug this repo can
have — add source-gate rules requiring the tenant-qualified filter in each purge, same
style as the IAM delete rules at `check-tenant-isolation-source.mjs:984-1008`);
`check:i18n` for the suspended screens.

## Verification

- Suspend drill in staging with the stopwatch: web login, phone session, connector
  RTSP/MQTT publish, Redis XADD, AI mTLS ingest — each refused within SLA, each as an
  automated probe.
- Reactivate drill: everything back, positive canary green.
- Purge drill on a throwaway tenant: per-owner counts reported; a follow-up probe finds
  zero rows/objects for the tenant in every authority; tombstone + audit chain intact.
- Restore-point documentation generated on the delete operation.

## Added 2026-08-11 — tenant data export on request (enterprise-readiness gap)

Enterprise buyers and privacy law both ask "can I take my data out?" and the plan only
covered deletion. New WI: **tenant data export** — an operator-triggered (later
self-service) job producing the tenant's alerts, events, settings, user list and a
recordings index into a signed, expiring download; audit-logged; excluded surfaces named
explicitly (raw video export follows the existing recording-export machinery and its
permissions, never bypasses it); works for a SUSPENDED tenant too — leaving customers are
exactly the ones who ask.
