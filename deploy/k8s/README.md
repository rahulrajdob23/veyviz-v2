# Veyviz Hub Kubernetes Deployment Scaffold

This directory is the phase 1 scaffold for the Kubernetes migration GitOps
source described in `docs/k8s-repo-layout-proposal.md`.

Current scope is intentionally limited to deployment structure inputs:

- environment profiles under `profiles/env/`
- initial `TenantDeploymentProfile` examples under `profiles/tenants/`
- shared and premium-cell placement defaults under `cells/`
- platform foundation scaffolds under `base/foundation/`
- connectivity mode scaffolds under `base/connectivity/`
- public HTTPS and private machine/media ingress scaffolds under `base/ingress/`
- security platform scaffolds under `base/security/`
- Velero recovery scaffolds under `base/backup/`
- alerts and watchlist ServicePack scaffolds under `base/alerts/` and
  `base/watchlist/`
- optional integration dispatcher ServicePack scaffolds under
  `base/integrations/`
- external ingest machine-auth ServicePack scaffolds under
  `base/external-ingest/`
- live-video media ServicePack scaffolds under `base/live-video/`
- ArgoCD project, root application, cell, and tenant entrypoint scaffolds under
  `argocd/`
- root/base kustomization wiring for common scaffold resources
- scaffold-only overlay entrypoints under `overlays/` for environment, cell,
  and tenant slices
- committed rendered tenant/env output entrypoints under `rendered/k8s/`

This scaffold does not include Helm charts, full production ArgoCD bootstrap,
cluster inventory binding, real Gateway/VPN/Tailscale wiring, secrets, or
live production tenant manifests.

Source decisions:

- `docs/adr/ADR-001-tenant-deployment-profile.md`
- `docs/adr/ADR-002-capability-pack-deployment-model.md`
- `docs/adr/ADR-004-storage-strategy-phase-1-vs-phase-2.md`
- `docs/adr/ADR-005-connectivity-and-ingress-model.md`
- `docs/adr/ADR-006-redis-stability-and-eventing-strategy.md`
- `docs/adr/ADR-007-security-platform-wif-secrets-istio-velero.md`
- `docs/k8s-gitops-and-env-profiles.md`
- `docs/k8s-connectivity-and-ingress.md`
- `docs/k8s-security-platform.md`
- `docs/k8s-tenant-deployment-profile.md`
