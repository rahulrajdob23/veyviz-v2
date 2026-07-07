# Total Production Closure Hard Blockers

Timestamp: 2026-07-07T10:05:47.3817271Z
Branch: codex/product-readiness-integration

## Decision

NO_GO for full production closure.

## Completed In This Pass

- Fixed authenticated recordings media proxy routing at the web BFF.
- Kept alerts media proxy routing on the alerts upstream.
- Added browser-safe sd_h264 live stream variant support to the web BFF RTSP access route.
- Ran focused Jest proof for the affected web routes.
- Captured current media pod resource snapshot from evyiz-tenants.

## Current Media Runtime Snapshot

Read-only kubectl top pods snapshot:

- mediamtx: 17m CPU, 14Mi memory
- live-transcoder: 4m CPU, 24Mi memory
- signaling: 1m CPU, 41Mi memory
-     urn: 1m CPU, 22Mi memory
- mqtt-bridge: 4m CPU, 46Mi memory
- cloud-processor: scaled to 0/0 by current workload state, so it is not part of active media processing proof.

## Hard Blockers Not Burned Here

These are not source-code-only fixes and must not be fake-greened:

- LIVE_BROWSER_MEDIA_PLAYBACK: requires deployment of the new web image and authenticated browser replay against current tenant media.
- RPI_EDGE_RCA: needs reliable SSH/telemetry collection from the RPI connector host and camera-profile runs for sd and hd_ai.
- WEBHOOK_RECEIVER: watchlist/topology receiver remains paused by owner decision until receiver auth/signature config is fixed.
- OPS_RESTORE_BACKUP: Mongo backup/restore and Velero/mock restore proof remain incomplete unless operator approves the exact runtime path.
- POLICY_AUDIT_HASH_CHAIN: pre-production policy audit rows need reset/exclusion/backfill proof under the owner decision already given.
- FULL_PRODUCTION_GO: cannot be claimed until KGF and Pukalakkatt current-path UI/API proof passes after deployment.

## Next Safe Step

Deploy the scoped web fix through the approved pipeline only, then run authenticated browser checks for alerts snapshots, recordings playback, and live stream variants.
