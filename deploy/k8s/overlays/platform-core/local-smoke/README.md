# Platform Core Local Smoke

This overlay renders the smallest non-cloud platform-core smoke slice.

It includes only Kubernetes-native resources:

- `Namespace`
- four local `ServiceAccount` objects
- `ConfigMap`, `Deployment`, `Service`, and `NetworkPolicy` resources for
  `web`, `api-gateway-core`, `topology-service`, and `keycloak`

The workloads use the pinned `registry.k8s.io/e2e-test-images/agnhost:2.53`
HTTP smoke image on the same ports as the platform-core base. This validates
namespace placement, service selectors, port wiring, probes, labels, and local
startup assumptions without Secret Manager CSI, External Secrets, Workload
Identity, GCP project IDs, managed database endpoints, or real secrets.

Render and guardrail check:

```powershell
node tools/k8s/validate-platform-core-local-smoke.mjs
```

Optional local cluster smoke:

```powershell
kubectl apply -k deploy/k8s/overlays/platform-core/local-smoke
kubectl -n veyviz-local-platform-core rollout status deploy/web
kubectl -n veyviz-local-platform-core rollout status deploy/api-gateway-core
kubectl -n veyviz-local-platform-core rollout status deploy/topology-service
kubectl -n veyviz-local-platform-core rollout status deploy/keycloak
```

This overlay is not a production bootstrap path and must not gain real cloud
bindings or secret values.
