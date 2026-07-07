# QA GKE Cluster Creation Final Gate

## Phase

Phase 3K-S-PLAN is a final plan-only gate before any QA GKE cluster creation.

## Context

- Project id: `veyviz-qa`
- Project number: `283484529137`
- Active account: `quadbridgeltd@gmail.com`
- Active project: `veyviz-qa`
- Plan-only status: true

No GKE cluster was created.

No cluster credentials were fetched.

No Kubernetes resource was created.

Cluster creation is not approved by this phase.

## Future Cluster Command

NOT EXECUTED: `gcloud container clusters create-auto veyviz-qa-gke-asia-south1 --region=asia-south1 --project=veyviz-qa --release-channel=regular --network=veyviz-qa-vpc --subnetwork=veyviz-qa-gke-subnet --service-account=veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com --cluster-secondary-range-name=veyviz-qa-gke-pods --services-secondary-range-name=veyviz-qa-gke-services`

Command syntax review remains required before Phase 3K-T because `gcloud container clusters create-auto --help` shows the secondary range flags exist but also warns that the cluster secondary range flag cannot be used with the subnetwork option. Do not change the command without explicit approval.

Phase 3K-T-PLAN resolves this command syntax issue as a separate plan-only gate. Actual cluster creation remains separate and unapproved by Phase 3K-S or Phase 3K-T.

## Readiness Gate

| Gate                           | Status           | Evidence                                                                 |
| ------------------------------ | ---------------- | ------------------------------------------------------------------------ |
| Artifact Registry              | ready            | `projects/veyviz-qa/locations/asia-south1/repositories/veyviz-qa` exists |
| node service account           | ready            | `veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com` exists            |
| node IAM                       | ready            | Project node role and repository image-pull role exist                   |
| VPC                            | ready            | `veyviz-qa-vpc` exists as a custom-mode VPC                              |
| subnet                         | ready            | `veyviz-qa-gke-subnet` exists in `asia-south1`                           |
| pod secondary range            | ready            | `veyviz-qa-gke-pods` exists with `10.52.0.0/16`                          |
| service secondary range        | ready            | `veyviz-qa-gke-services` exists with `10.53.0.0/20`                      |
| reports DB secret values       | blocked/deferred | Secret metadata exists, but operator-supplied versions are not created   |
| reports and api-gateway images | blocked/deferred | Image build/push remains a later approved phase                          |
| namespace/KSA/WI               | blocked/deferred | Kubernetes identity mutation is deferred until a safe QA context exists  |

## Remaining Blockers Before Runtime Validation

- operator adds reports DB secret versions
- reports and api-gateway images are built and pushed
- GKE cluster is created in a later approved phase
- cluster credentials are fetched only after context safety gate
- namespace/KSA/WI bindings are applied after cluster creation
- reports DB opt-in overlay is applied only during approved validation window
- manual validation evidence is captured

## Cost Notes

Creating the GKE Autopilot cluster in a later phase can incur ongoing cost.

No workload should be deployed until image, secret, namespace/KSA/WI, and reports DB validation prerequisites are ready.

Delete/teardown decision must be explicit if QA cluster is no longer needed.

## Abort Conditions

- wrong active gcloud account
- wrong active project
- GKE node service account missing
- GKE node IAM missing
- network or subnet missing
- secondary range missing
- default Compute Engine service account selected
- unexpected broad admin grant
- unexpected Secret Manager grant on node service account
- unexpected Artifact Registry Writer grant on node service account
- kubectl context used before QA context exists
- unapproved deployment attempt
- cluster creation command syntax conflicts with gcloud help output

## Non-Executed Mutation Examples

NOT EXECUTED: `gcloud container clusters get-credentials veyviz-qa-gke-asia-south1 --region=asia-south1 --project=veyviz-qa`

NOT EXECUTED: `kubectl apply`

NOT EXECUTED: `helm upgrade`

NOT EXECUTED: `terraform apply`

## Tenant And External Contract Boundary

DB isolation does not replace tenant authorization.

Tenant authorization remains unchanged.

No external contract changed.

No external AI/service-client/mTLS/Redis contract change.

Reports DB opt-in expansion remains blocked beyond reports. This phase does not approve any additional service DB split, secret access, cluster creation, workload deployment, runtime cutover, public route change, Redis stream change, mTLS route change, tenant semantic change, NATS adoption, or service mesh adoption.
