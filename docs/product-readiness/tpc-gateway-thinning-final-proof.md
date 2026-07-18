# TPC API Gateway Thinning Final Proof

Status: `SOURCE_PASS_DEPLOY_PENDING`

The earlier blocker report was stale. It treated the presence of adapter files as proof that the gateway still owned their domains. The replacement guard inspects forbidden state, policy, dependency, and orchestration patterns.

## Ownership Result

| Responsibility                                                         | Domain owner                                      | Gateway responsibility                                        |
| ---------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------- |
| Live HD/SD leases                                                      | Signaling live-control                            | Auth context, request validation, route and error translation |
| Media readiness and codec classification                               | Signaling                                         | Merge owner response into the stable public camera shape      |
| Device certificates, mapping, publish grants, teardown                 | Device Identity, with Signaling publisher control | Forward authenticated tenant/device request                   |
| Service-client bootstrap bundle and webhook readiness                  | Device Identity                                   | Forward authenticated request and redact/translate errors     |
| Integration subscription event and signing-secret policy               | Topology                                          | Route stable public endpoints                                 |
| Redis publisher ACL lifecycle                                          | Topology and Redis Publisher Bridge               | Forward admin commands                                        |
| Report recipient policy                                                | Reports                                           | Validate request shape and route                              |
| Forensics hydration, camera authorization, callback, audit, projection | Forensics                                         | Sign principal/tenant context, route, translate owner errors  |

Forensics dependencies use a fixed-command facade. The owner receives a purpose-bound JWT, not the platform internal token. The facade can call only the exact Topology, Watchlist, Recordings, audit, and realtime transport commands required by Forensics. NetworkPolicy limits caller and egress.

## Commits

- `fbb41f53`: Redis publisher ACL lifecycle closure.
- `a9b75758`: Signaling owns live readiness.
- `86814589`: Forensics owner facade extraction.
- `82596b35`: Device Identity lifecycle extraction.
- `71190860`: semantic ownership guard and Forensics feature ownership.
- `76d358a9`: Forensics owner runtime wiring.
- `2be6f46c`: service-client lifecycle and policy ownership.
- `a9357e28`: publisher ticket and teardown ownership.
- `80e95816`: scoped Forensics dependency auth boundary.
- `e350ea1a`: tenant-scoped Forensics realtime delivery.
- `c14105a6`: strengthened non-regression guard.

## Focused Validation

- API Gateway focused suites: 6 suites, 56 tests passed.
- Device Identity: 37 tests passed.
- Signaling: 29 tests passed.
- Topology focused suites: 3 suites, 26 tests passed.
- Redis Publisher Bridge: 5 suites, 23 tests passed.
- Forensics owner/security focused suites: 34 tests passed.
- Gateway semantic thinness guard: 6 tests passed; all 10 known blockers resolved.
- Helm/deployment contract checks passed after the owner/facade changes.
- Contracts, API Gateway, Forensics, Device Identity, Signaling, Topology, and Redis Publisher Bridge builds passed.
- `git diff --check` passed.

## Remaining Gate

Source is complete for this lane. Runtime completion still requires Cloud Build images, the reviewed Terraform IAM change, digest-pinned Helm rollout, convergence, and API/UI smoke. This document must not be changed to `DEPLOYED_PASS` until those proofs exist.
