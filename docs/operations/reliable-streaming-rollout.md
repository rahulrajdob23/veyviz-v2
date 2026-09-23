# Reliable streaming rollout

Target: `veyviz-staging`. Use `tools/deploy/invoke-veyviz-staging-deploy.ps1` for
Cloud Build, Terraform review/apply, and digest-pinned Helm deployment. Record the
source commit, build IDs, image digests, Helm revision and connector archive SHA256.
Keep credentials, enrollment packages, private keys and saved Terraform plans out
of Git.

## Ordered activation

1. Deploy the Hub with `veyviz-staging-stream-health.yaml` as
   `-RuntimeValuesPath`. This runs the explicit existing-tenant IAM client
   reconciliation and keeps SD demand disabled. Confirm independent authenticated
   heartbeat and camera-state readback. A successful MQTT connection alone is not
   this proof.
2. Check and stage the versioned connector with its instance installer. Preserve
   the existing certificate, source process, native publisher and other services.
   Verify archive checksum and protected rollback archive before activating only
   the camera connector unit. Confirm `/api/device/viewer-config`, refreshed keys,
   capabilities and separate viewer/AI readiness through the Hub.
3. Deploy `veyviz-staging-cam05-on-demand.yaml` through the same canonical wrapper.
   The hook is disabled and the demand controller is scoped to `test-an` and
   `box-cam-05`. Set this camera's SD mode through the normal camera policy API/UI;
   wait for the matching connector policy acknowledgement. Verify zero idle SD
   upload, first-viewer startup, aggregate leases and ten-second final shutdown.
4. Set AI HD/direct and the explicitly scoped eligible AI client in the camera
   policy. Start the enrolled reader helper only after private connectivity and
   listener readiness pass. Prove actual frames, uninterrupted renewal and
   fail-closed expiry/revocation. Veyviz registration does not join Tailscale.
5. Verify browser routes and overlay labels against actual selected ICE pairs.
   Deliver native app artifacts separately; a Helm rollout does not update an app.
   Expand the camera allowlist only after security, performance and canary gates.

## Evidence gates

Record cold and warm starts separately: at least 100 starts for each supported
route/device/network scenario, p50/p95/p99, failures and startup stages. The target
is p95 <=4 seconds to decoded video; JPEG is only preview fallback. Include
late connector handover while cloud playback remains visible, route failure,
missing ICE statistics and demand continuity. Desktop browser observations do
not prove physical iOS/Android behavior.

Run two-hour direct-AI continuity across renewals and the specified rotation,
revocation and Hub-outage cases. Run the 24-hour canary with publisher/session
counts, bandwidth and resources. Retain sanitized diagnostics, never signed
URLs, admission tickets, private addresses or credentials in player diagnostics.

Required verification includes focused tests, `pnpm run release:docker:verify`,
staging runtime smoke, `auth-entry.spec.ts` and `prod-matrix.spec.ts`. Missing local
configuration, devices or connectivity remains an explicit unproven gate.

## Rollback

Pin the recorded compatible images and connector archive. Disable the optional
tenant reconciliation hook before using an older IAM image. Disable direct AI
or explicitly change its camera policy to Cloud before downgrading a connector
that cannot enforce AI leases. Never silently fall back to Cloud for direct AI.

Return viewers to cloud routing using the recorded compatible release through
the canonical Helm workflow. Use the instance installer's recorded unit/drop-in
backup to restore only the camera connector. Preserve the existing certificate,
TURN Local policy and looping source. Any temporary Always-on recovery is an
explicit, audited camera policy change; it is not the default or an installer
environment override.
