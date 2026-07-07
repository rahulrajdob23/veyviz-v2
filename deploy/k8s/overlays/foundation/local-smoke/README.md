# Foundation Local Smoke

Local-only foundation bootstrap overlay for the Kubernetes migration smoke lane.

It renders the phase 1 namespace and bootstrap-contract resources while removing
the placeholder Workload Identity annotation from the External Secrets service
account. It does not install cert-manager, External Secrets, Secret Manager CSI,
Istio, Velero, cloud IAM, or backup buckets.

Render check:

```powershell
kubectl kustomize deploy/k8s/overlays/foundation/local-smoke
```
