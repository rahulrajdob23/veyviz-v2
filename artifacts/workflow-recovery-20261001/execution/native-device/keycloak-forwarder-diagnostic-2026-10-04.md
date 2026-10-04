# Local Keycloak forwarder diagnosis

- Retained failure: `customer-native-policy-keycloak-2026-10-04T03-45-44.077Z-33c1f51a-238e-4408-bf36-29802115b9c3.json` (`TenancyStepError`, `tenancy_upstream_unavailable`, zero checks).
- Retained wrapper: `local-keycloak-runtime-2026-10-04T03-45-23.625Z-199705cf-e5b3-4f2b-85e2-331fbf106aaa.json`; exact pinned Keycloak 24.0.4 container was stopped, retained, and no other container was touched.
- Cause found in the test forwarder: its methods had `MessagePattern` metadata but no `Payload` parameter metadata. The TCP controller therefore did not receive the RPC envelope before delegating to the unchanged `IamController`; this matches failure before the first owner check and the tenancy transport-error classification. This is source diagnosis, not a new runtime confirmation.
- Corrected only `customer-native-policy-keycloak-connected.cjs`: applied `Payload()` to argument 0 and added bounded, secret-free in-memory capture of native success/result reasons or exception name/status/code. It still delegates to the real controller and rethrows errors.
- Validation: `node --max-old-space-size=128 --check artifacts/workflow-recovery-20261001/execution/native-device/customer-native-policy-keycloak-connected.cjs` passed. No Keycloak startup or connected rerun was performed; await the root resource gate.
