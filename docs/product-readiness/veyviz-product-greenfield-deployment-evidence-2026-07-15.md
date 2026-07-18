# Veyviz Product Greenfield Deployment Evidence

Date: 2026-07-15

## Target And Decision

- Target: project, namespace, and production cell `veyviz-product` on
  `veyviz-product-gke-asia-south1`.
- Decision: `GREENFIELD_PUBLIC_RUNTIME_READY`.
- Both public hostnames resolve through public DNS to the new load balancers,
  both managed certificates are `ACTIVE/AUTHORIZED`, and the new App edge
  passes browser, HTTPS, health, and TLS verification.
- A local ISP recursive resolver may temporarily return the previous App IP
  until its cached four-hour TTL expires. This is a client-side cache lag, not
  a load-balancer, certificate, or authoritative DNS failure.

## Immutable Release

- Cloud Build: `b30979bd-012c-44cc-b7ae-38f2668b3254`.
- Image signing: `e43cd5b8-e975-4cc4-a071-5ba7b1b7d10b`.
- Runtime Config controller digest:
  `sha256:c0b816978b824e147a7eb59ba6ef16dec80b8f6a55e02f39f00e11982eaee0ad`.
- Final Web Cloud Build: `e8469106-8c2a-49cb-8f0f-831ead8d0c5c` from source
  revision `89ad053f435cbf4ec1e57c10a1786c3fe19abdfb`.
- Final Web digest:
  `sha256:f7c1f54ae24c455027cdb5d03e5ea18eb02a32af45434cf171b47521b1ff83ce`.
- Final Web signing, SBOM, provenance, and verification build:
  `b4f2d816-3332-4533-94e9-78097bb97544`.
- Helm revision 25 is deployed.
- The approved rollback rehearsal cleared an interrupted revision by rolling
  back to revision 20, then the corrected digest-pinned release converged
  forward. No Kubernetes object was patched directly.

## Runtime Proof

| Gate                                  | Result                                                                    |
| ------------------------------------- | ------------------------------------------------------------------------- |
| Expected workload readiness           | 32/32 ready                                                               |
| Runtime Config                        | 2/2 Ready                                                                 |
| Mongo authority                       | 13/13 passed                                                              |
| Load-balancer backend health          | 9/9 passed                                                                |
| Runtime SLO/security                  | 4/4 passed                                                                |
| Browser tenant discovery              | Email and Continue controls visible                                       |
| Browser KGF Keycloak entry            | Username/password form visible                                            |
| Public PWA assets                     | 3/3 returned HTTP 200                                                     |
| Helm rollback and forward convergence | Passed                                                                    |
| Terraform edge apply                  | 36 add, 0 change, 0 destroy                                               |
| Final Terraform plan                  | No changes                                                                |
| Final plan digest                     | `sha256:ed3c952f1f78d382ec91aaee8dd51c774194ea970d0347b00306c53acf0ffbe6` |

The runtime gate checked `GET /api/healthz`, the public login page, browser-only
API protection, and query-token rejection. Browser proof used normal TLS
verification and did not ignore certificate errors.

## Certificate Authorization

- `app.veyviz.com` -> `136.110.129.233`.
- `ingest.veyviz.com` -> `34.149.52.41`.
- Public Google and Cloudflare resolution returns the new addresses.
- Neither hostname publishes an AAAA record.
- Neither hostname has a restrictive CAA record.
- The App HTTPS forwarding rule listens on TCP 443.
- `veyviz-product-browser-admin`: `ACTIVE/AUTHORIZED`.
- `veyviz-product-ingest`: `ACTIVE/AUTHORIZED`.
- New App edge: root redirects into localized login, `/api/healthz` returns
  HTTP 200, and TLS verification returns code 0.

This deployment uses Google Certificate Manager. The correct diagnostic is
`gcloud certificate-manager certificates describe`, not the classic
`gcloud compute ssl-certificates describe` command.

## Safe Certificate Rotation

The first cleanup attempt exposed a Terraform ordering defect: removing a
Certificate Map reference and deleting the referenced certificate in one apply
can ask Google to delete the certificate before the map update has propagated.
Google rejected that deletion with `RESOURCE_STILL_IN_USE`; the active serving
certificate remained attached and no outage occurred.

Terraform now separates managed certificate generations from attached serving
generations. Retirement is reproducibly performed in two reviewed stages:

1. Detach the temporary generation from the Certificate Map.
2. Delete it only after the map is active without that generation.

Detach plan digest:
`sha256:f7bee5d8e85544abca51147e622c36f969f7bbe0c20fe87c6cc7a02b49b99223`.

Delete plan digest:
`sha256:b58b6d9105f43dada8b37141c88facb7557c8bee32eaada202c31d4981a79d64`.

The temporary `veyviz-product-browser-admin-g2` certificate is deleted, the
active certificate remains attached, HTTPS stayed healthy throughout, and the
final Terraform plan reports no changes.

## Recurrence Closure

- Clean Mongo absent-namespace startup is live-closed: clean collections no
  longer fail index discovery, 32/32 workloads converged, and Mongo authority
  passed 13/13.
- Optional processor handling is live-closed: exact RBAC permits Kubernetes to
  evaluate existence, only an explicitly optional 404 becomes an applied
  no-op, and Runtime Config is 2/2 Ready.
- The stale one-node-pool validator is live-closed: validation recognizes the
  approved `app-e2` plus `rollout-e2` profile.
- Reports singleton HPA drift is live-closed: Helm revision 25 enforces one
  Reports replica until distributed scheduler ownership exists.
- Managed certificate DNS authorization and safe retirement are live-closed:
  both certificates are active, the temporary generation was detached before
  deletion, and final Terraform state has no drift.

## Reproduction Rule

- Cloud resources and certificate lifecycle: Terraform.
- First-party and mirrored images: Cloud Build with immutable digests.
- Runtime installation and rollback: Helm with digest-pinned images.
- No `kubectl apply/edit/patch/delete`, local image push, manual Secret Manager
  mutation, or manual load-balancer mutation was used.

Machine-readable evidence:
`artifacts/deploy/veyviz-product-greenfield/20260715-veyviz-product-greenfield-final-evidence.json`.
