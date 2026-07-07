# Phase 4A-E-D QA Topology, Alerts, And Recordings Probe Update Result

## Objective

Phase 4A-E-D updated only the live QA Kubernetes liveness and readiness probes for topology-service, alerts-service, and recordings-service.

Objective ID: qa-kubernetes-probe-update-for-topology-alerts-recordings

The probes now call the already-proven internal TCP health handlers. No service source, image, repo deployment manifest, production config, tenant semantic, public exposure, or external contract changed.

## Live Mutation Scope

- Project: veyviz-qa
- Cluster: veyviz-qa-gke-asia-south1
- Namespace: veyviz-qa
- Account: quadbridgeltd@gmail.com
- Scope: qa-topology-alerts-recordings-probe-update-only

Only these live deployments were patched:

- deployment/topology-service
- deployment/alerts-service
- deployment/recordings-service

Patch order:

1. topology-service
2. alerts-service
3. recordings-service

Each deployment was patched and rolled out before the next deployment was touched.

## Preflight Target

- Namespace: Active
- topology-service deployment: ready before patch
- alerts-service deployment: ready before patch
- recordings-service deployment: ready before patch
- Services: ClusterIP-only
- Ingress: absent
- topology-service container name: `topology`
- alerts-service container name: `alerts-service`
- recordings-service container name: `recordings-service`

Exec probe dependency preflight passed for all three deployments:

- `@nestjs/microservices` resolvable: true
- Subscribe-based `health.ready` preflight: pass

## Probe Changes

All three services now use exec probes.

Liveness probe:

- command: `health.live`
- initial delay seconds: 30
- period seconds: 20
- timeout seconds: 6
- failure threshold: 3

Readiness probe:

- command: `health.ready`
- initial delay seconds: 15
- period seconds: 10
- timeout seconds: 6
- failure threshold: 3

The probe script imports only `@nestjs/microservices`, uses `Observable.subscribe`, and does not import root `rxjs`.

No HTTP probe, TCP socket-only probe, or startup probe was added.

## Rollout Status

- topology-service rollout: ready
- alerts-service rollout: ready
- recordings-service rollout: ready
- Rollback performed: false

## TCP Health Statuses

Topology TCP health:

- `health.live`: pass
- `health.ready`: pass
- `health.deep`: warn

Alerts TCP health:

- `health.live`: pass
- `health.ready`: pass
- `health.deep`: warn

Recordings TCP health:

- `health.live`: pass
- `health.ready`: pass
- `health.deep`: warn

Health validation printed only status, reason code, tenant safety metadata, and external contract safety metadata.

## Service Exposure Status

- Ingress created: false
- LoadBalancer service created: false
- NodePort service created: false
- Service exposure changed: false
- Production config changed: false

All relevant QA services remained ClusterIP-only.

## What Was Not Changed

- No image build or push
- No service source, app source, or library source change
- No repo deployment manifest change
- No service env change
- No Secret or Secret Manager change
- No IAM change
- No DB migration, seed, delete, or backfill
- No Ingress, LoadBalancer, NodePort, DNS, TLS, Helm, or Terraform change
- No api-gateway patch
- No reports-service patch
- No topology-health-redis patch
- No NATS or service mesh addition
- No production mutation

## Tenant Safety

Probe commands did not query tenant data and did not print tenant payloads. Tenant semantics were unchanged, health checks did not grant access to non-health routes, and no cross-tenant visibility was claimed.

## External Contract Safety

External contracts were unchanged. No external AI, service-client, mTLS, Redis credential, public ingress, or direct external-to-internal TCP contract was added. These probes are internal kubelet-to-container health checks only.

## Rollback Note

No rollback was performed. If a rollout had failed, rollback was limited to the failed deployment only by using `kubectl rollout undo deployment/<failed-deployment> -n veyviz-qa`.

## Audit Criteria

The checker must fail if the artifact or report is missing, if the phase or QA target differs, if patched services include anything beyond topology, alerts, and recordings, if patched deployments include anything beyond topology-service, alerts-service, and recordings-service, if probes are not exec probes, if root `rxjs` is required, if `Observable.subscribe` is not recorded, if `@nestjs/microservices` is not the only required top-level import, if preflight is not recorded as passed, if rollouts are not ready, if live or ready health is not pass, if deep health is not pass or warn, if image/source/manifest/public/prod/tenant/external/NATS/api-gateway/reports/topology-health-redis flags drift, if secret-looking fragments appear, or if protected production paths contain the reports DB opt-in markers.
