# External AI Validation Log

Validation window: April 14, 2026 IST

Scope:

- prove the public external-machine paths from outside the VM
- prove the private Redis-over-tailnet stream paths from outside the VM
- prove the product UI reflects the ingested data
- record the exact scripts, outputs, ids, and cleanup actions used during validation

Environment used:

- validation machine: external workstation
- public host: `https://app.veyviz.com`
- private Redis endpoint: `veyviz-hub.tail4507f4.ts.net:16379`
- script root: `E:\Quadbridge\Veyviz\AI_MOCKS\Rahul_tests`
- workspace used for code and docs: `E:\Quadbridge\Veyviz\Veyviz_cctv_app\hub_dashboard\veyviz-hub`

Secrets note:

- live passwords, tokens, and private keys were used during validation
- those values are intentionally not repeated in this document
- the generated result files contain the non-redacted machine outputs and must be handled as sensitive material

## 1. Code and runtime fixes applied before the final validation sweep

### 1.1 Redis ACL fallback fix for LNPR

- What: fixed the Redis ACL fallback in `docker/redis/start-tls.sh` so the writer user can publish to `analytics:lnpr`
- Why: the live LNPR stream check was failing with `NOPERM No permissions to access a key`
- Where: repo file [start-tls.sh](/E:/Quadbridge/Veyviz/Veyviz_cctv_app/hub_dashboard/veyviz-hub/docker/redis/start-tls.sh), then deployed to the VM
- How: updated the fallback key list, deployed with `vm-setup/deploy-code.ps1`, then restarted only the `redis` service group on the VM
- When: earlier in the same April 14, 2026 IST validation window, before the final LNPR verification run
- Result: external LNPR publish succeeded and the UI/API showed the ingested plate

### 1.2 Watchlist page access-control fix

- What: fixed the Watchlist page so viewer, operator, and admin users see the correct actions
- Why: viewer users were still seeing manage or run actions that should have been hidden, and operator/admin action buttons were not consistently rendering
- Where: [page.tsx](/E:/Quadbridge/Veyviz/Veyviz_cctv_app/hub_dashboard/veyviz-hub/apps/web/app/[locale]/watchlist/page.tsx)
- How: added explicit permission checks and replaced the brittle `Button asChild` watchlist-forensics links with direct `router.push(...)` buttons
- When: earlier in the same April 14, 2026 IST validation window, before rerunning the access-control Playwright test
- Result: viewer, operator, and admin behavior matched the intended permissions in the final test run

### 1.3 Forensics realtime completion fix

- What: fixed the Forensics page so it keeps polling while a search is running even if the websocket connection exists
- Why: the page could stay stuck at `QUEUED` when the websocket missed the completion event
- Where: [page.tsx](/E:/Quadbridge/Veyviz/Veyviz_cctv_app/hub_dashboard/veyviz-hub/apps/web/app/[locale]/forensics/page.tsx)
- How: removed the `forensicsPushConnected` guard from the polling fallback effect
- When: earlier in the same April 14, 2026 IST validation window, before rerunning the forensics realtime test
- Result: the UI reached `done` within the validated run and showed the result item

### 1.4 Targeted web redeploy after the UI fixes

- What: deployed the updated repo to the current GCP VM and restarted the web service pair
- Why: the Watchlist and Forensics UI fixes had to be live before rerunning the external checks
- Where: deploy command run from the workstation against the GCP VM
- How: used `vm-setup/deploy-code.ps1` and then `TARGET_SERVICES='web' ./vm-setup/start-stack.sh`
- When: earlier in the same April 14, 2026 IST validation window, before the final UI and access-control runs
- Result: `https://app.veyviz.com/api/healthz`, `https://app.veyviz.com/en/watchlist`, and `https://app.veyviz.com/en/forensics` all returned `200`

## 2. External-machine validation steps

### 2.1 Issue the one-time bootstrap token

- What: created the temporary machine identity `external-ai-smoke-20260414-000411` and issued its one-time bootstrap token
- Why: the external AI service cannot get its first certificate until the admin side issues this temporary enrollment token
- Where: from the external workstation to `https://app.veyviz.com`
- How: ran `service_client_issue_bootstrap_token.py`, which logged in as a Veyviz admin and sent `POST /web-api/service-clients/bootstrap-token`
- When: April 14, 2026 at `00:04:25 IST`
- Result: `201`; the response returned `bootstrapEndpoint`, `rotateEndpoint`, the validated ingest endpoints, and `tenantId=demo`
- Artifact: `E:\Quadbridge\Veyviz\AI_MOCKS\Rahul_tests\service_client_bootstrap_token_result.json`

### 2.2 Verify the Access Control catalog before the role-matrix runs

- What: verified that the product now exposes the Forensics, Watchlist, and service-client permissions in Access Control
- Why: the rollout added new permissions and immutable roles, so the catalog itself needed proof before the role-specific tests
- Where: from the external workstation to the live product UI
- How: ran `access_control_catalog_playwright_test.py` against `https://app.veyviz.com`
- When: April 14, 2026 at `01:40:16 IST`
- Result: `permissionCount=80`, `roleCount=11`, with `forensics.viewer`, `forensics.operator`, and `forensics.admin` visible, and permissions including `watchlist.sync.read`, `alerts.ingest.write`, `recordings.ingest.write`, and `forensics.callbacks.write`
- Artifact: `E:\Quadbridge\Veyviz\AI_MOCKS\Rahul_tests\access_control_catalog_result.json`

### 2.3 Send the core external alert and recording ingest

- What: sent a normal external alert and a normal external recording over the public mTLS machine ingress
- Why: this is the main machine-to-machine contract the external AI service needs for production
- Where: from the external workstation to `https://app.veyviz.com/ingest-api`
- How: ran `service_ingest_e2e.py` with the issued service certificate, uploaded the media objects to the validated GCS buckets, rotated the cert, then sent:
  - `POST /ingest-api/api/media/alerts`
  - `POST /ingest-api/api/media/recordings`
- When: April 14, 2026 at `01:40:19 IST`
- Result: alert ingest `201` with alert id `external-alert-e7d92836cf7e`; recording ingest `201` with recording id `external-recording-b48a00b65392`; cert rotation was also completed during the same run
- Artifact: `E:\Quadbridge\Veyviz\AI_MOCKS\Rahul_tests\service_ingest_e2e_result.json`

### 2.4 Run the negative auth checks

- What: intentionally called the ingest flow with bad or missing credentials
- Why: a secure external service path must reject the wrong caller cleanly
- Where: from the external workstation to the public ingest host
- How: ran `service_ingest_negative.py`
- When: April 14, 2026 at `01:40:33 IST`
- Result: no certificate returned `401`; bad certificate failed at TLS with `unknown ca`; wrong-client rotation returned `403`
- Artifact: `E:\Quadbridge\Veyviz\AI_MOCKS\Rahul_tests\service_ingest_negative_result.json`

### 2.5 Read the watchlist snapshot

- What: fetched the full watchlist snapshot over mTLS and verified signed attachment access
- Why: the external face-index service needs a full initial sync before it can do live matching
- Where: from the external workstation to `https://app.veyviz.com/ingest-api/api/watchlist/snapshot`
- How: ran `watchlist_sync_snapshot_test.py`, which created a temporary person with `brian_lara.jpg`, called the snapshot route, and fetched the returned signed attachment URL
- When: April 14, 2026 at `01:40:50 IST`
- Result: snapshot returned `17` people, `nextCursor=1776111045905-0`, and the temporary person `4f7528e5-9f95-48bf-ac7b-894075269ee9` appeared with one attachment and `enabled=true`
- Artifact: `E:\Quadbridge\Veyviz\AI_MOCKS\Rahul_tests\watchlist_sync_snapshot_result.json`

### 2.6 Read the watchlist delta feed

- What: created, updated, and deleted a watchlist person and then read the ordered change feed
- Why: delta sync is the recovery-safe way for the external service to stay current after the initial snapshot
- Where: from the external workstation to `https://app.veyviz.com/ingest-api/api/watchlist/changes`
- How: ran `watchlist_sync_delta_test.py`
- When: April 14, 2026 at `01:41:10 IST`
- Result: the delta feed returned a create `watchlist.person.upsert`, an update `watchlist.person.upsert` with the changed threshold and `enabled=false`, and a final `watchlist.person.delete` tombstone
- Artifact: `E:\Quadbridge\Veyviz\AI_MOCKS\Rahul_tests\watchlist_sync_delta_result.json`

### 2.7 Validate signed watchlist webhooks

- What: enabled the watchlist webhook push path and verified signed deliveries for create, update, and delete
- Why: webhook push is the low-latency companion to snapshot and delta pull
- Where: from the external workstation to the live product and a temporary webhook.site receiver
- How: ran `watchlist_webhook_e2e.py`
- When: April 14, 2026 at `01:41:29 IST`
- Result: the configured receiver got `watchlist.person.upsert` and `watchlist.person.delete` deliveries with signatures present
- Artifact: `E:\Quadbridge\Veyviz\AI_MOCKS\Rahul_tests\watchlist_webhook_e2e_result.json`

### 2.8 Send a live watchlist match alert

- What: sent a `watchlist_match` alert over the same external alert-ingest route used for other alert types
- Why: this proves the live-monitoring half of the Watchlist + Forensics design
- Where: from the external workstation to `https://app.veyviz.com/ingest-api/api/media/alerts`
- How: ran `watchlist_match_ingest_e2e.py`
- When: April 14, 2026 at `01:42:02 IST`
- Result: alert id `external-watchlist-alert-e69d7c4718d2`, watchlist match id `69dd4e0897314a06e7c26023`, person id `7077c616-9453-49f1-ad0b-75ab45e881a0`, and `lastSeenAt` updated in Watchlist
- Artifact: `E:\Quadbridge\Veyviz\AI_MOCKS\Rahul_tests\watchlist_match_ingest_result.json`

### 2.9 Publish occupancy over Redis TLS

- What: published live occupancy samples and a short sustained burst over the private Redis path
- Why: occupancy is intentionally a private-stream integration, not a public HTTPS ingest route
- Where: from the external workstation to `veyviz-hub.tail4507f4.ts.net:16379`
- How: ran `dashboard_realtime_playwright_test.py` with the dedicated Redis ACL writer user and CA cert
- When: April 14, 2026 at `01:42:49 IST`
- Result: live stream entry `1776111156084-0`; burst `150` events in `4.704s` at `31.88 events/sec`; dashboard history endpoint reflected the new rollup points
- Artifact: `E:\Quadbridge\Veyviz\AI_MOCKS\Rahul_tests\dashboard_realtime_result.json`

### 2.10 Publish analytics over Redis TLS

- What: published perimeter and footfall analytics over the private Redis path
- Why: the Analytics product surfaces must reflect external machine analytics data correctly
- Where: from the external workstation to the Redis tailnet endpoint and then to the live product UI/API
- How: ran `analytics_realtime_playwright_test.py`
- When: April 14, 2026 at `01:43:11 IST`
- Result: perimeter entry `1776111190552-0`; footfall entry `1776111190587-0`; directory API returned `200`; global KPI API returned `200`
- Artifact: `E:\Quadbridge\Veyviz\AI_MOCKS\Rahul_tests\analytics_realtime_result.json`

### 2.11 Publish LNPR over Redis TLS

- What: published a live LNPR event over the private Redis path and verified it in the product
- Why: LNPR was one of the requested machine-test flows and had a real ACL issue that needed to be fixed first
- Where: from the external workstation to the Redis tailnet endpoint and then to the live LNPR product surfaces
- How: ran `lnpr_realtime_playwright_test.py`
- When: April 14, 2026 at `01:43:42 IST`
- Result: Redis entry `1776111210834-0`; resolved event id `69dd4e740915340706ef3e5c`; plate `DL99CV9832`; LNPR stats returned `watchlistHits=2`; route and plate were visible in the UI
- Artifact: `E:\Quadbridge\Veyviz\AI_MOCKS\Rahul_tests\lnpr_realtime_result.json`

### 2.12 Verify Watchlist and Forensics access control by role

- What: signed into the live product as viewer, operator, and admin test users and verified their actual capabilities
- Why: the rollout added built-in forensics roles and the Watchlist page needed a real permission-driven behavior check
- Where: from the external workstation to the live product UI
- How: ran `watchlist_access_control_playwright_test.py`
- When: April 14, 2026 at `01:38:37 IST`
- Result: viewer had no manage or run actions; operator could open Forensics and run searches but could not manage entries; admin could manage entries and run searches
- Artifact: `E:\Quadbridge\Veyviz\AI_MOCKS\Rahul_tests\watchlist_access_control_result.json`

### 2.13 Verify Forensics realtime completion

- What: started a real forensics search from the live UI and waited for the result to reach `done`
- Why: the user asked for proof that both Watchlist and Forensics work, and this path had a real UI-state bug that was fixed before rerunning
- Where: from the external workstation to the live product UI
- How: ran `forensics_realtime_playwright_test.py`; an admin setup user created the temporary watchlist person and an operator user ran the search
- When: April 14, 2026 at `01:34:44 IST`
- Result: search id `cde0d650-b1d2-4641-8fb1-bcde185cc002`; final status `done`; one result item returned with confidence `0.93`; the UI showed completion within the validated timeout
- Artifact: `E:\Quadbridge\Veyviz\AI_MOCKS\Rahul_tests\forensics_realtime_result.json`

### 2.14 Verify the product UI can read the newly ingested media

- What: opened the live product and verified alert, recording, watchlist, and report screens against the newly ingested data
- Why: external ingest is not complete unless the product can display the media through signed URLs
- Where: from the external workstation to the live product UI
- How: ran `external_ingest_ui_verify.py`
- When: during the same April 14, 2026 IST validation window after the external ingest completed
- Result: alert snapshot fetch `200`; recording signed URL fetch `200`; watchlist attachment URL fetch `200`; report signed URL fetch `200`
- Artifacts:
  - `E:\Quadbridge\Veyviz\AI_MOCKS\Rahul_tests\app_alerts_verify.png`
  - `E:\Quadbridge\Veyviz\AI_MOCKS\Rahul_tests\app_recordings_verify.png`
  - `E:\Quadbridge\Veyviz\AI_MOCKS\Rahul_tests\app_watchlist_verify.png`
  - `E:\Quadbridge\Veyviz\AI_MOCKS\Rahul_tests\app_reports_verify.png`

## 3. Cleanup steps

### 3.1 Disable temporary watchlist webhook configuration

- What: disabled the temporary webhook push configuration for the validation service client
- Why: the receiver existed only for the validation run
- Where: live admin control-plane route through the product
- How: cleanup script sent `PUT /web-api/service-clients/external-ai-smoke-20260414-000411/watchlist-sync`
- When: April 14, 2026 at `01:45:35 IST`
- Result: `enabled=false`
- Artifact: `E:\Quadbridge\Veyviz\AI_MOCKS\Rahul_tests\validation_cleanup_result.json`

### 3.2 Delete temporary test data and principals

- What: deleted the temporary watchlist person, IAM bindings, and the viewer/operator/admin test users
- Why: the validation data and users were created only to prove the rollout and should not remain as live product clutter
- Where: live product admin routes and Keycloak-backed user-management paths
- How: cleanup script executed the corresponding delete calls
- When: April 14, 2026 at `01:45:35 IST`
- Result:
  - watchlist delete `200`
  - three temporary IAM bindings deleted
  - three temporary users deleted
- Artifact: `E:\Quadbridge\Veyviz\AI_MOCKS\Rahul_tests\validation_cleanup_result.json`

## 4. Final validation conclusions

- Alerts ingest is working on the public mTLS route.
- Recordings ingest is working on the public mTLS route.
- Watchlist snapshot and delta sync are working on the public mTLS routes.
- Watchlist webhook push is working with signed deliveries.
- Live watchlist matches land in Alerts and update Watchlist recent matches and `lastSeenAt`.
- Occupancy, analytics, and LNPR publishing are working on the private Redis-over-tailnet path.
- The Access Control catalog and the built-in forensics roles are present in the product.
- Viewer, operator, and admin behavior now matches the intended Watchlist and Forensics permissions.
- The Forensics UI now reaches `done` reliably after the polling fallback fix.
- The temporary validation users, bindings, and webhook configuration were cleaned up at the end of the run.

## 5. Source artifacts referenced in this log

- [service_client_bootstrap_token_result.json](</E:/Quadbridge/Veyviz/AI_MOCKS/Rahul_tests/service_client_bootstrap_token_result.json>)
- [access_control_catalog_result.json](</E:/Quadbridge/Veyviz/AI_MOCKS/Rahul_tests/access_control_catalog_result.json>)
- [service_ingest_e2e_result.json](</E:/Quadbridge/Veyviz/AI_MOCKS/Rahul_tests/service_ingest_e2e_result.json>)
- [service_ingest_negative_result.json](</E:/Quadbridge/Veyviz/AI_MOCKS/Rahul_tests/service_ingest_negative_result.json>)
- [watchlist_sync_snapshot_result.json](</E:/Quadbridge/Veyviz/AI_MOCKS/Rahul_tests/watchlist_sync_snapshot_result.json>)
- [watchlist_sync_delta_result.json](</E:/Quadbridge/Veyviz/AI_MOCKS/Rahul_tests/watchlist_sync_delta_result.json>)
- [watchlist_webhook_e2e_result.json](</E:/Quadbridge/Veyviz/AI_MOCKS/Rahul_tests/watchlist_webhook_e2e_result.json>)
- [watchlist_match_ingest_result.json](</E:/Quadbridge/Veyviz/AI_MOCKS/Rahul_tests/watchlist_match_ingest_result.json>)
- [dashboard_realtime_result.json](</E:/Quadbridge/Veyviz/AI_MOCKS/Rahul_tests/dashboard_realtime_result.json>)
- [analytics_realtime_result.json](</E:/Quadbridge/Veyviz/AI_MOCKS/Rahul_tests/analytics_realtime_result.json>)
- [lnpr_realtime_result.json](</E:/Quadbridge/Veyviz/AI_MOCKS/Rahul_tests/lnpr_realtime_result.json>)
- [watchlist_access_control_result.json](</E:/Quadbridge/Veyviz/AI_MOCKS/Rahul_tests/watchlist_access_control_result.json>)
- [forensics_realtime_result.json](</E:/Quadbridge/Veyviz/AI_MOCKS/Rahul_tests/forensics_realtime_result.json>)
- [validation_cleanup_result.json](</E:/Quadbridge/Veyviz/AI_MOCKS/Rahul_tests/validation_cleanup_result.json>)
