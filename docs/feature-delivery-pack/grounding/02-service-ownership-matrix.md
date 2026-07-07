# Service Ownership Matrix

Use this matrix to decide where new feature work belongs before implementation starts.

| Area | Primary owner service | Common secondary owners |
|---|---|---|
| Browser pages, navigation, PWA, BFF routes | `apps/web` | `api-gateway` |
| Public HTTP API and auth gates | `services/api-gateway` | `topology`, `alerts`, `forensics`, `recordings` |
| Inventory, devices, mappings, runtime convergence | `services/topology` | `runtime-config-refresher`, `api-gateway` |
| Alerts ingest and notification delivery | `services/alerts` | `api-gateway`, storage backend |
| Analytics ingest and KPI queries | `services/analytics` | `api-gateway`, Redis producers |
| Forensics task flow and processor callbacks | `services/forensics` | `api-gateway`, `apps/web` |
| Recording metadata and playback URLs | `services/recordings` | `api-gateway`, storage backend |
| Watchlist entities, uploads, and scan pipeline | `services/watchlist` | `alerts`, storage backend |
| Reports generation and summary output | `services/reports` | storage backend, SMTP, optional LLM |
| Browser live signaling and media auth | `services/api-gateway` | `signaling`, `mqtt-bridge`, `live-transcoder`, MediaMTX |
| SD/HD live media runtime | MediaMTX + `live-transcoder` + `api-gateway` | `cloud-processor`, `signaling` |
| MQTT bridge behavior | `services/mqtt-bridge` | `signaling`, `cloud-processor`, `topology` |
| Runtime config rendering | `services/runtime-config-refresher` | `topology`, `live-transcoder`, broker/runtime targets |

## Ownership rules

- Do not place browser-visible policy logic into the web app if the same policy must be enforced server-side.
- Do not place machine-ingest auth logic into domain services if the gateway owns ingress trust resolution.
- Do not place storage-provider logic directly into feature services when it belongs in shared abstraction.
- Do not add new realtime paths without deciding who owns:
  - producer contract
  - channel or topic naming
  - authorization
  - retention
  - browser subscription behavior

## Common multi-service feature patterns

- UI + API + domain service
  - most product-facing features
- gateway + storage-backed service
  - alerts, recordings, watchlist, reports
- gateway + topology + runtime-config
  - inventory, device lifecycle, convergence features
- gateway + realtime + browser
  - live, alerts, analytics, forensics progress
- external ingest + gateway + domain service
  - machine integrations

## When a new microservice is justified

A new microservice should only be proposed when at least one is true:

- the feature has a distinct runtime boundary
- it has a clearly different scaling profile
- it has isolated dependency/security requirements
- it introduces a separable external contract
- it would otherwise overload an existing service boundary

If none of those are true, prefer extending an existing service.
