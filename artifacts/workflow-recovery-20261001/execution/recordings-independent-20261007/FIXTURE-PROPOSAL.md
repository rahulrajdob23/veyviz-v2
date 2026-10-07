# Minimal linked playback fixture — parent review before writes

Status: proposed only. No fixture, search, policy, camera, grant, callback or remote write executed by this chat. Target is `veyviz-staging`, tenant `gated-community`. Candidate rollout is parent-owned and not established by these browser observations.

Reuse the existing synthetic media and person. Do not create identities, expand grants, mint certificates, change real visits/cameras/policies, claim the shared AI inbox, or send WhatsApp/email. Parent must verify the native downstream effects below before authorizing the individual fixture writes.

## Exact retained inputs

| Input | Value |
|---|---|
| Recording | `workflow-owner-20261002-fde507d6-recording` |
| Camera | `workflow-owner-20261002-fde507d6-camera` |
| Site | `workflow-owner-20261002-fde507d6-site` |
| Agent/floor | `workflow-owner-20261002-fde507d6-floor` |
| Zone | `workflow-owner-20261002-fde507d6-zone` |
| Person | `workflow-face-20261002-b2923808-person` |
| Clip interval | `2026-10-02T01:58:56.156Z` to `2026-10-02T01:59:12.623Z` |
| Fixture event time | `2026-10-02T01:59:01.156Z` / `1790906341156` / offset **5 seconds** |
| Local MP4 | `../fixtures/synthetic-people-vehicles.mp4` |
| MP4 bytes | **4,392,489** |
| MP4 SHA256 | `bfd684df43fb5997bc52dbcdfb9706578048cf6e252f8bcce6bc3a48b6290f5f` |
| Historical upload/readback receipt | `../owners/staging-machine-recording.json` |
| Existing human player | `/web-api/media/recordings/workflow-owner-20261002-fde507d6-recording/clip` |

The local file hash and byte count were independently checked. Historical remote byte verification is retained evidence; no new remote hash is claimed. Browser screenshots/currentTime prove current decoded playback, not byte identity. Owner storage references must be resolved through authorized metadata and held in memory; never place signed URLs, storage credentials or raw object references in the report.

## 1. One LPR recognition referencing the existing recording

Entry: machine `POST /api/lpr/recognitions` at the existing approved ingest host. Gateway guard requires `lpr.recognitions.ingest` and the resolved camera scope. Native owner command is `lpr.recognitions.ingest`; native outbox event is `lpr.recognition.ingest.requested`. Read the materialized visit through the actual LPR page and select it; do not alter its decision/policy.

Body template (placeholders are dependencies, not values to submit):

```json
{
  "timestamp": 1790906341156,
  "camera": {"id": "workflow-owner-20261002-fde507d6-camera"},
  "agent": {"id": "workflow-owner-20261002-fde507d6-floor"},
  "zone": {"id": "workflow-owner-20261002-fde507d6-zone"},
  "plate": {"text": "VPLAY261007", "confidence": 1},
  "snapshot": {"bucket": "<owner-issued snapshot bucket>", "objectKey": "<owner-issued snapshot object key>"},
  "recording": {
    "id": "workflow-owner-20261002-fde507d6-recording",
    "publicUrl": "<owner-private canonical recording URI>",
    "durationSeconds": 16.466667,
    "mimeType": "video/mp4"
  }
}
```

Required preflight:

1. Parent admits and verifies the candidate Gateway contract. In source `ca3e0df5d75328ddda6256c5b43eadce64235e09`, `LprMediaPointerSchema` strips unknown `recording.id`; candidate `6d719c83e979f575fd2cee88fc4d15ce2a5c3244` preserves a validated opaque ID. `publicUrl` is still required. Do not submit to an unverified old contract or invent a public link.
2. Resolve canonical Topology camera/agent/site and machine camera scope. Gateway canonicalization must agree with the native camera readback; do not infer this from names.
3. Locate an **already-approved** mTLS/service client with `lpr.recognitions.ingest`. The retained fde507d6 client was created for `recordings_ingest` / `recordings.ingest.write` only; it is not evidence of LPR authority.
4. Read current matching vehicle policies for normalized `VPLAY261007`, tenant and event timestamp. Native matching includes enabled policies without expiry or expiry >= event time. Require no match and verify the downstream event chain has no alert, notification, delivery or gate-action effect before posting. A zero policy count on one UI page is insufficient. If any effect is possible, hold the write; do not change a policy to force the test.
5. Snapshot is mandatory. Reuse a real, authorized owner thumbnail if its typed media reference is available. Otherwise derive one actual image at 5 seconds from the retained MP4, record its real hash/bytes, request one owner-issued upload through `POST /api/media/alerts/upload-url` with an already-authorized `alerts.ingest.write` client scoped to this camera, and upload only those bytes into a new synthetic namespace. This is an upload request only: **do not ingest an Alert through `/api/media/alerts`**. If no permitted thumbnail/upload capability exists, snapshot creation remains blocked; never invent snapshot bytes/hash or broaden the fde client.

Finite intended durable effects: upload authorization/object if needed; one native recognition command receipt/outbox; one recognition projection; one synthetic visit projection; native audit/deduplication effects. The HTTP DTO does not expose `sourceEventId`; native materializer derives it from tenant/camera/agent/plate/time. Keep these values fixed and read the receipt/visit before retrying. Do not use rebuild/backfill.

## 2. One genuine Face Search and one declared synthetic owner callback

Use actual Recordings **Send to Forensics**, select the existing synthetic person, then **Run Backward Search** once. Human route `POST /web-api/forensics/searches` forwards Gateway `/api/forensics/searches`, permission `forensics.searches.execute`, native `forensics.searches.start`. Its strict source uses the existing recording/camera/site/zone. No Watchlist edits or new person.

```json
{
  "personIds": ["workflow-face-20261002-b2923808-person"],
  "source": {
    "type": "recording",
    "recordingId": "workflow-owner-20261002-fde507d6-recording",
    "cameraId": "workflow-owner-20261002-fde507d6-camera",
    "siteId": "workflow-owner-20261002-fde507d6-site",
    "zoneId": "workflow-owner-20261002-fde507d6-zone"
  }
}
```

Read **actual returned** search/task IDs. Native callback `/api/forensics/callbacks/search-results` requires `forensics.callbacks.write`, a client principal, tenant-configured callback identity, and actual owner task association; it forwards `forensics.callbacks.ingest`. Use only an already-approved matching callback client. Owner checks `FORENSICS_CALLBACK_CLIENT_IDS_BY_TENANT_JSON` or `FORENSICS_CALLBACK_CLIENT_ID`; no configured or matching client means hold. Never use a human token as a callback client or fabricate search/task/processor claims.

One proposed callback after that preflight:

```json
{
  "searchId": "<actual created search id>",
  "taskId": "<actual owner task id>",
  "status": "done",
  "results": [{
    "id": "workflow-playback-20261007-result",
    "personId": "workflow-face-20261002-b2923808-person",
    "capturedAt": "2026-10-02T01:59:01.156Z",
    "cameraId": "workflow-owner-20261002-fde507d6-camera",
    "siteId": "workflow-owner-20261002-fde507d6-site",
    "zoneId": "workflow-owner-20261002-fde507d6-zone",
    "recordingUrl": "<same owner-private canonical recording URI>",
    "description": "SYNTHETIC playback acceptance fixture; no inference accuracy claim"
  }]
}
```

Callback schema allows `recordingUrl` through passthrough; native evidence protection accepts only tenant-owned storage references and rewrites the result to the private `/web-api/media/forensics/{searchId}/evidence` proxy. When source owner interval and exact object identity agree, `items/{index}/recordingUrl` receives **`#t=5`**. Verify that persisted relation, actual **Open recording** UI click, decoded frame, initial offset tolerance and position advance. A callback success code alone does not pass V02.

Finite intended effects: one search/task, owner audit/outbox and processor dispatch, one accepted callback/result, realtime publication and evidence reads. Parent must qualify the whole dispatch/event chain for zero external sends before starting the search. No broad `/api/ai-jobs/claim`: its contract has no exact-job selector and could consume another task. If the existing processor cannot accept this exact task/callback safely, this remains a concrete assignment dependency. Historical b292 search HTTP500 is prior evidence, not current reproduction.

## Optional synthetic Dashboard linkage

Historical fde camera registration omitted `zoneId`; current Dashboard displays its zone with **No cameras in this zone**. Parent may review one `POST /web-api/cameras/register` / Gateway `/api/cameras/register`, human `camera.registry.write`, native `cameras.upsert`, setting only that existing synthetic camera's `zoneId` to the existing fde zone. Capture the current owner preimage and preserve all other writable fields. Verify no stream/AI/gate side effect and an exact typed inverse before execution. Do not change real topology. This repair does not itself prove Dashboard playback.

## Remaining acceptance boundary

This proposal covers minimal LPR and Face Search linkage; Alerts same-asset playback still requires a separately qualified owner fixture/event with proven no-send effects. No Alert creation is proposed here. V05 additionally needs a confirmed isolated browser authentication session and authorized fresh denied/range evidence; shared SSO logout is held because it can terminate another chat's session. V08 hidden/background transitions, slow network and native/device proofs remain open. Browser visibility calls here returned false and document visibility stayed visible, so no background proof is inferred.

Parent owns candidate admission, fixture review/execution and exact cleanup. Retain native audit/receipts; no database deletes or guessed cleanup endpoints. This artifact is concrete preparation, not an accepted workflow or authorization request to the human.

Source references: `services/api-gateway/src/dto/lpr.dto.ts`; `services/api-gateway/src/auth/internal-or-service-client-media-ingest.guard.ts`; `services/lpr/src/domains/lpr-write.controller.ts`; `services/lpr/src/domains/lpr-recognition-materializer.service.ts`; `services/api-gateway/src/api/forensics/forensics.controller.ts`; `services/api-gateway/src/dto/forensics.dto.ts`; `services/forensics/src/domains/forensics/forensics-owner.facade.ts`; `services/forensics/src/domains/forensics/forensics-evidence.ts`; `libs/contracts/src/ai-wakeup-v1.ts`.
