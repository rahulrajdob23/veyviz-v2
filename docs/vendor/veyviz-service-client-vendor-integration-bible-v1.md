# Veyviz Service-Client And AI Vendor Integration Bible

Version: 1.0  
Binding date: 2026-06-25  
Applies to: Veyviz multi-tenant production runtime at `hub.veyviz.com` and `hubingest.veyviz.com`  
Audience: AI vendors, analytics vendors, LPR vendors, forensics processors, alert/recording ingest services, and service-client operators

## 1. Binding Status

This document is the binding integration contract for external service-clients connecting to the current Veyviz multi-tenant platform. Older vendor guides that mention `hub.veyviz.com`, `app.example.test`, `demo`, `veyviz-prod`, `veyviz-uat-*`, old IP addresses, old project IDs, or old Tailnet hostnames are deprecated and must not be used for new integrations.

Plain English: treat this document as the current rulebook. If an old document says something different, follow this document.

## 2. Human Summary

Veyviz is now multi-tenant. That means one platform runs more than one customer environment, and every external service must prove which tenant it belongs to before it can read or write anything.

A vendor must never guess the tenant from a camera name, site name, email domain, hostname, or folder name. Veyviz decides tenant identity from the authenticated principal:

- User login token for human/admin/browser traffic.
- Device mTLS certificate for connector/device traffic.
- Service-client mTLS certificate for vendor/service traffic.
- Hub-issued short-lived read ticket for RTSP/MediaMTX stream reads.

Plain English: the tenant is not just a text field. It is part of the identity and permission check.

## 3. Current Production Endpoints

Use these base endpoints for the current environment.

| Purpose                              | Endpoint                                                                                                                     |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| Browser application                  | `https://hub.veyviz.com`                                                                                                     |
| Machine/service ingest edge          | `https://hubingest.veyviz.com`                                                                                                  |
| Service-client certificate bootstrap | `https://hub.veyviz.com/api/service-clients/bootstrap-cert` unless the issued bundle provides a different bootstrap endpoint |
| Service-client certificate rotation  | `https://hubingest.veyviz.com/ingest-api/api/service-clients/rotate-cert`                                                       |
| Public write/ingest API prefix       | `https://hubingest.veyviz.com/ingest-api/api`                                                                                   |
| Connector/device API prefix          | `https://hubingest.veyviz.com/connector-api/api`                                                                                |

Plain English: vendors should call the URLs inside their issued bootstrap bundle. The table above explains the expected shape, but the bundle is the source of truth for the exact endpoint values.

## 4. Current Tenant Identifiers

Active tenant identifiers in this deployment:

| Tenant                           | Tenant ID              |
| -------------------------------- | ---------------------- |
| KGF Studio / Full Screen Cinemas | `kgf-studio`           |
| Pukalakkatt Builders             | `pukalakkatt-builders` |
| Sparemate                        | `sparemate`            |
| Bhive Workspace                  | `bhive-workspace`      |

Plain English: use the exact tenant ID. Display names are not identifiers. Sparemate is
an independent tenant whose ID is `sparemate`; it does not reuse the retired
`indian-oil-corp` identity. Do not invent identifier variants such as `KGF`, `kgf`,
`pukalakkatt`, or `bhive`.

### 4.1 Current KGF Vendor Values

For the current `vevyiz-tenants` production cell, KGF/Full Screen Cinemas integrations must use these values:

| Field                                           | Value                                                                                                |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Veyviz tenant ID                                | `kgf-studio`                                                                                         |
| Veyviz browser/bootstrap host                   | `https://hub.veyviz.com`                                                                             |
| Veyviz ingest/callback host                     | `https://hubingest.veyviz.com`                                                                          |
| Approved AI service base URL                    | `https://kgfaiservices.veyviz.com`                                                                   |
| Forensics processor submit URL expected from AI | `https://kgfaiservices.veyviz.com/api/forensics/searches`                                            |
| Veyviz forensics callback URL sent to AI        | `https://hubingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results`                        |
| Watchlist webhook URL supplied by AI            | `https://kgfaiservices.veyviz.com/api/watchlist/webhook`, if the vendor confirms this exact endpoint |
| Topology webhook URL supplied by AI             | Required from vendor if topology push delivery is requested                                          |

Veyviz sends processor requests with:

```text
Authorization: Bearer <FORENSICS_PROCESSOR_BEARER_TOKEN>
X-Veyviz-Tenant-Id: kgf-studio
```

The JSON body also carries:

```json
{
  "tenantId": "kgf-studio",
  "callbackUrl": "https://hubingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results"
}
```

Plain English: `kgf` and `https://kgf.veyviz.com` are not valid values for this current deployment unless Veyviz explicitly adds and deploys a tenant-alias/edge-host migration.

## 5. Identity Model

### 5.1 Service-Client Identity

Each external service must be registered as a Veyviz service-client under one tenant. The service-client identity is:

```text
tenantId + clientId
```

The issued certificate must contain a URI SAN in this format:

```text
urn:veyviz:service-client:<tenantId>:<clientId>
```

Example:

```text
urn:veyviz:service-client:kgf-studio:kgf-studio-ai-service
```

Plain English: this is the vendor service's ID card. It says both who the service is and which tenant it belongs to.

### 5.2 Device Identity

Device/connector identities use this format:

```text
urn:veyviz:device:<tenantId>:<deviceId>
```

Example:

```text
urn:veyviz:device:pukalakkatt-builders:test
```

Plain English: devices and service-clients are separate identity types. A camera connector certificate is not the same thing as an AI vendor certificate.

### 5.3 Stream Paths

All MediaMTX/RTSP paths must be tenant-qualified:

```text
tenants/<tenantId>/agents/<agentId>/<cameraId>/<variant>
```

Example:

```text
tenants/kgf-studio/agents/full-screen-cinemas-ground/cam-01/hd_ai
```

Plain English: the tenant appears inside the stream path so a stream from one tenant cannot be confused with another tenant's stream.

Stream and analytics payloads must include `tenant_id`, `agent_id`, and `camera_id`. The stream tenant, payload `tenant_id`, registered publisher tenant, and authenticated service-client tenant must all agree.

## 6. What Veyviz Must Provision

Before a vendor can integrate, the Veyviz operator must create or confirm:

1. Tenant exists and is active.
2. Required sites, floors, zones, agents, and cameras exist under the correct tenant.
3. Service-client registry entry exists under the correct tenant.
4. Service-client requested capabilities are selected.
5. Bootstrap token is issued from the correct tenant context.
6. Vendor receives only the one-time bootstrap bundle.
7. Vendor exchanges the bootstrap token for a certificate.
8. Veyviz confirms the active certificate fingerprint under the correct tenant.
9. For live video, camera read access is explicitly approved.
10. For private RTSP/MQTT/Tailnet access, network reachability is approved.

Plain English: Veyviz must create the tenant-side permission envelope first. Vendors should not self-assign access.

## 7. What The Vendor Must Provision

Each vendor must prepare:

1. Stable service name and client ID.
2. Responsible owner and escalation email.
3. Runtime environment: `prod`, `staging`, or another approved value.
4. A secure private key store.
5. A CSR generated from the private key.
6. mTLS-capable HTTP client.
7. TLS certificate chain storage.
8. Retry and idempotency handling.
9. Audit logs for every request sent to Veyviz.
10. A test report proving successful bootstrap, health, and tenant-scoped request behavior.

Plain English: Veyviz issues the cert, but the vendor protects the private key and operates the runtime safely.

## 8. Service-Client Registration Fields

When registering a service-client in Veyviz, use these fields.

| Field                  |    Required | Rule                                                          |
| ---------------------- | ----------: | ------------------------------------------------------------- |
| Client ID              |         Yes | Stable lowercase ID, usually `<tenantId>-<vendor-or-service>` |
| Display name           |         Yes | Human-readable name                                           |
| Vendor                 | Recommended | Legal/vendor name                                             |
| Owner                  | Recommended | Responsible owner                                             |
| Contact email          | Recommended | Monitored support address                                     |
| Environment            |         Yes | Usually `prod`                                                |
| Runtime bundle         |         Yes | Use `Scoped runtime bundle v2`                                |
| Purpose / description  |         Yes | Explain what the service does                                 |
| Requested capabilities |         Yes | Select only the permissions needed                            |
| Admin status           |         Yes | `Active` unless enrollment must be blocked                    |

Plain English: keep one service-client per tenant and purpose. Do not reuse one vendor identity across all tenants unless Veyviz explicitly creates separate tenant-scoped identities.

## 9. Capability Model

Capabilities are least-privilege grants. Selecting a capability means Veyviz may allow that service-client to call the corresponding endpoint after mTLS certificate verification.

| Capability                  | What It Allows                                     | Typical Vendor                |
| --------------------------- | -------------------------------------------------- | ----------------------------- |
| Alerts ingest               | Write external alert events                        | AI detection service          |
| Recordings ingest           | Write external recording metadata                  | Recording processor           |
| LPR recognitions ingest     | Write license plate recognition results            | LPR engine                    |
| Watchlist sync              | Read watchlist snapshots/changes                   | Face/watchlist matcher        |
| Topology sync               | Read site/floor/zone/camera snapshots/changes      | AI calibration service        |
| Calibration readiness       | Write camera calibration readiness                 | AI calibration service        |
| AI rule measurements ingest | Write queue/dwell/restricted/LPR rule measurements | AI analytics service          |
| Forensics callbacks         | Write forensics search callback results            | Forensics processor           |
| Self cert rotation          | Rotate its own service-client certificate          | Long-running external runtime |

Plain English: a service-client should receive the smallest capability set that lets it do its job.

## 10. Bootstrap Flow

### 10.1 Operator Action

The Veyviz operator registers the service-client and issues a bootstrap bundle. The bundle contains:

- one-time bootstrap token
- CA bundle
- bootstrap endpoint
- rotate endpoint
- expiry time
- capability-specific endpoint URLs when available

The visible bundle may not display the tenant ID, but the backend token record is tenant-bound.

Plain English: the token is like a pickup code. The code may not visibly say the tenant name, but the server knows which tenant it belongs to.

### 10.2 Vendor Action

The vendor generates a private key and CSR, then exchanges the one-time token for a certificate.

Example CSR generation:

```bash
openssl genrsa -out service-client.key 2048
openssl req -new -key service-client.key -out service-client.csr -subj "/O=Veyviz/CN=<clientId>"
```

Example bootstrap request:

```bash
curl --request POST "https://hub.veyviz.com/api/service-clients/bootstrap-cert" \
  --header "content-type: application/json" \
  --data '{
    "clientId": "<clientId>",
    "bootstrapToken": "<one-time-token>",
    "csr": "-----BEGIN CERTIFICATE REQUEST-----\n...\n-----END CERTIFICATE REQUEST-----\n"
  }'
```

The bootstrap response returns the signed certificate and CA chain. The issued certificate must contain:

```text
urn:veyviz:service-client:<tenantId>:<clientId>
```

Plain English: after bootstrap, the token is no longer the identity. The certificate is the identity.

### 10.3 Production Evidence Required

Before Veyviz marks a service-client integration production-active, the vendor must return short evidence references for:

1. Bootstrap success: the one-time bootstrap token was exchanged successfully.
2. Tenant-scoped certificate identity: the issued certificate contains a URI SAN such as:

```text
urn:veyviz:service-client:kgf-studio:<clientId>
```

3. Wrong-tenant denial: the same service-client attempted a harmless read or canary call for another tenant and received `401` or `403`.

Plain English: Veyviz must prove both sides. The right tenant works, and the wrong tenant is blocked. Do not send raw certificate PEM, private key, bearer token, full request payloads, or screenshots containing secrets. Send only a ticket ID, vendor log URL, or short audit reference.

## 11. Certificate Rotation

If the service-client has `Self cert rotation`, it may rotate its own certificate through mTLS:

```text
POST https://hubingest.veyviz.com/ingest-api/api/service-clients/rotate-cert
```

The request must use the active service-client certificate and must request rotation only for the same `clientId`.

Plain English: a service-client can replace its own ID card, but it cannot rotate another service's ID card.

## 12. mTLS Request Rules

All external ingest requests must:

1. Use HTTPS.
2. Present the active service-client certificate.
3. Use the matching private key.
4. Trust the Veyviz CA bundle from the bootstrap response.
5. Send JSON unless a specific endpoint says otherwise.
6. Never spoof `x-client-cert-*`, `x-machine-ingress-kind`, or `x-veyviz-ingest-edge-proof` headers.
7. Never send tenant data for a tenant outside the certificate SAN.

Plain English: the load balancer and API Gateway decide which certificate is real. Vendors must not try to fake identity headers.

## 13. Supported Service-Client Endpoints

The following endpoints are supported through service-client mTLS when the matching capability is granted.

| Capability                  | Method | Endpoint                                                     |
| --------------------------- | ------ | ------------------------------------------------------------ |
| Self cert rotation          | POST   | `/ingest-api/api/service-clients/rotate-cert`                |
| Alerts ingest               | POST   | `/ingest-api/api/media/alerts`                               |
| Alert media upload URL      | POST   | `/ingest-api/api/media/alerts/upload-url`                    |
| Recordings ingest           | POST   | `/ingest-api/api/media/recordings`                           |
| Recording media upload URL  | POST   | `/ingest-api/api/media/recordings/upload-url`                |
| LPR recognitions ingest     | POST   | `/ingest-api/api/lpr/recognitions`                           |
| Watchlist sync              | GET    | `/ingest-api/api/watchlist/snapshot`                         |
| Watchlist sync              | GET    | `/ingest-api/api/watchlist/changes?after=<cursor>&limit=<n>` |
| Topology sync               | GET    | `/ingest-api/api/topology/snapshot`                          |
| Topology sync               | GET    | `/ingest-api/api/topology/changes?after=<cursor>&limit=<n>`  |
| Calibration readiness       | POST   | `/ingest-api/api/topology/calibration-readiness`             |
| AI rule measurements ingest | POST   | `/ingest-api/api/topology/ai-rule-measurements`              |
| Forensics callbacks         | POST   | `/ingest-api/api/forensics/webhook`                          |
| Forensics callbacks         | POST   | `/ingest-api/api/forensics/callbacks/search-results`         |

`/webhook` is a legacy inbound alias; both routes land in the same callback handler today. `/callbacks/search-results` is the canonical route for new work.

Plain English: do not call private internal service URLs. Use the ingest edge.

For the current AI service recovery contract, including KGF/Pukalakkatt Redis handoff examples and the `cam-03` alert identity fix, see [Veyviz AI Service Recovery Handoff](./veyviz-ai-service-recovery-handoff.md).

## 13.1 Webhook Push Delivery

Some integrations need Veyviz to call the vendor when Veyviz data changes. This is called webhook push delivery.

Current webhook domains:

| Domain    | What Veyviz sends                                                                  | Who creates the URL                       | Where Veyviz configures it                         |
| --------- | ---------------------------------------------------------------------------------- | ----------------------------------------- | -------------------------------------------------- |
| Watchlist | Person/watchlist changes, so a vendor can refresh matching models or local indexes | Vendor hosts an HTTPS endpoint            | Veyviz Settings > Service-clients > Watchlist sync |
| Topology  | Site, floor, zone, camera, and drawing-rule changes, so AI systems can recalibrate | Vendor hosts an HTTPS endpoint            | Veyviz Settings > Service-clients > Topology sync  |
| Forensics | Processor callback endpoint for returning search/job results                       | Veyviz provides callback URL to processor | Veyviz Helm/env for processor integration          |

Plain English: for watchlist and topology, the vendor gives Veyviz an HTTPS URL. The operator enters that exact URL in Settings for the service-client. Veyviz then sends signed change messages to that URL after the URL passes the production allowlist.

### 13.1.1 Helm Allowlist Requirement

Veyviz has two layers for outbound webhook safety:

1. Exact service-client webhook URL in the live Settings UI.
2. Approved HTTPS base URL allowlist in Helm values.

The Helm keys are:

```yaml
runtimePlaceholders:
  integration-sync-allowed-webhook-base-urls: https://vendor.example/veyviz
  watchlist-sync-allowed-webhook-base-urls: https://vendor.example/veyviz/watchlist
  topology-sync-allowed-webhook-base-urls: https://vendor.example/veyviz/topology
```

Multiple base URLs are comma-separated.

Example:

```yaml
runtimePlaceholders:
  integration-sync-allowed-webhook-base-urls: https://ai.vendor.example/veyviz,https://backup.vendor.example/veyviz
```

Plain English: the Settings URL is the exact address. The Helm allowlist is the approved neighborhood. Veyviz refuses to save or deliver webhook traffic outside that approved neighborhood.

### 13.1.2 Webhook Request Shape

Webhook requests include these headers:

| Header                           | Meaning                          |
| -------------------------------- | -------------------------------- |
| `X-Veyviz-Event-Id`              | Stable event ID for idempotency  |
| `X-Veyviz-Event-Type`            | Type of change                   |
| `X-Veyviz-Timestamp`             | Signing timestamp                |
| `X-Veyviz-Signature`             | HMAC signature                   |
| `X-Veyviz-Replay-Window-Seconds` | Allowed replay window            |
| `X-Veyviz-Domain`                | `watchlist` or `topology`        |
| `X-Veyviz-Cursor`                | Cursor to resume from            |
| `X-Veyviz-Tenant-Id`             | Veyviz tenant that owns the data |

Vendors must verify signatures, reject stale timestamps, and treat repeated event IDs as retries.

Plain English: Veyviz signs every webhook so the vendor can prove the message really came from Veyviz and was not replayed later.

Veyviz also sends `X-Veyviz-Tenant-Id` and `tenantId` in the body. Vendors must reject a webhook if those values disagree or if they do not match the service-client tenant.

### 13.1.3 Settings Sync Configuration Contract

The operator configures vendor sync delivery in Veyviz Settings, not by editing vendor payloads.

Operator UI:

```text
Settings > Service-clients > <clientId> > Watchlist sync
Settings > Service-clients > <clientId> > Topology sync
```

Web BFF routes used by the UI:

```text
PUT /web-api/service-clients/:clientId/watchlist-sync
GET /web-api/service-clients/:clientId/watchlist-sync
PUT /web-api/service-clients/:clientId/topology-sync
GET /web-api/service-clients/:clientId/topology-sync
```

Backend routes:

```text
PUT /api/service-clients/:clientId/watchlist-sync
GET /api/service-clients/:clientId/watchlist-sync
PUT /api/service-clients/:clientId/topology-sync
GET /api/service-clients/:clientId/topology-sync
PUT /api/integrations/:clientId/topology
GET /api/integrations/:clientId/topology
```

Configuration fields:

| Field                 | Meaning                                                       |
| --------------------- | ------------------------------------------------------------- |
| `enabled`             | Turns webhook delivery on or off for that service-client      |
| `webhookUrl`          | Exact vendor HTTPS endpoint to call                           |
| `signingSecret`       | New HMAC secret supplied during setup                         |
| `signingSecretRef`    | Existing stored secret reference after setup                  |
| `clearSigningSecret`  | Explicit request to clear the current signing secret          |
| `subscribedEvents`    | Event names the vendor wants to receive                       |
| `replayWindowSeconds` | Timestamp window the vendor should accept for signed webhooks |

Watchlist event examples:

```text
watchlist.person.upsert
watchlist.person.delete
```

Topology event examples:

```text
topology.site.upsert
topology.floor.upsert
topology.zone.upsert
topology.camera.upsert
topology.ai-rule.upsert
topology.site.delete
topology.floor.delete
topology.zone.delete
topology.camera.delete
topology.ai-rule.delete
```

Webhook push is a wake-up signal. Vendors must still support snapshot plus delta recovery using:

```text
GET /ingest-api/api/watchlist/snapshot
GET /ingest-api/api/watchlist/changes?after=<cursor>&limit=<n>
GET /ingest-api/api/topology/snapshot
GET /ingest-api/api/topology/changes?after=<cursor>&limit=<n>
```

Plain English: the webhook says "something changed." The snapshot and changes APIs are how the vendor catches up safely after downtime.

### 13.1.4 Production Proof Mode

Topology sync has two valid production proof modes:

| Mode      | Meaning                                                                                   | Production proof required                                                                 |
| --------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `push`    | Veyviz sends signed topology change webhooks to the vendor.                               | Exact topology webhook endpoint plus live delivery log/evidence from the vendor.          |
| `no-push` | Vendor does not receive topology webhooks and instead uses snapshot plus delta pull APIs. | Written vendor no-push decision plus proof that snapshot/delta pull is the recovery path. |

Veyviz operations records the selected mode through:

```text
VEYVIZ_TOPOLOGY_WEBHOOK_MODE=push
VEYVIZ_TOPOLOGY_WEBHOOK_MODE=no-push
```

If the mode is `push`, the vendor must provide:

```text
VEYVIZ_TOPOLOGY_WEBHOOK_ENDPOINT_DECISION_EVIDENCE
VEYVIZ_TOPOLOGY_WEBHOOK_CANARY_EVIDENCE
```

If the mode is `no-push`, the vendor must provide:

```text
VEYVIZ_TOPOLOGY_WEBHOOK_ENDPOINT_DECISION_EVIDENCE
```

and `VEYVIZ_TOPOLOGY_WEBHOOK_CANARY_EVIDENCE` is not required.

Plain English: Veyviz will not pretend topology webhook delivery happened when the vendor chose not to support topology webhooks. But the vendor must still make a written decision, and it must still use snapshot/delta APIs to stay current.

Before asking the vendor for live proof, Veyviz runs a local mock proof:

```text
pnpm run check:vendor-integration:mock-canary
pnpm run check:vendor-integration:webhook-delivery-mock-canary
```

That mock canary proves Veyviz builds signed, tenant-scoped watchlist and topology webhook requests correctly. It does not prove the vendor received anything; the vendor still needs live evidence for production approval.

The delivery mock canary uses Veyviz's actual integration-dispatcher delivery path with a local mock receiver. It proves the receiver-side rules Veyviz expects vendors to implement:

- Receive `POST`.
- Compare `X-Veyviz-Tenant-Id` with body `tenantId`.
- Recompute `X-Veyviz-Signature` from event ID, timestamp, and raw body.
- Enforce replay-window metadata.
- Reject a mismatched tenant or invalid signature.

Plain English: this proves Veyviz can generate and deliver the kind of signed webhook the vendor must accept. It is not a replacement for the vendor's own live receipt log.

After the local mock gates pass, Veyviz can run an opt-in live webhook canary against the vendor receiver. This command intentionally calls the vendor endpoint, so it is not part of the default readiness suite.

For topology push mode:

```powershell
$env:VEYVIZ_VENDOR_WEBHOOK_SIGNING_SECRET = "<shared webhook signing secret from the vendor handoff>"

pnpm run check:vendor-integration:webhook-live-canary -- `
  --tenant-id kgf-studio `
  --watchlist-webhook-url https://kgfaiservices.veyviz.com/api/watchlist/webhook `
  --topology-webhook-url https://kgfaiservices.veyviz.com/api/topology/webhook `
  --topology-mode push
```

For topology no-push mode:

```powershell
$env:VEYVIZ_VENDOR_WEBHOOK_SIGNING_SECRET = "<shared webhook signing secret from the vendor handoff>"

pnpm run check:vendor-integration:webhook-live-canary -- `
  --tenant-id kgf-studio `
  --watchlist-webhook-url https://kgfaiservices.veyviz.com/api/watchlist/webhook `
  --topology-mode no-push
```

Rules for this live canary:

- The signing secret must come from `VEYVIZ_VENDOR_WEBHOOK_SIGNING_SECRET`.
- Do not put the signing secret on the command line.
- Do not commit the signing secret to Git.
- Do not paste the signing secret into the evidence file.
- If `--topology-mode push` is selected, the vendor must provide a topology webhook URL and live receipt evidence.
- If `--topology-mode no-push` is selected, topology webhook delivery is not expected, but the vendor must still prove snapshot/delta pull as the recovery path.
- The command prints evidence references that belong in `vendor-live-canary-evidence.json`.

Plain English: the mock canary proves Veyviz can build the right signed webhook. The live webhook canary proves the vendor actually received and accepted it.

The live-canary evidence gate is:

```text
pnpm run check:vendor-integration:live-canary
```

That strict gate also requires processor-backed forensics to be truly enabled before forensics processor integration can be called production-active. Supplying a log reference is not enough if `FORENSICS_PROCESSOR_ENABLED=false`.

The final release gate is:

```powershell
$env:VEYVIZ_VENDOR_RETURN_FILE = "artifacts/vendor-return-checklist-YYYYMMDD.md"
$env:VEYVIZ_VENDOR_CANARY_EVIDENCE_FILE = "artifacts/vendor-live-canary-evidence-YYYYMMDD.json"
pnpm run check:vendor-integration:strict-readiness
```

If Veyviz generated an evidence pack, use the folder-level gate instead:

```powershell
$env:VEYVIZ_VENDOR_EVIDENCE_PACK_DIR = "artifacts/vendor-integration/vendor-integration-YYYYMMDD"
pnpm run check:vendor-integration:strict-readiness
```

In a generated evidence pack, the vendor must fill:

```text
veyviz-vendor-corrected-return-template-v1.md
```

Folder-level strict readiness uses that file as the corrected vendor return and uses `vendor-live-canary-evidence.json` as the live evidence file.

The live evidence file or evidence pack must include references for:

```text
VEYVIZ_VENDOR_KGF_CONTRACT_EVIDENCE -> liveCanaryEvidence.vendorKgfContract
VEYVIZ_SERVICE_CLIENT_BOOTSTRAP_EVIDENCE -> liveCanaryEvidence.serviceClientBootstrap
VEYVIZ_WRONG_TENANT_DENIAL_EVIDENCE -> liveCanaryEvidence.wrongTenantDenied
VEYVIZ_TOPOLOGY_WEBHOOK_ENDPOINT_DECISION_EVIDENCE -> liveCanaryEvidence.topologyEndpointDecision
VEYVIZ_WATCHLIST_WEBHOOK_CANARY_EVIDENCE -> liveCanaryEvidence.watchlistWebhook
VEYVIZ_TOPOLOGY_WEBHOOK_CANARY_EVIDENCE -> liveCanaryEvidence.topologyWebhook
VEYVIZ_ALERT_EMAIL_CANARY_EVIDENCE -> liveCanaryEvidence.alertEmail
VEYVIZ_ALERT_WHATSAPP_CANARY_EVIDENCE -> liveCanaryEvidence.alertWhatsApp
VEYVIZ_REPORTS_SMTP_AUTH_PREFLIGHT_EVIDENCE -> liveCanaryEvidence.reportSmtpAuth
VEYVIZ_REPORT_EMAIL_CANARY_EVIDENCE -> liveCanaryEvidence.reportEmail
VEYVIZ_FORENSICS_PROCESSOR_CANARY_EVIDENCE -> liveCanaryEvidence.forensicsProcessor
```

Plain English: the vendor must prove the identity facts first: they accepted the current KGF contract values, their service-client bootstrap created a tenant-scoped certificate, and the same service-client is rejected when it tries the wrong tenant. Production activation also needs the topology decision, watchlist/topology receipt evidence, alert email/WhatsApp provider evidence, Reports SMTP auth preflight evidence, report email evidence, and forensics processor evidence when processor-backed forensics is enabled.

Plain English: `live-canary` proves the external evidence file. `strict-readiness` proves both pieces together: the corrected vendor return and the live evidence file. Production activation must use `strict-readiness`, not only `live-canary`.

## 13.2 Forensics Processor Callbacks

Forensics processor integration is not the same as watchlist or topology sync.

The processor endpoint is where Veyviz sends a forensics job request to an approved processor. The callback endpoint is where the processor sends results back to Veyviz.

Typical flow:

1. Operator starts a forensics search in Veyviz.
2. Veyviz calls the configured processor base URL with job details.
3. Veyviz includes a Veyviz callback URL in that request.
4. Processor analyzes video or frames.
5. Processor sends results back to the Veyviz callback URL.
6. Veyviz records the results under the tenant that started the job.

Plain English: watchlist webhook tells a vendor that watchlist data changed. Forensics processor integration tells a processor to do work and then return the answer.

Forensics processor URLs are controlled by Veyviz deployment configuration, not by the normal service-client watchlist/topology Settings panel. This is intentional because forensics processing is a privileged backend integration and must be approved by operations before it can receive jobs.

### 13.2.1 Forensics Callback Service-Client Setup

The forensics processor must be registered as a service-client with the `forensics_callbacks` capability. That identity is used when the processor sends results back to Veyviz.

Callback endpoints:

```text
POST /ingest-api/api/forensics/webhook
POST /ingest-api/api/forensics/callbacks/search-results
```

Both routes land in the same callback handler today. `/webhook` is a legacy alias; use `/callbacks/search-results` for new integrations.

Deployment keys that control the processor side:

```text
FORENSICS_CALLBACK_CLIENT_ID
FORENSICS_PROCESSOR_BASE_URL
FORENSICS_ALLOWED_PROCESSOR_BASE_URLS
FORENSICS_PROCESSOR_CALLBACK_BASE_URL
FORENSICS_PROCESSOR_BEARER_TOKEN
forensics-processor-base-url
forensics-approved-processor-base-urls
forensics-processor-callback-base-url
```

`FORENSICS_CALLBACK_CLIENT_ID` must match the exact service-client id provisioned for the forensics processor. It cannot be `pending-forensics-processor`, `placeholder`, `todo`, or any other temporary value when processor-backed forensics is enabled.

Before Product enables processor-backed forensics for a tenant, the AI/processor team must provide the following contract evidence:

- Confirm `https://kgfaiservices.veyviz.com` is the official production processor host for this product and tenant.
- Confirm the exact processor submit URL Veyviz should call, for example `https://kgfaiservices.veyviz.com/api/forensics/searches`.
- Confirm the expected HTTP method, headers, request body, and response body for a search submission.
- Confirm whether the processor expects a bearer token, and the Product Secret Manager secret name/version that stores it. Do not paste the token in chat, tickets, docs, screenshots, or logs.
- Confirm the Veyviz callback URL the processor will call, normally `https://hubingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results`.
- Confirm the service-client id and certificate identity the processor will use for callbacks.
- Confirm the callback payload schema for accepted, running, completed, failed, and partial-result states.
- Confirm the source hosts or callback hosts the processor allowlist expects from Veyviz.
- Provide one successful redacted curl or HTTP transcript for processor submission and one for callback delivery.

Copy/paste handoff for AI forensics processor readiness:

```text
Veyviz forensics processor contract request

Product will not enable processor-backed forensics from a vague hostname alone.

Please provide:

1. Official production processor host:
   - Is https://kgfaiservices.veyviz.com the correct production host for this Veyviz tenant?

2. Exact submit endpoint:
   - Example expected by Product: https://kgfaiservices.veyviz.com/api/forensics/searches
   - Confirm method, path, headers, request body, and response body.

3. Auth:
   - Does AI expect a bearer token from Product?
   - What Product Secret Manager secret name/version contains that token?
   - Do not send the token value in chat or docs.

4. Callback:
   - Product callback URL: https://hubingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results
   - Confirm the service-client id and mTLS certificate identity AI will use for callbacks.
   - Confirm callback payload examples for completed and failed jobs.

5. Allowlist:
   - Confirm which Veyviz source/callback hosts AI will allow.
   - Confirm redirects are not required.

6. Evidence:
   - Send one redacted successful submit transcript.
   - Send one redacted successful callback transcript.
   - Include tenant, timestamp, request id/job id, and status codes.

Until this is provided, Product should keep processor-backed forensics disabled or pending.
```

Processor endpoint and sync endpoint are different:

| Term               | Meaning                                                       |
| ------------------ | ------------------------------------------------------------- |
| Sync webhook       | Veyviz tells a vendor that watchlist/topology data changed    |
| Processor endpoint | Veyviz sends a forensics job request to an approved processor |
| Callback endpoint  | Processor sends completed job results back to Veyviz          |

Plain English: watchlist/topology sync keeps vendor data fresh. Forensics processor integration starts a job and receives the answer.

Veyviz validates the forensics processor request and callback contract with:

```powershell
pnpm run check:vendor-integration:forensics-mock-canary
```

This is a local non-sending gate. It proves the outbound processor request uses the tenant header and body tenant, posts to `/api/forensics/searches`, refuses redirects, uses a safe allowlisted HTTPS processor URL, sends the trusted ingest callback URL, redacts bearer-token evidence, and requires the callback receiver to use the configured service-client identity.

Plain English: this proves Veyviz can safely hand a search job to a processor and only accept the result back through the trusted ingest callback path.

## 14. Live Camera Feed Access For AI Services

Live feed access is not a raw permanent RTSP password. The supported model is:

1. Vendor/service is approved for a tenant.
2. Vendor/service is approved for specific cameras or camera groups.
3. Vendor/service requests a Hub-issued read ticket.
4. Hub checks tenant, principal, camera, and permission.
5. Hub returns a short-lived MediaMTX/RTSP read URL/token.
6. Vendor reads only the approved tenant path.

Supported variants:

| Variant   | Meaning                                           |
| --------- | ------------------------------------------------- |
| `sd`      | Standard-definition stream                        |
| `sd_h264` | Browser-compatible SD H.264 stream when available |
| `hd_hevc` | HD HEVC stream                                    |
| `hd_ai`   | Machine/service-client-only AI HD stream          |

Stream path shape:

```text
tenants/<tenantId>/agents/<agentId>/<cameraId>/<variant>
```

Example:

```text
tenants/kgf-studio/agents/full-screen-cinemas-ground/cam-01/hd_ai
```

Plain English: vendors do not get a master RTSP password. They get a short-lived ticket for one tenant/camera/variant after Hub authorizes the request.

`hd_ai` is not a browser, mobile, or ordinary human-viewer stream. Hub rejects an
`hd_ai` read ticket unless the authenticated principal is an authorized machine
service client with access to that camera. Browser and mobile surfaces use their
approved viewer variants such as `sd`, `sd_h264`, or WHEP/WebRTC.

### 14.1 Important Boundary

The write-side service-client mTLS endpoints and the live-feed read-ticket flow are separate. A service-client certificate that can write AI measurements does not automatically grant camera feed read access.

Plain English: writing results and reading video are two different permissions.

Machine RTSP read ticket endpoint:

```text
GET https://hub.veyviz.com/web-api/live/client/rtsp-access?agentId=<agentId>&cameraId=<cameraId>&variant=hd_ai
Authorization: Bearer <access-token>
```

This `hub.veyviz.com` route is the bearer-authenticated machine read facade. It is
different from the trusted-edge write routes on `hubingest.veyviz.com`, which require
the active service-client mTLS certificate. A bearer token does not replace mTLS
for ingest, and an ingest certificate does not by itself grant live-camera access.
Both identities must represent the same approved tenant/service-client contract.

Example:

```text
GET https://hub.veyviz.com/web-api/live/client/rtsp-access?agentId=full-screen-cinemas-ground&cameraId=cam-03&variant=hd_ai
```

Plain English: the AI service does not browse the UI to get video. It calls this API, receives a short-lived RTSP URL/token, and opens that returned URL with its video client.

Read tickets expire in no more than 120 seconds. Use the returned `expiresAt` or
`expiresInSec` rather than assuming a fixed lifetime, open the RTSP connection
immediately, and request a new ticket for a later connection. Never persist or log
the ticket password.

## 15. Example: AI Rule Measurement Event

Endpoint:

```text
POST https://hubingest.veyviz.com/ingest-api/api/topology/ai-rule-measurements
```

Example queue measurement:

```json
{
  "tenantId": "kgf-studio",
  "siteId": "full-screen-cinemas",
  "cameraId": "cam-01",
  "registryId": "full-screen-cinemas-ground-cam-01",
  "agentId": "full-screen-cinemas-ground",
  "calibrationVersion": 1,
  "topologyCursor": "cursor-123",
  "ruleId": "queue-main-entry",
  "geometryId": "queue-zone-1",
  "criteriaHash": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "criteriaRevisionId": "criteria-rev-1",
  "eventId": "ai-event-0001",
  "occurredAt": "2026-06-25T10:00:00.000Z",
  "sourceStreamName": "hd_ai",
  "sourceMessageId": "msg-0001",
  "kind": "queue_data",
  "intent": "queue_zone",
  "queueDepth": 3,
  "occupancy": 5,
  "subjectCount": 5,
  "objectClass": "person"
}
```

Plain English: this event says what was measured, where it was measured, which rule it belongs to, and which exact criteria version was used.

Calibration readiness and AI-rule measurement events must include `tenantId`, `siteId`, `agentId`, `registryId`, `cameraId`, `calibrationVersion`, and the relevant `geometryId`/`ruleId` identifiers. The `registryId` is the canonical topology camera id, for example `full-screen-cinemas-ground-cam-01`; `cameraId` remains the short camera id, for example `cam-01`; `agentId` must equal that camera's topology agent/floor id. Missing or mismatched agent context is a contract failure, not a value Veyviz guesses.

For `intent=lpr_gate`, treat success as durable native-LPR materialization. Keep the same stable `eventId` when retrying a failed request. Analytics is a projection consumer for this path and is not the authority that creates the visit session.

## 16. Example: Calibration Readiness

Endpoint:

```text
POST https://hubingest.veyviz.com/ingest-api/api/topology/calibration-readiness
```

Example:

```json
{
  "tenantId": "kgf-studio",
  "siteId": "full-screen-cinemas",
  "agentId": "full-screen-cinemas-ground",
  "cameraId": "cam-01",
  "registryId": "full-screen-cinemas-ground-cam-01",
  "status": "ready",
  "calibrationVersion": 1,
  "topologyCursor": "cursor-123",
  "streamVariant": "hd_ai",
  "checkedAt": "2026-06-25T10:00:00.000Z",
  "errors": [],
  "warnings": [],
  "ruleReadiness": [],
  "workerId": "kgf-ai-worker-1",
  "sourceSystem": "vendor-ai",
  "modelVersion": "1.0.0"
}
```

Plain English: this tells Hub whether the AI service can understand the camera geometry and rules.

## 17. Example: LPR Recognition

Endpoint:

```text
POST https://hubingest.veyviz.com/ingest-api/api/lpr/recognitions
```

Example:

```json
{
  "timestamp": 1782381600000,
  "camera": { "id": "cam-01", "name": "Main Gate Camera" },
  "agent": { "id": "full-screen-cinemas-ground", "name": "Ground Connector" },
  "zone": { "id": "main-gate", "name": "Main Gate" },
  "plate": {
    "text": "KL07AB1234",
    "confidence": 0.94
  },
  "snapshot": {
    "bucket": "vevyiz-tenants-alerts",
    "objectKey": "tenants/kgf-studio/alerts/lpr-recognition-0001/snapshot.jpg"
  }
}
```

Plain English: LPR events are tenant-scoped by the certificate identity. The body identifies the camera, agent, plate, and evidence.

## 18. Alert Media Upload URL

Use this before alert ingest when your service does not have direct scoped GCS write authority.

Endpoint:

```text
POST https://hubingest.veyviz.com/ingest-api/api/media/alerts/upload-url
```

Auth:

```text
service-client mTLS
required permission: alerts.ingest.write
```

Request:

```json
{
  "alertId": "vendor-alert-0001",
  "kind": "snapshot",
  "contentType": "image/jpeg",
  "fileName": "snapshot.jpg",
  "ttlSeconds": 300
}
```

Response:

```json
{
  "bucket": "vevyiz-tenants-alerts",
  "objectKey": "tenants/kgf-studio/alerts/vendor-alert-0001/snapshot.jpg",
  "uploadUrl": "<short-lived signed upload URL>",
  "method": "PUT",
  "expiresAt": 1780000900000,
  "expiresInSeconds": 300,
  "headers": {
    "Content-Type": "image/jpeg"
  },
  "alertMedia": {
    "bucket": "vevyiz-tenants-alerts",
    "objectKey": "tenants/kgf-studio/alerts/vendor-alert-0001/snapshot.jpg"
  }
}
```

Upload:

```text
PUT <uploadUrl>
Content-Type: image/jpeg
<raw image bytes>
```

Rules:

- Use the exact `Content-Type` Veyviz returned.
- Upload before the URL expires.
- Request one upload URL per media object.
- Post the returned bucket/objectKey in the alert ingest payload.
- Do not send public URLs or signed read URLs in the alert payload.
- The object key tenant prefix is created from the authenticated service-client tenant, not from a caller-controlled body field.
- The same `alertId` may be used independently by two tenants, but the returned object keys must stay in separate tenant prefixes.

The upload URL call and final alert ingest are synchronous admission boundaries.
Veyviz's internal Alerts outbox begins only after a valid alert has been accepted
and persisted. Until that point the vendor must retain the event and media state in
its own durable, tenant-partitioned outbox.

Partial-upload recovery rules:

1. Keep the same stable `alertId` for the same real-world event.
2. If upload-URL issuance fails with `429`, `503`, or a transport timeout, retain the
   event and retry with bounded exponential backoff and jitter.
3. If an upload URL expires before a successful upload, request a fresh URL for the
   same `alertId` and media kind.
4. If media upload succeeds but alert ingest fails transiently, retain the exact
   returned bucket/object key and retry alert ingest with the same `alertId`.
5. On `400`, read the returned field errors, correct the payload, and retry the same
   event ID. Do not generate a replacement alert.
6. Mark an outbox record complete only after Veyviz accepts the final alert ingest.

### 18.1 Recording Media Upload URL

Use this before recording ingest when your service does not have direct scoped GCS write authority.

Endpoint:

```text
POST https://hubingest.veyviz.com/ingest-api/api/media/recordings/upload-url
```

Auth:

```text
service-client mTLS
required permission: recordings.ingest.write
```

Request:

```json
{
  "recordingId": "vendor-recording-0001",
  "camera": { "id": "cam-01" },
  "floor": { "id": "pukalakkatt-builders-edappally-stairs" },
  "contentType": "video/mp4",
  "fileName": "clip.mp4",
  "ttlSeconds": 300
}
```

Response:

```json
{
  "bucket": "vevyiz-tenants-recordings",
  "objectKey": "tenants/pukalakkatt-builders/recordings/pukalakkatt-builders-edappally-stairs-cam-01/vendor-recording-0001/clip.mp4",
  "uploadUrl": "<short-lived signed upload URL>",
  "method": "PUT",
  "expiresAt": 1780000900000,
  "expiresInSeconds": 300,
  "headers": {
    "Content-Type": "video/mp4"
  },
  "recordingMedia": {
    "bucket": "vevyiz-tenants-recordings",
    "objectKey": "tenants/pukalakkatt-builders/recordings/pukalakkatt-builders-edappally-stairs-cam-01/vendor-recording-0001/clip.mp4"
  }
}
```

Rules:

- Use the exact `Content-Type` Veyviz returned.
- Upload before the URL expires.
- Request one upload URL per recording object.
- Prefer `camera.id = cameras[].id` from topology.
- If `camera.id` is only the short `cameras[].cameraId`, include `floor.id = cameras[].agentId`; otherwise Veyviz rejects the upload URL request as missing agent/floor context.
- Post the returned bucket/objectKey in the recording ingest payload.
- Do not send public URLs or signed read URLs in the recording payload.
- The object key tenant prefix is created from the authenticated service-client tenant.

### 18.1.1 Recording Upload Failure Root Cause Handoff

If a recording ingest request is rejected with:

```text
recording media bucket is not in the configured media bucket allowlist
```

the normal root cause is that the external service skipped the Veyviz upload-url flow and sent a bucket that Veyviz did not issue.

Current production storage authority:

```text
recording media bucket: vevyiz-tenants-recordings
tenant object prefix: tenants/<tenantId>/recordings/...
```

External AI services must not upload recordings to old, private, phase-specific, cross-project, or vendor-owned buckets and then ask Veyviz to trust those bucket names. For example, this is not an approved production recording media reference:

```json
{
  "media": {
    "bucket": "veyviz-hub-veyviz-phase2-ai-recordings",
    "objectKey": "some/vendor/or/legacy/path/clip.mp4"
  }
}
```

Plain English: Veyviz is not a video player for arbitrary external GCS buckets. Veyviz owns the upload decision, returns the bucket/objectKey, and later plays only tenant-scoped media that came through the approved path.

Correct recording flow:

1. Call Veyviz for a signed upload URL:

   ```http
   POST https://hubingest.veyviz.com/ingest-api/api/media/recordings/upload-url
   ```

   The request must use service-client mTLS and a service-client with `recordings.ingest.write`.

2. Upload the raw MP4 bytes to the returned `uploadUrl` using `PUT` and the exact returned `Content-Type`.

3. Call recording ingest:

   ```http
   POST https://hubingest.veyviz.com/ingest-api/api/media/recordings
   ```

4. In the ingest payload, send the exact `bucket` and `objectKey` from step 1.

Correct example:

```json
{
  "recordingId": "vendor-recording-0001",
  "camera": { "id": "full-screen-cinemas-ground-cam-01" },
  "floor": { "id": "full-screen-cinemas-ground" },
  "time": { "start": 1782381600000, "end": 1782381630000 },
  "media": {
    "bucket": "vevyiz-tenants-recordings",
    "objectKey": "tenants/kgf-studio/recordings/full-screen-cinemas-ground-cam-01/vendor-recording-0001/clip.mp4"
  }
}
```

AI service action checklist:

- Stop sending `veyviz-hub-veyviz-phase2-ai-recordings` or any bucket not returned by Veyviz.
- Configure the AI recorder/uploader to call `POST /ingest-api/api/media/recordings/upload-url` before every recording ingest.
- Persist the returned `bucket` and `objectKey` beside the AI recording job.
- Upload the MP4 bytes before the signed URL expires.
- Send only the returned `bucket` and `objectKey` in `POST /ingest-api/api/media/recordings`.
- Treat playback failures on `/web-api/media/recordings/{recordingId}/clip` as expected when the saved recording metadata points to an unapproved bucket.
- Send Product the failing request timestamp, tenant, service-client id, `recordingId`, returned upload-url response if any, and final ingest payload with secrets removed.

Product-side note: if `POST /ingest-api/api/media/recordings/upload-url` returns 500 for a correctly authenticated service-client, that is a Product operational/IAM issue on the Veyviz-owned bucket/signing path. It is not fixed by allowing a legacy external bucket. The expected product bucket remains `vevyiz-tenants-recordings`.

Copy/paste handoff for AI recording upload:

```text
Veyviz recording upload contract

Do not upload recording clips to veyviz-hub-veyviz-phase2-ai-recordings or any vendor/legacy bucket and then send that bucket to Veyviz.

For every recording clip:

1. Request a Veyviz signed upload URL over service-client mTLS:

   POST https://hubingest.veyviz.com/ingest-api/api/media/recordings/upload-url

   Body:
   {
     "recordingId": "vendor-recording-0001",
     "camera": { "id": "cam-01" },
     "floor": { "id": "pukalakkatt-builders-edappally-stairs" },
     "contentType": "video/mp4",
     "fileName": "clip.mp4",
     "ttlSeconds": 300
   }

2. Veyviz will return:

   {
     "bucket": "vevyiz-tenants-recordings",
     "objectKey": "tenants/<tenantId>/recordings/<canonicalTopologyCameraId>/<recordingId>/clip.mp4",
     "uploadUrl": "<short-lived signed upload URL>",
     "method": "PUT",
     "headers": { "Content-Type": "video/mp4" }
   }

3. Upload the MP4 bytes:

   PUT <uploadUrl>
   Content-Type: video/mp4
   <raw mp4 bytes>

4. Then ingest recording metadata:

   POST https://hubingest.veyviz.com/ingest-api/api/media/recordings

   The media field must use the exact bucket/objectKey Veyviz returned:

   "media": {
     "bucket": "vevyiz-tenants-recordings",
     "objectKey": "tenants/<tenantId>/recordings/<canonicalTopologyCameraId>/<recordingId>/clip.mp4"
   }

If your ingest payload contains bucket veyviz-hub-veyviz-phase2-ai-recordings, Veyviz will reject it. That rejection is expected and protects the product boundary.
```

## 19. Example: Alert Ingest

Endpoint:

```text
POST https://hubingest.veyviz.com/ingest-api/api/media/alerts
```

Example:

```json
{
  "alertId": "vendor-alert-0001",
  "type": "queue_threshold",
  "severity": "medium",
  "category": "operations",
  "timestamp": 1782381600000,
  "camera": { "id": "full-screen-cinemas-ground-cam-03", "name": "cam-03" },
  "floor": { "id": "full-screen-cinemas-ground", "name": "Ground Floor" },
  "zone": { "id": "main-gate", "name": "Main Gate" },
  "snapshot": {
    "bucket": "tenant-approved-bucket",
    "objectKey": "tenants/kgf-studio/alerts/vendor-alert-0001.jpg"
  },
  "metadata": {
    "source": "vendor-ai",
    "confidence": 0.91
  }
}
```

Plain English: alert IDs should be stable and idempotent. Object keys must stay inside the tenant-approved storage path.

Preferred camera identity:

```text
camera.id = topology.cameras[].id from topology snapshot
```

Supported migration identity:

```text
camera.id = cameras[].cameraId
floor.id = cameras[].agentId
```

Authoritative rule: the preferred `camera.id` is `topology.cameras[].id`; short `camera.id`/`cameraId` fallback is accepted only when `floor.id` equals `agentId` in the same payload. Wrong-tenant camera ids are denied.

Camera identity is endpoint-specific. Do not mechanically copy one field into every
API:

- Live read-ticket query: send the topology camera's short `cameraId` together with
  its `agentId`.
- Alert/recording media payload: prefer canonical `topology.cameras[].id`; the short
  form is accepted only with matching `floor.id = agentId`.
- Stream and analytics payload: send `tenant_id`, `agent_id`, and `camera_id` as the
  applicable stream contract requires.
- Calibration/rule events: send both canonical `registryId` and short `cameraId`,
  plus `agentId`, version, and geometry/rule identifiers.

Plain English: there is one topology camera, but different endpoints deliberately
carry its canonical ID, short ID, and agent context in different named fields.

Example:

```json
{
  "camera": { "id": "cam-03" },
  "floor": { "id": "full-screen-cinemas-ground" }
}
```

Veyviz resolves this to:

```text
full-screen-cinemas-ground-cam-03
```

Plain English: `cam-03` alone is not globally unique. `cam-03` plus `full-screen-cinemas-ground` inside the service-client tenant is enough for Veyviz to find the actual topology camera.

### 19.1A Watchlist Match Alerts

Live Watchlist person detections are normal alert-ingest records with a strict extra identity rule.

Use:

```text
POST https://hubingest.veyviz.com/ingest-api/api/media/alerts
```

Required:

- `type` must be `watchlist_match`.
- `alertId` must be stable across retries.
- `camera.id`, `floor.id`, and `zone.id` must resolve inside the authenticated service-client tenant.
- `snapshot.bucket` and `snapshot.objectKey` should reference the frame where the match was captured.
- `alertRecording.bucket` and `alertRecording.objectKey` should reference the optional clip.
- matched Watchlist person id must be sent explicitly as one of:
  - `watchlistPersonId`
  - `personId`
  - `matchedPersonId`
  - `watchlist.personId`
  - `watchlist.id`
  - `watchlistPerson.id`
  - `matchedPerson.id`

Preferred example:

```json
{
  "alertId": "watchlist-cam01-20260709-001",
  "type": "watchlist_match",
  "severity": "high",
  "category": "suspicious",
  "timestamp": 1783577931833,
  "camera": {
    "id": "pukalakkatt-builders-edappally-stairs-cam-01",
    "name": "cam-01"
  },
  "floor": {
    "id": "pukalakkatt-builders-edappally",
    "name": "Edappally"
  },
  "zone": {
    "id": "pukalakkatt-builders-edappally-stairs-stairs",
    "name": "Entrance"
  },
  "snapshot": {
    "bucket": "vevyiz-tenants-alerts",
    "objectKey": "tenants/pukalakkatt-builders/alerts/watchlist-cam01-20260709-001/snapshot.jpg"
  },
  "alertRecording": {
    "bucket": "vevyiz-tenants-recordings",
    "objectKey": "tenants/pukalakkatt-builders/recordings/pukalakkatt-builders-edappally-stairs-cam-01/watchlist-cam01-20260709-001/clip.mp4"
  },
  "watchlistPersonId": "c8c9edf2-b73f-4cf1-8884-9c1acaa8c307",
  "matchedPerson": {
    "id": "c8c9edf2-b73f-4cf1-8884-9c1acaa8c307",
    "name": "Optional display name"
  },
  "metadata": {
    "sourceSystem": "vendor-ai",
    "score": 0.6,
    "matchType": "face"
  }
}
```

Temporary migration fallback:

- Veyviz can bind a `watchlist_match` alert when a UUID-shaped person id is present only in `metadata.tags` or `payload.tags`.
- Veyviz accepts that fallback only if the UUID resolves to a Watchlist person in the same authenticated tenant.
- Same tenant means the Watchlist person id must belong to the tenant authenticated by the service-client certificate; a UUID from another tenant must not bind.
- This fallback exists for migration compatibility. It is not the production contract.
- Do not send only `summary: "Watchlist match: Person Name"`; display names are not stable IDs.

Product behavior:

- Alerts hold the source event, snapshot, and optional recording.
- Watchlist holds person profiles plus match history linked back to alert id.
- The Watchlist page may show a compact Recent Matches list.
- Clicking a Watchlist person opens the person evidence view with all match entries.
- Clicking a match entry opens the linked alert/media evidence through Veyviz authenticated media proxy routes.
- If a `watchlist_match` omits a stable Watchlist person id, Veyviz treats the alert only as unlinked evidence and does not create or count a Watchlist person match.
- Human browser reads must not use direct GCS signed read URLs.
- Old historical alert rows are not automatically repaired unless Veyviz runs an approved replay/backfill.

Plain English: if AI sees Mammootty2, send Mammootty2's Watchlist person UUID in a real person-id field. The snapshot/clip belongs to the alert. The Watchlist match points back to that alert so operators can review evidence.

## 19.1 Redis And Realtime Streams

Redis is not a standard vendor interface.

Veyviz uses Redis internally for short-lived runtime coordination and some stream fanout paths. Examples include:

| Internal Redis use                        | Meaning                                      |
| ----------------------------------------- | -------------------------------------------- |
| Occupancy stream such as `img:stream`     | Fast internal image/occupancy event path     |
| Analytics streams such as `analytics:*`   | Internal analytics event movement            |
| Watchlist change stream                   | Internal source for dispatcher delivery      |
| Realtime alert fanout                     | Push fresh alerts to active browser sessions |
| WebSocket/session/ticket/rate-limit state | Short-lived coordination and safety checks   |

Plain English: Redis is the platform's internal fast message board. Normal AI/service vendors should not connect to Redis directly.

If Veyviz explicitly approves a Redis publisher integration, that approval must be a separate Redis publisher registration under Settings. The vendor guide for ordinary service-client mTLS HTTP integrations does not grant Redis access.

Vendors should use:

- mTLS ingest APIs for writes
- signed webhooks for Veyviz-to-vendor change delivery
- Hub-issued read tickets for camera feeds

Plain English: do not build a vendor integration that depends on reading Veyviz Redis keys unless Veyviz gives a separate Redis publisher contract.

Approved Redis publisher integrations are configured separately:

```text
Settings > Redis publishers
/settings/redis-publishers
```

Redis publisher requirements:

- Redis TLS must be used when the runtime requires it.
- Each publisher gets its own ACL username and password.
- Each publisher writes only to tenant-prefixed streams returned by Veyviz, for example `tenant:<tenantId>:analytics:lnpr`.
- Do not write to raw shared streams such as `analytics:lnpr`, `analytics:perimeter`, `analytics:footfall`, `analytics:stream`, or `img:stream`.
- The stream tenant, payload `tenant_id`, and registered publisher tenant must match.
- The current v1 publisher contract uses the approved Redis database only; do not choose arbitrary Redis DB numbers.
- Redis publisher access is production-active only after the Veyviz Redis publisher gateway, Redis ACL sync, and `redis-publisher-bridge` are deployed and healthy.
- Service-client mTLS certificates are not Redis credentials.
- Do not use `service-client-ca.pem` for Redis.

Plain English: Redis publisher access is a separate production contract. A normal service-client bootstrap bundle does not grant Redis access.

The current detailed Redis publisher handoff, including KGF and Pukalakkatt example stream lists, lives in [Veyviz AI Service Recovery Handoff](./veyviz-ai-service-recovery-handoff.md#9-redis-publisher-handoff).

## 19.2 Alert Notification Routing

Alert ingest and alert notification delivery are separate.

Vendor alert ingest creates or updates a tenant-scoped alert:

```text
POST /ingest-api/api/media/alerts
```

Operator/admin notification routing decides who receives email or WhatsApp messages for that tenant:

```text
Settings > Notification routing
GET /api/alerts/notification-routing
PUT /api/alerts/notification-routing
```

Notification recipient shape:

```json
{
  "recipients": [
    {
      "id": "soc-email",
      "label": "SOC email",
      "contact": "soc@example.com",
      "channel": "email"
    },
    {
      "id": "ops-whatsapp",
      "label": "Ops WhatsApp",
      "contact": "+919999999999",
      "channel": "whatsapp"
    }
  ]
}
```

Vendors do not choose email or WhatsApp recipients inside alert payloads. The alert payload says what happened. Veyviz tenant settings decide who receives it.

Plain English: a vendor reports the fire alarm. The tenant's Veyviz settings decide which people get notified.

Veyviz validates the provider delivery envelope contract with:

```powershell
pnpm run check:vendor-integration:provider-mock-canary
```

This is a local non-sending gate. It proves alert email, alert WhatsApp, and report email envelopes carry tenant context, use explicit recipients, normalize WhatsApp recipients, skip invalid recipients, and do not expose SMTP or Twilio secrets.

Plain English: this proves Veyviz will build safe delivery requests before live provider canaries send real messages.

Before rerunning a report email live canary after an SMTP `535` failure, the
operator must run the non-sending Reports SMTP auth preflight:

```powershell
pnpm run check:vendor-integration:provider-smtp-auth -- `
  --summary-out artifacts/live-war-room/reports-smtp-auth-preflight.json
```

Plain English: this asks the SMTP provider whether the Reports username and
password are accepted, but it does not send an email. Copy only a short artifact
path or ticket reference into `VEYVIZ_REPORTS_SMTP_AUTH_PREFLIGHT_EVIDENCE`;
do not paste SMTP usernames or passwords into the evidence file.

When the operator is ready to send real provider canaries, Veyviz uses the opt-in live provider canary:

```powershell
pnpm run check:vendor-integration:provider-live-canary -- `
  --run-id provider-live-YYYYMMDD-HHMM
```

For multiple tenants, the operator runs the same command with `--matrix <matrix.json>`. Each matrix tenant supplies its own tenant login, service-client certificate/key paths, camera/floor/zone ids, and explicit alert/report recipients. Recipient lists can be supplied through `alertEmailRecipientsEnv`, `alertWhatsappRecipientsEnv`, and `reportEmailRecipientsEnv` so the file does not need to contain contact values. If the vendor test payload uses a short camera id, the matrix should also provide `registryCameraId` from the topology snapshot. If it is omitted, the canary derives the common registry id form as `<floorId>-<cameraId>`.

Do not use `service-client-ca.pem` as the HTTPS server trust bundle for `hubingest.veyviz.com`. The public ingest host uses its normal public TLS certificate chain. `serverCaFile` is only for a private test host that uses a private server CA.

This live command uses only public product paths: tenant web login, Settings-backed notification/report routes, `POST https://hubingest.veyviz.com/ingest-api/api/media/alerts/upload-url`, signed media upload, and `POST https://hubingest.veyviz.com/ingest-api/api/media/alerts`.

The live command writes a redacted `vendor-provider-live-canary.json` artifact containing the `runId`. That artifact proves Veyviz submitted the alert email, WhatsApp, and report email canary path. Production activation still needs provider-side evidence for the same `runId`:

```text
VEYVIZ_ALERT_EMAIL_CANARY_EVIDENCE=<Brevo/SMTP message or log reference>
VEYVIZ_ALERT_WHATSAPP_CANARY_EVIDENCE=<Twilio WhatsApp message SID or log reference>
VEYVIZ_REPORTS_SMTP_AUTH_PREFLIGHT_EVIDENCE=<Reports SMTP auth preflight artifact or ticket reference>
VEYVIZ_REPORT_EMAIL_CANARY_EVIDENCE=<Brevo/SMTP report email message or log reference>
```

Plain English: Veyviz can prove it sent the canary request. Brevo/Twilio/provider logs prove the outside provider actually accepted and delivered it.

## 19.3 Report Recipients And Delivery

Report recipients are tenant settings controlled by Veyviz admins:

```text
GET /api/reports/recipients
PUT /api/reports/recipients
```

Required permissions:

```text
report.recipients.read
report.recipients.configure
```

Rules:

- Recipients are tenant-scoped.
- There is no global recipient fallback.
- Explicit recipients on a report run must already be allowed for that tenant.
- Vendors must not submit cross-tenant report recipients.
- The provider delivery envelope contract is checked by `pnpm run check:vendor-integration:provider-mock-canary`.

Plain English: report emails go only to addresses configured for that tenant.

## 19.4 SMTP And Twilio Operator Setup

SMTP and Twilio credentials are operator-owned deployment settings. Vendors do not send these values in API payloads.

Helm/runtime provider knobs:

```text
alerts-email-enabled
alerts-twilio-enabled
alerts-notification-provider-mode
alerts-smtp-user
alerts-twilio-account-sid
alerts-twilio-whatsapp-from
report-email-enabled
report-email-to
smtp-host
smtp-port
smtp-secure
smtp-from-address
```

Secret-file inputs mounted from Secret Manager:

```text
TWILIO_AUTH_TOKEN_FILE
SMTP_PASSWORD_FILE
SMTP_USER_FILE
SMTP_PASS_FILE
```

Production secret values must be supplied through the approved operator runtime path such as Terraform-managed Secret Manager versions. They must not be committed to Git, placed in vendor documents, or sent in service-client payloads.

Plain English: Veyviz operations owns mail and WhatsApp provider credentials. Vendors only send business events.

## 20. Error Handling Rules

| Status | Meaning                                   | Vendor Action                                                 |
| ------ | ----------------------------------------- | ------------------------------------------------------------- |
| 400    | Invalid payload                           | Fix request; do not retry blindly                             |
| 401    | Certificate/token/auth missing or invalid | Stop and check certificate, token, endpoint, and mTLS setup   |
| 403    | Authenticated but not allowed             | Stop and ask Veyviz to verify capability/camera/tenant access |
| 404    | Resource not found under tenant           | Check tenant, agent, camera, site, zone IDs                   |
| 409    | Conflict or duplicate                     | Treat as idempotency/collision issue                          |
| 429    | Rate limited                              | Back off with jitter                                          |
| 5xx    | Server/transient issue                    | Retry with exponential backoff and idempotency                |

Plain English: do not hammer the API when denied. `401` and `403` usually mean configuration or permission, not transient failure.

Validation failures use `Content-Type: application/problem+json`. A schema `400`
returns `type`, `title`, `status`, `detail`, `instance`, and `errors`. The
constraint-violation type is
`https://zalando.github.io/problem/constraint-violation`, status is `400`, and
detail is `Validation failed`. Use `errors[].path` and `errors[].message` to
correct caller-owned fields. Do not parse human text to decide authorization or
retry policy.

Example:

```json
{
  "type": "https://zalando.github.io/problem/constraint-violation",
  "title": "Invalid request payload",
  "status": 400,
  "detail": "Validation failed",
  "instance": "/ingest-api/api/media/alerts",
  "errors": [{ "path": ["camera", "id"], "message": "Required" }]
}
```

For mTLS-protected service-client operations, distinguish these cases:

- `401`: the presented identity is missing, invalid, revoked, inactive, or otherwise
  not accepted. Stop automatic retries and repair or rotate the identity.
- `503`: the Product cannot currently reach its certificate-status authority or
  another required identity dependency. Preserve the event and retry with bounded
  backoff; do not bootstrap a new service client or replace the certificate merely
  because the authority is temporarily unavailable.

The certificate-status authority is Veyviz's Device Identity service. It is a
Product-owned dependency, not a public CA endpoint the vendor should call.

## 21. Idempotency And Retries

Vendors must make retries safe:

- Use stable `eventId`, `alertId`, `recordingId`, or vendor message IDs.
- Do not generate a new ID for the same real-world event during retry.
- Use exponential backoff.
- Include enough log context to trace tenant, client ID, endpoint, request ID, and event ID.

Plain English: a network retry must not create five duplicate alerts.

## 22. Data Isolation Rules

The vendor must obey these rules:

1. Never mix tenant data in one request.
2. Never send another tenant's agent/camera IDs under the current certificate.
3. Never reuse one tenant's certificate for another tenant.
4. Never store raw Veyviz tenant data in a shared, unlabeled queue.
5. All durable vendor records must include tenant ID.
6. All vendor logs must include tenant ID and client ID but must not log private keys or raw bootstrap tokens.
7. All stream paths must include `tenants/<tenantId>/...`.
8. All callbacks must use the endpoint from the bootstrap bundle.

Plain English: every file, queue message, database row, and log line in the vendor system must know which tenant it belongs to.

### 21.1 Multi-Tenant Identity Acceptance Matrix

Every service-client certificate identity is tenant-scoped:

```text
urn:veyviz:service-client:<tenantId>:<clientId>
```

Device certificate identities are also tenant-scoped:

```text
urn:veyviz:device:<tenantId>:<deviceId>
```

Acceptance checks:

| Scenario                                       | Expected result                                               |
| ---------------------------------------------- | ------------------------------------------------------------- |
| Same `clientId` exists in two tenants          | Each certificate reaches only its own tenant                  |
| Request body includes another `tenantId`       | Body tenant is ignored or rejected; cert tenant remains owner |
| Wrong-tenant camera ID is requested            | Request is denied                                             |
| Stream path omits `tenants/<tenantId>/...`     | Request is denied                                             |
| Vendor durable queue lacks tenant/client label | Vendor is not production-ready                                |

Plain English: the tenant comes from the certificate and authenticated session, not from a loose body field that a caller can change.

## 23. Security Requirements

Vendors must:

- Protect private keys using OS/key-vault permissions.
- Never email private keys.
- Never commit tokens, certs, or keys to source control.
- Rotate certificates before expiry.
- Revoke compromised certificates immediately.
- Use TLS verification.
- Validate server certificates using the provided CA bundle.
- Keep separate runtime identities per tenant.
- Provide audit logs to Veyviz on request for incident investigation.

Plain English: a certificate is production access. Treat it like a privileged credential.

## 24. Logging Requirements

Every vendor request log should include:

- timestamp
- environment
- tenant ID
- client ID
- endpoint path
- HTTP method
- response status
- request ID if supplied
- event ID or camera ID if applicable
- retry attempt number

Logs must not include:

- private key
- raw bootstrap token
- full certificate PEM unless explicitly requested for debugging
- bearer token or RTSP password

Plain English: logs must help debug without leaking credentials.

## 25. Vendor Acceptance Test

Before production approval, the vendor must prove:

1. Bootstrap token exchanged successfully.
2. Issued certificate contains the correct URI SAN.
3. Certificate fingerprint matches the Veyviz active certificate record.
4. At least one authorized endpoint returns success.
5. Unauthorized endpoint returns `403` or `401`.
6. Wrong tenant access is denied.
7. Retry behavior is safe.
8. Logs include tenant/client/event context without secrets.
9. Live feed read, if required, uses Hub-issued read tickets.
10. Vendor can explain how tenant separation is enforced inside their own system.
11. Same `clientId` tested under two tenants remains isolated.
12. Wrong-tenant camera, watchlist, topology, report, and callback attempts are denied.
13. `hd_ai` succeeds for an authorized machine service client and is denied to a
    human or browser principal.
14. A read-ticket proof records redacted ticket issuance, expiry of at most 120
    seconds, the authorized path, and usable-frame evidence; it never includes the
    ticket password.
15. Alert validation proof captures one redacted `application/problem+json` `400`
    with field paths and the corrected request's success reference.
16. Partial-upload recovery proves the same `alertId` survives URL expiry or a
    transient final-ingest failure without creating a duplicate business alert.
17. Identity failure proof distinguishes inactive-certificate `401` from simulated
    or observed certificate-authority-unavailable `503` without exposing certificate
    material.

Plain English: vendors must prove both the happy path and the denied path.

## 26. What Vendors Must Send Back To Veyviz

The vendor must complete the return checklist in `veyviz-vendor-service-client-return-checklist-v1.md` and send it back before production activation.

Plain English: Veyviz should not activate production access based on a meeting conversation. The vendor must return a written setup and test record.

### 25.1 Checklist Validation And Correction Workflow

Veyviz validates returned checklists with:

```powershell
pnpm run check:vendor-return-checklist -- "C:\path\to\vendor-return-checklist.md"
```

If the checklist fails, Veyviz generates a safe correction report with:

```powershell
pnpm run check:vendor-return-correction-report -- "C:\path\to\vendor-return-checklist.md"
```

The correction report starts with:

```text
VERDICT: REJECTED
```

The safe correction report lists only contract corrections and evidence requests. It must not contain bearer tokens, signing secrets, SMTP keys, Twilio auth tokens, private keys, raw payloads, or certificate material.

Plain English: if the returned checklist still says `kgf` or `https://kgf.veyviz.com`, Veyviz will reject it and send back a machine-generated correction list. The vendor must return a corrected checklist before production activation continues.

The published return checklist template and any generated correction packet are instruction artifacts. They are not a completed vendor return and must not be treated as proof that the vendor is ready. The vendor must fill the checklist with their real endpoint decisions and evidence.

For topology, the vendor must choose exactly one topology delivery option and delete the unused option before returning the checklist. Do not return both topology choices.

When a corrected checklist passes, the correction report starts with:

```text
VERDICT: ACCEPTED
```

That means only the corrected contract values are accepted. Live canary evidence is still required before production activation.

## 27. Change Control

This v1.0 document is binding for the current integration contract. Any future change must be issued as a new version with:

- version number
- date
- changed sections
- backward compatibility statement
- migration deadline if applicable

Plain English: after this is shared, changes must be controlled. No silent contract drift.

The clarifications above do not rename an endpoint or remove an accepted payload.
They make already-enforced identity, expiry, error-envelope, and retry boundaries
explicit. Existing integrations remain compatible when they already use the
documented endpoints, stable IDs, and topology-derived identities. Any future
removal of an accepted camera-ID form or authentication surface requires a new
version, migration notice, and deadline.
