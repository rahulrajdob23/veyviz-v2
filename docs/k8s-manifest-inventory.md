# Kubernetes Manifest Inventory

This inventory is for the 2-day GKE greenfield handover candidate. It lists the
Kustomize entrypoints that must stay renderable by
`node tools/k8s/validate-all-kustomize.mjs`.

The manifests remain scaffold-only. Do not put real cloud project IDs, tenant
domains, service-account keys, tokens, private keys, or passwords in these
paths.

## Base Packs

- `deploy/k8s/base`
- `deploy/k8s/base/foundation`
- `deploy/k8s/base/foundation/cert-manager`
- `deploy/k8s/base/foundation/istio`
- `deploy/k8s/base/foundation/metadata`
- `deploy/k8s/base/foundation/namespaces`
- `deploy/k8s/base/foundation/secret-delivery`
- `deploy/k8s/base/foundation/velero`
- `deploy/k8s/base/connectivity`
- `deploy/k8s/base/connectivity/modes`
- `deploy/k8s/base/connectivity/modes/tailscale`
- `deploy/k8s/base/connectivity/modes/customer-vpn`
- `deploy/k8s/base/connectivity/modes/dual`
- `deploy/k8s/base/connectivity/modes/public-mtls`
- `deploy/k8s/base/connectivity/tiers`
- `deploy/k8s/base/ingress`
- `deploy/k8s/base/ingress/public-https`
- `deploy/k8s/base/ingress/private-machine-media`
- `deploy/k8s/base/security`
- `deploy/k8s/base/security/workload-identity`
- `deploy/k8s/base/security/secret-delivery`
- `deploy/k8s/base/security/istio`
- `deploy/k8s/base/backup`
- `deploy/k8s/base/backup/velero`
- `deploy/k8s/base/platform-core`
- `deploy/k8s/base/platform-core/web`
- `deploy/k8s/base/platform-core/api-gateway-core`
- `deploy/k8s/base/platform-core/topology-service`
- `deploy/k8s/base/platform-core/keycloak`
- `deploy/k8s/base/alerts`
- `deploy/k8s/base/alerts/alerts-service`
- `deploy/k8s/base/alerts/api-gateway-alerts`
- `deploy/k8s/base/analytics`
- `deploy/k8s/base/analytics/analytics-service`
- `deploy/k8s/base/watchlist`
- `deploy/k8s/base/watchlist/watchlist-service`
- `deploy/k8s/base/recordings`
- `deploy/k8s/base/recordings/recordings-service`
- `deploy/k8s/base/reports`
- `deploy/k8s/base/reports/reports-service`
- `deploy/k8s/base/forensics`
- `deploy/k8s/base/forensics/forensics-service`
- `deploy/k8s/base/external-ingest`
- `deploy/k8s/base/external-ingest/ingest-api`
- `deploy/k8s/base/external-ingest/ingest-bootstrap`
- `deploy/k8s/base/live-video`
- `deploy/k8s/base/live-video/cloud-processor`
- `deploy/k8s/base/live-video/live-transcoder`
- `deploy/k8s/base/live-video/mediamtx`
- `deploy/k8s/base/live-video/mqtt-bridge`
- `deploy/k8s/base/live-video/signaling`
- `deploy/k8s/base/live-video/turn`
- `deploy/k8s/base/live-video/vernemq`
- `deploy/k8s/base/media`
- `deploy/k8s/base/runtime-config`
- `deploy/k8s/base/runtime-config-controller`

## Overlays

- `deploy/k8s/overlays/env/dev`
- `deploy/k8s/overlays/env/stage`
- `deploy/k8s/overlays/env/prod`
- `deploy/k8s/overlays/cells/shared`
- `deploy/k8s/overlays/cells/premium-cell`
- `deploy/k8s/overlays/platform-core/common`
- `deploy/k8s/overlays/platform-core/env/dev`
- `deploy/k8s/overlays/platform-core/env/stage`
- `deploy/k8s/overlays/platform-core/env/prod`
- `deploy/k8s/overlays/platform-core/cells/shared`
- `deploy/k8s/overlays/platform-core/cells/premium-cell`
- `deploy/k8s/overlays/platform-core/local-smoke`
- `deploy/k8s/overlays/runtime-config-controller/local-smoke`
- `deploy/k8s/overlays/foundation/local-smoke`
- `deploy/k8s/overlays/local-cluster-smoke`
- `deploy/k8s/overlays/tenants/demo-shared`
- `deploy/k8s/overlays/tenants/acme-premium-cell`

## Rendered Outputs

- `rendered/k8s`
- `rendered/k8s/dev`
- `rendered/k8s/dev/shared`
- `rendered/k8s/dev/premium-cell`
- `rendered/k8s/stage`
- `rendered/k8s/stage/shared`
- `rendered/k8s/stage/shared/demo`
- `rendered/k8s/stage/premium-cell`
- `rendered/k8s/prod`
- `rendered/k8s/prod/shared`
- `rendered/k8s/prod/premium-cell`
- `rendered/k8s/prod/premium-cell/acme`

## Argo Entrypoints

- `deploy/k8s/argocd`
- `deploy/k8s/argocd/projects`
- `deploy/k8s/argocd/root-apps`
- `deploy/k8s/argocd/applicationsets`

## Local Smoke Paths

- `deploy/k8s/overlays/foundation/local-smoke`
- `deploy/k8s/overlays/platform-core/local-smoke`
- `deploy/k8s/overlays/runtime-config-controller/local-smoke`
- `deploy/k8s/overlays/local-cluster-smoke`
- `tools/k8s/validate-local-cluster-bootstrap-smoke.mjs`
- `tools/k8s/validate-platform-core-local-smoke.mjs`
- `tools/k8s/run-local-cluster-bootstrap-smoke.ps1`

## Other GitOps Inputs

- `deploy/k8s`
- `deploy/k8s/cells`
- `deploy/k8s/cells/shared`
- `deploy/k8s/cells/premium-cell`
- `deploy/k8s/profiles`
- `deploy/k8s/profiles/env`
- `deploy/k8s/profiles/tenants`

## Validation Gate

Run before handoff:

```sh
node tools/k8s/validate-all-kustomize.mjs
```

The gate discovers every `kustomization.yaml` under `deploy/k8s` and
`rendered/k8s`, then runs `kubectl kustomize` for each entrypoint. It exits on
the first broken render.
