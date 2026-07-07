# QA Runtime Smoke Deployment Result

## Phase

Phase 3K-V-STD deployed internal-only QA runtime smoke workloads into the existing Standard GKE cluster.

## Target

| Field           | Value                                                 |
| --------------- | ----------------------------------------------------- |
| Project         | `veyviz-qa`                                           |
| Active account  | `quadbridgeltd@gmail.com`                             |
| Cluster         | `veyviz-qa-gke-asia-south1`                           |
| Namespace       | `veyviz-qa`                                           |
| kubectl context | `gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1` |
| Runtime mode    | `internal-clusterip-smoke`                            |

## Resources Created Or Verified

The following runtime resources exist in namespace `veyviz-qa`:

- Secret `qa-runtime-internal-token`
- Secret `qa-reports-mongo-auth`
- StatefulSet `qa-reports-mongo`
- Deployment `reports-service`
- Deployment `api-gateway`
- Service `qa-reports-mongo`
- Service `reports-service`
- Service `api-gateway`

The temporary QA MongoDB is QA-only and is used only for runtime smoke validation.

Reports DB opt-in is enabled for the reports service only.

## Images

Reports image:

```text
asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/reports@sha256:c0f63b764d776a4514c9a87ccf75b73afcdaf3965d0bba8f931f8c6f2962287d
```

API Gateway image:

```text
asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/api-gateway@sha256:88575c4f22f56ef93138b1dffaba2de856a65a6dce523b84785c6146b06aa75d
```

No image uses `latest`.

## RED First Evidence

API Gateway initially failed to roll out because `WS_TICKET_SECRET` is required at module import time. The remediation was to rotate the QA runtime secret and add `WS_TICKET_SECRET` as a secret-backed environment variable on the QA API Gateway Deployment.

After remediation:

- Mongo rollout ready: true
- Reports rollout ready: true
- API Gateway rollout ready: true
- API Gateway health status: 200

## Service Exposure

All Services are ClusterIP:

| Service            | Type      |
| ------------------ | --------- |
| `qa-reports-mongo` | ClusterIP |
| `reports-service`  | ClusterIP |
| `api-gateway`      | ClusterIP |

No Ingress was created.

No LoadBalancer Service was created.

No NodePort Service was created.

## Smoke Status

API Gateway `/api/health` returned HTTP 200 through local port-forward.

Protected reports API smoke was skipped because valid QA auth token material is not available in this phase.

## Boundaries

No production config changed.

No service source changed.

No external contract changed.

Tenant authorization remains unchanged.

No NATS or service mesh was added.

## Remaining Validation Blockers

- Provide valid QA user or service auth for protected reports API smoke.
- Run tenant negative tests.
- Capture reports DB opt-in validation evidence.
- Decide public ingress or internal-only validation path.

## Rollback Note

No rollback was run. If an operator requests rollback later, use a separate approved teardown phase for the QA namespace resources.
