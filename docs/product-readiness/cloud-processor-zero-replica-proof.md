# Cloud Processor Zero Replica Proof

Generated: 2026-07-05T11:40:00Z

Environment: `vevyiz-tenants`

## Result

`cloud-processor` is present in the release, but it is intentionally rendered
with zero replicas. This is not a missing pod, crashloop, image pull failure, or
GKE scheduling issue.

Live Kubernetes state:

- Deployment: `cloud-processor`
- Desired replicas: `0`
- Ready replicas: `0`
- HPA: not present
- Events: none
- Image:
  `asia-south1-docker.pkg.dev/vevyiz-tenants/veyviz/cloud-processor@sha256:0ddcac5e811c042fecf8604b21c26b769e53cb8c60017a8f86bb661be341b54b`

Helm source state:

- `deploy/helm/veyviz-hub/templates/runtime-bundle.yaml` renders
  `cloud-processor` with `replicas: 0`.
- `deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml` renders
  `cloud-processor` with `replicas: 0`.
- `docs/product-operations-manual.md` describes `cloud-processor` as an
  AI/live processor placeholder currently scaled to zero by configuration.

Runtime config state:

- `runtime-config-processor-cameras` exists.
- The generated processor manifest includes KGF cameras and the Pukalakkatt
  `cam-01` camera.
- The generated manifest alone does not start pods because Helm sets the
  Deployment replica count to zero.

## Product Impact

This means hub-side `cloud-processor` live AI/frame processing is not active in
production. It must not be claimed as a running production capability.

This is consistent with the current production-readiness stance only if live
Forensics/AI processor capability remains excluded by owner decision. If the
release claim requires active cloud-processor frame processing, this remains a
real production blocker and must be fixed through the reproducible Helm source
path, not by manually scaling the Deployment.

## Required Durable Fix If Activation Is Needed

Do not run a one-off `kubectl scale`; Helm would revert it.

The durable path is:

1. Add or wire a Helm value for `cloud-processor` replicas/enabled state.
2. Regenerate/validate the runtime bundle if the generated template is the
   source of truth.
3. Deploy through Helm.
4. Prove the pod reads `runtime-config-processor-cameras`.
5. Prove it publishes only tenant-scoped MQTT topics and does not process
   cross-tenant camera streams.
6. Add live health/log proof and tenant isolation proof.

## Validation Commands

Passed:

- `kubectl -n vevyiz-tenants get deploy cloud-processor -o json`
- `kubectl -n vevyiz-tenants describe deploy cloud-processor`
- `kubectl -n vevyiz-tenants get hpa cloud-processor-hpa`
- `helm template vevyiz-tenants deploy/helm/veyviz-hub -n vevyiz-tenants -f deploy/helm/veyviz-hub/values.yaml -f deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml`
- `kubectl -n vevyiz-tenants get configmap cloud-processor-config runtime-config-processor-cameras -o yaml`

No runtime mutation was performed.
