# Backup Base Scaffold

Placeholder phase 1 recovery layout for the Kubernetes migration.

Scope:

- Velero namespace and object scaffold
- GCS backup storage location placeholders
- disabled schedule placeholders for cluster object recovery
- restore drill profile placeholders

This directory does not define live bucket names, cloud project IDs, backup IAM,
database backup jobs, object payload backup, or production restore automation.

Recovery boundaries:

- Velero protects cluster objects and selected non-database PVCs
- Secret Manager values are excluded from Velero
- Cloud SQL, managed MongoDB, GCS object payloads, Redis availability, and
  Secret Manager versions use native backup or rollback paths
- database PV snapshots, when present, are only fast-recovery aids and not the
  source of truth

Source decisions:

- `docs/adr/ADR-007-security-platform-wif-secrets-istio-velero.md`
- `docs/k8s-security-platform.md`
