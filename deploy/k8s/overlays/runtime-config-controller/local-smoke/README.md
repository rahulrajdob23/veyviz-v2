# Runtime Config Controller Local Smoke

Local-only runtime-config-controller overlay for the Kubernetes migration smoke
lane.

It includes the request/status/generated ConfigMaps, namespace-scoped RBAC, and a
pinned HTTP smoke container. It keeps Kubernetes RBAC local and renders without
GCP Workload Identity annotations.

Render check:

```powershell
kubectl kustomize deploy/k8s/overlays/runtime-config-controller/local-smoke
```

Optional local rollout:

```powershell
kubectl apply -k deploy/k8s/overlays/runtime-config-controller/local-smoke
kubectl -n veyviz-local-runtime-config rollout status deploy/runtime-config-controller
```
