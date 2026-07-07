# Phase 12E Legal Live Health Rollout

## Objective

Phase 12E deploys `legal-service` to `veyviz-qa` as a private live health proof only.

Target service: `legal-service`.

Live mutation performed: `true`.

Mutation scope: `veyviz-qa only`.

Runtime owner before: `topology-service`.

Runtime owner after: `topology-service`.

Service type: `ClusterIP`.

Public ingress created: `false`.

Topology traffic switched: `false`.

API Gateway route switched: `false`.

DB migration performed: `false`.

Policy audit behavior changed: `false`.

Customer data accessed: `false`.

## Runtime Rollout

The rollout builds and pushes a `legal-service` image to the QA Artifact Registry repository, then creates only:

- `deployment/legal-service`
- `service/legal-service`

The service listens privately inside namespace `veyviz-qa` on HTTP port `3000`. No Gateway, Ingress, public Service type, API Gateway route, topology command handler, database migration, or policy-audit behavior is changed.

## Health Proof

The live proof validates the private service endpoints from inside the cluster:

- `/health/live`
- `/health/ready`
- `/health/deep`

Each endpoint must return HTTP `200`, `serviceId: legal`, and the expected `kind`. The ready and deep payloads can preserve metadata-only warnings because Phase 12E is not a traffic switch or production-readiness claim.

## Rollback

Rollback is intentionally narrow:

- `kubectl --context gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1 -n veyviz-qa delete deployment/legal-service`
- `kubectl --context gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1 -n veyviz-qa delete service/legal-service`

No DNS, Secret Manager, database, public ingress, API Gateway, or topology rollback is required because those surfaces are not changed.

## Validation

Phase 12E is validated by `tools/architecture/check-phase-12e-legal-live-health-rollout.mjs` and its focused test. The checker enforces the artifact/report contract, live QA scope, private ClusterIP service, legal image evidence, live/ready/deep health proof, rollback commands, forbidden secret-looking fragments, forbidden topology/API/DB/public-ingress/customer-data/policy-audit drift, and owned-path constraints.

## Residual Risks

- The live QA legal-service deployment is a private health/runtime proof only.
- Topology-service remains the active legal command and legal model runtime owner.
- API Gateway continues to use the existing legal topology path.
- Future extraction still needs approved traffic routing, compatibility, migration, and rollback plans.
