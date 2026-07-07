# Kustomize Overlay Entrypoints

These overlays are scaffold-only GitOps entrypoints for later ArgoCD and Helm
integration. They compose existing profile and cell source files without
rendering service charts, cluster bootstrap, secrets, or tenant application
manifests.

Build individual entrypoints directly:

- `overlays/env/dev`
- `overlays/env/stage`
- `overlays/env/prod`
- `overlays/cells/shared`
- `overlays/cells/premium-cell`
- `overlays/foundation/local-smoke`
- `overlays/runtime-config-controller/local-smoke`
- `overlays/local-cluster-smoke`
- `overlays/platform-core/env/dev`
- `overlays/platform-core/env/stage`
- `overlays/platform-core/env/prod`
- `overlays/platform-core/cells/shared`
- `overlays/platform-core/cells/premium-cell`
- `overlays/media-proof/synthetic-rtsp`
- `overlays/reports-db-opt-in/nonprod`
- `overlays/tenants/demo-shared`
- `overlays/tenants/acme-premium-cell`

The reports DB opt-in overlay is a non-production validation overlay only and is not aggregated into production entrypoints.

The root `deploy/k8s/kustomization.yaml` aggregates source scaffolds once.
Overlay directories are separate ArgoCD-ready targets and are not aggregated
together because several tenant overlays intentionally reference the same
environment and cell profiles.

The `overlays/platform-core/**` entrypoints are narrower platform-core slices.
They compose foundation, security, connectivity, ingress, and platform-core
placeholders without tenant examples, cloud project IDs, bucket names, or real
secret values.
