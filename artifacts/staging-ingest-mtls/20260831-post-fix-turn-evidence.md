# Staging TURN TCP ownership repair — post-fix evidence

Date: 2026-08-31  
Target: `veyviz-staging`  
Implementation commit: `6b1ef9d6` (release branch), propagated as `e6c34800`  
Deployment run: `s26-blockers-aa158801` Runtime resume  
Helm release: `veyviz-staging`, revision 29, `deployed`

## Scope and deployment path

- The complete deployment configuration suite passed before commit: 1,147 tests, 1,135 passed,
  0 failed, 12 repository-declared TODOs.
- Both generated runtime bundles matched their Kustomize sources exactly. The committed SHA-256
  digests are `e4fb8b5011056d7d3aa35f5d41a79a3c0638e1859cabb403d8ec5d0ae3a50dbd`
  (default) and `a89cb0dc7bc34d2e15390afbe8cab254d3e4367c8505cac2fa1f9dfe87557c5e`
  (cost cell).
- Deployment used only `tools/deploy/invoke-veyviz-staging-deploy.ps1 -Phase Runtime` with
  `-AllowInfrastructureOnlyResume`. Existing signed image digests were reused.
- No first-party image was built or pushed. There is no product Cloud Build ID for this repair.
- No Terraform plan or apply ran. Runtime read Terraform state only to regenerate the safe Helm
  overlay.
- The first Runtime attempt stopped before Helm because ambient human ADC could not list the state
  bucket. The retry used the already-held staging deployment identity. No credential filename or
  value was emitted.
- The canonical Runtime phase advanced the unchanged Tailscale Helm release to revision 25 and the
  product release to revision 29. Pod template hashes did not change. Exact restarted services:
  **none**. Tailscale pods, HAProxy pods, and all application pods retained their prior ages and zero
  restart counts. The expected Helm hook Jobs ran and completed.
- Both mandatory 330-second namespace stability samples passed with zero violations.

## Permanent repair

The rendered chart now has exactly one TURN TCP owner. When a future deployed Helm manifest still
uses the standalone `turn-tcp` Service but the desired render uses `machine-ingress-public`, the
canonical Runtime phase publishes an intermediate Helm revision with neither owner, verifies that
gap, waits for the old ownership to disappear, and then publishes the final owner. This avoids the
GKE Dataplane V2/Cilium collision caused by Helm creating the new owner before deleting the old one.

Every final Runtime render also annotates `machine-ingress-public` with the run ID. That causes a
fresh Service reconciliation and repairs cells that already passed through the one-step migration.
The deployment script detects and refuses dual or partial 3478/5349 ownership. No direct cluster
mutation is part of the implementation.

## Live Service and dataplane proof

`machine-ingress-public` after revision 29:

- annotation `connectivity.veyviz.com/turn-tcp-forwarding-owner=machine-ingress-tcp-gateway`;
- annotation `connectivity.veyviz.com/turn-tcp-reconcile-nonce=s26-blockers-aa158801`;
- TCP ports 8555, 8883, 3478, and 5349 on `34.47.148.169`;
- NodePorts 31798 (TURN TCP) and 31818 (TURNS TCP);
- standalone Service `turn-tcp`: absent.

Both GKE nodes now contain active Cilium entries that were missing before the repair:

```text
0.0.0.0:31798/TCP           NodePort     -> HAProxy:3478 (active)
0.0.0.0:31818/TCP           NodePort     -> HAProxy:5349 (active)
34.47.148.169:3478/TCP      LoadBalancer -> HAProxy:3478 (active)
34.47.148.169:5349/TCP      LoadBalancer -> HAProxy:5349 (active)
```

## External TURN allocation proof

The committed node-stdlib probe at
`artifacts/media/turn-baseline-20260814/raw/turn-external-probe.mjs` ran three times from the
operator workstation, outside the cluster. A five-minute credential was derived from the mounted
secret and piped directly into the probe; neither the static secret nor the derived password was
printed.

Every transport completed STUN Binding, received the expected unauthenticated 401 challenge,
authenticated, and received a 600-second relay allocation inside `34.47.148.169:49152-50175`.

| Run | Transport | Relay | RTT | TLS |
| --- | --- | --- | ---: | --- |
| 1 | UDP 3478 | `34.47.148.169:49992` | 86 ms | — |
| 1 | TCP 3478 | `34.47.148.169:49155` | 85 ms | — |
| 1 | TLS 5349 | `34.47.148.169:49637` | 75 ms | TLS 1.3 |
| 2 | UDP 3478 | `34.47.148.169:49821` | 102 ms | — |
| 2 | TCP 3478 | `34.47.148.169:49909` | 85 ms | — |
| 2 | TLS 5349 | `34.47.148.169:49668` | 113 ms | TLS 1.3 |
| 3 | UDP 3478 | `34.47.148.169:49659` | 92 ms | — |
| 3 | TCP 3478 | `34.47.148.169:49293` | 85 ms | — |
| 3 | TLS 5349 | `34.47.148.169:49959` | 79 ms | TLS 1.3 |

Result: **9/9 allocations passed**. TLS remained end-to-end coturn TLS; HAProxy did not terminate
port 5349.

## Media-through-relay proof

An RFC 5766 proof opened the public TCP 3478 control connection, authenticated, allocated relay
`34.47.148.169:49181`, created permission for a public STUN responder, sent a STUN request through
the relay, and received the peer response as a TURN Data indication.

```text
turn_tcp_connect=PASS
turn_tcp_allocate=PASS
turn_public_peer_permission=PASS
turn_tcp_media_round_trip=PASS bytes=32
```

This proves the extra HAProxy hop carries relayed traffic; a successful TCP handshake alone was not
used as acceptance.

## Runtime and browser checks

`node tools/quality/runtime-slo-security-check.mjs` passed:

- gateway health: 200;
- deep health: 200;
- login: 200;
- direct browser call to the protected API: 403;
- query-string token rejection: 400.

The first auth-entry run passed 8/9 assertions but Playwright exceeded its timeout while tearing down
one browser context. The runbook-directed single retry passed **9/9** in 26 seconds.

The protected-route admin/viewer matrix was not run: all four required operator E2E credential
variables were unset, and the operator secure configuration contains no corresponding role keys.
No test user or credential was invented.

## Separate mTLS closure gap

Revision 29 did not change the strict-mTLS ingest edge. Existing evidence in deployment proof run
`s33-ingest-proof-653299d6` proves server TLS and exact no-client rejection at the public edge. A
positive request using the already-registered AI service-client certificate remains unproven because
the operator environment still has no certificate/key paths. No replacement service client was
created. Therefore this document closes the TURN TCP dataplane defect, but does not claim the full
HTTPS/mTLS security closure.

## Narrow redeploy and rollback

Narrow redeploy uses the same canonical staging wrapper, Runtime phase, existing signed-image run,
operator private config, and staging deployment identity. It performs no Builds phase.

Do not roll back directly to the pre-consolidation standalone TURN Service while the current ingest
edge consumes the fourth forwarding-rule slot. Follow the reviewed declarative rollback order in
`docs/platform/multi-tenant-provisioning/delivery/07-product-media-flow-and-public-doors.md`: first
free the edge rule through a saved Terraform plan/apply, then restore the standalone listener through
the canonical Helm Runtime path.
