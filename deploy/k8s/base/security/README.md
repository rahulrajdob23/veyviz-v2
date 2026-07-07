# Security Platform Base Scaffold

Placeholder phase 1 security platform layout for the Kubernetes migration.

Scope:

- Workload Identity Federation for GKE service-account planning
- Secret Manager delivery planning through CSI mounts or External Secrets sync
- selective Istio namespace/workload participation and policy planning

This directory does not define live IAM bindings, production project IDs,
service-account keys, real secret names, secret values, or cluster bootstrap.
The resources are scaffold inputs for later GitOps overlays, renderers, or
controllers.

Guardrails:

- no production pod should mount a service-account JSON key
- Secret Manager remains the source of truth for application secrets
- SecretProviderClass and ExternalSecret resources in this base contain only
  templated resource names and generated secret key names, not secret values
- synced Kubernetes Secrets must be excluded from Velero backups
- Istio sidecar injection is opt-in and disabled by default
- media, broker, Redis, MongoDB, PostgreSQL, and TURN paths stay outside phase 1
  mesh scope

Source decisions:

- `docs/adr/ADR-007-security-platform-wif-secrets-istio-velero.md`
- `docs/k8s-security-platform.md`
