# Veyviz Vendor Service-Client Return Checklist

Version: 1.0  
Binding date: 2026-06-25  
Purpose: Information the vendor must return to Veyviz before production activation

## 1. How To Use This Checklist

Complete one checklist per tenant and per service-client. If one vendor supports two tenants, submit two completed checklists.

Plain English: one tenant means one written proof package. Do not combine tenants into one unclear response.

## 1A. Current KGF Studio Production Contract Values

For the current KGF Studio production integration, the vendor response must use these exact values. Do not replace them with older hostnames or short tenant aliases.

| Contract field                           | Required value                                                                            |
| ---------------------------------------- | ----------------------------------------------------------------------------------------- |
| Tenant ID                                | `kgf-studio`                                                                              |
| Browser/bootstrap host                   | `https://hub.veyviz.com`                                                                  |
| Ingest/callback host                     | `https://hubingest.veyviz.com`                                                               |
| AI service base URL                      | `https://kgfaiservices.veyviz.com`                                                        |
| Watchlist webhook URL                    | `https://kgfaiservices.veyviz.com/api/watchlist/webhook`                                  |
| Forensics callback URL                   | `https://hubingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results`             |
| Required tenant header/body value        | `X-Veyviz-Tenant-Id: kgf-studio` and `"tenantId": "kgf-studio"` where the API requires it |
| Required service-client SAN shape        | `urn:veyviz:service-client:kgf-studio:<clientId>`                                         |
| Example service-client SAN               | `urn:veyviz:service-client:kgf-studio:kgf-studio-ai-service`                              |
| Stale host that must not be used         | `https://kgf.veyviz.com`                                                                  |
| Stale tenant alias that must not be used | `kgf`                                                                                     |

Topology sync decision must be one of these two options:

```text
Topology webhook URL: https://kgfaiservices.veyviz.com/api/topology/webhook
```

or:

```text
Topology mode: no-push. Vendor confirms topology push is not required and snapshot/delta pull will be used.
```

Plain English: copy these values into the completed response exactly. The production validator rejects `kgf`, `kgf.veyviz.com`, missing topology decision, and missing tenant-scoped certificate SAN evidence.

## 2. Vendor Identity

| Field                  | Vendor Response            |
| ---------------------- | -------------------------- |
| Vendor legal name      |                            |
| Vendor technical owner |                            |
| Vendor security owner  |                            |
| Escalation email       |                            |
| Escalation phone       |                            |
| Runtime environment    | `prod` / `staging` / other |
| Planned go-live date   |                            |

Plain English: Veyviz must know who owns the integration when something breaks.

## 3. Tenant And Service-Client Identity

| Field                                    | Vendor Response |
| ---------------------------------------- | --------------- |
| Veyviz tenant ID                         |                 |
| Veyviz tenant display name               |                 |
| Service-client client ID                 |                 |
| Service-client display name              |                 |
| Certificate SAN observed after bootstrap |                 |
| Certificate serial                       |                 |
| Certificate SHA-256 fingerprint          |                 |
| Certificate valid from                   |                 |
| Certificate valid to                     |                 |

Required SAN format:

```text
urn:veyviz:service-client:<tenantId>:<clientId>
```

Plain English: this proves the certificate belongs to the right tenant and service-client.

## 4. Requested Capabilities

Mark only the capabilities required for this integration.

| Capability                   | Required? | Reason |
| ---------------------------- | --------: | ------ |
| Alerts ingest                |           |        |
| Recordings ingest            |           |        |
| LPR recognitions ingest      |           |        |
| Watchlist sync               |           |        |
| Topology sync                |           |        |
| Calibration readiness        |           |        |
| AI rule measurements ingest  |           |        |
| Forensics callbacks          |           |        |
| Self cert rotation           |           |        |
| Live feed read ticket access |           |        |

Plain English: if the service does not need a permission, do not ask for it.

## 5. Live Feed Requirements

Complete this section only if the service needs camera feeds.

| Field                                                      | Vendor Response                     |
| ---------------------------------------------------------- | ----------------------------------- |
| Needs live video?                                          | Yes / No                            |
| Needs RTSP?                                                | Yes / No                            |
| Needs WHEP/WebRTC?                                         | Yes / No                            |
| Required stream variants                                   | `sd`, `sd_h264`, `hd_hevc`, `hd_ai` |
| Tenant IDs needed                                          |                                     |
| Agent IDs needed                                           |                                     |
| Camera IDs needed                                          |                                     |
| Expected max simultaneous streams                          |                                     |
| Expected average simultaneous streams                      |                                     |
| Expected hours of operation                                |                                     |
| AI model requires HD?                                      | Yes / No                            |
| AI model can work with SD?                                 | Yes / No                            |
| `hd_ai` reader is a machine service client                 | Yes / No                            |
| Human/browser/mobile principals are excluded from `hd_ai`  | Yes / No                            |
| Client honors returned ticket expiry (maximum 120 seconds) | Yes / No                            |

Plain English: Veyviz must know which cameras and how much video load the vendor will consume.

## 6. Data Written Back To Veyviz

| Data Type              | Will Vendor Send? | Endpoint Planned | Idempotency Field               |
| ---------------------- | ----------------: | ---------------- | ------------------------------- |
| Alert events           |                   |                  | `alertId`                       |
| Watchlist match alerts |                   |                  | `alertId` + Watchlist person id |
| Recording metadata     |                   |                  | `recordingId`                   |
| LPR recognitions       |                   |                  | vendor event ID / timestamp     |
| Calibration readiness  |                   |                  | `cameraId` + `topologyCursor`   |
| AI rule measurements   |                   |                  | `eventId`                       |
| Forensics callbacks    |                   |                  | search/job ID                   |

Plain English: every write path must have a way to avoid duplicates.

## 6.1 Camera And Stream Identity Contract

Vendor must confirm the exact camera identity shape used for every alert, recording, stream, analytics, calibration, and AI-rule write.

| Contract item                       | Required answer/evidence                                                                                                                          |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Preferred alert/recording camera id | `camera.id = topology.cameras[].id`                                                                                                               |
| Short-id fallback                   | Allowed only when `floor.id` equals the same topology camera `agentId`                                                                            |
| KGF example                         | `camera.id=full-screen-cinemas-ground-cam-03`, short fallback `camera.id=cam-03` with `floor.id=full-screen-cinemas-ground`                       |
| Pukalakkatt example                 | `camera.id=pukalakkatt-builders-edappally-stairs-cam-01`, short fallback `camera.id=cam-01` with `floor.id=pukalakkatt-builders-edappally-stairs` |
| Wrong-tenant proof                  | A KGF service-client cannot write Pukalakkatt camera ids, and a Pukalakkatt service-client cannot write KGF camera ids                            |
| Stream/analytics payloads           | Must include `tenant_id`, `agent_id`, and `camera_id`                                                                                             |
| Calibration/rule events             | Must include `registryId`, `cameraId`, `calibrationVersion`, and relevant `geometryId`/`ruleId` identifiers                                       |

Plain English: short camera ids are aliases, not global ids. Veyviz only accepts them with floor/agent context inside the authenticated tenant.

## 7. Vendor Runtime Architecture

| Question                                                                  | Vendor Response |
| ------------------------------------------------------------------------- | --------------- |
| Where is the vendor runtime hosted?                                       |                 |
| How are private keys stored?                                              |                 |
| Who can access private keys?                                              |                 |
| How are tenant IDs stored in vendor DB/queues/logs?                       |                 |
| Are queues tenant-partitioned?                                            |                 |
| Are databases tenant-partitioned?                                         |                 |
| How are retries handled?                                                  |                 |
| How are duplicate events prevented?                                       |                 |
| How are failed events replayed?                                           |                 |
| Is the pre-acceptance alert/media outbox durable and tenant-partitioned?  |                 |
| How are expired upload URLs and uploaded-but-unaccepted alerts recovered? |                 |

Plain English: Veyviz needs to know that tenant data will not be mixed inside the vendor system.

## 8. Security Confirmation

Vendor must answer yes/no and provide notes where needed.

| Control                                                                            | Yes/No | Notes |
| ---------------------------------------------------------------------------------- | -----: | ----- |
| Private key is never emailed                                                       |        |       |
| Private key is never committed to source control                                   |        |       |
| Bootstrap token is deleted after use                                               |        |       |
| TLS server verification is enabled                                                 |        |       |
| mTLS client certificate is used for ingest calls                                   |        |       |
| Logs redact tokens and private keys                                                |        |       |
| Tenant ID is included in durable records                                           |        |       |
| Wrong-tenant requests are tested and denied                                        |        |       |
| Certificate rotation process exists                                                |        |       |
| Incident contact is available 24/7 or per agreed SLA                               |        |       |
| Bearer live-read credentials and mTLS ingest credentials are kept separate         |        |       |
| Inactive-certificate `401` and authority-unavailable `503` have different handling |        |       |

Plain English: this section confirms the vendor is not treating production credentials casually.

## 9. Test Evidence To Return

Attach or paste evidence for each item.

| Test                                 | Required Evidence                                                                                                                                                                                                                                           |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bootstrap success                    | HTTP status, timestamp, tenant ID, client ID, certificate fingerprint                                                                                                                                                                                       |
| Certificate SAN check                | Output showing `urn:veyviz:service-client:<tenantId>:<clientId>`                                                                                                                                                                                            |
| Authorized endpoint success          | Endpoint, status, request ID, redacted payload                                                                                                                                                                                                              |
| Unauthorized endpoint denial         | Endpoint, status `401` or `403`, reason                                                                                                                                                                                                                     |
| Wrong tenant denial                  | Attempted tenant/camera, denied status                                                                                                                                                                                                                      |
| Retry/idempotency proof              | Same event sent twice without duplicate business result                                                                                                                                                                                                     |
| Live feed proof, if applicable       | read-ticket response redacted, stream path, duration, frame/packet proof                                                                                                                                                                                    |
| Watchlist match proof, if applicable | `watchlist_match` alert id, explicit Watchlist person id field, snapshot/clip object refs, Watchlist person match-history readback, no cross-tenant visibility; omitted person id is unlinked alert evidence only and must not be counted as a person match |
| Camera identity proof                | Canonical KGF and Pukalakkatt camera examples above, plus wrong-tenant denial for reused short camera ids                                                                                                                                                   |
| Log redaction proof                  | Sample log line without secrets                                                                                                                                                                                                                             |
| Machine-only `hd_ai` proof           | Authorized service-client success plus human/browser denial                                                                                                                                                                                                 |
| Ticket expiry proof                  | Redacted `expiresAt` or `expiresInSec` showing no more than 120 seconds                                                                                                                                                                                     |
| Validation error proof               | Redacted `application/problem+json` `400` with field path and corrected success reference                                                                                                                                                                   |
| Partial-upload recovery proof        | Same `alertId` survives URL expiry or transient final-ingest failure without duplicate alert                                                                                                                                                                |
| Certificate-state proof              | Inactive or revoked identity returns `401`; authority unavailable returns retryable `503`                                                                                                                                                                   |

Plain English: Veyviz needs proof, not only confirmation.

Do not attach bearer tokens, RTSP ticket passwords, private keys, full certificate
PEM, signed upload URLs, raw provider secrets, or unredacted payloads. Evidence must
be a request, ticket, or log reference plus timestamp, tenant/client/camera identity,
status, redacted expiry, and business readback.

For final strict-readiness evidence, map the identity proof references to these exact fields:

| Evidence variable                          | Evidence JSON key                           | What to put here                                            |
| ------------------------------------------ | ------------------------------------------- | ----------------------------------------------------------- |
| `VEYVIZ_VENDOR_KGF_CONTRACT_EVIDENCE`      | `liveCanaryEvidence.vendorKgfContract`      | Ticket/log reference confirming current KGF contract values |
| `VEYVIZ_SERVICE_CLIENT_BOOTSTRAP_EVIDENCE` | `liveCanaryEvidence.serviceClientBootstrap` | Bootstrap success reference with tenant-scoped SAN evidence |
| `VEYVIZ_WRONG_TENANT_DENIAL_EVIDENCE`      | `liveCanaryEvidence.wrongTenantDenied`      | `401` or `403` wrong-tenant denial reference                |

Plain English: these names are how Veyviz's release gate reads the evidence. Free-form notes alone are not enough for production activation.

## 10. Veyviz-Side Setup Requested By Vendor

Vendor must list every setup item Veyviz must perform.

| Requested Veyviz Setup             | Details |
| ---------------------------------- | ------- |
| Tenant(s) to enable                |         |
| Service-client ID(s)               |         |
| Capabilities requested             |         |
| Camera/site access requested       |         |
| Live-feed variants requested       |         |
| Watchlist/topology sync requested  |         |
| Webhook/callback URLs to configure |         |
| IP allowlist, if applicable        |         |
| Rate limit expectation             |         |
| Test window requested              |         |

Plain English: this is the vendor's formal request for what Veyviz must configure.

## 11. Vendor Sign-Off

| Field                    | Vendor Response                                                                                                                                                 |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vendor authorized signer |                                                                                                                                                                 |
| Role/title               |                                                                                                                                                                 |
| Date                     |                                                                                                                                                                 |
| Statement                | We confirm our integration follows Veyviz Service-Client And AI Vendor Integration Bible v1.0 and that all tenant data is isolated by tenant ID in our runtime. |

## 12. Veyviz Activation Checklist

For Veyviz internal use.

| Item                                    | Done? | Notes |
| --------------------------------------- | ----: | ----- |
| Tenant confirmed active                 |       |       |
| Service-client registry entry created   |       |       |
| Scoped runtime bundle v2 selected       |       |       |
| Capabilities approved                   |       |       |
| Bootstrap token issued                  |       |       |
| Active certificate fingerprint verified |       |       |
| Camera/feed access approved if needed   |       |       |
| Wrong-tenant denial verified            |       |       |
| Vendor evidence reviewed                |       |       |
| Production activation approved          |       |       |

Plain English: Veyviz should not turn on production access until every row is reviewed.
