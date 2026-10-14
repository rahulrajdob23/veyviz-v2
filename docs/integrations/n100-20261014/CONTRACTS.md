# Wire contract and validation notes

All source links here are within the pinned package. Hostname examples use `https://ingest-staging.veyviz.com/ingest-api`; the actual client bundle endpoint is authoritative and remains NOT_ISSUED in this package. HTTP controller paths omit the ingress prefix. Machine requests use their authorized service certificate and tenant/camera scope. Do not send human sessions, private key contents, or Product internal tokens. Ingress identity headers are set by trusted ingress, never by an adapter to self-assert authentication.

## Routes and exact permissions

| Controller route | Capability | Additional checks |
| --- | --- | --- |
| GET `/api/topology/snapshot` | `topology.sync.read` | Service-client principal; `includeMeasurementConfig=true` is supported |
| GET `/api/topology/changes` | `topology.sync.read` | Service-client; `after`, `limit` 1–500, optional `entityTypes`, optional `includeMeasurementConfig=true` |
| GET `/api/topology/ai-sync/association` | Either `topology.sync.read` or `topology.calibration_readiness.write` | Service-client mTLS, authenticated tenant, enabled current Topology association |
| POST `/api/topology/ai-sync/applied` | `topology.sync.read` | Current tenant/client/association version; **family must be topology** |
| POST `/api/topology/ai-sync/readiness` | `topology.calibration_readiness.write` | Current enabled Topology association binding |
| POST `/api/topology/calibration-readiness` | `topology.calibration_readiness.write` | Service-client; registered camera identity and current publication checks |
| POST `/api/topology/ai-rule-measurements` | `topology.ai_rule_measurements.ingest` | Service-client-only ingress and allowed canonical camera scope |
| GET `/api/watchlist/snapshot` | `watchlist.sync.read` | Service-client principal |
| GET `/api/watchlist/changes` | `watchlist.sync.read` | Service-client; `after` nonempty, `limit` 1–500 |
| POST `/api/media/alerts/upload-url` | `alerts.ingest.write` | Machine ingest guard; configured Alerts bucket and owner policy |
| POST `/api/media/alerts` | `alerts.ingest.write` | Machine ingest guard, permitted camera, Alerts media-owner bucket policy |
| POST `/api/forensics/callbacks/search-results` | `forensics.callbacks.write` | Client principal; `AI_SERVICE_DEPLOYMENT_MODE=cloud`; owner tenant/search/task checks |
| POST `/api/forensics/webhook` | `forensics.callbacks.write` | Alias with the same callback validator and guards |

Human Forensics search/view permissions are separate: Product search execution uses `forensics.searches.execute`; search reads/evidence use their owner read authorization. The N100 adapter does not need a human session to impersonate the search initiator. Missing grants, wrong tenant or association, and disallowed cameras must be exercised with current issued actors before acceptance.

See [machine ingest guard](reference/services/api-gateway/src/auth/internal-or-service-client-media-ingest.guard.ts), [AI sync service](reference/services/api-gateway/src/api/topology/ai-sync.service.ts), and each controller in `reference/`. Optional source/purpose labels are not substitutes for exact capability IDs.

## Count

Authority: [ai-rule-measurements.ts](source/libs/shared/src/domain/ai-rule-measurements.ts), [ai-rule-criteria.ts](source/libs/shared/src/domain/ai-rule-criteria.ts), [camera-calibration.ts](source/libs/shared/src/domain/camera-calibration.ts).

`AiRuleCountMeasurementSchema` is strict, including its strict `evidenceRefs` object. Required correlation fields: `tenantId`, `siteId`, `cameraId`, `registryId`, `agentId`, positive integer `calibrationVersion`, `topologyCursor`, `ruleId`, `geometryId`, `criteriaHash`, `criteriaRevisionId`, `eventId`, `occurredAt`, `sourceStreamName`, `sourceMessageId`. Count fields: `kind="count_data"`, `intent="count_zone"`, nonnegative integer `occupancy`, nonnegative integer `subjectCount`. `objectClass` defaults to `person`; alternatives are `vehicle`, `bag`, `any`.

Optional: `cameraName`, `zoneId`, `zoneName`, trimmed `observationId` (1–200), `evidenceRefs`. `occurredAt` is a Zod datetime with offset allowed. Criteria hash is `sha256:` plus 64 lowercase hexadecimal characters. Evidence fields are `frameRefId`, `clipRefId`, `snapshotRefId`, and up to 128 `trackRefIds`; each is an opaque Hub identifier of 1–128 characters matching `[A-Za-z0-9][A-Za-z0-9._-]*`, and cannot end in a known media extension. URLs, storage paths and invented media IDs are not evidence references.

Geometry/hash/revision must be fetched from active owner criteria. Schema-valid synthetic hashes and IDs cannot authorize a measurement. Preserve the exact event for idempotent retry; use a distinct event/source-message/observation identity for the zero observation. An HTTP 2xx alone is insufficient: inspect `data.accepted` and downstream receipt.

Gateway source success shape is `{data:{accepted:true,eventId,downstream}}`; Topology rejection is `{data:{accepted:false,reason,eventId}}`. Downstream is owner output, not an arbitrary guaranteed fixed schema. See [measurement service](reference/services/api-gateway/src/api/topology/ai-rule-measurements.service.ts). No new v1 response validator is asserted by this document.

## Assignment and applied ACK

Authority: [ai-wakeup-v1.ts](source/libs/contracts/src/ai-wakeup-v1.ts), [report owner](reference/services/topology/src/services/ai-sync-report.service.ts).

Assignment is a strict object with `association`, `connector`, `mqttSubscription`, `localRelay`, `aiWorker`, `cameraInput`, `appliedConfiguration`, `result`, `evidence`, `pendingJobs`, `effectiveMode`. Association requires tenant/connector/client IDs, positive safe-integer `associationVersion`, and boolean `enabled`. Every component requires `state` (`ready`, `waiting`, `unavailable`, `unknown`), `observedAt` (offset datetime or null), and positive safe-integer `staleAfterMs`; optional `reason` is a route ID. `ready` requires non-null observation time. `pendingJobs` is a nonnegative safe integer; mode is `mqtt_wakeup`, `https_fallback`, or `unavailable`.

Aggregate ordering uses the newest observed component timestamp, or receipt time if all timestamps are null. Identical reports return `{accepted:true,idempotent:true}`; accepted new reports return `{accepted:true,idempotent:false}`. Changed equal-order or older reports conflict (409). Component staleness display and aggregate ordering are separate assertions.

Association GET returns the Topology association directly. Its internal source schema permits omitted `connectorAgentId`, while `AiConnectorAssociationSchema` used inside assignment readiness requires it. Do not guess an agent to fill a missing response: obtain the current complete trusted binding from the Product operator. GET is a current-owner read, not a caller-owned configuration.

ACK requires tenant/connector/client routing, association version, family, `revision`, `cursor`, and `status` (`applied`, `rejected`); rejected requires `reason`. Shared enum includes other families but this route only supports `topology`. Owner ACK cursor must be canonical decimal within the safe-integer range and retained/current event range; stale cursor yields 410 with `topology_cursor_expired`. Fetch a fresh snapshot; do not fabricate/increment a cursor. Save the owner's supplied revision unchanged.

MQTT topic is `tenants/{tenantId}/agents/{connectorAgentId}/ai-notices/{serviceClientId}` from the current trusted enabled association. Notices are bounded to 2048 UTF-8 bytes, QoS 1, non-retained, expiry after creation and current at processing time. They signal fetch; they do not carry secrets, stream URLs or full configuration. Broker, TLS identity references, optional assigned client ID and session settings must come from the actual bundle. A reference relay's generated client ID is not a mandatory fixed assignment. Watchlist transport/relay support needs an actual runtime receipt; a shared family enum or Topology-only reference relay does not prove it.

## Camera readiness and application receipt

Authority: [camera-calibration.ts](source/libs/shared/src/domain/camera-calibration.ts), [camera readiness owner](reference/services/topology/src/services/camera-calibration-readiness.service.ts).

Strict request requires `siteId`, `agentId`, `cameraId`, `registryId`, `status`, nullable positive integer `calibrationVersion`, `topologyCursor`, `checkedAt`. Status: `ready`, `blocked`, `stale`, `error`. `streamVariant` defaults to `hd_ai` (`sd`, `hd`, `hd_ai`, `viewer_hd`). Optional tenant, processor receipt, rule readiness, worker/source/model metadata; arrays of errors/warnings/rule readiness default empty. Gateway overwrites `workerId` with the authenticated client ID.

Runtime checks go beyond Zod: identities must match the registered camera; ready requires current published calibration; checked time cannot be future; `appliedAt` and `processorGeneration` appear together; application time cannot be future or after checked time. Application receipt requires ready state and a valid decimal cursor at or after the current calibration/criteria publication and no later than the latest Topology event. Schema-optional receipt fields do not guarantee activation.

Rule readiness requires `ruleId`, `geometryId`, `intent`, `status`. Optional criteria revision/hash, AI geometry hash, checked time; metric kinds default empty. Hashes are `sha256:` plus 64 lowercase hex characters. Ready rules supplying criteria identity must match active current owner criteria. Use `count_zone` and `supportedMetricKinds:["count"]` for the issued Count rule. Response is `{data:<CameraCalibrationReadinessSchema>}` with authenticated tenant and received time. Older/changed equal-time reports can conflict. The human GET response includes `latest`, `latestForPublished`, `publishedCalibrationVersion`, `items` under `data`; it is not a client certificate write permission.

## Alert/Watchlist

Authority: [media DTO](source/services/api-gateway/src/dto/media.dto.ts), [upload contract](source/libs/contracts/src/private-media.ts), [Watchlist queries](source/services/api-gateway/src/dto/watchlist.dto.ts), [sync types](source/libs/shared/src/types.ts), [Alerts ingest mapping](reference/services/alerts/src/domains/alerts/alerts.service.ts).

Snapshot sync contains `people`, optional `policy` and `nextCursor`; changes contains `changes` and optional `nextCursor` (see exact `WatchlistSyncSnapshot` and `WatchlistSyncChangesResponse` types). Preserve enabled/disabled state and person/policy revisions. Cursors are owner values; no Watchlist ACK endpoint is promised here.

Alert upload request: `alertId` (trimmed 1–160, `[A-Za-z0-9_.:-]+`), kind default `snapshot` (`snapshot`, `alertRecording`), `contentType` (`image/jpeg`, `image/png`, `image/webp`, `video/mp4`), optional filename (trimmed 1–180), optional TTL integer 60–900 seconds. Owner returns bucket/objectKey/uploadUrl, `method:"PUT"`, `expiresAt`, `expiresInSeconds`, exact Content-Type header and `alertMedia:{bucket,objectKey}`. Upload the bytes with the issued headers before ingest; persist the durable locator, never a signed URL. The owner reserves `tenants/{tenantId}/alerts/{alertId}/{filename}`. Actual bucket/expiry/signing receipt is not supplied here. Upload grant creation alone does not prove object completion or retention.

Alert ingest requires `alertId`, nonempty `type`, integer `timestamp` (JavaScript milliseconds used by the owner), `camera`, `floor`, `zone` each with nonempty `id`, and `snapshot:{bucket,objectKey}`; optional severity/category/recording/watchlist person/metadata. Media metadata supports optional publicUrl, sizeBytes, durationSeconds; omit publicUrl for private objects. Gateway media schemas strip unknown top-level keys rather than rejecting them. Watchlist match uses type `watchlist_match`, `watchlistPerson.id`, and `metadata.similarity` (or owner-supported `score`). Owner maps metadata into the alert payload. Historical provenance keys are `watchlistThresholdApplied`, `watchlistThresholdSource`, `profileRevision`, `matcherVersion`; current owner threshold still decides admission. An illustrative score or threshold is not an accuracy target. Alert retry and projection outcomes require owner/UI receipts; this package promises no generic success envelope for suppression.

Alert upload permission **does not authorize Forensics evidence writes**.

## Forensics HTTPS dispatch/callback

Authority: [processor adapter](reference/services/forensics/src/services/processor-adapter.service.ts), [Gateway callback](adapter-contracts/forensics-gateway-callback.ts), [owner callback/source/person schemas](source/services/forensics/src/services/forensics.types.ts), [protected evidence reader](reference/services/forensics/src/domains/forensics/forensics-evidence.ts).

Product POSTs `searchId`, `taskId`, `tenantId`, optional requestId, callbackUrl, source and person. Registered recording source includes owner recording ID, HTTPS processing URL and camera identity; retain supplied `recordingInterval` (`from`,`to`,`basis:"recordings_owner"`) exactly. Person has personId/name/faceUrl and optional faceLabel/riskLevel/similarityThreshold. Default path is `/api/forensics/searches`; an approved exact processor endpoint may override it. Request headers include JSON Content-Type, optional configured bearer and `x-veyviz-tenant-id`. A dispatch bearer protects the N100 listener; it is not the callback's Product client certificate.

Configuration names: `FORENSICS_PROCESSOR_ENABLED`, `FORENSICS_PROCESSOR_BASE_URL`, `FORENSICS_ALLOWED_PROCESSOR_BASE_URLS`, `FORENSICS_PROCESSOR_CALLBACK_BASE_URL`, `FORENSICS_ALLOWED_SOURCE_HOSTS`, `FORENSICS_PROCESSOR_BEARER_TOKEN` or `_FILE`, timeout/retries. Default adapter timeout is 15000 ms and retries is 1. Use only protected credential references in a handoff. No reachable ingress/allowlist/configuration has been certified here. Do not enable the separate AI-inbox path to satisfy this flow.

Product accepts any response with `response.ok`; it recognizes external job ID from `job_id`, then `opId`, then `taskId`, trimming the selected string. The adapter itself does not demand HTTP 202 or prove durable admission. External N100 acceptance should return 202 with stable job_id and demonstrate its durability independently; same/conflicting jobs need explicit receipts.

Callback requires nonempty `searchId`, status `queued|running|done|error`, and at least one of taskId/opId/job_id. Use exact dispatched taskId plus stable eventId/dedupeKey and job_id. Gateway is passthrough and result objects are passthrough; the owner additionally limits IDs to 200, text to 2000 and evidence URLs to 4096 and validates secure URLs/owner bindings. Per-result required personId; optional id/externalId/personName/confidence/capturedAt/cameraId/name/zone/site/frameUrl/snippetUrl/description plus owner-supported provenance fields. Empty done results are a valid schema example; they do not prove negative processing. Preserve exact known person, task, camera and source timing. Do not invent frame offsets.

`frameUrl`/`snippetUrl` callback URL acceptance is broader than viewer compatibility. The current protected reader resolves `gs://bucket/object` or `https://storage.googleapis.com/bucket/object`, without credentials or port, and only object keys beginning `tenants/{tenantId}/` or `{tenantId}/`, with no traversal/backslashes. Owner callback secure-URL fields require HTTPS; prefer the HTTPS GCS locator for a callback that satisfies both validators and the reader. Objects remain private. Arbitrary external image hosts will not render through this reader. There is no dedicated Forensics upload endpoint in this package. Select an authorized task/result scoped storage publisher before positive evidence acceptance; no broad service-account key or Alert grant substitution.

## Errors and response handling

Gateway Zod failures become HTTP 400 `application/problem+json`; common fields are `type`, `title`, `status`, optional `detail`, `instance`, `traceId`, `errors`, `code`. All error responses set `Cache-Control:no-store`. Titles/details can be localized; do not match English text as a protocol key. Owner-stated non-server `code` survives; server error details/codes are scrubbed. See [problem filter](reference/services/api-gateway/src/common/problem.filter.ts).

Preserve HTTP status and full redacted body in evidence. Differentiate schema 400, identity/grant 401/403, owner 404/410, conflict 409 and unavailable 503. Some domain refusals are accepted HTTP responses with an explicit false/suppression outcome. Do not infer an accepted effect from 2xx, a callback `done` string, or a documented URL. For terminal/cancelled Forensics callbacks, actual documented owner outcome is required; no unobserved status promise is made here.
