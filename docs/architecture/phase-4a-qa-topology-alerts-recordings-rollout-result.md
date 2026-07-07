# Phase 4A-E-C QA Topology, Alerts, And Recordings Rollout Result

## Objective

Phase 4A-E-C built, pushed, deployed, and validated the QA health-enabled images for `topology-service`, `alerts-service`, and `recordings-service`.

Objective ID: qa-topology-alerts-recordings-health-image-rollout-evidence

This phase proves the three internal TCP health endpoints before any Kubernetes probe change. It does not change source, deploy manifests, production config, tenant semantics, or external contracts.

## Live Mutation Scope

- Project: `veyviz-qa`
- Cluster: `veyviz-qa-gke-asia-south1`
- Namespace: `veyviz-qa`
- Account: `quadbridgeltd@gmail.com`
- Scope: `qa-topology-alerts-recordings-health-rollout-only`

Exactly three images were built and pushed:

- topology: `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/topology:qa-health-9c34d294c688`
- alerts: `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/alerts:qa-health-9c34d294c688`
- recordings: `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/recordings:qa-health-9c34d294c688`

Pinned digest references:

- topology: `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/topology@sha256:7fe3a1e71ddfcafbec19f69ad1a28bf9386ba4f47067860b16b7f9dc57d80bbc`
- alerts: `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/alerts@sha256:d25c4016c9d617703cb56db14ab59240bb5e7d5cb5434820f7f268a56b59e462`
- recordings: `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/recordings@sha256:6ea8a79f41fa2c7b36412953daa3c09d9063d6c53fb3ca3b0c4f9fe8ac473ac9`

No `latest` tag was used.

## Kubernetes Resources

Logical services rolled out: `topology`, `alerts`, `recordings`.

Kubernetes Deployment resources: `topology-service`, `alerts-service`, `recordings-service`.

Kubernetes Service resources: `topology-service`, `alerts-service`, `recordings-service`.

Created or verified service accounts:

- `topology-service`
- `alerts-service`
- `recordings-service`

Created internal Deployments and Services:

- `deployment/topology-service`
- `service/topology-service`
- `deployment/alerts-service`
- `service/alerts-service`
- `deployment/recordings-service`
- `service/recordings-service`

All Services are `ClusterIP`. No Ingress, LoadBalancer, NodePort, DNS, TLS, Helm, Terraform, IAM, Secret, or Secret Manager mutation occurred.

No Kubernetes probe was added or changed.

## Secret Key Mapping Correction

Existing QA secret key names differed from the initially assumed file names. No Secret alias was created. No Secret was updated. No Secret Manager action occurred. Only key names were inspected, and no decoded secret value was printed.

The runtime token key `INTERNAL_SERVICE_TOKEN` was mounted as `/run/secrets/veyviz/internal-service-token`.

The Mongo URI key `MONGO_URI` was mounted as `/run/secrets/veyviz/reports-mongo-uri`.

`MONGO_INITDB_ROOT_PASSWORD` and `MONGO_INITDB_ROOT_USERNAME` were not mounted into the health-smoke services.

## Topology Redis Remediation

Topology initially failed because the Redis dependency was missing. The failed initial topology Deployment and Service were deleted according to the approved cleanup scope.

Alerts and recordings were kept running.

A QA-only `topology-health-redis` Deployment and ClusterIP Service were created for topology health smoke only. The topology Redis is not production Redis. The topology Redis stores no tenant data. No Redis secret was created or used.

`REDIS_URL` was set only on `topology-service`. The `REDIS_URL` value is not recorded in the artifact or report.

Topology final rollout passed after Redis remediation.

## Live Health Evidence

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

All three health responses returned tenantSafety false fields and externalContractSafety false fields. No tenant data was queried.

## Service Exposure And Probe Status

- Kubernetes probe changed: false
- Ingress created: false
- LoadBalancer service created: false
- NodePort service created: false
- Service exposure changed: false

All relevant QA services remained ClusterIP-only.

## Tenant Safety

Tenant semantics were not changed. The health checks remained metadata-only and did not query tenant records, topology documents, alert records, recording records, watchlist data, signed URLs, object keys, or tenant payloads.

## External Contract Safety

External contracts were not changed. No external AI-to-internal-TCP service contract was added. No service-client contract, mTLS material, Redis credential contract, NATS, or service mesh behavior was added or changed.

## What Was Not Changed

- No source, app, library, deploy manifest, VM config, or pnpm lockfile change
- No Kubernetes probe change
- No Ingress, LoadBalancer, NodePort, DNS, Helm, or Terraform change
- No production mutation or production config change
- No IAM, Secret, or Secret Manager change
- No DB migration, seed, delete, or backfill
- No api-gateway or reports rollout
- No tenant semantic change
- No external contract change

## Rollback Note

Rollback was performed only for the initial failed topology Deployment and Service before remediation. Final topology is now running after the QA-only Redis remediation.

If this phase must be reverted, delete only `deployment/topology-service`, `service/topology-service`, `deployment/topology-health-redis`, `service/topology-health-redis`, `deployment/alerts-service`, `service/alerts-service`, `deployment/recordings-service`, and `service/recordings-service` in `veyviz-qa` after receiving the next audit approval.

## Audit Criteria

The checker must fail if the artifact or report is missing, if the phase or QA target differs, if rolled-out or built services include anything beyond topology, alerts, and recordings, if images are not digest-pinned, if rollout readiness is false, if service types are not ClusterIP, if probe/public/prod/source/tenant/external/NATS flags drift, if the secret key mapping correction evidence is missing, if topology Redis remediation evidence is missing, if `REDIS_URL` value is recorded, if health live or ready is not pass, if health deep is not pass or warn, if secret-looking fragments appear, or if protected production paths contain the reports DB opt-in markers.
