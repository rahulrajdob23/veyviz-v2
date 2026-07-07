# GKE Sizing And Provisioning For Veyviz Hub

This document converts the current VM deployment and the completed March 27, 2026 load tests into a practical Google Kubernetes Engine sizing baseline.

It is not a theoretical "best possible" cluster design. It is a starting point derived from:

- the current `docker-compose.vm.yml` memory limits
- observed CPU saturation on the single `e2-standard-2` VM
- the read-only core-ops load-test envelope that passed
- the soak, write-path, distributed concurrency, and reboot tests that failed

## What The Current Tests Proved

Current production VM:

- machine type: `e2-standard-2`
- CPU: `2 vCPU`
- memory: about `8 GiB`

Measured results:

- passed:
  - authenticated page baseline
  - authenticated API baseline
  - authenticated API step-up to `2 req/s`
  - local `6`-VU concurrent read-only core-ops run
  - websocket alert handshakes
  - live signaling control-plane
- failed:
  - `1h` read-only soak
  - distributed higher-concurrency API pressure
  - controlled write cycle
  - reboot self-recovery

Implication:

- a Kubernetes migration should not target the current single-VM resource envelope
- start with separate pools for edge/realtime traffic, stateless app services, and stateful/security-heavy workloads

## Recommended Kubernetes Mode

Use `GKE Standard`, not a single all-purpose node pool.

Reasoning:

- this stack mixes public edge traffic, TURN/UDP, MediaMTX/RTSP, websockets, and several stateful services
- it benefits from explicit workload separation, pod anti-affinity, and independent autoscaling policies per pool
- the cluster should preserve control over where edge, stateful, and scan-heavy workloads land

## Recommended Cluster Shape

Start with a regional cluster in `asia-south1` across `asia-south1-a`, `asia-south1-b`, and `asia-south1-c`.

### Option A: Recommended Production Baseline

Use managed stateful services where possible:

- Cloud SQL for Keycloak Postgres
- Memorystore for Redis
- managed MongoDB outside the cluster, or a dedicated MongoDB operator deployment if you must keep Mongo on Kubernetes

Node pools:

1. `app-core`
- `3 x n2-standard-4`
- role: web, api gateway, alerts, topology, recordings, analytics, watchlist, reports, signaling, mqtt-bridge, keycloak

2. `edge-realtime`
- `3 x n2-standard-4`
- role: caddy ingress, turn, mediamtx, mqtt broker

3. `security-batch`
- `2 x n2-highmem-4`
- role: clamav, reports/watchlist burst work, loki

This is the first layout I would trust more than the current VM for production evolution.

### Option B: Full In-Cluster Stateful Baseline

If you insist on keeping Mongo, Redis, and Keycloak Postgres inside Kubernetes, add:

4. `stateful-data`
- `3 x n2-highmem-4`
- role: mongo replica set, redis primary/replica or sentinel set, keycloak postgres

This is materially heavier than Option A, but it avoids forcing stateful pods onto the same nodes as the public edge and app pods.

## Starting Pod Requests And Limits

These are initial provisioning numbers, not final tuned numbers.
Use VPA in recommendation mode first, then tighten them after 1-2 weeks of real traffic.

| Workload | Replicas | CPU Request | CPU Limit | Memory Request | Memory Limit | Pool |
|---|---:|---:|---:|---:|---:|---|
| `caddy` | 2 | `250m` | `500m` | `128Mi` | `256Mi` | `edge-realtime` |
| `web` | 3 | `300m` | `700m` | `256Mi` | `512Mi` | `app-core` |
| `api-gateway-core` | 3 | `500m` | `1000m` | `512Mi` | `1Gi` | `app-core` |
| `alerts-service` | 2 | `250m` | `500m` | `256Mi` | `512Mi` | `app-core` |
| `topology-service` | 2 | `250m` | `500m` | `256Mi` | `512Mi` | `app-core` |
| `recordings-service` | 2 | `250m` | `500m` | `256Mi` | `512Mi` | `app-core` |
| `analytics-service` | 3 | `300m` | `750m` | `256Mi` | `512Mi` | `app-core` |
| `watchlist-service` | 2 | `250m` | `500m` | `256Mi` | `512Mi` | `security-batch` |
| `reports-service` | 2 | `250m` | `500m` | `256Mi` | `512Mi` | `security-batch` |
| `mqtt-bridge` | 2 | `250m` | `500m` | `256Mi` | `512Mi` | `app-core` |
| `signaling` | 2 | `250m` | `500m` | `256Mi` | `512Mi` | `edge-realtime` |
| `cloud-processor` | 2 | `500m` | `1500m` | `512Mi` | `1Gi` | `app-core` |
| `keycloak` | 2 | `500m` | `1000m` | `768Mi` | `1536Mi` | `app-core` |
| `mqtt` | 3 | `500m` | `1000m` | `256Mi` | `512Mi` | `edge-realtime` |
| `mediamtx` | 2 | `500m` | `1000m` | `256Mi` | `512Mi` | `edge-realtime` |
| `turn` | 2 | `250m` | `500m` | `128Mi` | `256Mi` | `edge-realtime` |
| `clamav` | 1-2 | `500m` | `1000m` | `1536Mi` | `2560Mi` | `security-batch` |
| `loki` | 1-2 | `250m` | `500m` | `512Mi` | `1Gi` | `security-batch` |
| `promtail` | DaemonSet | `50m` | `100m` | `128Mi` | `256Mi` | all nodes |

If you keep stateful data inside the cluster:

| Stateful workload | Replicas | CPU Request | CPU Limit | Memory Request | Memory Limit | Pool |
|---|---:|---:|---:|---:|---:|---|
| `mongo` | 3 | `1000m` | `2000m` | `2Gi` | `4Gi` | `stateful-data` |
| `redis` | 2 | `100m` | `250m` | `128Mi` | `256Mi` | `stateful-data` |
| `keycloak-db` | 2 | `250m` | `500m` | `512Mi` | `1Gi` | `stateful-data` |

## Autoscaling Policy

Use different autoscaling strategies by workload class.

### HPA

Use HPA for:

- `web`
- `api-gateway-core`
- `alerts-service`
- `topology-service`
- `recordings-service`
- `analytics-service`
- `mqtt-bridge`
- `signaling`

Starting policy:

- min replicas: `2` or `3`
- max replicas: `10`
- CPU target: `60%`

Do not start with HPA on:

- `mongo`
- `redis`
- `keycloak-db`
- `mediamtx`
- `turn`
- `mqtt`

Those need explicit capacity planning and usually stateful or connection-aware scaling.

### VPA

Use VPA in `Off` or recommendation-only mode first for:

- `web`
- `api-gateway-core`
- `alerts-service`
- `topology-service`
- `recordings-service`
- `analytics-service`
- `mqtt-bridge`
- `signaling`

Be careful with JVM workloads:

- `keycloak` should not start with automatic VPA writeback
- use recommendations first, then manually set memory after observing GC and heap behavior

### Cluster Autoscaler

Enable autoscaling on every node pool with separate min/max values.

Suggested starting ranges:

- `app-core`: min `3`, max `8`
- `edge-realtime`: min `3`, max `6`
- `security-batch`: min `2`, max `4`
- `stateful-data`: fixed `3` unless you have a proven operator-driven scale plan

## Workload Placement Rules

Use taints, tolerations, and anti-affinity.

Required separation:

- edge pods should not share nodes with stateful databases
- clamav should not share the smallest app nodes
- public ingress and TURN should be spread across zones
- mongo/keycloak-db/redis should use pod anti-affinity across zones

At minimum:

- topology spread by `topology.kubernetes.io/zone`
- anti-affinity by `kubernetes.io/hostname` for replicas of the same deployment
- PodDisruptionBudgets on every multi-replica user-facing workload

## What This Capacity Means Today

Current hard evidence from the completed tests:

- safe read-only envelope:
  - `6` concurrent active core-ops sessions for `10m`
  - up to about `2 req/s` on the authenticated API mix for `20m`
- not validated:
  - large media-plane concurrency
  - large AI-service stream fanout
  - heavy write volume

So the Kubernetes numbers in this document are a conservative starting point to exceed the current VM, not a guarantee of a final user ceiling.

## Migration Advice

If you want the shortest path to a stable Kubernetes migration:

1. move Postgres and Redis to managed services first
2. keep Mongo managed or isolate it strongly
3. move stateless app services next
4. move edge/realtime services after that
5. re-run the same load suite plus real media-plane tests before declaring production readiness
