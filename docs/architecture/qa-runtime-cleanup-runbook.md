# QA Runtime Cleanup Runbook

## Phase

Phase 3K-Z-CLEANUP-PLAN documents the cleanup plan for the QA runtime smoke auth harness and temporary Mongo stack.

All commands in this runbook are NOT EXECUTED. Actual cleanup requires separate operator approval before any command is run.

## Target Boundary

Cleanup target namespace `veyviz-qa` only.

This plan is limited to the temporary QA runtime smoke resources created for the internal reports/API Gateway validation path:

- Secret `qa-runtime-internal-token`
- Secret `qa-reports-mongo-auth`
- ConfigMap `qa-smoke-jwks`
- Deployment `qa-smoke-jwks`
- Service `qa-smoke-jwks`
- StatefulSet `qa-reports-mongo`
- Services `qa-reports-mongo`, `reports-service`, `api-gateway`, and `qa-smoke-jwks`
- Deployments `reports-service`, `api-gateway`, and `qa-smoke-jwks`
- PVCs labeled for the temporary `qa-reports-mongo` StatefulSet

## Forbidden Scope

Do not delete production resources.

Forbidden targets include:

- namespace `veyviz-prod`
- any tenant namespace other than `veyviz-qa`
- Secret Manager metadata
- Artifact Registry images
- tenant data outside QA runtime smoke
- Terraform-managed production infrastructure
- Helm production releases

## Operator Approval Gate

Before any cleanup command is executed, an operator must approve:

- the exact project and cluster context
- that the current kubectl context points at the QA cluster
- that the namespace is exactly `veyviz-qa`
- that no production namespace, production Helm release, Secret Manager metadata, Artifact Registry image, or non-QA tenant data is targeted

## Planned Commands

The following commands are documentation only and were NOT EXECUTED.

```powershell
kubectl config current-context # NOT EXECUTED
```

```powershell
kubectl get namespace veyviz-qa # NOT EXECUTED
```

```powershell
kubectl -n veyviz-qa get deploy,svc,statefulset,secret,pvc # NOT EXECUTED
```

```powershell
kubectl -n veyviz-qa delete deployment reports-service api-gateway --ignore-not-found # NOT EXECUTED
```

```powershell
kubectl -n veyviz-qa delete deployment qa-smoke-jwks --ignore-not-found # NOT EXECUTED
```

```powershell
kubectl -n veyviz-qa delete service qa-reports-mongo reports-service api-gateway --ignore-not-found # NOT EXECUTED
```

```powershell
kubectl -n veyviz-qa delete service qa-smoke-jwks --ignore-not-found # NOT EXECUTED
```

```powershell
kubectl -n veyviz-qa delete configmap qa-smoke-jwks --ignore-not-found # NOT EXECUTED
```

```powershell
kubectl -n veyviz-qa delete statefulset qa-reports-mongo --ignore-not-found # NOT EXECUTED
```

```powershell
kubectl -n veyviz-qa delete secret qa-runtime-internal-token qa-reports-mongo-auth --ignore-not-found # NOT EXECUTED
```

```powershell
kubectl -n veyviz-qa delete pvc -l app=qa-reports-mongo --ignore-not-found # NOT EXECUTED
```

```powershell
kubectl -n veyviz-qa get deploy,svc,statefulset,secret,pvc # NOT EXECUTED
```

No `gcloud delete` command is part of this plan.

No `terraform apply` command is part of this plan.

No `helm` command is part of this plan.

## Audit Status

Cleanup executed: false.

kubectl delete executed: false.

gcloud delete executed: false.

terraform apply executed: false.

helm executed: false.

## Tenant Safety Notes

The plan deletes only temporary runtime smoke resources in namespace `veyviz-qa`. It does not delete tenant data outside QA runtime smoke.

The plan does not delete production resources, Secret Manager metadata, Artifact Registry images, or Helm/Terraform-managed production state.

## Residual Risks

- A future operator could run the documented commands against the wrong kube context if the approval gate is skipped.
- Deleting the temporary QA Mongo PVC removes only QA runtime smoke data; confirm no active QA smoke test depends on it before approval.
- Protected reports smoke may need the temporary stack recreated if cleanup is approved and later validation resumes.
