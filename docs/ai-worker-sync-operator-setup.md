# AI worker configuration sync setup

This guide uses the existing least-privilege service-client setup. It does not enable the separate AI job assignment flow, which remains gated on a trusted source-owner capability validator.

## Configure a topology-sync service client

1. Sign in to the Hub as an administrator and open **Settings → Service Clients**.
2. Select **New service client**.
3. Enter the worker's stable **Client ID**, **Display name**, and owner/contact details.
4. Under **Requested purposes**, select **Topology sync**. Add **Calibration readiness** and **AI rule measurements ingest** only if this worker needs to send those reports/events.
5. Keep the permission model at **Scoped runtime bundle v2**, then save the service client.
6. Open the new client and select **Credentials → Issue bootstrap**. Keep the short default expiry (10 minutes), issue the bundle, and install it into the worker's protected credential store. The bundle is a one-time bootstrap secret; do not paste it into chat or logs.
7. Complete the certificate bootstrap from the worker. Verify the client shows an active certificate before starting sync.
8. Configure the worker to use the Hub HTTPS base URL and its tenant identity. Pull `GET /api/topology/snapshot` first and persist the returned `data.nextCursor`.
9. Poll `GET /api/topology/changes?after=<saved-cursor>&limit=100`. Apply changes idempotently, then persist `data.nextCursor` only after the changes are applied. On a cursor validation/retention error, fetch a new snapshot and resume from its cursor.
10. If selected in step 4, send readiness to `POST /api/topology/calibration-readiness` and measurements to `POST /api/topology/ai-rule-measurements`; use the service-client permissions granted by those selected purposes.
11. Open the client’s **Delivery** tab to inspect configured delivery state. The **Webhooks** tab configures Hub-to-worker callbacks; it is optional for a worker that only pulls HTTPS snapshots and deltas.

## MQTT wake behavior

MQTT is only a hint that authoritative state may have changed. The worker must always read the Hub over HTTPS after receiving a valid `ai.sync.changed` message. The message is scoped to the current tenant, connector agent, service client, and association version; it contains no configuration payload. The runtime-config publisher waits for the MQTT bridge's matching publication acknowledgement before the topology snapshot request is acknowledged. Replaying the same source event produces the same notice ID.

The AI job assignment UI is not part of these steps. The assignment enable route remains fail-closed until a trusted owner provides capability/version, scope-camera, and supported-kind validation. Do not use arbitrary capability IDs or enable `ai_jobs` assignment to work around that gate.
