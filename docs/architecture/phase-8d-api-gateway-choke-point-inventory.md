# Phase 8D API Gateway Choke Point Inventory

Objective: inventory API Gateway choke points across route groups, controllers, cross-domain imports, Mongoose models, Redis publishers, direct client sends, business logic in gateway, and domain logic move candidates.

liveMutationPerformed: false
productionReady: false
gatewayChokePointStatus: critical

## Gateway Choke Point Findings

The API gateway is a critical choke point. The highest-risk finding is not direct database ownership: the Mongoose probe found no direct `MongooseModule`, `@InjectModel`, or `Model<` usage under `services/api-gateway/src`. The risk is the gateway's breadth and behavior: it owns large route bundles, cross-domain service imports, Redis-backed state, realtime fanout, raw forensics RPC sends, and several domain state machines.

Thin gateway responsibilities remain limited to auth, tenant resolution, permission checks, routing, validation, and error translation. Phase 8D found multiple gateway responsibilities beyond that boundary.

## Route Groups

Route groups are assembled in `services/api-gateway/src/api-domain.module.ts`.

| Group | Source | Choke point |
| --- | --- | --- |
| core | `api-domain.module.ts:131` | Health, dashboard, legal, websocket ticketing, realtime fanout, live lease stores, RTSP auth, and internal media/live-transcoder endpoints share one core bundle. |
| alerts | `api-domain.module.ts:153` | Alert CRUD, alert taxonomy, media ingest, and heartbeat ingest are exposed together. |
| topology | `api-domain.module.ts:169` | The largest bundle: agents, cameras, live, live state, sites, zones, features, polygons, IAM, device, service clients, Redis publishers, integrations, topology sync, calibration, and AI rule surfaces. |
| recordings | `api-domain.module.ts:219` | Recordings listing, signed URL translation, metadata lookup for forensics, and delete routing. |
| watchlist | `api-domain.module.ts:224` | Watchlist CRUD, snapshots, changes, and alert policy management. |
| forensics | `api-domain.module.ts:229` | Search orchestration crosses watchlist, recordings, camera permissions, audit, and realtime fanout. |
| reports | `api-domain.module.ts:238` | Report validation, recipient policy checks, settings projection, and report RPC routing. |
| analytics | `api-domain.module.ts:243` | Analytics, LPR, and operations-ledger surfaces with object authorization in gateway code. |

## Direct Business Controllers

The gateway contains controller/service logic that goes beyond routing:

| Surface | Source | Finding |
| --- | --- | --- |
| Forensics search | `api/forensics/forensics.service.ts:177` | Hydrates watchlist people, resolves recording or URL sources, enforces camera permission scope, issues internal service JWTs, maps responses, records audit, and publishes realtime updates. |
| Live stream access | `api/live/live.service.ts:111` | Enriches camera rows with media readiness, computes stream capabilities, authorizes camera access, and issues RTSP read access. |
| HD live leases | `api/live/live-hd-lease.service.ts:68` | Creates, renews, releases, aggregates, prunes, and sends connector HD warm-control requests. |
| SD transcode leases | `api/live/live-sd-transcode-lease.service.ts:56` | Creates, renews, releases, aggregates, and prunes SD H264 transcode lease state. |
| Device lifecycle | `api/device/device.service.ts:177` | Handles enrollment, certificates, mappings, publish tickets, revocation, delete cleanup, and connector URL projection. |
| Reports recipient policy | `api/reports/reports.controller.ts:234` | Enforces tenant recipient policy before report execution and upload. |
| IAM administration | `api/iam/iam.controller.ts:150` | Exposes role, permission, binding, revocation, audit, and session administration endpoints. |
| Service clients | `api/service-clients/service-clients.service.ts:269` | Bridges service-client lifecycle and sync settings across topology and watchlist downstreams. |
| Redis publishers | `api/redis-publishers/redis-publishers.service.ts:26` | Bridges Redis publisher lifecycle, handoff metadata, ACL fragment, and CA certificate commands. |

## Cross-Domain Imports

Observed cross-domain imports:

| Source | Import | Concern |
| --- | --- | --- |
| `api/forensics/forensics.service.ts:26` | `CamerasService` from cameras | Forensics depends directly on camera domain service code. |
| `api/forensics/forensics.service.ts:27` | `RecordingsService` from recordings | Forensics depends directly on recordings metadata and signed URL helpers. |
| `api/forensics/forensics.service.ts:28` | `WatchlistService` from watchlist | Forensics hydrates watchlist people before dispatching searches. |
| `api/lpr/lpr.controller.ts:5` | `AnalyticsService` from analytics | LPR controller routes directly through analytics service implementation. |
| `api/internal/live-transcoder.controller.ts:13` | `LiveHdLeaseService` from live | Internal transcoder endpoint invokes live lease domain service directly. |
| `api/internal/iam-bootstrap.controller.ts:11` | `IamService` from IAM | Internal bootstrap endpoint invokes IAM service directly. |
| `api/cameras/cameras.controller.ts:23` | `IamService` from IAM | Camera registration flow invokes IAM service from another gateway domain. |
| `api/integrations/integrations.controller.ts:11` | `ServiceClientsService` from service clients | Integration settings are coupled to service-client implementation. |
| `api/ws/ws-ticket.service.ts:16` | `LiveService` from live | Websocket ticket issuance depends on live stream authorization. |

## Mongoose Models In Gateway

None found. Required probe:

```text
rg -n "MongooseModule|@InjectModel|Model<" services/api-gateway/src
```

The command returned no matches.

## Redis Publishers In Gateway

| Surface | Source | Finding |
| --- | --- | --- |
| Realtime Redis fanout setup | `ws/realtime-ws.service.ts:92` | Gateway creates Redis subscriber and publisher clients for realtime fanout. |
| Forensics realtime publish | `ws/realtime-ws.service.ts:208` | Gateway publishes forensics realtime events through Redis fanout. |
| Websocket ticket replay prevention | `ws/ws-ticket-store.ts:89` | Gateway stores one-time ticket identifiers in Redis. |
| HD lease store | `services/live-hd-lease-redis.store.ts:55` | Gateway stores and indexes HD live lease state in Redis. |
| SD transcode lease store | `services/live-sd-transcode-lease-redis.store.ts:56` | Gateway stores and indexes SD transcode lease state in Redis. |
| API rate limiting | `common/rate-limit.service.ts:72` | Gateway tracks request counters and expiries in Redis. This is acceptable when scoped to gateway protection. |
| Redis publisher lifecycle | `api/redis-publishers/redis-publishers.service.ts:45` | Gateway exposes and bridges external publisher lifecycle commands. |

## Direct Client Sends

Required probe:

```text
rg -n "client\.send\(" services/api-gateway/src
```

Observed direct sends:

| Source | Send | Concern |
| --- | --- | --- |
| `ws/realtime-ws.service.ts:173` | `client.send(data)` | Gateway owns websocket fanout delivery loop. |
| `api/forensics/forensics.service.ts:260` | `this.client.send({ cmd: 'forensics.searches.start' }, payload)` | Raw forensics RPC send is embedded after gateway-side hydration and authorization. |
| `api/forensics/forensics.service.ts:309` | `this.client.send({ cmd: 'forensics.searches.get' }, payload)` | Raw forensics RPC send is embedded before gateway-side scope filtering. |
| `api/forensics/forensics.service.ts:392` | `this.client.send({ cmd: 'forensics.callbacks.ingest' }, payload)` | Raw callback RPC send is embedded before gateway-side mapped status publish. |

## Domain Logic Move Candidates

| Candidate | Current source | Target boundary |
| --- | --- | --- |
| Move forensics search hydration, source resolution, result mapping, audit enrichment, and realtime publishing behind a forensics facade. | `api/forensics/forensics.service.ts:177` | forensics-service |
| Move HD lease state machine and connector warm-control decisions out of gateway. | `api/live/live-hd-lease.service.ts:68` | live or media-control service |
| Move SD transcode lease state machine out of gateway. | `api/live/live-sd-transcode-lease.service.ts:56` | live or transcode-control service |
| Move camera stream readiness enrichment, stream capability projection, and RTSP ticket orchestration behind live APIs. | `api/live/live.service.ts:111` | live-service |
| Move device certificate lifecycle, mapping mutation, publish-ticket, delete cleanup, and connector projection behind topology/device service. | `api/device/device.service.ts:177` | topology-service |
| Move report recipient allowlist and template-data policy into reports service contract. | `api/reports/reports.controller.ts:234` | reports-service |
| Move service-client topology/watchlist sync coordination behind a service-client ownership boundary. | `api/service-clients/service-clients.service.ts:269` | topology or service-client service |
| Move external Redis publisher lifecycle orchestration into topology or publisher-access service. | `api/redis-publishers/redis-publishers.service.ts:26` | topology-service |
| Move operations-ledger object authorization and analytics RPC orchestration behind analytics service. | `api/operations-ledger/operations-ledger.service.ts:491` | analytics-service |

## Required Remediation Phases

1. 8E forensics gateway extraction plan: define a forensics facade contract and move search orchestration, recordings/watchlist hydration, callback mapping, audit enrichment, and realtime publish responsibility out of the gateway.
2. 8F live lease and stream control extraction: move HD and SD lease state machines, Redis lease stores, stream readiness enrichment, and connector warm-control decisions behind live/media control services.
3. 8G topology, IAM, device, and service-client boundary hardening: separate topology, IAM, device, integrations, calibration, service-client, and external publisher lifecycle responsibilities from gateway routing.
4. 8H reports and analytics policy extraction: move report recipient policy, template policy, operations-ledger object authorization, LPR, and analytics orchestration behind domain-owned contracts.
5. 8I gateway thinness regression gates: add source guardrails for new gateway Mongoose models, Redis state ownership, raw direct RPC sends, cross-domain imports, and business policy expansion unless explicitly approved.

## What Was Not Changed

No source files under `services/api-gateway` were changed.

No auth or tenant middleware was changed.

No files under `apps/**` were changed.

No deployment files were changed.

No `package.json` changes were made.

No production or live mutation was performed.
