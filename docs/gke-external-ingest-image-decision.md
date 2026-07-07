# GKE External Ingest Image Decision

Scope: Lane 1A for Phase 3 GKE Runtime Execution and Proof.

No images were built or pushed for this decision. No registry host, project ID, credential, secret value, DNS, IAM, Secret Manager, database, bucket, VM, or `.env.vm` change was made.

## Decision

Keep `external-ingest-api` and `external-ingest-bootstrap` blocked/deferred for GKE runtime execution until a real runtime owner is implemented.

Do not create fake services or placeholder Dockerfiles for these images.

## Workload Decisions

| Workload | Current Image | Decision | Reason | Next Implementable Path |
| --- | --- | --- | --- | --- |
| `Deployment/ingest-api` | `external-ingest-api:phase-1-scaffold` | deferred | no `apps/*` or `services/*` package owns this image, and no Dockerfile exists | either implement a dedicated external-ingest API package/image, or prove an `api-gateway` machine-ingest instance can safely own the route set |
| `Deployment/ingest-bootstrap` | `external-ingest-bootstrap:phase-1-scaffold` | deferred | no `apps/*` or `services/*` package owns this image, and no Dockerfile exists | either implement a dedicated bootstrap package/image, or prove an `api-gateway` bootstrap-only instance can safely own the route set |

## Evidence Checked

- `docs/gke-image-build-push-plan.md` lists both workloads as blocked.
- `docs/k8s-image-build-inventory.md` lists both images as missing source and Dockerfile.
- `deploy/k8s/base/external-ingest/**` defines service-pack, config, service accounts, machine-ingress intent, and scaffold Deployments, but no runnable image source.
- `services/api-gateway/**` contains related endpoints for service-client bootstrap/certificate rotation and machine-ingest flows.
- The current external-ingest Deployments listen on ports `3101` and `3102`, use image names that do not map to a workspace package, and do not yet define an `api-gateway` route-group/runtime contract.

## Why Not Build From `api-gateway` Yet

The existing `api-gateway` image is the most plausible implementation candidate, but this lane does not prove it can safely replace the two external-ingest images.

Open items before that decision can become buildable:

- define exact route groups for `ingest-api`
- define exact route groups for `ingest-bootstrap`
- prove the machine-ingress path-prefix behavior for `/ingest-api` and `/ingest-bootstrap`
- align container ports and health probes with the `api-gateway` runtime
- align required runtime environment variables with the existing `api-gateway` startup contract
- decide whether the two workloads should be two differently configured gateway instances or one shared machine-ingest gateway
- prove service-client mTLS headers and authorization stay separated from browser ingress

Until those are proven, mapping these images to `services/api-gateway/Dockerfile` would create a misleading buildable status without proving runtime safety.

## Required Follow-Up Lane

Create a dedicated external-ingest runtime lane with one of these outcomes:

1. implement dedicated `services/external-ingest-api` and `services/external-ingest-bootstrap` packages and Dockerfiles; or
2. replace the scaffold image names with a reviewed `api-gateway` machine-ingest deployment profile; or
3. remove/defer the external-ingest ServicePack from the first GKE runtime scope.

The follow-up lane must keep real cloud values and credentials out of Git and must not push images until the image build lane and registry approval lane are complete.
