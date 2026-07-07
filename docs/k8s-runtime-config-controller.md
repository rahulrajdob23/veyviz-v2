# Kubernetes Runtime Config Controller

This document is the phase-1 implementation plan for replacing
`services/runtime-config-refresher` with a Kubernetes-native
`runtime-config-controller`.

Phase 1 is docs/design only until implementation starts.

## Locked Rules

The target design must not use:

- `docker.sock`
- `dockerode`
- Docker API calls
- Docker Compose service discovery
- Docker service restarts
- controller-written shared runtime files

The target design must preserve:

- request generation semantics
- wait-for-apply behavior for topology callers
- deterministic rendering
- drift repair
- periodic full reconciliation
- target-level health/status

## Current Refresher Inventory

The current refresher is responsible for all of this:

- initializes Mongo document `runtime_config_refresh_states/global`
- polls Mongo for pending target flags and generation changes
- debounces pending requests
- performs a periodic full reconcile
- marks missing output files as pending
- reads topology data from Mongo:
  - `devices`
  - `device_agent_bindings`
  - `device_camera_bindings`
  - `cameras`
- renders VerneMQ ACL from device, agent, camera, and internal service identity
  state
- renders `cloud-processor` camera manifest from permitted SD-capable cameras
- renders `live-transcoder` camera manifest from permitted cameras
- writes output files:
  - `/runtime/vernemq/vmq.acl.generated`
  - `/runtime/generated/processor-cameras.json`
  - `/runtime/generated/live-transcoder-cameras.json`
- compares file content before writing
- discovers the current Docker Compose project from container labels
- restarts the `mqtt`, `cloud-processor`, and `live-transcoder` Docker services
  when their generated files change
- reports health over HTTP
- records last success, last failure, pending targets, applied generation, and
  failure reason

The target controller keeps the data/render/status responsibilities and removes
the Docker/file-restart responsibilities.

## Phase 1 MVP Architecture

Use the simpler controller deployment approach first, not a full CRD/operator.

Phase 1 components:

- namespaced `Deployment/runtime-config-controller`
- namespaced `ServiceAccount/runtime-config-controller`
- namespaced `Role` allowing only:
  - `get` on the request, status, and generated runtime `ConfigMaps`
  - `update`/`patch` on the status and generated runtime `ConfigMaps`
  - `get`/`patch` on the named consumer workloads only:
    - `StatefulSet/vernemq`
    - `Deployment/cloud-processor`
    - `Deployment/live-transcoder`
  - create/patch Kubernetes Events
- `ConfigMap/runtime-config-request`
- `ConfigMap/runtime-config-status`
- generated runtime `ConfigMaps`
- workload annotations for expected/applied hashes and rollouts

Do not introduce a CRD in phase 1. ConfigMaps are enough to prove the migration
contract and avoid expanding cluster API ownership before the controller shape is
validated.

The base controller `ServiceAccount` stays cloud-neutral. Provider-specific
identity annotations, such as GKE Workload Identity, belong in overlays after
this namespaced RBAC lane has passed structural and live-cluster validation.

The base Role does not grant `create` on `ConfigMaps`, because Kubernetes RBAC
cannot limit `create` to `resourceNames`. Request, status, and generated
`ConfigMaps` must be seeded by manifests or GitOps before enforcement. If a
later live-cluster lane requires deleted-`ConfigMap` self-heal through the
controller, add that as a separate overlay with an admission policy or another
name guard.

## Controller API Objects

### Request ConfigMap

Name: `runtime-config-request`

Key: `request.json`

Example:

```json
{
  "generation": 42,
  "targets": ["acl", "processor", "transcoder"],
  "requestedAt": "2026-04-24T00:00:00.000Z",
  "requestedByActions": ["device-camera-bound"],
  "mode": "enforce"
}
```

Rules:

- topology is the writer
- controller is the reader
- generation is monotonically increasing
- `targets` contains one or more of `acl`, `processor`, `transcoder`
- mode is `shadow`, `enforce`, or `suspend`
- invalid JSON or invalid targets must produce `Degraded` status without
  applying generated output

### Status ConfigMap

Name: `runtime-config-status`

Key: `status.json`

Example:

```json
{
  "observedGeneration": 42,
  "appliedGeneration": 42,
  "mode": "enforce",
  "lastReconcileAt": "2026-04-24T00:00:25.000Z",
  "targets": {
    "acl": {
      "state": "Applied",
      "hash": "sha256:...",
      "message": "ACL ConfigMap updated"
    },
    "processor": {
      "state": "Applied",
      "hash": "sha256:...",
      "message": "cloud-processor rollout available"
    },
    "transcoder": {
      "state": "Applied",
      "hash": "sha256:...",
      "message": "manifest update grace elapsed"
    }
  },
  "conditions": [
    {
      "type": "Ready",
      "status": "True",
      "reason": "AllTargetsApplied"
    }
  ]
}
```

Rules:

- controller is the writer
- topology is a reader
- `appliedGeneration` advances only after every requested target is applied
- failed targets remain target-scoped and include a reason/message
- status preserves enough previous hash data to support rollback

## Generated Runtime ConfigMaps

### MQTT ACL

Name: `runtime-config-mqtt-acl`

Key: `vmq.acl`

Consumer: VerneMQ

Mount rule:

- mount as a full ConfigMap directory
- do not mount with `subPath`

Annotations:

- `runtime.veyviz.com/generated-generation`
- `runtime.veyviz.com/config-hash`
- `runtime.veyviz.com/target=acl`
- `runtime.veyviz.com/controller-version`

### Processor Manifest

Name: `runtime-config-processor-cameras`

Key: `processor-cameras.json`

Consumer: `cloud-processor`

Annotations:

- `runtime.veyviz.com/generated-generation`
- `runtime.veyviz.com/config-hash`
- `runtime.veyviz.com/target=processor`
- `runtime.veyviz.com/controller-version`

### Transcoder Manifest

Name: `runtime-config-live-transcoder-cameras`

Key: `live-transcoder-cameras.json`

Consumer: `live-transcoder`

Annotations:

- `runtime.veyviz.com/generated-generation`
- `runtime.veyviz.com/config-hash`
- `runtime.veyviz.com/target=transcoder`
- `runtime.veyviz.com/controller-version`

## Reconciliation Inputs

The controller reads:

- `runtime-config-request`
- generated runtime `ConfigMaps`
- workload annotations on VerneMQ, `cloud-processor`, and `live-transcoder`
- topology state from the existing phase-1 topology data source
- controller config/env for render options and workload names

Phase 1 may keep direct read-only Mongo access for topology data to avoid a
storage redesign. The later preferred interface is a topology-owned snapshot API.

## Reconciliation Triggers

The controller reconciles on:

- startup
- request generation change
- generated `ConfigMap` delete/update drift
- workload annotation drift
- periodic full reconcile
- failed target retry

Minimum loop behavior:

1. load request
2. validate request
3. load topology snapshot
4. render requested targets deterministically
5. compute canonical hashes
6. compare desired hashes to generated `ConfigMaps`
7. in `shadow`, write shadow status/diff only
8. in `suspend`, do not apply new content
9. in `enforce`, update generated runtime `ConfigMaps`
10. patch owned workload annotations for the affected targets
11. wait for target-specific apply checks
12. write status

## Target Apply Behavior

### VerneMQ ACL

Safe sequence:

1. deploy or verify VerneMQ mounts `runtime-config-mqtt-acl` as a full directory
2. ensure VerneMQ ACL plugin reload behavior is configured and documented
3. run controller in `shadow` until rendered ACL hash matches expected legacy ACL
4. switch request mode to `enforce` for target `acl`
5. controller updates `runtime-config-mqtt-acl`
6. controller patches VerneMQ `StatefulSet` metadata annotation
   `runtime.veyviz.com/expected-acl-hash`
7. controller waits for generated `ConfigMap` hash match and ACL reload grace
8. topology waits until status marks target `acl` as `Applied`

Normal ACL apply must not roll the VerneMQ pod. If VerneMQ cannot reload ACL
from projected ConfigMap updates reliably, that is a missing dependency to fix
before enforcing the target.

Rollback:

- restore previous ACL `ConfigMap` data and annotations
- set request mode to `suspend` if the controller must stop applying changes
- do not use Docker restarts

### cloud-processor

Safe sequence:

1. deploy or verify `cloud-processor` mounts
   `runtime-config-processor-cameras`
2. set `PROCESSOR_CAMERAS_FILE` to the mounted manifest path
3. configure Deployment strategy:
   - `Recreate` for a singleton processor
   - otherwise `maxSurge: 0`, `maxUnavailable: 1`
4. run controller in `shadow` and compare manifest hash
5. switch request mode to `enforce` for target `processor`
6. controller updates `runtime-config-processor-cameras`
7. controller patches pod-template annotation
   `runtime.veyviz.com/processor-manifest-hash`
8. Kubernetes rolls the Deployment
9. controller waits for rollout availability
10. topology sees target `processor` as `Applied`

Rollback:

- restore previous processor manifest `ConfigMap`
- restore previous pod-template hash or run
  `kubectl rollout undo deployment/cloud-processor`
- controller must report the restored hash in status

### live-transcoder

Safe sequence:

1. deploy or verify `live-transcoder` mounts
   `runtime-config-live-transcoder-cameras`
2. verify `LIVE_TRANSCODER_CAMERAS_FILE` points to the mounted manifest
3. verify `LIVE_TRANSCODER_POLL_MS` is configured
4. run controller in `shadow` and compare manifest hash
5. switch request mode to `enforce` for target `transcoder`
6. controller updates `runtime-config-live-transcoder-cameras`
7. controller patches Deployment metadata annotation
   `runtime.veyviz.com/expected-transcoder-manifest-hash`
8. controller waits one poll interval plus grace
9. topology sees target `transcoder` as `Applied`

Normal transcoder manifest apply must not roll the Deployment. A manual
`kubectl rollout restart deployment/live-transcoder` is allowed only as an
operator break-glass action, not controller behavior.

Rollback:

- restore previous transcoder manifest `ConfigMap`
- set mode to `suspend` if needed
- wait one poll interval plus grace

## Topology Integration Plan

Keep the current public NestJS service facade. Add a backend boundary behind it.

Recommended future files:

- `services/topology/src/services/runtime-config-refresh.service.ts`
  - facade used by existing callers
- `services/topology/src/services/runtime-config-refresh.types.ts`
  - shared target/status types
- `services/topology/src/services/runtime-config-refresh.mongo-backend.ts`
  - current Mongo behavior for VM/Compose
- `services/topology/src/services/runtime-config-refresh.k8s-backend.ts`
  - Kubernetes ConfigMap request/status behavior
- `services/topology/src/services/runtime-config-refresh.backend.ts`
  - interface:
    - `requestRefresh(targets, action)`
    - `requestAclRefreshAndWait(action)`
    - `waitForAppliedGeneration(targets, generation, timeoutMs)`
    - `getState(forceFresh)`

Select backend with an environment variable:

- `RUNTIME_CONFIG_BACKEND=mongo`
- `RUNTIME_CONFIG_BACKEND=k8s`

Kubernetes backend behavior:

- patch `runtime-config-request`
- increment generation atomically using current request/status state and
  resourceVersion retry
- wait on `runtime-config-status`
- map `Degraded` target status to `ServiceUnavailableException`
- keep current caller methods stable

No topology caller should know whether the backend is Mongo or Kubernetes.

## Recommended Repo Layout

Do not create these implementation files until controller work starts.

Controller package:

- `services/runtime-config-controller/package.json`
- `services/runtime-config-controller/src/main.ts`
- `services/runtime-config-controller/src/controller.ts`
- `services/runtime-config-controller/src/k8s-client.ts`
- `services/runtime-config-controller/src/topology-source.ts`
- `services/runtime-config-controller/src/reconcile.ts`
- `services/runtime-config-controller/src/status.ts`
- `services/runtime-config-controller/src/workloads.ts`
- `services/runtime-config-controller/src/config.ts`

Shared render library:

- `libs/runtime-config/package.json`
- `libs/runtime-config/src/renderers.ts`
- `libs/runtime-config/src/types.ts`
- `libs/runtime-config/src/hash.ts`
- `libs/runtime-config/src/topology-snapshot.ts`

Kubernetes manifests:

- `deploy/k8s/base/runtime-config-controller/deployment.yaml`
- `deploy/k8s/base/runtime-config-controller/rbac.yaml`
- `deploy/k8s/base/runtime-config-controller/configmaps.yaml`
- `deploy/k8s/base/runtime-config-controller/kustomization.yaml`
- `deploy/k8s/base/runtime-config/runtime-configmaps.yaml`

Topology integration:

- `services/topology/src/services/runtime-config-refresh.service.ts`
- `services/topology/src/services/runtime-config-refresh.types.ts`
- `services/topology/src/services/runtime-config-refresh.mongo-backend.ts`
- `services/topology/src/services/runtime-config-refresh.k8s-backend.ts`
- `services/topology/src/services/runtime-config-refresh.backend.ts`

Validation tests:

- `libs/runtime-config/src/__tests__/renderers.spec.ts`
- `services/runtime-config-controller/src/__tests__/reconcile.spec.ts`
- `services/runtime-config-controller/src/__tests__/shadow-mode.spec.ts`
- `services/topology/src/services/__tests__/runtime-config-refresh.k8s.spec.ts`
- `deploy/k8s/tests/runtime-config-controller.static.test.ts`

## Shadow Mode

Shadow mode is required before cutover.

In shadow mode:

- controller reads topology state
- controller renders all targets
- controller computes hashes
- controller writes status and diffs
- controller may write shadow-only `ConfigMaps`
- controller does not patch consumer workload annotations
- controller does not change active generated `ConfigMaps`

Shadow exit criteria:

- ACL hash matches the expected legacy ACL for representative topology state
- processor manifest hash matches expected legacy manifest
- transcoder manifest hash matches expected legacy manifest
- repeated renders are deterministic
- no consumer workload rolls or reloads because of shadow mode
- topology wait behavior can observe shadow status without being switched to
  enforce

## Migration Path

1. Extract renderer logic into `libs/runtime-config` with golden tests.
2. Add topology backend interface while keeping `mongo` as default.
3. Add Kubernetes backend that patches request/status `ConfigMaps`.
4. Add controller package with render, hash, reconcile, and status logic.
5. Add K8s manifests for controller RBAC, request/status `ConfigMaps`, and
   generated runtime `ConfigMaps`.
6. Mount generated `ConfigMaps` into VerneMQ, `cloud-processor`, and
   `live-transcoder`.
7. Run controller in `shadow`.
8. Compare shadow hashes against legacy outputs.
9. Switch one target at a time to `enforce`: ACL, then processor, then
   transcoder.
10. Switch topology `RUNTIME_CONFIG_BACKEND=k8s`.
11. Remove the VM/Compose refresher only after Kubernetes enforcement is stable
    and rollback no longer depends on it.

## Rollback Path

During migration:

- switch topology `RUNTIME_CONFIG_BACKEND` back to `mongo`
- set controller request mode to `suspend`
- restore previous generated runtime `ConfigMaps`
- undo only the processor Deployment rollout if processor manifests caused a
  regression
- scale down `runtime-config-controller` after it is suspended

After cutover:

- restore previous generated `ConfigMap` content and expected hash annotations
- use Kubernetes rollout undo for processor-only rollout issues
- keep Docker restart orchestration out of rollback

## Acceptance Tests

Static checks:

- controller package contains no `dockerode`
- controller package contains no `/var/run/docker.sock`
- controller package contains no Docker API usage
- controller package contains no Docker Compose label discovery
- controller RBAC is namespace-scoped
- runtime-config-controller RBAC contains no `ClusterRole` or
  `ClusterRoleBinding`
- runtime-config-controller RBAC grants no broad `list`, `watch`, `delete`, or
  wildcard verbs in the base lane
- runtime-config-controller RBAC names only the request/status/generated
  `ConfigMaps` and the documented consumer workloads

Run the structural RBAC check without a cluster:

```powershell
node tools/k8s/validate-runtime-config-controller-rbac.mjs
```

## Live-Cluster Validation Runbook

This lane is intentionally cluster-provider neutral. Use a disposable namespace
on any conforming Kubernetes cluster. Do not use production tenant namespaces for
first validation.

Script entry point:

```powershell
powershell -File tools/k8s/run-runtime-config-controller-live-validation.ps1
```

Default behavior is local-only static validation. It runs
`tools/k8s/validate-runtime-config-controller-rbac.mjs` and skips all cluster
operations.

Run against a disposable namespace:

```powershell
powershell -File tools/k8s/run-runtime-config-controller-live-validation.ps1 `
  -Context kind-veyviz-smoke `
  -Namespace veyviz-runtime-config-smoke `
  -Apply
```

Run only server-side dry-run checks against an already-created disposable
namespace:

```powershell
powershell -File tools/k8s/run-runtime-config-controller-live-validation.ps1 `
  -Context kind-veyviz-smoke `
  -Namespace veyviz-runtime-config-smoke `
  -DryRunOnly
```

Optional cleanup deletes only the disposable validation namespace after all
checks pass:

```powershell
powershell -File tools/k8s/run-runtime-config-controller-live-validation.ps1 `
  -Context kind-veyviz-smoke `
  -Namespace veyviz-runtime-config-smoke `
  -Apply `
  -Cleanup
```

Guards:

- the namespace must match `veyviz-runtime-config-<purpose>`
- production-looking contexts and namespaces are refused by default
- the script stays namespace-scoped except for the negative
  `clusterrole/runtime-config-controller` `can-i` check
- the base `ServiceAccount` stays cloud-neutral; no GKE, WIF, or Secret Manager
  requirement is introduced
- `-AllowProductionContext` exists only as an explicit break-glass flag and is
  not part of first validation

The script validates these expectations:

- server-side dry-run/apply expectations for
  `deploy/k8s/base/runtime-config` and
  `deploy/k8s/base/runtime-config-controller`
- RBAC `can-i` checks that pass for named request/status/generated
  `ConfigMaps`, named consumer workloads, and Events
- RBAC `can-i` checks that fail for broad `list`/`watch`, deletes, request
  writes from the controller identity, Secrets, other workloads, and
  cluster-scoped RBAC
- request ConfigMap patch smoke as the operator/topology writer identity
- generated ConfigMap update smoke as
  `system:serviceaccount:${NS}:runtime-config-controller`
- status ConfigMap update smoke as the controller identity
- degraded status smoke that writes a `Degraded` target and `Ready=False`
  condition for topology wait-path testing

Manual equivalents remain:

```sh
NS=veyviz-runtime-config-smoke
SA="system:serviceaccount:${NS}:runtime-config-controller"
kubectl create namespace "${NS}" --dry-run=client -o yaml | kubectl apply -f -
kubectl apply --dry-run=server -n "${NS}" -k deploy/k8s/base/runtime-config
kubectl apply --dry-run=server -n "${NS}" -k deploy/k8s/base/runtime-config-controller
kubectl apply -n "${NS}" -k deploy/k8s/base/runtime-config
kubectl apply -n "${NS}" -k deploy/k8s/base/runtime-config-controller
kubectl auth can-i --as="${SA}" -n "${NS}" patch configmap/runtime-config-status
kubectl auth can-i --as="${SA}" -n "${NS}" patch configmap/runtime-config-request
kubectl patch -n "${NS}" configmap/runtime-config-request --type=merge -p '{"data":{"request.json":"{\"generation\":9001,\"targets\":[\"acl\"],\"requestedAt\":\"2026-04-26T00:00:00.000Z\",\"requestedByActions\":[\"LiveSmokeRequest\"],\"mode\":\"shadow\"}\n"}}'
kubectl --as="${SA}" -n "${NS}" patch configmap/runtime-config-status --type=merge -p '{"data":{"status.json":"{\"observedGeneration\":9002,\"appliedGeneration\":9001,\"mode\":\"shadow\",\"targets\":{\"acl\":{\"state\":\"Degraded\",\"message\":\"LiveSmokeDegraded\"}},\"conditions\":[{\"type\":\"Ready\",\"status\":\"False\",\"reason\":\"LiveSmokeDegraded\"}]}\n"}}'
```

Expected result: the request patch succeeds as the operator/topology writer,
the controller identity can update generated/status `ConfigMaps`, the controller
identity cannot patch the request `ConfigMap`, and the stored status can carry
both ready and degraded smoke payloads.

This lane does not prove the real controller reconcile loop, topology
`requestAclRefreshAndWait` behavior, consumer workload reload/rollout behavior,
or live topology/Mongo snapshot rendering. Those remain separate live
validation gates after the controller package and topology backend are wired.

Cleanup:

```sh
kubectl delete namespace "${NS}"
```

Renderer tests:

- ACL golden output from representative topology state
- processor manifest golden output
- transcoder manifest golden output
- stable hash for repeated renders
- invalid or missing camera fields are handled the same as current renderers

Topology backend tests:

- `requestAclRefreshAndWait` patches request `ConfigMap`
- generation increments safely on concurrent requests
- wait succeeds when status marks target applied
- wait fails on `Degraded`
- wait times out with the existing service-unavailable behavior

Controller reconciliation tests:

- startup creates missing request/status/generated `ConfigMaps` as needed
- request generation change applies only requested targets
- deleted generated `ConfigMap` is recreated
- drifted generated `ConfigMap` is corrected
- drifted workload annotation is corrected
- shadow mode writes status/diff and patches no workloads
- suspend mode applies no new content
- bad request JSON sets `Degraded` and does not advance applied generation

Workload behavior tests:

- VerneMQ ACL update changes the ACL `ConfigMap` and does not patch pod-template
  rollout annotations
- `cloud-processor` manifest update patches pod-template hash and waits for
  Deployment availability
- `live-transcoder` manifest update does not roll pods and waits poll grace
- rollback restores previous hashes and status

## Known Gaps To Resolve Before Implementation

- Verify VerneMQ ACL reload behavior with projected ConfigMap updates in the
  target container image.
- Decide exact namespace and workload names for shared-tier and premium-cell
  deployments.
- Decide whether phase 1 direct Mongo access is acceptable for the controller
  runtime account or whether a topology snapshot endpoint must land first.
- Add Kubernetes client dependency for topology's `k8s` backend.
- Add controller image build/publish path.
- Add K8s manifests for generated runtime ConfigMaps and consumer mounts.
- Add metrics and Events conventions for target health.
