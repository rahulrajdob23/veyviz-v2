# QA Standard GKE Cost-Control Decision Pack

## Phase

Phase 3K-COST-STD records a QA Standard GKE cost-control and teardown decision pack.

This is a runbook-only phase. No live changes were made, no deleting or scaling was performed, and no runtime was removed.

## Scope

| Field        | Value                       |
| ------------ | --------------------------- |
| Environment  | QA                          |
| Project      | `veyviz-qa`                 |
| Cluster      | `veyviz-qa-gke-asia-south1` |
| Cluster mode | Standard GKE, not Autopilot |
| Region       | `asia-south1`               |
| Namespace    | `veyviz-qa`                 |
| Phase        | `3K-COST-STD`               |

The pack is limited to Standard GKE QA cost risk, teardown choices, and approval requirements. It does not authorize or execute infrastructure mutation.

## Cost Risk

The QA Standard GKE cluster can continue to incur cost while it exists. The main risk is ongoing GKE control-plane and Compute Engine node cost during idle periods.

Keeping the environment running is acceptable when QA validation is active or a near-term proof needs the existing cluster state. If the cluster is idle, the operator should choose a teardown or scale-down path explicitly rather than leaving cost to drift.

## Teardown Options

| Option                         | Cost effect               | Approval                    |
| ------------------------------ | ------------------------- | --------------------------- |
| Keep running                   | No reduction              | No teardown approval needed |
| Scale QA node pool             | Reduces compute cost      | Operator approval required  |
| Delete QA runtime objects      | Reduces runtime footprint | Operator approval required  |
| Delete QA Standard GKE cluster | Maximum GKE reduction     | Operator approval required  |

Any future command must target the QA project and QA namespace only. The operator should confirm project, cluster, namespace, and context before approving execution.

## Boundaries

Teardown must not delete production resources.

Teardown must not delete external service-client credentials.

Teardown must not delete Artifact Registry images unless separately approved.

Teardown must not delete Secret Manager metadata unless separately approved.

Production workloads, production clusters, production namespaces, production databases, production identity providers, and production traffic routing are outside this pack.

External service-client credentials, mTLS identity material, bootstrap identity state, Artifact Registry images, and Secret Manager metadata remain preservation boundaries unless a separate approved task changes that scope.

tenant authorization and tenant semantics are unchanged. QA teardown must not weaken tenant isolation, cross-tenant access checks, or production tenant behavior.

## Approval Requirements

- Operator approval is required before deleting the QA Standard GKE cluster.
- Operator approval is required before scaling any QA node pool.
- Operator approval is required before deleting QA runtime objects.
- Separate approval is required before deleting Artifact Registry images.
- Separate approval is required before deleting Secret Manager metadata.
- Separate approval is required before rotating, revoking, or deleting external service-client credentials.

## Audit Fields

The companion artifact records:

- `clusterDeleted=false`
- `nodePoolScaled=false`
- `runtimeDeleted=false`
- `secretDeleted=false`
- `artifactDeleted=false`
- `costRunbookOnly=true`

These fields are intentionally false because this phase only documents decisions and approval gates.

## Recommended Decision Flow

1. Confirm whether QA validation still needs the Standard GKE cluster.
2. If QA is still active, keep the cluster running and set an explicit review date.
3. If QA is idle but must be resumed soon, request approval to scale the QA node pool only.
4. If QA is idle and runtime state is disposable, request approval to delete QA runtime objects while preserving credentials, images, and metadata.
5. If QA is no longer needed, request approval to delete only the QA Standard GKE cluster.

## Risks

- Keeping the cluster running leaves ongoing cost in place.
- Scaling down can delay later validation while capacity returns.
- Deleting runtime objects can require redeployment before QA resumes.
- Deleting the QA cluster can require bootstrap work before future validation.
- Deleting images or Secret Manager metadata without separate approval can reduce recovery options.

## Rollback Or Redeploy Note

This phase made no live change, so there is nothing to roll back. A later approved teardown should include its own rollback or redeploy steps, including how to recreate the QA Standard GKE cluster and restore QA runtime objects from approved manifests.
