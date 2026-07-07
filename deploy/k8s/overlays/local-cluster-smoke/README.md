# Local Cluster Bootstrap Smoke

Smallest local Kubernetes smoke lane for:

- foundation
- platform-core
- runtime-config-controller

This lane is local-only. It uses pinned Kubernetes smoke images and local
placeholders. It does not require GCP, Secret Manager, Workload Identity, real
secrets, managed databases, DB migrations, DNS, ingress, Istio sidecars, or
Velero bucket setup.

Render and guardrail check:

```powershell
node tools/k8s/validate-local-cluster-bootstrap-smoke.mjs
```

Validate through helper script without touching a cluster:

```powershell
powershell -File tools/k8s/run-local-cluster-bootstrap-smoke.ps1 -Mode render
```

Apply to a local cluster context only:

```powershell
powershell -File tools/k8s/run-local-cluster-bootstrap-smoke.ps1 -Mode apply -Context kind-veyviz-local
```

Check local rollout after apply:

```powershell
powershell -File tools/k8s/run-local-cluster-bootstrap-smoke.ps1 -Mode rollout-check -Context kind-veyviz-local
```

Manual equivalent:

```powershell
kubectl apply -k deploy/k8s/overlays/local-cluster-smoke
kubectl -n veyviz-local-platform-core rollout status deploy/web
kubectl -n veyviz-local-platform-core rollout status deploy/api-gateway-core
kubectl -n veyviz-local-platform-core rollout status deploy/topology-service
kubectl -n veyviz-local-platform-core rollout status deploy/keycloak
kubectl -n veyviz-local-runtime-config rollout status deploy/runtime-config-controller
```

Smoke assumptions:

- kubecontext points to a local cluster such as `kind-*`, `k3d-*`, `minikube`,
  `docker-desktop`, `rancher-desktop`, or `microk8s`.
- GKE, production, and cloud-looking contexts are refused even if explicitly
  passed to the helper script.
- the cluster can pull `registry.k8s.io/e2e-test-images/agnhost:2.53`.
- the smoke verifies render/apply/rollout, namespace placement, RBAC shape,
  service selectors, and HTTP probes only.
- the smoke does not validate real app boot, real auth, DB connectivity,
  cloud identity, secret delivery, backup/restore, or tenant data migration.
