# Veyviz Vendor Corrected Return Template

Use this template when returning corrected service-client integration details to Veyviz.

Do not include raw secrets, bearer tokens, private keys, certificate PEM blocks, SMTP keys, Twilio auth tokens, or full JSON payload dumps. Evidence must be ticket IDs, vendor log URLs, provider message IDs, or short callback references.

## Current Production Contract

Tenant ID: kgf-studio

Browser/bootstrap host: https://hub.veyviz.com

Ingest/callback host: https://hubingest.veyviz.com

AI service base URL: https://kgfaiservices.veyviz.com

Watchlist webhook URL: https://kgfaiservices.veyviz.com/api/watchlist/webhook

Forensics callback URL: https://hubingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results

Tenant header: X-Veyviz-Tenant-Id: kgf-studio

Tenant body value: "tenantId": "kgf-studio"

Service-client certificate SAN: urn:veyviz:service-client:kgf-studio:<clientId>

## Camera And Stream Identity Confirmation

Preferred alert/recording camera id: camera.id = topology.cameras[].id

Short camera fallback: accepted only when floor.id equals the same topology camera agentId

KGF canonical example: camera.id = full-screen-cinemas-ground-cam-03

KGF short fallback example: camera.id = cam-03 with floor.id = full-screen-cinemas-ground

Pukalakkatt canonical example: camera.id = pukalakkatt-builders-edappally-stairs-cam-01

Pukalakkatt short fallback example: camera.id = cam-01 with floor.id = pukalakkatt-builders-edappally

Wrong-tenant denial evidence: same short camera id under the wrong tenant is denied

Stream/analytics payloads: tenant_id, agent_id, and camera_id are present

Calibration/rule events: registryId, cameraId, calibrationVersion, and relevant geometryId/ruleId are present

## Topology Delivery Choice

Choose exactly one topology delivery option and delete the unused option before returning this file.

### Option A: Topology Push

Topology webhook URL: https://kgfaiservices.veyviz.com/api/topology/webhook

Plain English: Veyviz calls this vendor endpoint when site, floor, zone, or camera topology changes.

### Option B: No Topology Push

Topology mode: no-push. Vendor confirms topology push is not required and snapshot/delta pull will be used.

Plain English: Veyviz will not push topology change webhooks to the vendor. The vendor must pull snapshot/delta data from the Veyviz APIs according to the service-client contract.

## Vendor Evidence To Return

The first six references below are mandatory. Use short concrete evidence references only: ticket IDs, vendor log URLs, provider message IDs, or callback references. Do not leave them blank and do not use placeholders such as `TBD`, `pending`, or `<log URL>`.

- Contract confirmation reference:
- Service-client bootstrap success reference:
- Service-client SAN reference:
- Wrong-tenant denial reference:
- Watchlist webhook receipt reference:
- Topology webhook receipt reference, or no-push decision reference:
- Alert email delivery reference:
- Alert WhatsApp delivery reference:
- Reports SMTP auth preflight reference:
- Report email delivery reference:
- Forensics processor callback reference, when processor-backed forensics is enabled:

## Strict Readiness Evidence Field Names

When Veyviz prepares the final evidence file or evidence pack, use these exact mappings:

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

Plain English: put short ticket IDs, log URLs, message IDs, or callback references in these fields. Do not paste secrets, certificate PEMs, bearer tokens, private keys, SMTP keys, Twilio auth tokens, or raw payload dumps.

## Acceptance Command

Veyviz will run this command against the corrected return file:

```powershell
pnpm run check:vendor-return-checklist -- "C:\path\to\corrected-vendor-return.md"
```

The corrected return must pass before this vendor integration can be treated as production-active.
