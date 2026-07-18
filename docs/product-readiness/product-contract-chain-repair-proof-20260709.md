# Product Contract And Chain Repair Proof - 2026-07-09

This proof records the non-blocked Product-side fixes from the Product Contract and Chain Repair plan. It does not claim production GO.

## Passed

- Live dashboard alert counts now use tenant-scoped persisted live-state `alertsInLastMin` instead of hardcoded zero.
- Recording upload URLs reject short camera IDs such as `cam-02` unless `floor.id` is present.
- Recording upload object keys canonicalize short camera IDs to `<floorId>-<cameraId>`.
- Recording ingest stores canonical camera IDs when short camera IDs arrive with floor context.
- Alerts UI resolves both topology `camera.id` and short `camera.cameraId`, so canonical alert rows do not show a false unregistered-camera warning.
- Alert snapshot click opens an in-app image dialog.
- Alert recording click opens an in-app video dialog.
- Webhook subscription validation rejects cross-domain events.
- Operations Ledger calibration publish drawing-ref sync is covered and passing.

## Blocked

- Processor-backed Forensics remains blocked. The Helm/source gate still has a placeholder callback client id, and Product must not enable live Forensics until a real registered service-client with `forensics_callbacks` capability and callback proof exists.

## Verification

- `pnpm --filter @veyviz/topology exec jest src/services/live-state.service.spec.ts --runInBand`
- `pnpm --filter @veyviz/api-gateway exec jest src/api/media/media.service.spec.ts --runInBand`
- `pnpm --filter @veyviz/recordings exec jest src/services/recordings.service.spec.ts --runInBand`
- `pnpm --filter @veyviz/api-gateway exec jest src/api/service-clients/service-clients.service.spec.ts --runInBand`
- `pnpm --filter @veyviz/topology exec jest src/services/integration-subscriptions.service.spec.ts --runInBand`
- `pnpm --filter @veyviz/analytics exec jest src/services/operations-ledger.service.spec.ts --runInBand`
- `pnpm --filter @veyviz/web exec playwright test tests/e2e/alerts-media-dialog.spec.ts --project=chromium --reporter=line`
- `pnpm --filter @veyviz/web lint`
- `pnpm --filter @veyviz/web build`
- Scoped `git diff --check`
- Scoped secret/signed-url leak scan

No Terraform apply, Helm upgrade/install, Cloud Build submit, kubectl mutation, local docker build/push, Secret Manager mutation, or DB mutation was performed for this source proof.
