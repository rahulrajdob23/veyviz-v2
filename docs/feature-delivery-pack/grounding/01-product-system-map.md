# Product System Map

This is the short grounding map for feature work in Veyviz Hub.

## Main product surfaces

- `apps/web`
  - browser UI, BFF routes, auth middleware, websocket ticketing, live player flows
- `services/api-gateway`
  - main HTTP API, auth, media ingress, websocket fanout, internal service routing
- `services/topology`
  - inventory, devices, mappings, certificate lifecycle, runtime-config coordination, dashboard aggregation
- `services/alerts`
  - alert ingest, artifact handling, notifications, realtime fanout integration
- `services/analytics`
  - analytics ingest and query paths, Redis stream consumption, dashboard KPI behavior
- `services/forensics`
  - search/task lifecycle, processor integration, callback handling, result persistence
- `services/recordings`
  - recording metadata and object storage behavior
- `services/reports`
  - report generation, email delivery, optional LLM summarization
- `services/watchlist`
  - watchlist entities, uploads, scanning pipeline, attachment storage
- `services/signaling`
  - live signaling support
- `services/mqtt-bridge`
  - MQTT-to-browser and realtime bridging
- `services/cloud-processor`
  - AI and media processing paths
- `services/live-transcoder`
  - `hd_source -> hd_hevc` browser-HD path
- `services/runtime-config-refresher`
  - runtime config rendering, convergence, and self-heal behavior

## Current system patterns that feature work must respect

- Browser access is not the same as external machine access.
- Internal service auth is not the same as device auth.
- Device identity is not the same as device mapping authorization.
- Viewer HD is not the same as AI HD.
- Dashboard history and realtime snapshots are separate read models.
- Public edge exposure is tightly controlled; not every internal route is intended to be public.

## Main data and transport layers

- MongoDB
  - product state, inventory, rollups, cert lifecycle models, recordings metadata, reports, watchlist, alerts
- Redis
  - realtime fanout, analytics and occupancy streams, cache-like coordination, task/state channels
- MQTT
  - device and processor messaging
- MediaMTX
  - RTSP publish and browser-facing live media
- TURN
  - browser fallback relay path
- GCS or S3-compatible storage
  - media artifacts, attachments, recordings, reports

## Primary feature entry modes

- browser UI
- internal service call
- connector or device action
- external machine ingest
- scheduled or background job

Every new feature should declare which of these it belongs to.

## Canonical docs to consult by feature type

- streaming/media: `docs/ai-hd-toggle-architecture.md`, `docs/agent-to-mediamtx-setup-manual.md`
- external machine ingest: `docs/external-service-ingest-guide.md`, `docs/ai-service-hub-integration-manual.md`
- occupancy or analytics: `docs/ai-service-occupancy-redis-contract.md`, `docs/ai-service-redis-contract.md`
- auth and identity: `docs/oidc-keycloak.md`, `docs/keycloak-admin-host-runbook.md`, `docs/iam-access-control-master-manual-human-style.md`
- forensics: `docs/forensics-processor-integration-guide.md`, `docs/user-guide-live-watchlist-forensics.md`
- deployment/runtime: `docs/deploy-vm.md`, `docs/deployment-guide.md`
