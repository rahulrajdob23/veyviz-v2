# Foundation Bootstrap Base

Cluster foundation bootstrap layer for the Kubernetes migration.

Scope:

- platform and controller namespaces
- common labels and annotations for platform-owned resources
- foundation kustomization wiring
- cert-manager install integration contract
- External Secrets and Secret Manager delivery integration contract
- optional Istio participation contract
- Velero recovery integration contract

This base is environment-agnostic and intentionally avoids live environment
bindings. It does not define cloud project IDs, regions, static IPs, backup
buckets, IAM bindings, Secret Manager secret names, certificate issuers, DNS
zones, or cluster names.

Rendered resources are native Kubernetes resources: Namespaces, ConfigMaps, and
the pre-created External Secrets service account that overlays may patch with a
Workload Identity service account binding. Cert-manager, External Secrets,
Secret Manager CSI, Istio, and Velero controller installs remain overlay-owned.

Guardrails:

- real cloud bootstrap belongs in environment or cluster overlays
- real secrets stay in Secret Manager and never in Git
- synced Kubernetes Secrets must be excluded from Velero backups
- Istio sidecar injection stays disabled by default
- Velero protects cluster objects and selected non-database PVCs only
- cert-manager issuers and certificate resources are overlay-owned

Source decisions:

- `docs/k8s-migration-supervisor-pack.md`
- `docs/adr/ADR-005-connectivity-and-ingress-model.md`
- `docs/adr/ADR-007-security-platform-wif-secrets-istio-velero.md`
- `docs/adr/ADR-008-migration-and-rollback-strategy.md`
- `docs/k8s-security-platform.md`
- `docs/k8s-connectivity-and-ingress.md`
