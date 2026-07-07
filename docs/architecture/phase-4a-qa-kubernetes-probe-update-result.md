# Phase 4A-E-B QA Kubernetes Probe Update Result

## Objective

Phase 4A-E-B updated only the QA Kubernetes probes for the two runtime services proven in Phase 4A-E-A: api-gateway and reports-service.

Objective ID: qa-kubernetes-probe-update-for-api-gateway-and-reports

## Live Mutation Scope

- Project: veyviz-qa
- Cluster: veyviz-qa-gke-asia-south1
- Namespace: veyviz-qa
- Account: quadbridgeltd@gmail.com
- Scope: qa-api-gateway-and-reports-probe-update-only

Only these live deployments were patched:

- deployment/reports-service
- deployment/api-gateway

Reports-service was patched first. API Gateway was patched only after reports exec-probe preflight, reports rollout, and reports health validation passed.

## Preflight Target

- Namespace: Active
- reports-service deployment: ready before patch
- api-gateway deployment: ready before patch
- Services: ClusterIP-only
- Ingress: absent
- reports-service container name: `reports-service`
- api-gateway container name: `api-gateway`

`NO_PROXY=*` was used only for affected `kubectl exec` and auth subresource commands. No kube config or system proxy setting was changed.

## Reports Probe Changes

Reports liveness now executes the local reports TCP health command:

- `health.live`

Reports readiness now executes the local reports TCP health command:

- `health.ready`

The previous TCP readiness handler was removed because a Kubernetes probe can have only one handler type. The replacement exec probes use `Observable.subscribe` and do not import root `rxjs`.

Reports exec probe preflight:

- `@nestjs/microservices` resolvable: true
- Root `rxjs` resolvable: false
- Exec probe requires only Nest microservices at the top-level import: true
- Subscribe-based `health.ready` preflight: pass

## API Gateway Probe Changes

API Gateway liveness now uses:

- HTTP GET `/health/live`
- port `3001`

API Gateway readiness now uses:

- HTTP GET `/health/ready`
- port `3001`

## Rollout Status

- reports-service rollout: ready
- api-gateway rollout: ready
- Rollback performed: false

## API Gateway Health Statuses

- `/api/health`: 200
- `/health/live`: 200
- `/health/ready`: 200
- `/health/deep`: 200

## Reports TCP Health Statuses

- `health.live`: pass
- `health.ready`: pass
- `health.deep`: pass
- `reports.database-config`: reports-db-opt-in-config-present

Reports health validation printed only status, check reason codes, and safety metadata.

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
- No deployment manifest change
- No service env change
- No Secret or Secret Manager change
- No IAM change
- No DB migration, seed, delete, or backfill
- No Ingress, LoadBalancer, NodePort, DNS, TLS, Helm, or Terraform change
- No topology, alerts, or recordings deployment
- No NATS or service mesh addition
- No production mutation

## Tenant Safety

Probe commands did not query tenant data and did not print tenant payloads. Tenant semantics were unchanged, health checks did not grant access to non-health routes, and no cross-tenant visibility was claimed.

## External Contract Safety

External contracts were unchanged. No external AI, service-client, mTLS, Redis, public ingress, or direct external-to-internal TCP contract was added. The reports exec probe is internal kubelet-to-container health validation only.

## Rollback Note

No rollback was performed. If a rollout had failed, rollback was limited to the failed deployment only: reports-service for reports probe failure or api-gateway for API Gateway probe failure.

## Audit Criteria

The checker must fail if the artifact or report is missing, if the phase or QA target differs, if patched services include anything except api-gateway and reports, if API Gateway probe paths are not `/health/live` and `/health/ready`, if reports probe commands are not `health.live` and `health.ready`, if reports exec-probe preflight is false, if reports probes require root `rxjs`, if Observable.subscribe is not recorded, if proxy config is changed, if API Gateway was patched before reports preflight, if rollouts are not ready, if health statuses regress, if image/source/manifest/public/prod/tenant/external/NATS/topology flags drift, if secret-looking fragments appear, or if protected production paths contain the reports DB opt-in markers.
