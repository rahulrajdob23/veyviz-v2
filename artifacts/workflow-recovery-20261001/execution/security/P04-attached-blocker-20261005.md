# P04 attached probe contract — 2026-10-05

No request helper is runnable: the earlier real-human browser/context is closed, the D07 TLS runtime is not attached, and the A02 continuation graph is still being prepared. Do not start another graph or issue/revoke identities or permissions.

When both existing contexts are attached, the minimal adapter needs only `humanApi` (the same-origin authenticated request context), `d07TlsApi` (the retained D07 certificate client), and an owner-state readback callback. It should issue guard-only requests with no body: D07 mTLS `POST /api/topology/cameras/coordinate-camera/calibration/publish` (human admin action; role `admin` and `topology.polygons.write`, per `camera-calibrations.controller.ts`); the same human session `POST /api/topology/ai-sync/readiness` (machine-only controller guard, per `ai-sync.controller.ts`). Require exact 401/403 and identical owner-state snapshots around both requests. Do not retry via another credential system.

Reusable prefixes: the retained human snapshot GET403 covers only `/web-api/topology/snapshot`; AI10 records revoked-certificate 401 on five topology routes, including `/api/topology/ai-sync/association`, with original authority unchanged. D07 maps `worker-applying` to tenant `applying-01e1801c`, association version 1, enabled=true, using an existing certificate fingerprint. These prefixes do not establish either reciprocal denial or association revocation.

**Still open:** both live reciprocal denials, unchanged owner-state readback for those requests, and revoked D07 association proof. P04 remains Not run.
