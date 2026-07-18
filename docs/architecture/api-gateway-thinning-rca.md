# API Gateway Thinning RCA

## Incident

Product-readiness reporting gave two incompatible statements: "mostly fixed" and "still owns live, device, service-client, report, Redis, and Forensics behavior." The source had improved, but the proof artifact was stale and its scanner treated adapter filenames as ownership evidence.

## Root Causes

1. Architecture status was copied from an old blocker artifact after later extraction commits.
2. The old scanner checked file presence and a small keyword set, not state and decision ownership.
3. Early extraction moved some RPC calls but left endpoint projection, feature policy, publish-ticket creation, teardown, and Forensics hydration in the gateway.
4. First Forensics hardening attempt tried to remove broad credentials by moving hydration back to the gateway. Review caught and rejected that regression.

## Corrective Actions

- Signaling owns live leases, readiness, codec classification, publisher tickets, and publisher teardown.
- Device Identity owns device and service-client lifecycle orchestration.
- Topology owns integration subscription and Redis publisher access policy.
- Reports owns recipient policy.
- Forensics owns hydration, authorization, callback identity, audit, projection, and realtime event intent.
- A narrow, purpose-JWT-protected dependency facade isolates the legacy shared internal token from the Forensics owner.
- The gateway thinness scanner now detects semantic ownership regressions, including domain clients, policy env parsing, endpoint-bundle construction, RTSP ticket policy, direct DB access, and raw critical command strings.

## Non-Repeatability Gates

- Never infer ownership from a filename alone.
- Every architecture status must include current commit, semantic scanner result, focused tests, deployment state, and runtime state separately.
- Gateway adapters may authenticate, resolve tenant, validate edge shape, route, and translate errors. They may not store domain state, resolve domain policy, call multiple domain services to build a business result, or mint domain runtime grants.
- Security fixes must not move domain logic back into the gateway.
- `SOURCE_PASS` and `DEPLOYED_PASS` are separate statuses.

## 2026-07-11 Alerts Route-Group Auth Failure

After API Gateway was split into Core and Alerts route groups, Alerts still ran
the shared OIDC guard and mandatory IAM revocation check. Its deployment declared
`IAM_INTERNAL_SERVICE_TOKEN_FILE`, but three required ownership links were
missing: IAM NetworkPolicy ingress from `api-gateway-alerts`, Secret Manager
access for the Alerts workload identity, and the IAM token in the Alerts CSI
SecretProviderClass. The guard correctly failed closed, so authenticated browser
reads returned `401 errors.revocationCheckFailed` while Core routes returned
`200` with the same token.

The canonical repair adds all three links and makes `apiGateway.rolloutNonce`
restart both Core and Alerts deployments. Focused Helm/Terraform tests now assert
that every browser-facing Gateway route group can reach IAM, can mount its
dedicated IAM token, and participates in the same controlled restart contract.

Non-repeatability rule: extracting a route group is incomplete until its auth
dependency graph is proven end to end: verifier config, IAM network path,
workload-identity secret grant, CSI file mount, and fail-closed live request.

## 2026-07-12 Live Transcoder Token Boundary Failure

The Live Transcoder used the dedicated live-video internal token, while its
three Core Gateway endpoints still used the generic API internal-token guard.
Both secrets were valid and mounted, but intentionally different. Every
ready-source poll therefore returned `403`, preventing stable Product-side
stream projection even while the Pi maintained ten local RTSP sessions.

The repair gives the transcoder endpoints a dedicated fail-closed guard backed
by `LIVE_VIDEO_INTERNAL_SERVICE_TOKEN`. Core Gateway receives that same
Secret Manager value through its own CSI mount; no token value is copied into
Helm or source. Other internal routes remain on their existing owner token.

Non-repeatability rule: an internal caller and endpoint must declare the same
owner-specific credential contract. Helm tests now prove the caller and owner
mount the dedicated token, and the guard test proves a generic API token is
rejected.

## 2026-07-12 Signaling Publish URL Ownership Failure

Gateway thinning correctly moved connector publish-ticket decisions into Signaling, but only the old Gateway deployment received `RTSP_PUBLISH_PUBLIC_BASE`. Signaling silently used its localhost default. Valid device certificates, mappings, ticket signatures, and RTSP permissions therefore produced an unusable URL pointing back to each connector's local relay. The connector received `ANNOUNCE 400`, while GKE MediaMTX never saw the publish request.

The Helm repair gives Signaling the same Helm-derived private machine-ingress base and places that value in the Signaling pod template so endpoint changes force a controlled rollout. Focused Signaling tests passed 34/34; Helm runtime tests passed 98/98; live Helm revision 341 exposes the expected machine-ingress base and all ten KGF paths became ready in MediaMTX.

Non-repeatability rule: extracting authority means moving its complete runtime dependency contract, not just code and credentials. Every owner-move test must assert endpoint, secret, network, rollout, and rollback wiring. A localhost default is forbidden for any grant returned to an external device.
