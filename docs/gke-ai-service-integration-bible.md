# GKE AI Service Integration Bible

Status: current GKE operating guide
Last updated: 2026-06-02

This document is the primary handoff for any external AI service that must
communicate with the current Veyviz Hub GKE deployment.

It is intentionally explicit. Do not replace it with old VM handoff docs.
The old VM docs are useful history, not live GKE instructions.

## 1. What This Document Is

Use this document when an AI service needs to:

- read live camera streams for inference
- sync watchlist people and face images
- sync topology, published camera calibrations, drawing rules, and criteria
- send AI rule readiness and measurements
- send alerts, recordings, LPR recognitions, and forensics callbacks
- support one tenant, multiple tenants in one cell, or multiple cells
- survive tenant addition, removal, migration, and deprovisioning

The most important rule:

```text
AI sends facts.
Hub decides business meaning.
```

AI does not own tenant selection, final alert severity, final alert category,
notification recipients, watchlist policy enforcement, LPR policy enforcement,
camera authorization, or user-visible audit state.

## 2. Source Of Truth Order

When documents disagree, use this order:

1. This GKE AI service integration bible for live GKE architecture, tenancy, and
   operator workflow.
2. `docs/external-service-ingest-spec.md` for reusable request and response
   contract semantics.
3. `docs/camera-calibration-api-contract.md` for drawing, topology,
   calibration, criteria, readiness, and measurement semantics.
4. `docs/external-service-ingest-guide.md` for older environment validation
   procedure. Treat `app.example.test` and `demo` values there as examples
   unless this document says they are live.
5. Old VM handoff docs in Downloads are historical references only.

Current repo files that ground this document:

| Area                                | File                                                                    |
| ----------------------------------- | ----------------------------------------------------------------------- |
| Current tenant deployment config    | `deploy/config/tenants/veyviz-prod.yaml`                                |
| Shared tenant deployment example    | `deploy/config/tenants/veyviz-prod.shared.yaml`                         |
| Cost-cell override                  | `deploy/config/tenants/veyviz-prod.e2-standard-2-cost-cell.tfvars.json` |
| Base Helm values                    | `deploy/helm/veyviz-hub/values.yaml`                                    |
| Premium-cell Helm values            | `deploy/helm/veyviz-hub/values-premium-cell.yaml`                       |
| Cost-cell Helm values               | `deploy/helm/veyviz-hub/values-cost-cell.yaml`                          |
| API gateway runtime endpoint config | `deploy/k8s/base/platform-core/api-gateway-core/configmap.yaml`         |
| Global edge Terraform               | `deploy/terraform/modules/global-edge`                                  |
| Tenant/cell Terraform               | `deploy/terraform/modules/tenant-cell`                                  |
| Product operations manual           | `docs/product-operations-manual.md`                                     |
| Tenant catalog guide                | `docs/premium-shared-tenant-catalog.md`                                 |
| External ingest spec                | `docs/external-service-ingest-spec.md`                                  |
| AI service manual                   | `docs/ai-service-hub-integration-manual.md`                             |
| Calibration contract                | `docs/camera-calibration-api-contract.md`                               |
| Connector bootstrap checklist       | `docs/connector-enterprise-bootstrap-checklist.md`                      |

## 3. Current GKE Reality

Current production profile, as represented in repo context and deployment
configuration:

| Item                                      | Current value                                                |
| ----------------------------------------- | ------------------------------------------------------------ |
| GCP project                               | `surveillance-demo-490508`                                   |
| Region                                    | `asia-south1`                                                |
| Kubernetes namespace                      | `veyviz-prod`                                                |
| Helm release                              | `veyviz-prod`                                                |
| Product/UI host                           | `https://hub.veyviz.com`                                     |
| Machine ingest host                       | `https://hubingest.veyviz.com`                               |
| Keycloak admin host                       | `https://idp-admin.veyviz.com`                               |
| Product/IP edge                           | `hub.veyviz.com -> 34.98.80.50`                              |
| Admin/IP edge                             | `idp-admin.veyviz.com -> 34.98.80.50`                        |
| Machine ingest/IP edge                    | `hubingest.veyviz.com -> 35.201.126.219`                     |
| TURN IP                                   | `34.14.194.77`                                               |
| Tailscale suffix                          | `tail4507f4.ts.net`                                          |
| Machine ingress Tailscale host            | `veyviz-machine-ingress-prod.tail4507f4.ts.net`              |
| RTSP private base                         | `rtsp://veyviz-machine-ingress-prod.tail4507f4.ts.net:8554`  |
| MQTT private base                         | `mqtts://veyviz-machine-ingress-prod.tail4507f4.ts.net:8883` |
| Active commercial cell model              | premium-cell runtime with e2-standard-2 cost-cell override   |
| Current production realms in premium cell | `veyviz-prod`, `veyviz-prod-b`                               |
| Synthetic UAT realms used by tests        | `veyviz-uat-a`, `veyviz-uat-b`                               |

Before giving credentials to any external AI service, re-check the live values
from the current deployed Helm release and the service-client bootstrap response.
The bootstrap response is authoritative for endpoint URLs.

## 4. Three Names That Must Not Be Confused

### 4.1 Tenant

A tenant is the application security and data partition. In the current product,
a tenant maps cleanly to a Keycloak realm and a Hub tenant id.

Examples:

```text
veyviz-prod
veyviz-prod-b
veyviz-uat-a
veyviz-uat-b
```

For AI, tenant id must be part of every durable key:

```text
tenantId + agentId + cameraId
tenantId + watchlistPersonId
tenantId + ruleId + criteriaHash
tenantId + externalAlertId
```

Do not store or process `cameraId` alone.

For live `watchlist_match` alerts, `watchlistPersonId` means the stable
Watchlist person id learned from Veyviz watchlist snapshot or delta sync. The
preferred payload field is `watchlistPersonId`; Product also accepts
`personId`, `matchedPersonId`, `watchlist.personId`, `watchlist.id`,
`watchlistPerson.id`, or `matchedPerson.id`. A UUID hidden in generic tags is
only migration fallback after same-tenant validation. Do not use a display name
or alert summary as the person identity.

### 4.2 Cell

A cell is the deployment and resource boundary.

The current live cell is a premium cell. It can contain multiple logical
realms, but the commercial isolation boundary is the cell.

Current first-class cell modes:

| Mode             | Meaning                                                                                   | Main config                                                                                                             |
| ---------------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| shared           | Multiple tenants share runtime and data-plane resources with logical `tenantId` isolation | `deploy/config/tenants/veyviz-prod.shared.yaml`, `deploy/helm/veyviz-hub/values-shared.yaml`                            |
| premium-cell     | Tenant/customer gets dedicated runtime/data resources inside a project/cluster            | `deploy/config/tenants/veyviz-prod.yaml`, `deploy/helm/veyviz-hub/values-premium-cell.yaml`                             |
| isolated premium | Premium-cell pattern deployed in separate project/cluster/Terraform backend               | no separate YAML today; copy premium-cell and change project/cluster/domain/secret names                                |
| cost-cell        | Sizing override for low-cost proof/UAT                                                    | `deploy/config/tenants/veyviz-prod.e2-standard-2-cost-cell.tfvars.json`, `deploy/helm/veyviz-hub/values-cost-cell.yaml` |

### 4.3 Service Client

A service client is the external machine identity used by AI for mTLS ingest and
sync. It is not a user and it is not a connector device.

Expected service-client certificate identity:

```text
SAN URI: urn:veyviz:service-client:<tenant_id>:<service_client_id>
CN fallback: <service_client_id>
```

Recommended model:

```text
one tenant -> one AI service-client identity
```

Avoid one shared AI service-client for many tenants. If a single AI runtime
processes many tenants, it should still hold separate tenant-bound certs,
cursors, caches, object storage prefixes, and logs.

## 5. Identity And Auth Matrix

| Actor                | Auth                                              | Used for                                         | Tenant source                            |
| -------------------- | ------------------------------------------------- | ------------------------------------------------ | ---------------------------------------- |
| Browser user         | Keycloak login/session                            | UI, BFF, user workflows                          | selected realm/session                   |
| AI read-side client  | Keycloak confidential client                      | optional bearer reads and RTSP ticket issuance   | token issuer/claims                      |
| AI write-side client | Hub-issued service-client mTLS cert               | ingest, sync, callbacks, readiness, measurements | cert SAN/CN resolved by Hub              |
| Connector device     | Hub-issued device mTLS cert                       | publish-ticket, rotate-cert                      | device cert SAN/CN                       |
| Connector transport  | Tailscale auth key and device tag                 | RTSP/MQTT private network reachability           | tailnet ACL and device identity          |
| AI stream reader     | signed RTSP read ticket plus private network path | `hd_ai` / machine stream read                    | Hub ticket + tenant/camera authorization |

Never give AI:

- browser cookies
- user passwords
- Keycloak admin credentials
- internal service token
- static MediaMTX viewer credentials
- notification recipient secrets
- cross-tenant service-client certs

## 6. Endpoint Model

### 6.1 Product/UI host

Use `https://hub.veyviz.com` for:

- browser UI
- Keycloak realm login and token endpoints
- admin-controlled service-client bootstrap token issue
- BFF routes that require user/session/bearer auth
- browser WHEP/WebRTC through the BFF

Example token endpoint:

```text
https://hub.veyviz.com/keycloak/realms/<tenant_id>/protocol/openid-connect/token
```

### 6.2 Machine mTLS ingest host

Use `https://hubingest.veyviz.com` for machine mTLS calls.

Runtime config currently advertises:

```text
INGEST_API_BASE=https://hubingest.veyviz.com/ingest-api
INGEST_BOOTSTRAP_BASE=https://hubingest.veyviz.com/ingest-bootstrap
CONNECTOR_API_BASE=https://hubingest.veyviz.com/connector-api
CONNECTOR_BOOTSTRAP_BASE=https://hubingest.veyviz.com/connector-bootstrap
```

Important: current service-client bootstrap endpoint may be explicitly
advertised as:

```text
https://hub.veyviz.com/api/service-clients/bootstrap-cert
```

That is why AI must use the returned bootstrap bundle. Do not guess URLs.

### 6.3 Service-client bootstrap bundle

Admin issues the bootstrap token from Hub:

```text
POST https://hub.veyviz.com/web-api/service-clients/bootstrap-token
```

The response returns endpoint fields like:

```json
{
  "tenantId": "veyviz-prod",
  "clientId": "ai-veyviz-prod",
  "bootstrapEndpoint": "https://hub.veyviz.com/api/service-clients/bootstrap-cert",
  "rotateEndpoint": "https://hubingest.veyviz.com/ingest-api/api/service-clients/rotate-cert",
  "alertsIngestEndpoint": "https://hubingest.veyviz.com/ingest-api/api/media/alerts",
  "recordingsIngestEndpoint": "https://hubingest.veyviz.com/ingest-api/api/media/recordings",
  "lprRecognitionsIngestEndpoint": "https://hubingest.veyviz.com/ingest-api/api/lpr/recognitions",
  "watchlistSnapshotEndpoint": "https://hubingest.veyviz.com/ingest-api/api/watchlist/snapshot",
  "watchlistChangesEndpoint": "https://hubingest.veyviz.com/ingest-api/api/watchlist/changes",
  "topologySnapshotEndpoint": "https://hubingest.veyviz.com/ingest-api/api/topology/snapshot",
  "topologyChangesEndpoint": "https://hubingest.veyviz.com/ingest-api/api/topology/changes",
  "aiRuleMeasurementsIngestEndpoint": "https://hubingest.veyviz.com/ingest-api/api/topology/ai-rule-measurements",
  "forensicsWebhookEndpoint": "https://hubingest.veyviz.com/ingest-api/api/forensics/webhook",
  "forensicsSearchResultsEndpoint": "https://hubingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results"
}
```

AI must persist the returned endpoints per tenant and refresh them when a new
bootstrap package or cert rotation package is issued.

### 6.4 Connector endpoints are different

Connector device endpoints are not service-client endpoints.

Connector bootstrap package uses device identity:

```text
bootstrapEndpoint: https://hub.veyviz.com/api/device/bootstrap-cert
publishTicketEndpoint: https://hubingest.veyviz.com/connector-api/api/device/publish-ticket
```

Connector device cert identity:

```text
urn:veyviz:device:<tenant_id>:<device_id>
```

AI service-client cert identity:

```text
urn:veyviz:service-client:<tenant_id>:<service_client_id>
```

Do not reuse connector certs for AI.
Do not reuse AI service-client certs for connectors.

## 7. Multi-Tenant Rules For AI Runtime

### 7.1 Required AI partition keys

AI must partition every local object by tenant.

| Local AI object        | Minimum key                                                              |
| ---------------------- | ------------------------------------------------------------------------ |
| Watchlist facebank     | `tenantId + personId + attachmentId/contentHash`                         |
| Watchlist cursor       | `tenantId + domain=watchlist + cursor`                                   |
| Topology cursor        | `tenantId + domain=topology + cursor`                                    |
| Camera cache           | `tenantId + agentId + cameraId`                                          |
| Calibration cache      | `tenantId + registryId + cameraId + calibrationVersion`                  |
| Criteria cache         | `tenantId + ruleId + criteriaRevisionId + criteriaHash`                  |
| Alert dedupe           | `tenantId + externalAlertId`                                             |
| LPR dedupe             | `tenantId + eventId` or `tenantId + cameraId + plate + timestamp bucket` |
| Forensics task         | `tenantId + searchId + taskId`                                           |
| RTSP read lease/ticket | `tenantId + agentId + cameraId + streamKind`                             |

Bad:

```text
cache["Gate-cam-01"]
```

Good:

```text
cache["veyviz-prod/full_screen_cinemas_ground/Gate-cam-01"]
```

### 7.2 One AI process can serve many tenants

Allowed, if it is strictly partitioned:

```text
tenant A cert -> tenant A endpoints -> tenant A cache -> tenant A results
tenant B cert -> tenant B endpoints -> tenant B cache -> tenant B results
```

Forbidden:

```text
one facebank for all tenants
one topology cache for all tenants
one service-client cert writing all tenants
one cursor stream shared by all tenants
```

### 7.3 Tenant id in payloads

Some payloads accept `tenantId` or `tenant_id` for clarity and collision
avoidance. Hub still derives authority from the authenticated principal.

If body tenant conflicts with cert/token tenant, Hub must reject or ignore the
body tenant. AI should treat any such mismatch as a deployment bug.

## 8. Watchlist Contract

AI syncs watchlist through:

```text
GET <watchlistSnapshotEndpoint>
GET <watchlistChangesEndpoint>?after=<cursor>&limit=100
```

The response includes people, attachments, optional person alert policy, and
optional global policy. Current watchlist changes can include:

```text
watchlist.person.upsert
watchlist.person.delete
watchlist.policy.upsert
```

AI behavior:

1. Fetch snapshot on first start.
2. Store `nextCursor` under `tenantId/domain=watchlist`.
3. Poll changes.
4. If `410 Gone`, discard local watchlist state for that tenant and refetch
   snapshot.
5. If webhook is enabled, use it only as a wake-up; polling remains required.

Policy data in sync is for AI optimization only. Hub still enforces policy on
ingest.

Hub intentionally redacts notification recipients from watchlist sync. AI should
never receive email or WhatsApp recipient lists.

Real-world example:

```text
John Doe is watchlisted only for Basement Exit after 21:00.
AI may use that scope to reduce work.
But if AI sends a match from Parking Entry at 15:00, Hub still suppresses it.
```

## 9. Topology, Drawing, Calibration, And Criteria

AI syncs topology through:

```text
GET <topologySnapshotEndpoint>
GET <topologyChangesEndpoint>?after=<cursor>&limit=100&entityTypes=site,zone,camera,cameraCalibration
```

Published calibration includes geometry and minimal rule metadata:

```text
entry_line
exit_line
passage_line
count_zone
queue_zone
dwell_zone
restricted_zone
lpr_gate
ignore_region
```

Business policy does not belong in calibration geometry. Thresholds, schedules,
severity, contribution flags, and LPR automation policy live in Hub-side
criteria revisions.

Criteria identity:

```text
tenantId
siteId
registryId
cameraId
calibrationVersion
geometryId
ruleId
criteriaRevisionId
criteriaHash
```

AI must include the active `criteriaHash` in measurement callbacks when the
measurement is based on criteria.

Real-world example:

```text
Camera calibration v12 says polygon q1 is a queue zone.
Criteria c7 says threshold=10 people, active Mon-Sun 09:00-21:00.
AI detects 14 people in q1.
AI sends measurement facts.
Hub checks tenant, camera, calibrationVersion, ruleId, criteriaHash, schedule,
threshold, and alert taxonomy before creating an alert.
```

## 10. AI Rule Readiness And Measurements

AI reports calibration readiness through:

```text
POST <ingest_api_base>/api/topology/calibration-readiness
```

AI reports rule measurements through the returned:

```text
aiRuleMeasurementsIngestEndpoint
```

Permission model:

| Endpoint              | Required service-client permission     |
| --------------------- | -------------------------------------- |
| calibration readiness | `topology.calibration_readiness.write` |
| AI rule measurements  | `topology.ai_rule_measurements.ingest` |

AI readiness means:

```text
AI has received the published topology/calibration/criteria and can evaluate it.
```

It does not mean:

```text
Hub has accepted an alert.
Hub has enabled automation.
User has configured notification recipients.
```

## 11. Alerts Contract

AI sends alerts to:

```text
POST <alertsIngestEndpoint>
```

AI payload can include:

- external `alertId`
- type
- timestamp
- camera/floor/zone references
- snapshot object pointer
- recording object pointer
- watchlist person reference
- confidence/evidence metadata
- optional AI-reported severity

Rules:

- `alertId` is external and bounded. It is used for dedupe.
- `alertId` must not contain PII, secrets, or raw plate/person names.
- AI-supplied severity is evidence only.
- AI-supplied category is ignored/deprecated for authority.
- Hub resolves final type/category/severity/tags from tenant-specific taxonomy,
  watchlist policy, LPR policy, or AI rule criteria.

Real-world example:

```json
{
  "alertId": "ai:veyviz-prod:gate-cam-01:track-8842",
  "type": "watchlist_match",
  "severity": "critical",
  "timestamp": 1770000000000,
  "camera": { "id": "Gate-cam-01" },
  "floor": { "id": "full_screen_cinemas_ground" },
  "zone": { "id": "full_screen_cinemas_ground-entrance" },
  "snapshot": {
    "bucket": "veyviz-prod-alerts",
    "objectKey": "tenant/veyviz-prod/alerts/ai-track-8842.jpg"
  },
  "watchlistPerson": { "id": "person-123" },
  "metadata": {
    "confidence": 0.91,
    "aiReportedSeverity": "critical"
  }
}
```

Hub may store the final alert as:

```text
type=watchlist_match
category=suspicious
severity=high
tags=Watchlist, VIP entrance
```

That is correct. Hub owns business severity.

## 12. Alert Taxonomy And Policy

Tenant-specific alert taxonomy controls:

- type key
- category
- default severity
- thresholds
- scope
- schedule
- tags
- notification routing

Built-in defaults include:

```text
watchlist_match
lnpr_detection
lpr_monitored_vehicle
lpr_restricted_vehicle
lpr_authority_flagged
ai_rule_queue_threshold
ai_rule_dwell_threshold
ai_rule_restricted_presence
crowd_threshold_exceeded
```

Custom types like `watchlist_face` work only when configured in Settings ->
Alert Taxonomy and referenced by policy.

Same AI event can behave differently by tenant:

```text
Tenant A:
watchlist_match -> Suspicious / High / email SOC

Tenant B:
watchlist_match -> Operational / Medium / no external notification
```

AI sends:

```text
type=watchlist_match
watchlistPerson.id=person-123
camera=Gate-cam-01
```

Hub decides the rest.

## 13. LPR And LNPR

There are two related paths:

### 13.1 Canonical recognition ingest

Use:

```text
POST <lprRecognitionsIngestEndpoint>
```

This records license plate recognitions into the product.

### 13.2 Legacy Redis LNPR telemetry

`analytics:lnpr` is still documented for compatibility, but new external
integrations should prefer mTLS recognition ingest unless the operator has
explicitly approved dual-write during migration.

### 13.3 LPR alerts

LPR alerts use Hub policy:

```text
monitor -> lpr_monitored_vehicle
restrict -> lpr_restricted_vehicle
authority flag -> lpr_authority_flagged
```

AI must not send `gateDecision`, `authorityNotified`, `policyApproved`, or final
automation outcome. Hub derives those after checking camera capability, tenant,
rule, policy, and audit state.

## 14. Forensics

Forensics has two directions:

1. Hub submits jobs to AI processor.
2. AI posts callbacks to Hub.

Current GKE has forensics service present, but real external processor wiring is
configuration-dependent.

Current Helm defaults show:

```text
forensics-processor-enabled=false
forensics-processor-base-url=https://forensics-processor.disabled.invalid/api
forensics-processor-callback-base-url=https://hubingest.veyviz.com
forensics-callback-client-id=pending-forensics-processor
```

Before claiming forensics is live, operator must set:

- real `FORENSICS_PROCESSOR_BASE_URL`
- real processor bearer token
- approved processor base URL allowlist
- approved source host allowlist
- callback base URL
- callback service-client id
- callback service-client cert and permission `forensics.callbacks.write`

For multi-tenant forensics, explicitly decide:

| Model                | Meaning                                                                                               |
| -------------------- | ----------------------------------------------------------------------------------------------------- |
| shared processor     | same AI processor handles multiple tenants, strictly partitioned by tenant headers and callback certs |
| per-tenant processor | each tenant/cell has its own processor URL and credentials                                            |
| disabled tenant      | forensics UI may exist, but new searches return processor-not-configured                              |

Do not submit tenant B recordings to tenant A processor unless that is an
approved shared-processor deployment with documented tenant partitioning.

## 15. Live Streaming And AI `hd_ai`

Browser live video and AI live video are different.

Browser path:

```text
Browser -> Hub BFF -> WHEP/WebRTC -> MediaMTX
```

Connector publish path:

```text
Camera/NVR -> connector -> RTSP over TCP -> MediaMTX
```

AI read path:

```text
AI service -> Hub live access API -> short-lived RTSP read ticket
AI service -> private Tailscale RTSP -> MediaMTX path
```

Current private RTSP base:

```text
rtsp://veyviz-machine-ingress-prod.tail4507f4.ts.net:8554
```

AI stream path example:

```text
tenants/{tenantId}/agents/full_screen_cinemas_ground/Gate-cam-01/hd_ai
```

Ticket scope must be path-specific:

```text
Ticket for agents/parking-entry/cam-01/hd_ai
does not read agents/basement/cam-02/hd_ai
```

This is not anti-real-time. The ticket authorizes access. The RTSP session can
remain alive while valid under the runtime policy. If a deployment uses short
leases, the AI service should refresh in the background before expiry.

## 16. Redis Streams

Redis is private-network only. It is not a public internet API.

Current docs support Redis for:

- occupancy
- analytics perimeter
- analytics footfall
- legacy/compatibility LNPR telemetry

AI must use tenant-aware payload fields:

```json
{
  "tenant_id": "veyviz-prod",
  "agent_id": "full_screen_cinemas_ground",
  "camera_id": "Gate-cam-01"
}
```

If `tenant_id` is missing and the same `agent_id + camera_id` exists in multiple
tenants, downstream mapping can be wrong. Treat missing tenant as a defect for
multi-tenant AI.

## 17. Object Storage Rules

Alerts and recordings ingest reference media that already exists in object
storage. The ingest call does not upload the binary file.

Allowed models:

1. AI has scoped write access to tenant-approved bucket/prefix.
2. A staging service uploads media first, then AI submits metadata.

Not currently provided by this product contract:

- signed upload URL issuance for alert media
- signed upload URL issuance for recording media
- raw multipart media upload in alert/recording ingest

Object keys must be tenant-scoped.

Good:

```text
tenant/veyviz-prod/alerts/2026/06/02/a-1001.jpg
tenant/veyviz-prod/watchlist/person-123/front.jpg
```

Bad:

```text
alerts/a-1001.jpg
tenant/veyviz-prod-b/alerts/a-1001.jpg sent with veyviz-prod cert
```

## 18. New Tenant Workflow

### 18.1 Choose the tenant model

Operator must decide:

```text
shared
premium-cell
isolated premium
```

Use `docs/product-operations-manual.md` for the full infra workflow.

### 18.2 Shared tenant addition

Use when the tenant shares a platform.

Config pattern:

```powershell
Copy-Item deploy/config/tenants/veyviz-prod.shared.yaml deploy/config/tenants/<tenant>.shared.yaml
Copy-Item deploy/config/tenants/veyviz-prod.shared.tfvars.json deploy/config/tenants/<tenant>.shared.tfvars.json
```

Update:

- `metadata.name`
- `tenant.id`
- `tenant.displayName`
- `tenant.domains`
- `tenant.capabilities`
- `helm.releaseName`
- `helm.namespace`
- tfvars `tenant_id`
- tfvars namespace/resource mode fields
- Helm tenant catalog entries if the tenant is added to an existing shared cell

AI impact:

- new tenant gets its own service-client cert
- new tenant gets separate cursors and caches
- AI must fetch watchlist/topology snapshot from zero
- AI must not clone old tenant facebank as active data

### 18.3 Premium-cell tenant addition

Use when the tenant gets dedicated resources.

Config pattern:

```powershell
Copy-Item deploy/config/tenants/veyviz-prod.yaml deploy/config/tenants/<tenant>.yaml
Copy-Item deploy/config/tenants/veyviz-prod.premium-cell.tfvars.json deploy/config/tenants/<tenant>.premium-cell.tfvars.json
```

Update:

- `tenant.id`
- `tenant.displayName`
- `tenant.domains.hub`
- `tenant.domains.admin`
- `tenant.domains.ingest`
- `helm.releaseName`
- `helm.namespace`
- Terraform `tenant_id`
- Terraform namespace
- Terraform bucket/database/Redis/Secret Manager names
- Workload Identity bindings
- DNS records
- Secret Manager values
- Helm values files

Validation commands from operations manual:

```powershell
node tools/deploy/validate-product-deployment-config.mjs deploy/config/tenants/<tenant>.yaml
terraform -chdir=deploy/terraform/envs/prod plan -var-file=../../../config/tenants/<tenant>.premium-cell.tfvars.json
helm template <tenant> deploy/helm/veyviz-hub -f deploy/helm/veyviz-hub/values.yaml -f deploy/helm/veyviz-hub/values-premium-cell.yaml
```

AI impact:

- do not reuse `veyviz-prod` endpoints if the tenant has different domains
- issue new service-client bootstrap token in the new tenant
- configure new Keycloak client if bearer read-side access is needed
- provision object storage write access for that tenant only
- configure Tailscale/RTSP access if AI is outside GKE
- run the multi-tenant negative test matrix before production

### 18.4 New realm inside existing premium cell

Current `values-premium-cell.yaml` demonstrates multiple realms in one cell:

```text
veyviz-prod
veyviz-prod-b
```

Update:

- `runtimePlaceholders.keycloak-allowed-tenants-overlay`
- `tenantCatalog.tenants`
- `keycloakBootstrap.extraRealms`
- module gates per realm
- report identity per realm
- operations ledger settings per realm

AI impact:

- same product/machine edge can be reused
- tenant id changes
- service-client cert must still be tenant-bound to the new realm
- cursors, facebank, topology cache, alerts, LPR, and forensics tasks must be
  separate

## 19. Tenant Removal Or Disablement

Removal is not just deleting UI data.

Operator must decide whether this is:

| Action                      | Meaning                                        |
| --------------------------- | ---------------------------------------------- |
| disable module              | tenant remains, feature hidden/forbidden       |
| disable tenant login        | realm/users blocked, data retained             |
| revoke AI integration       | service-client certs revoked, sync stopped     |
| decommission tenant         | data export/retention/deletion workflow begins |
| move tenant to another cell | new endpoints/certs; old integration retired   |

AI-facing removal checklist:

1. Stop watchlist and topology webhooks for the tenant.
2. Revoke or disable service-client certs.
3. Disable Keycloak AI bearer clients for that tenant.
4. Remove Tailscale ACL/device access if tenant had dedicated AI devices.
5. Stop RTSP read leases and reject new tickets.
6. Mark AI tenant cache as disabled.
7. Purge tenant facebank only after retention/export decision.
8. Stop alert/recording/LPR ingest for the tenant.
9. Record audit entry with actor, tenant, client id, time, and reason.

AI must treat `403`, revoked cert, disabled tenant, or missing realm as a hard
stop for that tenant, not as a retry storm.

## 20. Cell Migration

Moving a tenant from one cell to another changes authority boundaries.

AI must not silently keep using old endpoints.

Migration steps:

1. Create target tenant/cell config.
2. Deploy target cell.
3. Issue new service-client cert in target tenant.
4. Configure target watchlist/topology sync.
5. Bootstrap AI target cache from snapshot.
6. Validate target object storage prefixes.
7. Validate target RTSP/Tailscale path.
8. Cut over AI processing per camera/site.
9. Revoke old service-client cert after drain.
10. Archive old cursors and mark old cache inactive.

Do not carry cursor values from old cell to new cell unless the product explicitly
proves the same stream history and tenant authority are preserved.

## 21. Security Requirements

### 21.1 Spoofing

Risk:

```text
AI pretends to be another tenant or device.
```

Controls:

- service-client mTLS cert SAN binds tenant and client
- device mTLS cert SAN binds tenant and device
- Keycloak token issuer realm binds bearer tenant
- Tailscale tags control private RTSP/MQTT reachability

### 21.2 Tampering

Risk:

```text
AI sends modified camera, zone, rule, severity, category, or object pointers.
```

Controls:

- Hub validates camera/agent/site/zone against tenant topology
- Hub owns severity/category/tags/policies
- Hub validates object key prefixes
- Hub validates criteria hash and calibration version

### 21.3 Repudiation

Risk:

```text
External service denies sending an alert or callback.
```

Controls:

- service-client identity is resolved at ingress
- alertId/eventId is stored for dedupe
- policy suppression reasons are logged
- audit records must include tenant/client/action

### 21.4 Information disclosure

Risk:

```text
Tenant A data leaks to Tenant B or AI receives notification secrets.
```

Controls:

- separate tenant-bound certs
- tenant-scoped cache keys
- notification recipients redacted from sync
- object prefixes checked
- no raw RTSP URLs or signed URLs in topology sync

### 21.5 Denial of service

Risk:

```text
AI floods ingest endpoints or retries revoked tenants forever.
```

Controls:

- bounded alertId length and schema validation
- dedupe keys
- rate limits where configured
- retry only on retryable failures
- stop on 401/403/tenant disabled

### 21.6 Elevation of privilege

Risk:

```text
AI uses alert ingest to create business actions it is not allowed to choose.
```

Controls:

- AI sends measurements/facts only
- Hub derives alert category, severity, policy, notifications, and automation
- service-client permissions are route scoped
- AI rule measurements are service-client only

## 22. Required Negative Tests

Run these before calling the AI integration production-ready.

| Test                                                         | Expected result                                     |
| ------------------------------------------------------------ | --------------------------------------------------- |
| Tenant A cert calls Tenant B watchlist snapshot              | `403` or tenant A data only; never tenant B data    |
| Tenant A cert posts alert for Tenant B camera                | rejected or suppressed                              |
| Tenant A cert posts objectKey under Tenant B prefix          | rejected or media ignored                           |
| Tenant A cert posts forensics callback for Tenant B task     | rejected                                            |
| AI sends unknown alert type                                  | rejected unless configured/default-loaded           |
| AI sends `category=suspicious` for operational taxonomy type | final category follows Hub taxonomy                 |
| AI sends `severity=critical` for medium policy               | final severity follows Hub policy/taxonomy          |
| Revoked service-client cert calls ingest                     | rejected                                            |
| Disabled watchlist person match                              | suppressed                                          |
| Watchlist person policy outside camera scope                 | suppressed                                          |
| Watchlist person policy outside schedule                     | suppressed                                          |
| Topology cursor expired                                      | `410 Gone`; AI refetches snapshot                   |
| Same external alertId replayed                               | deduped, not duplicated                             |
| Missing tenant in Redis payload where camera id collides     | treated as defect; do not rely on ambiguous mapping |
| RTSP ticket for camera A used on camera B                    | rejected                                            |

## 23. Go-Live Checklist For AI Service

For each tenant:

- [ ] tenant id confirmed from Hub/operator
- [ ] cell mode confirmed: shared, premium-cell, or isolated premium
- [ ] product host confirmed
- [ ] ingest host confirmed
- [ ] service-client registered in that tenant
- [ ] service-client permissions assigned exactly
- [ ] bootstrap token issued
- [ ] AI generated private key and CSR locally
- [ ] service-client cert issued and stored securely
- [ ] bootstrap response endpoint bundle saved
- [ ] watchlist snapshot passes
- [ ] topology snapshot passes
- [ ] watchlist delta cursor stored
- [ ] topology delta cursor stored
- [ ] webhook configured only if allowlisted
- [ ] webhook still backed by polling
- [ ] object storage write path validated
- [ ] alert ingest canary passes
- [ ] recording ingest canary passes if enabled
- [ ] LPR recognition canary passes if enabled
- [ ] calibration readiness canary passes
- [ ] AI rule measurements canary passes
- [ ] forensics callback canary passes if forensics enabled
- [ ] RTSP `hd_ai` read path works if live AI is enabled
- [ ] cross-tenant negative tests pass
- [ ] revocation test passes
- [ ] logs include tenant/client/camera/rule ids

## 24. Anti-Patterns

Do not do these:

- use old `kgf.veyviz.com` values for current GKE
- use `app.example.test` as a live hostname
- reuse connector device certs for AI
- reuse one AI cert across tenants
- store facebank without tenant prefix
- store topology cache without tenant prefix
- key cameras by display name
- key cameras by `cameraId` alone
- send notification recipients to AI
- let AI choose final severity/category
- let AI choose final gate decision
- put signed URLs or raw RTSP URLs in topology sync
- retry forever after 401 or 403
- treat webhooks as source of truth
- assume forensics is live because the UI exists
- call internal Nest TCP services from AI
- call `/api/media/*` from outside instead of mTLS machine ingest

## 25. Troubleshooting Map

| Symptom                                        | Likely cause                                            | What to check                                                                |
| ---------------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `403 service client permission denied`         | missing permission or wrong tenant cert                 | service-client registry, cert SAN, permission list                           |
| watchlist snapshot empty                       | wrong tenant, disabled module, no people, or wrong cert | tenant realm, watchlist UI, service-client identity                          |
| topology snapshot lacks calibration            | calibration not published                               | Drawing publish state and topology changes                                   |
| AI readiness not visible                       | wrong endpoint or missing permission                    | `calibration-readiness`, service-client permissions                          |
| AI measurements ignored                        | stale criteria hash/version                             | topology snapshot, criteria revision, `criteriaHash`                         |
| alert rejected as camera not registered        | wrong camera id or tenant                               | topology camera ids, agentId, tenantId                                       |
| alert created but not watchlist recent match   | missing explicit stable Watchlist person id             | `watchlistPersonId`, accepted person-id aliases, tenant-scoped person exists |
| alert category not what AI sent                | expected behavior                                       | tenant taxonomy                                                              |
| alert severity not what AI sent                | expected behavior                                       | policy/taxonomy/threshold                                                    |
| recording visible but media fails              | object pointer invalid or no storage access             | Veyviz-issued bucket/objectKey and private playback proxy                    |
| forensics search says processor not configured | current Helm processor disabled                         | `FORENSICS_PROCESSOR_ENABLED`, processor URL                                 |
| RTSP read fails                                | wrong ticket/path/network                               | RTSP ticket path, Tailscale ACL, MediaMTX path                               |
| MQTT works on IPv4 but not IPv6                | tailnet/DNS/route issue                                 | Tailscale DNS, ACL, broker certificate                                       |

## 26. Human Summary

For AI service:

```text
Use Hub to learn what to watch.
Use Hub-issued identity to prove who you are.
Use tenant-specific caches.
Use exact endpoint bundle.
Read streams only through signed scoped tickets.
Send facts back.
Let Hub decide policy, alerts, notifications, and audit.
```

For operators:

```text
Every new tenant or cell changes the AI contract.
Issue new certs.
Create new caches.
Validate new endpoints.
Run cross-tenant negative tests.
Never copy old VM values into GKE.
```
