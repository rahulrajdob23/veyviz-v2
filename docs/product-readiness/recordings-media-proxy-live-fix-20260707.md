# Recordings Media Proxy Live Fix - 2026-07-07

## Result

PASS. The external team's exact recording now plays through the Product-owned browser proxy:

- Route: `/web-api/media/recordings/codex-recording-ai-shaped-cam05-1783385072112/clip`
- Live status: `206`
- Content type: `video/mp4`
- Range proof: `bytes 0-1023/64955`
- Request ID: `efb56d77-a5c4-46ec-8153-22313eb30089`
- Direct GCS URL exposed: no

## What Was Wrong

AI upload and ingest were good. The object existed in `vevyiz-tenants-recordings`, the row appeared in `/web-api/recordings`, and the recording had media.

Product had two live runtime problems:

1. The deployed web image routed `/web-api/media/recordings/{recordingId}/clip` to the alerts upstream. That caused the external team's "no response headers within 20s" symptom.
2. After the web route was fixed, API Gateway core reached recordings-service, but the deployed recordings-service image did not contain the `recordings.media_metadata` handler. That caused a fast `500` from metadata lookup.

## What Was Deployed

Deployment was done through Cloud Build and Helm only.

- Web Cloud Build: `383f1f27-e74e-4642-903d-3681d41758f6`
- Web image digest: `sha256:ded6dc5e1a59d0f87e7eeaa82ce1d7c444fac008431afa23fcb6bb83bc928c37`
- Web Helm rollout: revision `190`
- Recordings-service Cloud Build: `76ba2d19-fd79-4b36-b3b8-9863a7dc80a4`
- Recordings-service image digest: `sha256:c72a0faf287f93e84df5e426e1393436522cfd5e08a33e015846f1a70054f79c`
- Recordings-service Helm rollout: revision `191`

Running images now match those digests.

## Validation

Focused source tests passed:

- Web BFF recording media proxy route test: passed
- `pnpm --filter @veyviz/recordings test -- recordings.service --runInBand`: passed, 11 tests
- `pnpm --filter @veyviz/api-gateway test -- media.service --runInBand`: passed, 25 tests

Live proof:

- `recordings-service` running pod contains `recordings.media_metadata`
- Web BFF log shows the clip route using upstream group `core`
- Exact external recording returns `206` with video headers in 620 ms

## Contract State

The correct browser playback route is `/web-api/media/recordings/{recordingId}/clip`.

`/web-api/recordings/{recordingId}/signed-url` remains disabled by design. Product should not accept temporary public URLs or direct signed read URLs for human browser playback.
