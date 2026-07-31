# Forensics Processor Integration Guide

Last updated: April 11, 2026

Use this guide if you are building or operating the external service that actually performs retrospective forensics search work.

For the environment-agnostic external machine contract and general delivery rules, also use:

- [external-service-ingest-spec.md](./external-service-ingest-spec.md)

For environment-specific hostnames and validation steps, use:

- [external-service-ingest-guide.md](./external-service-ingest-guide.md)

For the exact live handoff that the external processor team should follow on `hub.veyviz.com`, also use:

- [external-service-forensics-handoff.md](./external-service-forensics-handoff.md)

This document explains:

- who calls which endpoint
- what the current request and callback payloads look like
- what persistence and realtime delivery are used for today
- what security checks are intentional

## 1) Roles in plain English

There are three separate roles in the current design.

### End user

The user works in the Veyviz web UI:

- selects one or more watchlist people
- selects a search source
- starts a search
- watches status/results appear in the UI

The end user never calls the external processor directly.

### Hub / Veyviz backend

The hub does orchestration:

- validates the request
- resolves watchlist people and face URLs
- resolves the source recording URL or approved HTTPS URL
- stores search state in the PostgreSQL-backed forensics database
- sends a job to the external processor
- accepts callbacks from the external processor
- updates search state/results

### External processor

The external processor is the actual worker that does the retrospective search work.

It is expected to:

- accept search jobs over HTTPS by default, or over private/internal HTTP only when Veyviz has explicitly approved an internal GCP target
- process the source media against the requested people
- call Veyviz back with running/done/error results

## 2) Current design: HTTP job submission plus HTTP callback

The current code does **not** use Redis as the integration channel for the external processor.

The current model is:

1. user starts a search in the web app
2. the hub stores initial search state in the PostgreSQL-backed forensics database
3. the hub POSTs a job to the external processor over its configured processor base URL
4. the external processor works the job
5. the external processor POSTs status/results back to the hub callback endpoint
6. the hub updates PostgreSQL-backed search state
7. the hub pushes the updated search state to the initiating browser session over the existing websocket ticket channel
8. the UI falls back to slower polling only if the websocket is unavailable

Enterprise rollout note:

- The internal Veyviz rollout now also introduces a dedicated, durable `forensics-db` service for queued orchestration state.
- That database is Hub-internal only; the external processor contract is unchanged.
- The processor still receives `POST {FORENSICS_PROCESSOR_BASE_URL}/api/forensics/searches` and still returns callbacks through the authenticated `ingest-api` machine path.

Current persistence and realtime usage:

- search state and result storage inside the hub use the forensics database
- Redis is not durable authority for search/task/result state
- not the hub-to-processor integration channel

If you want the old Redis-driven worker design instead, it needs a separate ADR and still cannot make Redis the durable authority.

## 3) User-facing endpoint vs vendor-facing endpoint

### User-facing endpoint

The Veyviz application uses:

- `POST /api/forensics/searches`

This is the endpoint the app uses when a user clicks `Run search`.

It is a Veyviz product endpoint, not the external processor endpoint.

The user-facing request shape is:

```json
{
  "personIds": ["person-1", "person-2"],
  "source": {
    "type": "recording",
    "recordingId": "recording-123"
  }
}
```

Or:

```json
{
  "personIds": ["person-1"],
  "source": {
    "type": "approvedUrl",
    "url": "https://approved-source.example.com/evidence/file.mp4",
    "label": "Uploaded evidence",
    "cameraId": "cam-01"
  }
}
```

### Vendor-facing processor endpoint

The hub then calls the external processor at:

- `POST {FORENSICS_PROCESSOR_BASE_URL}/api/forensics/searches`

This is the processor integration endpoint.

## 4) What the hub POSTs to the external processor

The hub sends one task per selected watchlist person.

Current request body:

```json
{
  "searchId": "search-uuid",
  "taskId": "search-uuid:person-uuid:task-uuid",
  "tenantId": "tenant-id",
  "requestId": "optional-request-id",
  "callbackUrl": "https://hubingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results",
  "source": {
    "type": "recording",
    "recordingId": "recording-123",
    "url": "https://signed-or-approved-source-url",
    "cameraId": "cam-01",
    "zoneId": "zone-a",
    "siteId": "site-main"
  },
  "person": {
    "personId": "person-123",
    "personName": "Alice",
    "faceUrl": "https://signed-or-stored-face-url",
    "similarityThreshold": 0.45
  }
}
```

Important behavior:

- `callbackUrl` is generated by the hub
- `faceUrl` points to the selected watchlist face reference
- `source.url` is the actual media URL the processor should search

## 5) What the external processor must return on submission

At submission time the processor should return `2xx` if the job was accepted.

Helpful response shape:

```json
{
  "accepted": true,
  "job_id": "vendor-job-123"
}
```

The current hub code can read job identifiers from:

- `job_id`
- `opId`
- `taskId`

## 6) Callback contract back into Veyviz

The processor must later call back into:

- `POST /ingest-api/api/forensics/callbacks/search-results`

The gateway also accepts the legacy alias:

- `POST /ingest-api/api/forensics/webhook`

Both routes land in the same callback handler today. The canonical route for new work should be:

- `POST /ingest-api/api/forensics/callbacks/search-results`

Expected callback body:

```json
{
  "searchId": "search-uuid",
  "taskId": "search-uuid:person-uuid:task-uuid",
  "status": "done",
  "results": [
    {
      "externalId": "vendor-result-1",
      "personId": "person-123",
      "personName": "Alice",
      "confidence": 0.91,
      "capturedAt": "2026-04-11T08:15:00Z",
      "cameraId": "cam-01",
      "cameraName": "Entrance Camera",
      "zoneId": "zone-a",
      "siteId": "site-main",
      "frameUrl": "https://processor.example.com/frame/1.jpg",
      "snippetUrl": "https://processor.example.com/snippet/1.mp4",
      "description": "Potential match near entrance"
    }
  ]
}
```

Allowed callback statuses:

- `queued`
- `running`
- `done`
- `error`

If the job fails:

```json
{
  "searchId": "search-uuid",
  "taskId": "search-uuid:person-uuid:task-uuid",
  "status": "error",
  "error": "face index unavailable"
}
```

Callback identity requirements:

- the caller must use the `ingest-api` machine path with a verified service-client mTLS certificate
- the gateway maps that verified service-client certificate to an internal `client` principal
- that client identity must match `FORENSICS_CALLBACK_CLIENT_ID`
- this inbound client identity check is separate from the outbound processor URL allowlist

Human version:

- the processor cannot be "just any service"
- it must call back as the exact machine-to-machine service-client identity the hub expects
- outbound URL allowlisting and inbound callback identity are separate controls on purpose

## 7) Why the processor base URL and allowlist exist

These settings solve two different problems.

### `FORENSICS_PROCESSOR_BASE_URL`

This is the actual processor API base URL the hub will call.

Example:

```env
FORENSICS_PROCESSOR_BASE_URL=https://forensics-processor.customer-a.com/api
```

Internal GCP exception:

- when the processor is reachable only on a private/internal GCP address, Veyviz can also set this to an internal `http://` base URL
- this is only for private/internal targets, not for public internet hosts
- the callback back into Hub remains `https://hub.veyviz.com/...`

### `FORENSICS_ALLOWED_PROCESSOR_BASE_URLS`

This is the outbound safety allowlist.

Example:

```env
FORENSICS_ALLOWED_PROCESSOR_BASE_URLS=https://forensics-processor.customer-a.com/api,https://forensics-processor.dr.customer-a.com/api
```

Internal GCP example:

```env
FORENSICS_ALLOWED_PROCESSOR_BASE_URLS=http://10.20.30.40:8080/api
```

Why it exists:

- to stop the hub from sending jobs to arbitrary outbound URLs
- to reduce SSRF risk
- to make processor integration explicit and auditable

Human version:

- `FORENSICS_PROCESSOR_BASE_URL` = "where we are sending jobs right now"
- `FORENSICS_ALLOWED_PROCESSOR_BASE_URLS` = "the small safe list of places we are ever allowed to send jobs"

### `FORENSICS_ENFORCE_ALLOWED_PROCESSOR_BASE_URLS`

This switch controls whether the processor base URL must match the allowlist.

Example:

```env
FORENSICS_ENFORCE_ALLOWED_PROCESSOR_BASE_URLS=true
```

Current default:

- `true`

Behavior:

- `true`
  - `FORENSICS_ALLOWED_PROCESSOR_BASE_URLS` is required
  - `FORENSICS_PROCESSOR_BASE_URL` must be one of those allowlisted values
- `false`
  - `FORENSICS_PROCESSOR_BASE_URL` is still required
  - outbound allowlist matching is skipped
  - the processor base URL must still be a public `https://` host
  - localhost, private hostnames, and IP literal hosts are still rejected

Human version:

- `true` = "only call processor URLs from the approved safe list"
- `false` = "trust the explicit processor base URL directly, but still only if it is a safe public HTTPS target"

### `FORENSICS_ALLOW_INTERNAL_HTTP_PROCESSOR_URLS`

This optional switch is only for private/internal processor targets inside trusted GCP networking.

Example:

```env
FORENSICS_ALLOW_INTERNAL_HTTP_PROCESSOR_URLS=true
```

Behavior:

- `false`
  - processor submission is `https://` only
  - public HTTP and private/internal HTTP are rejected
- `true`
  - Veyviz may target a private/internal processor base over `http://`
  - allowed internal examples:
    - RFC1918 IPs such as `http://10.20.30.40:8080/api`
    - trusted internal hostnames such as `http://processor.c.veyviz-phase-3.internal/api`
  - public HTTP is still rejected
  - Hub callback URLs still stay `https://hub.veyviz.com/...`

Human version:

- keep `https://` unless Veyviz explicitly tells you the processor is on a private/internal GCP address
- the internal-HTTP exception is for Hub-to-processor submission only
- processor-to-Hub callbacks are still HTTPS plus certificate-authenticated machine calls

## 8) If the processor also has a Keycloak client for other flows

That does **not** replace the URL allowlist.

These are different controls:

- service-client mTLS identity answers:
  - which machine certificate is calling the callback ingest route?
- optional Keycloak client identity answers:
  - which bearer-token client is being used for some other control-plane or read-side flow?
- processor base URL allowlist answers:
  - where is the hub allowed to send outbound traffic?

So yes, even if the processor also has a valid Keycloak client for some separate flow, keeping the allowlist still makes sense.

Identity and outbound-target safety are not the same thing.

## 9) Bearer token behavior

`FORENSICS_PROCESSOR_BEARER_TOKEN` is an optional outbound auth token the hub adds when calling the external processor.

It is not automatically a Keycloak JWT.

Current behavior:

- if set, the hub sends:
  - `Authorization: Bearer <token>`
- if blank, no bearer header is added

If you want a real OIDC client-credentials flow instead of a static bearer token, that needs to be implemented explicitly as a different design.

## 10) Approved URL source behavior

When the user chooses `approvedUrl`, the hub does not blindly accept any URL.

It checks:

- must be `https://`
- must not include a query string or fragment
- no embedded credentials
- no localhost/private host/IP literal
- host must be in `FORENSICS_ALLOWED_SOURCE_HOSTS`
- user-supplied `approvedUrl` inputs are still host-allowlisted
- Hub-generated recording source URLs may be signed HTTPS object URLs and can include query-string signatures

Human version:

- approval is currently host-allowlist based
- not a human approval workflow
- not an admin moderation queue
- it simply means "this source host is trusted for forensics input"
- callback results should use `frameUrl` and `snippetUrl`; `recordingUrl` is not part of the public callback contract

## 11) Redis in the current model

Current Redis use in forensics:

- stores search records
- stores task status
- stores final results/errors
- supports UI polling
- the durable orchestration queue/state lives in the Hub-internal `forensics-db` rollout layer

What Redis is **not** doing in the current code:

- it is not the processor queue
- the hub is not writing `XADD queue:video_face_jobs ...`
- the processor is not expected to consume jobs from Redis in this implementation

That means the older architecture some teams used before:

- hub writes Redis Stream jobs
- worker consumes Redis
- worker writes results back to Redis

is **not** the architecture implemented in this repo today.
Treat any older wording that describes a Redis job queue as legacy or alternate architecture guidance, not as the current production processor contract.

The enterprise rollout preserves the external processor contract and callback identity checks while moving the durable internal orchestration layer to `forensics-db`.

Current Redis use in watchlist:

- stores watchlist people metadata
- stores watchlist match history
- stores upload-stream notifications

Current watchlist storage note:

- if `GCS_WATCHLIST_BUCKET` is configured, face attachments are uploaded to GCS and referenced from there
- if it is not configured, faces remain inline in the watchlist data path

## 12) Who can see watchlist entries and forensics results

These two things are not the same.

### Watchlist visibility

Watchlist is tenant-shared data, not uploader-private data.

Human version:

- if User A uploads a watchlist face, it is not private to that one user
- other users in the same tenant who have `watchlist.people.read` can also see that person and their face images
- users without watchlist read permission cannot

### Forensics result visibility

Forensics results are more restricted than watchlist entries.

Current model:

- the initiating user can read their own search state and results
- for camera-scoped searches, another same-tenant user may read the result only if:
  - they have `forensics.searches.read`
  - and they already have access to that camera scope
- for approved-URL / non-camera-scoped searches, the search is effectively owner-only

Human version:

- watchlist is a shared tenant registry
- forensics search results are not automatically shared with every tenant user
- search visibility depends on permission plus search scope

## 13) UI update model

Current forensics UI behavior is:

- the user starts a search
- the processor callback updates PostgreSQL-backed search state in the hub
- the hub pushes the updated search state to the initiating browser session over the websocket ticket channel
- if the websocket is unavailable, the browser falls back to slower status polling

Current fallback poll interval:

- every 10 seconds

Why it works this way now:

- the processor callback updates the backend, not the browser directly
- websocket push gives the initiating user near-realtime results without repeated 3-second polling
- fallback polling is kept as a resilience path if the websocket cannot connect or reconnect

This is now aligned with the broader product pattern:

- live alerts and occupancy already use websocket ticket flows for realtime updates
- forensics now uses the same websocket gateway path, but targets the initiating session instead of broadcasting tenant-wide

Human version:

- the processor talks to the hub
- the hub stores the new result
- the hub pushes that result to your browser
- if the push channel is temporarily unavailable, the page still checks back on a slower cadence

## 14) Websocket and callback security notes

These details matter for operators and external processor vendors.

### Websocket ticket behavior

- websocket tickets are one-time use
- in production they should be backed by Redis so multiple gateway instances share the same replay protection
- if Redis is configured but unavailable, ticket consumption now fails closed instead of silently weakening replay protection

### Websocket origin behavior

- websocket connection attempts without an `Origin` header are rejected
- this is intentional hardening, not a random compatibility bug

### Callback identity behavior

- callback writes are accepted only from the configured service-client machine identity
- that service-client identity is represented internally in the gateway as a `client` principal after verified mTLS
- this is separate from the processor base URL safety checks
- current production-style value is expected to be a dedicated machine client such as `veyviz-processor`, not a general user login

## 15) What docs exist now

Operator/UAT docs:

- `docs/end-to-end-operations-and-uat-guide.md`
- `docs/deploy-vm.md`
- `docs/keycloak-admin-host-runbook.md`
- `docs/loki-promtail-zero-to-hero-runbook.md`

Vendor/processor doc:

- this document

## 16) If you want the older Redis-driven worker design

Then the current hub code should be changed.

That alternate design would likely look like:

1. hub writes a job record/stream entry to Redis
2. processor consumes Redis
3. processor writes running/done/error back to Redis
4. hub reads Redis state for the UI

That is a valid design, but it is **not** what the current code does today.
