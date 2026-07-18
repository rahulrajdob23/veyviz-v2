# TPC Mongo Database Authority Source Proof

Date: 2026-07-10

Status: `SOURCE_READY_DEPLOYMENT_PENDING`

## What This Fixes

The production Mongo StatefulSet previously ran without authentication, while
service-specific URI secret names contained unauthenticated connection strings.
That meant database names expressed ownership but Mongo did not enforce it.

This change makes Terraform own stable Mongo authentication material and makes
Helm enforce one `readWrite` identity per service database. Device Identity and
Policy Audit remain Cloud SQL owners and are intentionally excluded.

## Mongo Authorities

| Authority | Database |
| --- | --- |
| Alerts | `veyviz_prod_alerts` |
| Analytics | `veyviz_prod_analytics` |
| Integrations | `veyviz_prod_integrations` |
| Legal | `veyviz_legal` |
| LPR | `veyviz_lpr` |
| Operations Ledger | `veyviz_operations_ledger` |
| Recordings | `veyviz_prod_recordings` |
| Reports | `veyviz_prod_reports` |
| Runtime Config | `veyviz_runtime_config` |
| Topology | `veyviz_prod_topology` |
| Watchlist | `veyviz_prod_watchlist` |

Terraform also generates three operational identities:

- Mongo root, used only for user reconciliation and authenticated probes.
- Mongo backup/restore, limited to Mongo backup/restore/cluster-monitor roles.
- Operations Ledger migration, limited to read Analytics and read/write Ledger.

Mongo backups use the dedicated `vevyiz-tenants-mongodb-backups` bucket. The
Mongo identity does not receive access to the Reports PDF bucket.

## Secret Ownership

Terraform-generated Mongo references:

- `vevyiz-tenants-premium-cell-mongodb-admin-uri`
- `vevyiz-tenants-premium-cell-mongodb-keyfile`
- `vevyiz-tenants-premium-cell-mongodb-backup-uri`
- `vevyiz-tenants-premium-cell-mongodb-operations-ledger-migration-uri`
- `vevyiz-tenants-premium-cell-mongodb-bootstrap-<authority>-uri`
- `vevyiz-tenants-premium-cell-<authority>-mongo-uri`

Operator-owned provider values remain operator-owned and are neither generated
nor read by this implementation:

- `vevyiz-tenants-premium-cell-alerts-aisensy-api-campaign-key`
- `vevyiz-tenants-premium-cell-alerts-smtp-password`
- `vevyiz-tenants-premium-cell-alerts-twilio-auth-token`
- `vevyiz-tenants-premium-cell-reports-smtp-pass`
- `vevyiz-tenants-premium-cell-reports-smtp-user`

A read-only Terraform state inspection found no tracked runtime version resource
for the four SMTP/Twilio/report secrets, so the planned Mongo changes do not need
to destroy or replace an operator-owned provider version.

The final read-only bootstrap plan reported `76 add, 72 change, 0 destroy`; all
72 updates only adopt the non-destructive `DISABLE` lifecycle policy for existing
Terraform-generated versions. It contained zero operator-provider changes and
zero live service-URI payload changes.
The promotion plan identified exactly the eleven generated Mongo service URI
versions as replacements and no provider secret. Replaced generated versions use
Secret Manager `DISABLE`, not payload deletion.

## Required Rollout Order

1. Terraform bootstrap plan/apply:
   use the approved production tfvars with
   `mongodb_authority_publish_service_uris=false`. This creates the Mongo GSA,
   dedicated backup bucket, root/keyfile, operational URIs, and bootstrap URIs,
   while leaving all live service URI payloads unauthenticated.
2. Helm bootstrap rollout:
   deploy with `mongodb.auth.phase=bootstrap`. The ordered Helm hooks initialize
   the replica set and reconcile all users. Mongo still permits the current
   application connections. Verify the reconcile Job completed.
3. Terraform URI promotion:
   apply the checked-in production value
   `mongodb_authority_publish_service_uris=true`. Only generated Mongo URI
   versions are promoted.
4. Helm authenticated-service rollout:
   remain on `mongodb.auth.phase=bootstrap`, change
   `mongodb.auth.rolloutNonce`, and verify all eleven services restart and are
   healthy using authenticated URIs.
5. Helm enforcement rollout:
   deploy the checked-in `mongodb.auth.phase=enforced`. Mongo starts with
   `--auth` and the replica-set keyfile; probes, reconciliation, backup/restore,
   and the Ledger migration authenticate through CSI-mounted files.
6. Read the `mongodb-authority-proof` Job result. It must prove own-database
   read/write and cross-database denial for all eleven service identities.

## Rollback

Before enforcement, rollback is simply Helm `mongodb.auth.phase=bootstrap`.
This keeps generated users and live authenticated URIs valid while disabling
Mongo auth enforcement. Do not rotate or delete generated secrets during the
rollback window. After the incident is understood, a later Terraform apply can
set URI promotion false if the services must return to legacy URIs.

## Source Validation

- Terraform fmt: passed.
- Terraform validate: passed.
- Terraform bootstrap plan: `76 add, 72 lifecycle-policy changes, 0 destroy`.
- Terraform provider-secret changes in bootstrap/promotion plans: zero.
- Helm lint/template: passed for bootstrap and enforced phases.
- Strict production Helm validator: passed.
- Focused deployment/authority tests: 110 passed.
- `git diff --check`: passed before proof creation.
- No deployment, Secret Manager mutation, DB mutation, or provider send was
  performed by this lane.

Runtime authority is not claimed until the main deployment lane completes the
ordered Terraform/Helm rollout and captures the live proof Job/readback.
