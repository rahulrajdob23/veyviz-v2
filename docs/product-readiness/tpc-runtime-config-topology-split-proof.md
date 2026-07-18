# TPC Runtime Config Topology Split Proof

Status: `PASS_SOURCE_FOCUSED`

## What Changed

Topology no longer needs to own runtime-config refresh writes in the production Helm path.

- `runtime-config-controller` now exposes:
  - `POST /runtime-config/request`
  - `GET /runtime-config/status`
- `topology-service` now supports a runtime-config owner backend.
- Helm switches topology to:
  - `RUNTIME_CONFIG_REFRESH_BACKEND=owner`
  - `RUNTIME_CONFIG_OWNER_BASE_URL=http://runtime-config-controller:4012`
  - `RUNTIME_CONFIG_TRAFFIC_SWITCHED=true`
- A private ClusterIP service exposes `runtime-config-controller` internally.

## Human Meaning

Before this fix, topology could still act like the runtime-config owner because it wrote the runtime refresh request itself. That kept topology overloaded.

After this fix, topology says: "a topology/device/camera change happened." Runtime-config controller owns turning that into runtime config refresh and target status. Topology keeps a fallback backend for rollback, but the Helm production path is switched to the runtime-config owner.

## Focused Validation

- `pnpm --filter @veyviz/runtime-config-controller test`
- `pnpm --filter @veyviz/topology test -- runtime-config-refresh`
- `helm lint deploy/helm/veyviz-hub -f deploy/helm/veyviz-hub/values.yaml -f deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml`
- `node tools/deploy/validate-helm-runtime-chart.mjs -f deploy/helm/veyviz-hub/values.yaml -f deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml --require-digests`

## Remaining Architecture Work

This closes the runtime-config ownership slice. It does not claim the full topology split is finished.

Still required before full architecture closure:

- service-client/device identity authority extraction proof;
- policy-audit fallback removal proof;
- legal ownership fallback removal proof;
- topology inventory-only boundary proof;
- UI/API proof after deployment.
