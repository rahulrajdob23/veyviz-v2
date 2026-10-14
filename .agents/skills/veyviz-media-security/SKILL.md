---
name: veyviz-media-security
description: Implement or review Veyviz alert snapshots, recording clips, thumbnails, media upload URLs, playback, exports, and private media proxy behavior. Use when media is stored, uploaded, previewed, downloaded, streamed, or linked from Alerts, Recordings, Reports, Watchlist, or Forensics.
---

## Required execution location

Server builds, unit/contract checks and server product acceptance run in Cloud Build and against veyviz-staging. The laptop is only cloud-command control and the connected-phone host. Do not create, run, restore or expand a Windows product-test harness or service stack, local owner/database recovery, or compiler/dependency bridge. Generic test requirements in skills do not authorize local execution. Historical local evidence proves only its original scope and is never an instruction to resume local testing.


# Veyviz Media Security

Keep human media reads private while preserving usable in-app previews and playback.

## Rules

- Human browser reads use authenticated Product-owned proxy routes only.
- Keep recording browser signed-read endpoints disabled with `410 Gone`.
- Allow backend-only signed reads only where explicitly required; vendor URLs are upload-only and short-lived.
- Use in-app image and video dialogs by default. Download is an explicit user action.
- Generate or serve Product-owned thumbnails; lazy-load video only when a player opens.
- Store bucket/object keys and provenance, not durable signed read URLs.
- Redact signed query parameters, bearer tokens, credentials, and raw provider payloads from logs and artifacts.

## Required Checks

1. Prove alert media routes to Alerts and recording media routes to Core/Recordings as designed.
2. Prove Range and streaming headers survive the proxy.
3. Prove authenticated access works and unauthenticated/wrong-tenant access is denied.
4. Scan UI, exports, logs, and artifacts for GCS signed read URLs and secret-like parameters.
5. Run focused browser proof for preview/playback and service tests for upload/proxy authorization.

## Do Not

Do not re-enable direct storage URLs to solve playback. Diagnose owner routing, artifact existence, MIME/range handling, and authorization first.
