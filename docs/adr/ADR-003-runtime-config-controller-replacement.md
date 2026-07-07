# ADR-003: Runtime Config Controller Replacement

## Status

Accepted for phase 1 design. Implementation not started in this ADR.

## Context

The Kubernetes migration supervisor pack locks this rule: `runtime-config-refresher`
must be replaced, and the Kubernetes target must not carry forward `docker.sock`,
`dockerode`, or file generation plus Docker restart orchestration.

The current `services/runtime-config-refresher` is a VM/Docker Compose adapter. It
does useful convergence work, but it couples runtime config to Docker internals:

- polls Mongo collection `runtime_config_refresh_states` for a global generation
  and pending target flags
- creates the state document on startup and flags missing generated outputs
- reads topology state directly from Mongo collections:
  - `devices`
  - `device_agent_bindings`
  - `device_camera_bindings`
  - `cameras`
- renders three outputs:
  - VerneMQ ACL document
  - `cloud-processor` camera manifest
  - `live-transcoder` camera manifest
- writes those outputs as local/shared files
- discovers the Docker Compose project through container labels
- restarts Docker Compose services through `dockerode`
- exposes local health based on generation, pending targets, and failure state
- performs a periodic full reconcile to recover drift

Topology currently calls `RuntimeConfigRefreshService` methods such as
`requestAclRefreshAndWait`, `requestProcessorRefresh`, and
`requestTranscoderRefresh`. Those methods update Mongo state and, for ACL
changes, wait until the refresher marks the requested generation applied.

The useful behavior is convergence. The Docker-specific implementation is the
portability blocker.

## Decision

Replace `runtime-config-refresher` with a Kubernetes-native
`runtime-config-controller` in phase 1.

Phase 1 will use a simple namespaced controller `Deployment`, request/status
`ConfigMaps`, generated runtime `ConfigMaps`, and Kubernetes workload
annotations. It will not use a full CRD/operator model yet.

This is intentional. A CRD may be useful later, but phase 1 needs the smallest
portable replacement that preserves the existing refresh contract without
expanding the migration blast radius.

## Non-Negotiable Constraints

- no `docker.sock`
- no `dockerode`
- no Docker API usage
- no Docker Compose label discovery
- no controller-managed Docker service restarts
- no controller-written shared host/runtime files
- no broad storage redesign in phase 1
- preserve convergence, drift repair, and wait-for-apply semantics

## Phase 1 Target

The controller runs once per tenant namespace as:

- `Deployment/runtime-config-controller`
- namespace-scoped `ServiceAccount`
- namespace-scoped `Role` and `RoleBinding`
- read-only topology data access using the existing phase-1 source of truth
- update access only to the specific request/status/generated `ConfigMaps`
- patch access only to the specific workload annotations it owns

The controller renders runtime configuration into Kubernetes objects, not local
files. Workloads consume those objects through normal Kubernetes `ConfigMap`
volume projection.

```mermaid
flowchart LR
  T["topology-service"] -->|"patch request ConfigMap"| R["runtime-config-request"]
  C["runtime-config-controller"] -->|"read"| R
  C -->|"read topology state"| M["Mongo/topology data"]
  C -->|"write generated ConfigMaps"| G["runtime-config-*"]
  C -->|"patch annotations"| W["VerneMQ / cloud-processor / live-transcoder"]
  C -->|"write status ConfigMap"| S["runtime-config-status"]
  T -->|"wait for status"| S
  W -->|"mount generated ConfigMaps"| G
```

## Inputs

### Request ConfigMap

`ConfigMap/runtime-config-request` is the topology-to-controller request surface.
It contains a single JSON key:

```json
{
  "generation": 42,
  "targets": ["acl", "processor", "transcoder"],
  "requestedAt": "2026-04-24T00:00:00.000Z",
  "requestedByActions": ["device-camera-bound"],
  "mode": "enforce"
}
```

Targets are:

- `acl`
- `processor`
- `transcoder`

Modes are:

- `shadow`: render and diff only; do not patch consuming workloads
- `enforce`: write generated runtime `ConfigMaps` and patch owned workload
  annotations
- `suspend`: do not apply new generated content; keep reporting drift and
  stale status

### Topology Data

Phase 1 keeps the current topology source of truth. The controller may use the
same Mongo-backed data shape as the current refresher while the migration avoids
a storage redesign.

Required data:

- device MQTT identities and `mqttIdentityEnabled`
- device-to-agent bindings
- device-to-camera bindings
- camera `tenantId`, `agentId`, `cameraId`, `id`, `permitted`, and
  `streamPolicy`

A later phase may replace this with a topology snapshot API or CRD-backed model.
That is not required for phase 1.

### Controller Configuration

The controller receives the existing render options as environment/config:

- internal MQTT ACL users
- internal MQTT ACL mode and strictness
- processor SD path template
- live-transcoder source path template
- live-transcoder target path template
- reconcile interval
- per-target apply timeout/grace values
- names of generated `ConfigMaps`
- names of consuming workloads

## Reconciliation Triggers

The controller reconciles on:

- startup
- `runtime-config-request` generation changes
- watched generated `ConfigMap` deletion or drift
- watched workload annotation drift
- periodic full reconcile
- explicit retry after failed apply

This preserves the current self-heal behavior where missing generated outputs are
recreated and stale generations are retried.

## Outputs

### Generated Runtime ConfigMaps

The controller owns these generated `ConfigMaps`:

- `runtime-config-mqtt-acl`
  - key: `vmq.acl`
  - mounted into VerneMQ as a full directory, not `subPath`
- `runtime-config-processor-cameras`
  - key: `processor-cameras.json`
  - mounted read-only into `cloud-processor`
- `runtime-config-live-transcoder-cameras`
  - key: `live-transcoder-cameras.json`
  - mounted read-only into `live-transcoder`

Each generated `ConfigMap` has annotations:

- `runtime.veyviz.com/generated-generation`
- `runtime.veyviz.com/config-hash`
- `runtime.veyviz.com/target`
- `runtime.veyviz.com/controller-version`

The hash is computed from canonical rendered content. It is the stable contract
for drift detection, rollout decisions, and rollback.

### Workload Annotations

The controller patches only owned annotations:

- VerneMQ `StatefulSet` metadata:
  - `runtime.veyviz.com/expected-acl-hash`
  - metadata only, no pod-template rollout by default
- `cloud-processor` `Deployment` pod template:
  - `runtime.veyviz.com/processor-manifest-hash`
  - this intentionally triggers a Kubernetes rollout when the manifest changes
- `live-transcoder` `Deployment` metadata:
  - `runtime.veyviz.com/expected-transcoder-manifest-hash`
  - metadata only, no pod-template rollout by default because the service polls
    its manifest

The controller does not call restart APIs. Kubernetes owns any rollout caused by
pod-template annotation changes.

### Status ConfigMap

`ConfigMap/runtime-config-status` is the controller-to-topology status surface.
It contains one JSON key:

```json
{
  "observedGeneration": 42,
  "appliedGeneration": 42,
  "mode": "enforce",
  "targets": {
    "acl": {
      "state": "Applied",
      "hash": "sha256:...",
      "lastAppliedAt": "2026-04-24T00:00:05.000Z"
    },
    "processor": {
      "state": "Applied",
      "hash": "sha256:...",
      "lastAppliedAt": "2026-04-24T00:00:25.000Z"
    },
    "transcoder": {
      "state": "Applied",
      "hash": "sha256:...",
      "lastAppliedAt": "2026-04-24T00:00:10.000Z"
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

Target states are:

- `Pending`
- `Rendering`
- `ShadowDiff`
- `Applied`
- `Degraded`
- `Suspended`

Topology waits on this status instead of Mongo `appliedGeneration`.

## Target Handling

### MQTT ACL / VerneMQ

The controller renders the VerneMQ ACL into
`ConfigMap/runtime-config-mqtt-acl`, key `vmq.acl`.

VerneMQ must mount the generated ACL as a full ConfigMap directory. Phase 1 must
avoid `subPath`, because `subPath` mounts do not receive ConfigMap updates in
place.

Apply behavior:

- controller updates the generated ACL `ConfigMap`
- controller patches non-rollout metadata annotations on the VerneMQ
  `StatefulSet`
- VerneMQ reloads ACL through its own config/plugin behavior or a configured
  reload interval
- controller marks ACL applied after the generated `ConfigMap` hash matches the
  desired hash and the reload grace window has elapsed

No Docker restart or Kubernetes forced restart is part of normal ACL apply.

### cloud-processor Manifest

The controller renders `processor-cameras.json` into
`ConfigMap/runtime-config-processor-cameras`.

`cloud-processor` currently reads its camera manifest at startup. Phase 1 should
treat processor manifest changes as rollout-required:

- update generated manifest `ConfigMap`
- patch `cloud-processor` pod-template annotation
  `runtime.veyviz.com/processor-manifest-hash`
- let the Kubernetes `Deployment` controller roll pods
- wait for rollout availability before marking the processor target applied

For a singleton processor, use `Recreate` strategy. For more than one replica,
use a conservative rolling strategy such as `maxSurge: 0` and
`maxUnavailable: 1`.

### live-transcoder Manifest

The controller renders `live-transcoder-cameras.json` into
`ConfigMap/runtime-config-live-transcoder-cameras`.

`live-transcoder` polls its manifest. Phase 1 should avoid rolling it for normal
manifest changes:

- update generated manifest `ConfigMap`
- patch non-rollout metadata annotations on the `live-transcoder` `Deployment`
- wait at least one poll interval plus a small grace before marking the target
  applied

If a later implementation adds a live-transcoder observed-hash endpoint, status
should use that endpoint. Phase 1 does not require it.

### MediaMTX

MediaMTX is not a phase-1 generated runtime-config target. The controller does
not rewrite `mediamtx.yml`.

MediaMTX is affected indirectly through the path manifests consumed by
`cloud-processor` and `live-transcoder`. Its static Kubernetes config remains
owned by the normal workload manifests/Helm values.

## Topology Integration

Keep the topology caller contract stable. Existing callers should keep using the
public service methods:

- `requestAclRefresh`
- `requestAclRefreshAndWait`
- `requestProcessorRefresh`
- `requestTranscoderRefresh`
- `requestRefresh`
- `getState`

Change the implementation behind that facade to support two backends:

- `mongo`: current VM/Docker Compose behavior
- `k8s`: patches `runtime-config-request` and waits on
  `runtime-config-status`

`requestAclRefreshAndWait(action)` in Kubernetes must:

1. read or initialize the request generation
2. patch `runtime-config-request` with target `acl`, incremented generation,
   timestamp, action, and mode
3. wait until `runtime-config-status.appliedGeneration >= generation`
4. require `targets.acl.state == "Applied"`
5. throw a service-unavailable error if status reports `Degraded` or the wait
   times out

Topology must not know about Docker, rendered files, or restart mechanics.

## Shadow Mode

Shadow mode exists to compare the new controller with the old refresher before
cutover.

In shadow mode the controller:

- reads the same topology state
- renders all requested targets
- writes shadow-only generated `ConfigMaps` or shadow keys
- computes hashes and diffs against current mounted/runtime content where
  available
- writes `runtime-config-status`
- emits Kubernetes Events/logs/metrics
- does not patch rollout annotations
- does not change active workload config

Shadow mode acceptance requires repeated renders to be deterministic and hashes
to match the expected legacy outputs for the same topology state, except for
intentional header/comment changes documented in tests.

## Rollback

Rollback uses Kubernetes state, not Docker restarts.

Allowed rollback actions:

- switch topology backend from `k8s` back to `mongo` while the VM/Compose path is
  still active during migration
- set request mode to `suspend`
- restore previous generated `ConfigMap` content and hash annotations
- use `kubectl rollout undo deployment/cloud-processor` for processor-only
  rollout regression
- scale down `runtime-config-controller` after suspending it

The controller should keep the previous successful rendered content/hash in
status or an owned history annotation so rollback can be mechanical.

## Consequences

Positive:

- removes Docker socket and Docker API dependency from runtime config
- keeps the existing topology mutation contract mostly intact
- makes config drift visible through Kubernetes objects
- gives safe Kubernetes-native rollout behavior per target
- allows shadow-mode validation before cutover

Tradeoffs:

- ConfigMaps are a pragmatic phase-1 API, not a rich long-term domain model
- request/status JSON schemas must be tested carefully because Kubernetes does
  not validate them like CRDs
- direct Mongo reads remain in phase 1 to avoid a storage redesign
- cloud-processor still needs rollout because it does not hot-reload the
  manifest

## Implementation Notes

Future implementation should create:

- `services/runtime-config-controller`
- `libs/runtime-config`
- topology backend files under `services/topology/src/services`
- Kubernetes manifests under `deploy/k8s/base/runtime-config-controller`

Do not implement the controller as part of this ADR.

## Acceptance Criteria

- no `docker.sock`, `dockerode`, Docker API, or Docker Compose label dependency
  in the controller
- topology can request ACL, processor, and transcoder refreshes through the same
  public service contract
- controller renders deterministic ACL and manifest content from topology state
- controller writes generated runtime `ConfigMaps`
- controller patches only documented owned annotations
- ACL changes do not force Docker or Kubernetes restarts in normal flow
- processor manifest changes trigger a Kubernetes rollout and wait for
  availability
- transcoder manifest changes hot-apply through ConfigMap update and poll grace
- deleted generated `ConfigMaps` are recreated by reconciliation
- stale workload annotations are corrected by reconciliation
- bad render/input leaves status `Degraded` and does not advance applied
  generation
- shadow mode produces diffs without changing active workload config
- rollback path restores previous generated config and annotations
