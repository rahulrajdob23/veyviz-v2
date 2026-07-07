# Service-Client Pukalakkatt Final Proof

Generated: 2026-07-05T08:22:00Z

## Result

Final status: `PASSED`

The Pukalakkatt service-client material exists, its certificate is scoped to
`pukalakkatt-builders`, and the deployed API Gateway now enforces the
service-client camera scope for LPR ingest.

## Safe Evidence

- Service-client: `pukalakkattil-test`
- Tenant: `pukalakkatt-builders`
- Certificate SAN:
  `urn:veyviz:service-client:pukalakkatt-builders:pukalakkattil-test`
- Certificate has Pukalakkatt SAN: `true`
- Certificate has KGF SAN: `false`
- Matrix artifact:
  `artifacts/product-readiness/pukalakkatt-camera-matrix-final-proof.json`
- Canonical camera ID: `pukalakkatt-builders-edappally-cam-01`
- Allowed floor/agent: `pukalakkatt-builders-edappally`
- Allowed camera alias: `cam-01`
- Allowed zone: `Entrance`

No certificate key, bootstrap token, or service-client password was printed or
committed.

## Source Hardening

The API Gateway service-client ingest guard now:

- extracts `camera.id` and `agent.id` from LPR recognition payloads;
- synthesizes the canonical `agentId-cameraId` form;
- resolves IAM allowed camera IDs for the service client;
- rejects LPR ingest when the requested camera is outside that allowed set.

Focused verification:

```text
pnpm --filter @veyviz/api-gateway test -- internal-or-service-client-media-ingest.guard.spec.ts
```

Result: `8/8` tests passed.

## Live Proof

Deployment path:

- API Gateway Cloud Build:
  `0d889afc-43a0-44b0-888c-56ed7b7a44a6`
- API Gateway image:
  `asia-south1-docker.pkg.dev/vevyiz-tenants/veyviz/api-gateway@sha256:16cadcb04f07730a5466a70bcea064c0df8074cf7c8e37d5b2d1a80a0d9d9f20`
- Helm revision: `157`

Live checks against `https://ingest.veyviz.com/ingest-api/api/lpr/recognitions`:

- valid Pukalakkatt payload:
  - agent: `pukalakkatt-builders-edappally`
  - camera: `cam-01`
  - zone: `Entrance`
  - HTTP status: `201`
  - accepted: `true`
  - materialized: `true`
- KGF-style camera/agent with the Pukalakkatt certificate:
  - attempted agent: `full-screen-cinemas-ground`
  - attempted camera: `full-screen-cinemas-ground-cam-01`
  - HTTP status: `403`
  - detail: `service client camera scope denied`

The same-tenant path works and the cross-camera/cross-tenant style path is now
denied.
