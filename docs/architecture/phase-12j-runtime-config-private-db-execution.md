# Phase 12J Runtime-Config Private DB Ownership Execution

## Objective

Move `runtime-config-controller` onto a private runtime-config logical database in the pre-onboarding production-candidate environment.

## Live Result

- Namespace: `veyviz-qa`
- Private DB: `veyviz_runtime_config`
- App principal: `veyviz_runtime_config_app`
- Kubernetes Secret reference: `qa-runtime-config-mongo-auth`
- GCP Secret Manager references: `veyviz-qa-runtime-config-mongo-password`, `veyviz-qa-runtime-config-mongo-uri`
- Controller image: `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/runtime-config-controller@sha256:15048211ed3a77c506122641890ce80d7025337fb593494802bbdbe92cbfde2f`
- Deployment: `runtime-config-controller`
- Service type: `ClusterIP`
- Health: `pass`

The controller reconciled generation `1201` in `enforce` mode with no active target workload mutations requested. The status reason is `NoTargetsRequested`.

## Data Boundary

The runtime-config DB was created as a private logical database and the least-privilege app user was created. The topology source collections copied into the private DB were summarized only:

| Collection               | Count |
| ------------------------ | ----: |
| `devices`                |     0 |
| `device_agent_bindings`  |     0 |
| `device_camera_bindings` |     0 |
| `cameras`                |     0 |

No raw tenant payloads, secret values, tokens, cookies, storage states, or database URIs were committed.

## Workload Boundary

The live namespace did not contain `vernemq`, `cloud-processor`, or `live-transcoder` workloads. Therefore this phase did not request ACL, processor, or transcoder target mutation and did not claim runtime-config consumer convergence.

This phase proves private DB ownership and live controller health only. Consumer workload apply remains a later runtime-config/media execution item.

## Source Change

Terraform now generates a scoped `runtime-config-mongo-uri` Secret Manager value for the `veyviz_runtime_config` logical database. Production premium-cell, production shared, and QA premium-cell tfvars declare the secret and bind it only to `runtime-config-controller`; topology Mongo URI access is no longer granted to the runtime-config controller in durable source.

Helm now mounts `runtime-config-controller-secret-manager-placeholder` into `runtime-config-controller` and passes `RUNTIME_CONFIG_MONGO_URI_FILE=/run/secrets/veyviz/runtime-config/MONGO_URI` with `RUNTIME_CONFIG_MONGO_DB=veyviz_runtime_config`.

`runtime-config-controller` now prefers:

- `RUNTIME_CONFIG_MONGO_URI_FILE`
- `RUNTIME_CONFIG_MONGO_URI`
- `RUNTIME_CONFIG_MONGO_DB`

It keeps generic `MONGO_URI_FILE`, `MONGO_URI`, and `MONGO_DB` as fallback compatibility.

The controller also records a ready status for an explicit enforce request with an empty target list, with reason `NoTargetsRequested`, so private DB/controller health can be proven without pretending absent target workloads were patched.

Durable Terraform/Helm source is reconciled for the private DB path. A live Terraform apply/Helm upgrade and active consumer convergence proof remain pending.

## Safety

- `secretValuesPrinted=false`
- `tenantPayloadsCommitted=false`
- `storageStatesCommitted=false`
- `deviceMtlsBehaviorChanged=false`
- `serviceClientContractChanged=false`
- `runtimeConfigBehaviorChanged=false`
- `productionReady=false`

## Rollback

```powershell
kubectl delete deployment/runtime-config-controller service/runtime-config-controller -n veyviz-qa --ignore-not-found
kubectl delete rolebinding/runtime-config-controller role/runtime-config-controller serviceaccount/runtime-config-controller -n veyviz-qa --ignore-not-found
kubectl delete configmap/runtime-config-request configmap/runtime-config-status -n veyviz-qa --ignore-not-found
```

Do not delete GCP Secret Manager versions or the logical DB unless a later data-retention decision approves destructive cleanup.

## Audit Criteria

Approve this phase only if the artifact records live mutation, private DB creation, least-privilege app principal creation, controller image build/push, Deployment readiness, ClusterIP service, passing controller health, zero active target workload mutations, absent media consumers, no secret or tenant payload commit, and `productionReady=false`.
