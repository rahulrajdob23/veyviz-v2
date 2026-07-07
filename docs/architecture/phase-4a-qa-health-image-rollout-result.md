# Phase 4A-E-A QA Health Image Rollout Result

## Objective

Phase 4A-E-A built, pushed, and rolled out the health-enabled QA images for the currently deployed QA runtime services only: api-gateway and reports.

Objective ID: qa-health-enabled-image-rollout-and-live-endpoint-evidence

This phase proves live health endpoints before any Kubernetes probe change. Topology, alerts, and recordings were not deployed in this phase.

## Live Mutation Scope

- Project: veyviz-qa
- Cluster: veyviz-qa-gke-asia-south1
- Namespace: veyviz-qa
- Account: quadbridgeltd@gmail.com
- Scope: qa-api-gateway-and-reports-image-rollout-only

Exactly two images were built and pushed:

- api-gateway: `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/api-gateway:qa-health-4bfee4e74b98`
- reports: `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/reports:qa-health-4bfee4e74b98`

Exactly two deployments were patched to digest-pinned images:

- deployment/api-gateway
- deployment/reports-service

Pinned digest references:

- api-gateway: `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/api-gateway@sha256:ceb87e3e762288db8047f316fdb4b7b1fa0842485125618bc7f74d5ebeebe0c8`
- reports: `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/reports@sha256:cd6441250c97ff9f264c80295ee3022fca85310360166b68ba9c6593654d6166`

No `latest` tag was used.

## Rollout Status

- api-gateway rollout: ready
- reports-service rollout: ready

Reports-service required one QA-only env alias remediation after the initial rollout. The approved remediation patched only deployment/reports-service with reports metadata aliases:

- `REPORTS_MONGO_URI_FILE`
- `REPORTS_MONGO_DB`
- `REPORTS_MONGO_USER`
- `REPORTS_MONGO_PASSWORD_FILE`

No secret values were printed. No service source changed. API Gateway was not patched for the remediation.

## Live Health Evidence

API Gateway HTTP health:

- `/api/health`: 200
- `/health/live`: 200
- `/health/ready`: 200
- `/health/deep`: 200

Reports TCP health:

- `health.live`: pass
- `health.ready`: pass
- `health.deep`: pass
- `reports.database-config`: reports-db-opt-in-config-present

Reports health returned tenantSafety false fields and externalContractSafety false fields. No tenant data was queried.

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

External contracts were not changed. No service-client contract, mTLS material, Redis contract, NATS, or service mesh behavior was added or changed.

## What Was Not Changed

- No Kubernetes probe change
- No Ingress, LoadBalancer, NodePort, DNS, Helm, or Terraform change
- No production mutation or production config change
- No IAM or Secret Manager change
- No DB migration, seed, delete, or backfill
- No topology, alerts, or recordings deployment
- No service source, app source, library source, deploy manifest, pnpm lockfile, or VM config change

## Rollback Note

No rollback was performed before remediation. Rollback remains limited to reports-service only if the alias patch or reports health validation regresses. API Gateway rollback was not needed because API Gateway health stayed green.

## Audit Criteria

The required checker must fail if the artifact or report is missing, if the phase or QA target differs, if rolled-out or built services include anything beyond api-gateway and reports, if images are not digest-pinned, if rollout readiness is false, if probe/public/prod/source/tenant/external/NATS flags drift, if API Gateway statuses are not 200, if reports live/ready are not pass, if reports deep is not pass or warn, if topology/alerts/recordings are marked as rolled out, if remediation evidence is missing, if secret-looking fragments appear, or if protected production paths contain the reports DB opt-in markers.
