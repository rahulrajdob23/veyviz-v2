# Device Certificate Inactive RCA

Date: 2026-07-12

## Reported Failure

The Pukalakkatt connector could authenticate to MQTT and send heartbeats, but
publish-ticket returned `401 mTLS certificate is not active` for device `test`.

## Live Authority Finding

Hub did not discard the certificate. Device Identity contains the exact serial
reported by the connector. It is valid until July 2027, but its authority row
was manually revoked on 2026-07-10. The revocation record has reason
`manual_revocation`. Hub must reject this certificate; silently reactivating a
revoked private identity would be a security defect.

The Raspberry Pi endpoint available to Codex is a different connector. Its
certificate identifies KGF device `rpi-studio`, not Pukalakkatt device `test`.
Therefore no Pukalakkatt private key or connector installation was changed.

## Product Defect Found And Repaired

Legacy certificate migration preserves the historical expiry field
`expiresAt`. Device Identity previously evaluated only the new canonical field
`validTo`. A migrated, non-revoked certificate could therefore be incorrectly
classified as inactive.

Device Identity now:

- prefers canonical `validTo`;
- accepts migrated `expiresAt` only as an expiry compatibility fallback;
- applies the same rule to active-certificate reads and revocation/rotation;
- continues to reject revoked, expired, malformed, wrong-tenant, wrong-device,
  and wrong-SAN certificates.

The reported Pukalakkatt serial remains rejected because it is revoked, which
is correct and independent of the expiry-field repair.

## Connector Enrollment Defect Found And Repaired

The Windows connector was then installed with a newly downloaded enrollment
package, but Device Identity recorded no newly issued certificate. Hub logs
continued to show the old revoked serial. The connector treated the presence of
unexpired certificate files as proof that enrollment was complete and skipped
the fresh one-time bootstrap token. In human terms: the installer supplied a
new key to the door, but the connector kept presenting the old cancelled key.

Linux connector commit `cec0e0a` changes that behavior for file-based Linux
packages. Windows uses an embedded enrollment token and therefore required a
separate implementation in the actual Windows repository. Windows connector
commit `4e68df0`:

- a present bootstrap token always forces enrollment, even when old certificate
  files exist;
- successful enrollment replaces the local identity atomically;
- stores only the SHA-256 fingerprint of the consumed embedded token in
  `C:\ProgramData\Veyviz\Connector Enterprise\state\provisioning-state.json`;
- never persists the raw token in runtime state;
- subsequent restarts recognize that token fingerprint and reuse the newly
  issued certificate instead of repeatedly bootstrapping.

The corrected Linux packages are generated in the Linux connector repository:

- `dist/linux-amd64-0.1.0.tar.gz`;
- `dist/linux-arm64-0.1.0.tar.gz`.

The corrected Windows source and installer builder are in:

- repository: `E:\Quadbridge\Veyviz\connector_windows_bundle`;
- runtime decision: `src\connector_enterprise\identity.py`;
- state-path wiring: `src\connector_enterprise\config.py`;
- EXE output: `dist\connector_enterprise.exe`;
- installer output: `dist-installer\veyviz-connector-enterprise-setup.exe`.

The two exact Windows enrollment regression tests pass. The Windows EXE and
Inno Setup installer build successfully. The current local Windows builder
input is not the Pukalakkatt `test` enrollment package, so that locally built
installer is compilation evidence only and must not be installed for that
device.

## Operator Recovery

The Devices page now exposes `Generate enrollment package` on every device row.
For an inactive or revoked connector:

1. Open the correct tenant and select the device.
2. Generate and download the one-time enrollment JSON.
3. For Windows, rebuild from commit `4e68df0` or newer with that exact fresh
   package as `CONNECTOR_ENROLLMENT_PACKAGE_FILE`. For Linux, use `cec0e0a` or
   newer. Remove/replace the old installation rather than launching its older
   executable again.
4. The connector creates its private key locally, submits a CSR, receives a new
   tenant/device-bound certificate, and Hub records that new serial as active.

Changing RTSP URLs, restarting publishers, or reinstalling the old revoked
certificate cannot repair identity authority.

On first start, the operator should see `bootstrap_begin` followed by
`bootstrap_success`. A different certificate serial must then appear in Device
Identity. Only after that identity proof should publish-ticket and streaming be
tested.

## Recurrence Prevention

- Device Identity tests cover canonical and migrated expiry fields.
- The Devices UI exposes recovery at the affected row instead of hiding it in a
  generic form.
- Production proof must use disposable test device identities. Tests must not
  revoke certificates belonging to installed connectors.
- Connector regression tests prove a fresh package replaces stale certificate
  files and that a consumed package no longer retains its bootstrap token.

Evidence:
`artifacts/product-readiness/device-certificate-inactive-live-proof.json`.

## 2026-07-15 Follow-up: Active Certificate But Publish Permission Denied

A newly enrolled Pukalakkatt connector later reached publish-ticket with an
active certificate and exact current mapping, but received `403 device
permission denied`. This was a different Product defect from the revoked or
migrated-certificate cases above.

### Root cause

The Gateway intentionally applies two authorization layers:

1. IAM grants the device the broad runtime capability
   `device.rtsp_publish.execute`.
2. Device Identity checks the exact tenant, device, agent, camera, and stream
   variant mapping.

During Device Identity extraction, commit `03ee3319` removed the former
Topology-side IAM role/binding provisioning so Device Identity could own local
policy. The Gateway's fail-closed IAM capability check correctly remained.
Enrollment therefore created the device, mapping, bootstrap token, and
certificate, but no component replaced the removed IAM provisioning step.
MQTT and heartbeat paths could work while publish-ticket failed before the
exact mapping check.

### Permanent repair

- IAM owns an idempotent, system-managed `device.runtime-publisher` role and
  tenant/device binding.
- Device Identity asks IAM to reconcile that binding during enrollment,
  bootstrap-token issuance, and certificate bootstrap.
- The existing durable Device Identity runtime-projection outbox reconciles all
  tenant devices in IAM before rebuilding the topology/runtime snapshot. Its
  startup reconciliation repairs devices enrolled before this change without a
  manual database or IAM patch.
- Disabled/deleted devices lose only their tenant-scoped runtime binding.
- Device deletion restores the runtime binding if local identity deletion
  fails, avoiding a split-brain device record.
- The exact camera/agent mapping remains enforced by Device Identity. The new
  role does not grant another tenant, camera, agent, or stream path.
- Helm mounts the existing IAM internal token into Device Identity and permits
  only the required Device Identity-to-IAM TCP 7013 path.

### Recurrence controls

- IAM owner tests prove deterministic idempotency, permission membership, and
  tenant/device-scoped deletion.
- Device Identity tests prove enrollment reconciliation and IAM-before-runtime
  projection ordering.
- Helm validation rejects a chart that omits the Device Identity-to-IAM
  network path.
- The Gateway mTLS/IAM guard remains fail-closed; no compatibility bypass was
  introduced.

The one-time bootstrap token included in the incident report must be rotated
because it was disclosed outside its intended secret-safe handoff.
