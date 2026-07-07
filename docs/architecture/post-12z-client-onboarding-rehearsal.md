# Post-12Z Client Onboarding Rehearsal

Status: `pass`

The rehearsal tenant is `post12z-synthetic-client`. The rehearsal uses synthetic, non-customer data only and does not commit credentials, certificates, cookies, storage state, raw API payloads, or secret values.

## Rehearsed Path

1. Synthetic client tenant: define `post12z-synthetic-client` with clear synthetic retention metadata.
2. Admin and read-only users: represent admin and read-only users with synthetic principal IDs only.
3. RBAC: preserve tenant admin, read-only, and camera-scoped authorization expectations.
4. Legal acceptance: require legal acceptance through the real product path before protected reads.
5. sample site, camera, zone, and topology: define one sample site, one zone, one camera, and one topology cursor.
6. service-client certificate: require certificate issuance only for guarded live ingest, with no certificate or private key material committed.
7. Product validation: cover dashboard, alerts, recordings, analytics, LPR, reports, and isolation through the guarded product matrix and tenant isolation suites.
8. Cleanup or synthetic marking: delete future live rehearsal rows, or keep them explicitly marked synthetic with operator approval.

Cleanup disposition: `no-live-mutation-required`

## Product Surfaces

- Dashboard: synthetic tenant reads dashboard snapshots and trends through analytics-owned read models.
- Alerts: synthetic alerts remain tenant-scoped and can reference private evidence metadata.
- Recordings: media references remain metadata-only in committed evidence.
- Analytics: analytics APIs remain tenant-scoped and dashboard-compatible.
- LPR: LPR ingest and visit-session proof remain guarded by service-client mTLS flows.
- Reports: reports are part of protected product route validation and must not expose adjacent-tenant data.
- Isolation: tenant-negative checks remain required before treating a live onboarding rehearsal as complete.

## Validation

Run these source-side checks from this branch:

```powershell
node --test tools/architecture/check-post-12z-cross-feature-acceptance.test.mjs
node tools/architecture/check-post-12z-cross-feature-acceptance.mjs
node tools/architecture/check-phase-12z-final-architecture-gate.mjs
node tools/security/secret-hygiene-check.mjs
git diff --check
git diff --cached --check
```

The live rehearsal commands are intentionally guarded in the JSON artifact because they require operator-provided credentials and mutation flags.
