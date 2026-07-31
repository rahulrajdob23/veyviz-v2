# External Service Forensics Handoff

Date: 2026-04-15
Target environment: `https://hub.veyviz.com`
Tenant used in current live examples: `demo`
GCP project: `veyviz-phase-3`

Use this handoff when a third-party forensics processor needs to:

- receive retrospective search jobs from Veyviz Hub
- process one task per selected watchlist person
- call Veyviz Hub back with `queued`, `running`, `done`, or `error`
- make the initiating user see the update on the live Forensics page

For canonical schemas and broader machine-ingest rules, also read:

- [forensics-processor-integration-guide.md](./forensics-processor-integration-guide.md)
- [external-service-ingest-spec.md](./external-service-ingest-spec.md)
- [external-service-ingest-guide.md](./external-service-ingest-guide.md)

## 1. Exact Live Endpoints

| Purpose                               | Exact live URL                                                                     | Method | Who calls it                      |
| ------------------------------------- | ---------------------------------------------------------------------------------- | ------ | --------------------------------- |
| User starts a search                  | `https://hub.veyviz.com/api/forensics/searches`                                    | `POST` | browser-authenticated Veyviz user |
| External processor receives Hub tasks | `<your_processor_base_url>/api/forensics/searches`                                 | `POST` | Veyviz Hub                        |
| Canonical callback into Hub           | `https://hubingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results`   | `POST` | external processor                |
| Legacy callback alias                 | `https://hubingest.veyviz.com/ingest-api/api/forensics/webhook`                    | `POST` | external processor                |
| Admin bootstrap-token issue           | `https://hub.veyviz.com/web-api/service-clients/bootstrap-token`                   | `POST` | Veyviz admin                      |
| First certificate bootstrap           | `https://hubingest.veyviz.com/ingest-bootstrap/api/service-clients/bootstrap-cert` | `POST` | external processor                |
| Certificate rotation                  | `https://hubingest.veyviz.com/ingest-api/api/service-clients/rotate-cert`          | `POST` | external processor                |
| Human verification page               | `https://hub.veyviz.com/en/forensics`                                              | `GET`  | Veyviz user                       |

Important separation:

- `/api/forensics/searches` is the product route used by a signed-in Veyviz user
- `/ingest-api/api/forensics/...` is the machine callback path used by the external processor
- the external processor does not start searches directly from the browser path

Internal rollout note:

- Veyviz may persist and queue forensics work in a dedicated Hub-internal `forensics-db` service before jobs are handed to the processor.
- That internal queue/state layer is not part of the processor contract.
- The processor submission endpoint, callback URL, and callback identity requirements stay the same.

## 2. What Veyviz Must Hand Over

Before the processor team starts integration work, Veyviz must provide:

1. the processor base URL that Hub will call
2. the callback client id that Veyviz has configured in `FORENSICS_CALLBACK_CLIENT_ID`
3. a one-time bootstrap token for that callback client id
4. the permission grant `forensics.callbacks.write` for that callback client
5. the CA certificate returned during the bootstrap-token issue step
6. if Hub uses bearer auth on submission, the exact outbound auth requirement
7. if private GCP networking is used, the exact internal IP or internal hostname to target

If the processor is inside Veyviz-trusted GCP private networking, also confirm whether Veyviz has enabled the internal HTTP exception. That is only for Hub-to-processor submission. Processor-to-Hub callbacks still use the public `https://hubingest.veyviz.com/...` ingest path.

Important auth note:

- the callback path is not a browser login flow
- the callback path is not a Keycloak bearer-token flow
- the callback path uses a verified service-client certificate on `ingest-api`
- after mTLS verification, the gateway represents that machine identity internally as a `client` principal

## 3. Veyviz-Side Settings That Must Exist First

Veyviz operations must set these before the first live smoke test:

- `FORENSICS_PROCESSOR_BASE_URL`
- `FORENSICS_ALLOWED_PROCESSOR_BASE_URLS`
- `FORENSICS_PROCESSOR_CALLBACK_BASE_URL=https://hubingest.veyviz.com`
- `FORENSICS_CALLBACK_CLIENT_ID=<the dedicated processor callback client>`
- optional `FORENSICS_PROCESSOR_BEARER_TOKEN`

Private GCP exception:

- normal mode is `https://` for Hub-to-processor submission
- if the processor only exists on a private/internal GCP address, Veyviz can explicitly allow `http://` for that processor base
- use this only with a private/internal host or RFC1918 IP
- do not use public internet HTTP

The new opt-in switch for that exception is:

```env
FORENSICS_ALLOW_INTERNAL_HTTP_PROCESSOR_URLS=true
```

Current Veyviz infrastructure note:

- the current Hub VM is `veyviz-hub-vm-b`
- the current zone is `asia-south1-b`
- the current GCP project is `veyviz-phase-3`

That VM data matters only when Veyviz and the external team are wiring private GCP connectivity. It is not needed for the public callback flow.

## 4. Step-By-Step Connection Process

### 4.1 Expose the processor submission endpoint

Your processor must accept:

```text
POST <your_processor_base_url>/api/forensics/searches
```

The Hub sends one task per selected person.

Minimal example request body:

```json
{
  "searchId": "search-uuid",
  "taskId": "search-uuid:person-uuid:task-uuid",
  "tenantId": "demo",
  "callbackUrl": "https://hubingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results",
  "source": {
    "type": "recording",
    "recordingId": "recording-123",
    "url": "https://signed-source-url"
  },
  "person": {
    "personId": "person-123",
    "personName": "Alice",
    "faceUrl": "https://signed-face-url",
    "similarityThreshold": 0.45
  }
}
```

Return a `2xx` response quickly after the job is accepted. Do not hold the submission request open until the search completes.

Helpful submission response:

```json
{
  "accepted": true,
  "job_id": "vendor-job-123"
}
```

### 4.2 Bootstrap the callback certificate

The callback into Hub is certificate-authenticated machine traffic.

This is the exact auth model for the callback path:

1. the request reaches `ingest-api`
2. the edge forwards verified mTLS service-client headers
3. the gateway resolves the service-client certificate identity
4. the gateway treats that machine identity as a `client` principal
5. the callback client must have `forensics.callbacks.write`
6. the callback client id must equal `FORENSICS_CALLBACK_CLIENT_ID`

First, a Veyviz admin issues the one-time bootstrap token through:

```text
POST https://hub.veyviz.com/web-api/service-clients/bootstrap-token
```

Then the external processor generates its private key locally, creates a CSR, and exchanges the bootstrap token at:

```text
POST https://hubingest.veyviz.com/ingest-bootstrap/api/service-clients/bootstrap-cert
```

You can use the repo-local helper:

- [tools/external-service/service_client_bootstrap.py](../tools/external-service/service_client_bootstrap.py)

Example:

```powershell
python E:\Quadbridge\Veyviz\Veyviz_cctv_app\hub_dashboard\veyviz-hub\tools\external-service\service_client_bootstrap.py `
  --bootstrap-url https://hubingest.veyviz.com/ingest-bootstrap/api/service-clients/bootstrap-cert `
  --client-id your-callback-client-id `
  --bootstrap-token YOUR_ONE_TIME_BOOTSTRAP_TOKEN `
  --tenant-id demo `
  --output-dir .\service-client-material
```

Store these securely:

- `service-client.crt`
- `service-client.key`
- `service-client-ca.pem`

### 4.3 Accept the Hub task and keep the callback URL

When Hub submits the task:

- keep the `taskId` exactly as received
- keep `job_id` stable if you generate one
- keep the `callbackUrl` exactly as received from Hub
- do not replace it with `/en/...`, `/web-api/...`, or any browser route

For new work, Hub should call you with:

- `callbackUrl = https://hubingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results`

The legacy callback alias also works:

- `https://hubingest.veyviz.com/ingest-api/api/forensics/webhook`

### 4.4 Send callbacks back into Hub

Use your machine certificate on every callback request.

Canonical callback:

```powershell
curl --cert service-client.crt --key service-client.key --cacert service-client-ca.pem `
  -H "content-type: application/json" `
  -d "{\"searchId\":\"search-uuid\",\"taskId\":\"task-uuid\",\"status\":\"done\",\"results\":[{\"externalId\":\"vendor-result-1\",\"personId\":\"person-123\",\"personName\":\"Alice\",\"confidence\":0.91,\"capturedAt\":\"2026-04-15T10:30:00Z\",\"cameraId\":\"Gate-cam-01\",\"cameraName\":\"Gate Cam 01\",\"zoneId\":\"full_screen_cinemas_ground-entrance\",\"siteId\":\"full_screen_cinemas\",\"frameUrl\":\"https://processor.example.com/frame/1.jpg\",\"snippetUrl\":\"https://processor.example.com/snippet/1.mp4\",\"description\":\"Potential match near entrance\"}]}" `
  https://hubingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results
```

Public result payloads should use `frameUrl` and `snippetUrl` for evidence media. Do not add `recordingUrl` to the public callback DTO.

Error callback example:

```json
{
  "searchId": "search-uuid",
  "taskId": "task-uuid",
  "status": "error",
  "error": "face index unavailable"
}
```

Retry rules:

- reuse the same `taskId` or `job_id` when retrying the same logical callback
- keep callback progression monotonic
- do not send `running` after `done`

### 4.5 Verify the result in the live product

1. sign in to `https://hub.veyviz.com`
2. open `https://hub.veyviz.com/en/forensics`
3. start a search from the Veyviz UI
4. confirm the processor receives `POST <your_processor_base_url>/api/forensics/searches`
5. send a callback with the same `searchId` and `taskId`
6. confirm the search status updates in the browser

Expected user-visible behavior:

- the initiating browser session receives the update
- polling still works as fallback if websocket delivery is temporarily unavailable

## 5. Fastest Smoke Test

Use this short proof path for first integration:

1. Veyviz user starts a single-person search from the UI.
2. The processor logs the incoming `searchId`, `taskId`, and `callbackUrl`.
3. The processor immediately responds `202` with a stable `job_id`.
4. The processor sends one `running` callback.
5. The processor sends one `done` callback with one synthetic result item.
6. The Veyviz user confirms the search reaches `done` on `https://hub.veyviz.com/en/forensics`.

If you need a safe first callback before wiring a real job:

- keep a real `searchId` and `taskId` from a real Hub submission
- send a single synthetic `done` callback with one result
- do not invent a random `searchId` if you expect a success response

## 6. Expected Failure Meanings

| Status | Meaning                                                               | What the external processor should do           |
| ------ | --------------------------------------------------------------------- | ----------------------------------------------- |
| `400`  | malformed callback body or missing task identifier                    | fix the payload before retrying                 |
| `401`  | missing or invalid client certificate                                 | correct the machine certificate material        |
| `403`  | wrong callback client identity or missing `forensics.callbacks.write` | fix service-client identity or permission       |
| `404`  | unknown search or task                                                | usually stale or incorrect callback identifiers |
| `5xx`  | transient Hub failure                                                 | retry with the same `taskId` or `job_id`        |

For Hub-to-processor submission failures, Veyviz should first check:

- processor base URL
- processor allowlist
- internal HTTP exception setting if private GCP routing is used
- processor bearer token if one is configured

## 7. What Was Validated On 2026-04-15

The following were validated against the live environment:

1. `GET https://hub.veyviz.com/api/healthz` returned `200`.
2. Admin login succeeded and `https://hub.veyviz.com/en/forensics` loaded with the `Forensics` page heading.
3. `POST https://hub.veyviz.com/web-api/service-clients/bootstrap-token` returned `201` and included:
   - `bootstrapEndpoint`
   - `rotateEndpoint`
   - `forensicsWebhookEndpoint`
   - `forensicsSearchResultsEndpoint`
4. `POST https://hubingest.veyviz.com/ingest-bootstrap/api/service-clients/bootstrap-cert` succeeded and issued a machine certificate.
5. `POST https://hubingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results` reached the app and returned `403 unexpected callback client identity` for a newly bootstrapped but untrusted client.
6. `POST https://hubingest.veyviz.com/ingest-api/api/forensics/webhook` reached the same app path and returned the same `403 unexpected callback client identity` result for that untrusted client.

Interpretation:

- the live public paths are correct
- the callback machine-ingest route is active
- the callback identity check is enforced
- the external processor must use the exact callback client identity that Veyviz configures in `FORENSICS_CALLBACK_CLIENT_ID`
