> **SUPERSEDED IN PART — 2026-08-08.** Current authority is
> `docs/architecture/ADR-2026-08-fixed-four-ip-direct-media.md`.
> No longer true: the day-one cluster shape recorded below — public nodes with `create_cloud_nat`
> unset — because the decided end state reserves a fourth fixed public IPv4 address for a manual
> Cloud NAT that stays. Do not build a project from this document's networking table until it is
> rewritten; the rest of the buildout and per-site cutover sequence still applies.

# New GCP account buildout and per-site cutover runbook

Status: **source document, not an authorization.** The release verdict is
`NOT_READY` and the Product Owner has stated that no GCP deployment happens
until the whole implementation is complete. Nothing here authorizes a
`terraform apply`, a `helm install`, a DNS change, or a site visit.

Scope: standing the product up in a **brand new GCP project with no migrated
state** — no data migration, no Keycloak user migration, no carried-over
identities — and then moving customer sites onto it one at a time.

Authority for the decision this document implements:
`docs/superpowers/plans/2026-07-29-c-infra-plan.md`, section
"SUPERSEDING DECISION — 2026-07-30", and task **C9** in the same plan.

## 0. Read this first: the two rules this document exists to enforce

1. **The target project id, billing account and Terraform backend are not yet
   supplied.** They arrive from the Product Owner after implementation and
   testing are complete. Nothing in this runbook names them, and nothing you
   write while following it may hardcode them. Where a command needs one, this
   document writes `<PROJECT_ID>`, `<BILLING_ACCOUNT_ID>`, `<TENANT>`,
   `<SITE>`, `<DEVICE_ID>`, `<CLIENT_ID>`. Substitute at run time, never in a
   committed file.
2. **Do not assume the existing account's live state exists.** The approved
   production target recorded in `AGENTS.md` (project `veyviz-product`, cluster
   `veyviz-product-gke-asia-south1`, backend
   `deploy/terraform/envs/prod/backend-veyviz-product.hcl`, inputs
   `deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json`) is
   the **source** profile these inputs are derived from and the account that
   still serves customers today. It is not the target. The new account gets its
   own rendered profile — see §2.

## 1. What is reused from the existing runbook, and what is new here

`docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md`
already describes the mechanical buildout and **most of its sequencing is still
correct**. Do not rewrite it and do not duplicate it. Use it for:

| Concern                                                                                                             | Where it lives                                                            |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Rendering a portable target profile for a project that does not exist                                               | greenfield runbook, "Portable target generation"                          |
| The seed identity the initiating operator needs                                                                     | greenfield runbook, "Portable target generation" + "Prerequisites"        |
| The private operator input file (Tailscale OAuth, provider secrets)                                                 | greenfield runbook, "Private input"                                       |
| Phase order `BootstrapProject → BootstrapState → Foundation → Builds → Runtime → Edge → Dns → Certificates → Proof` | greenfield runbook, "Execute"                                             |
| Per-phase plan/apply approval, digest binding, evidence retention                                                   | greenfield runbook, "Execute" + "Evidence review"                         |
| Certificate generation rotation and detach-before-delete                                                            | greenfield runbook, "Execute"                                             |
| Failure and rollback per phase                                                                                      | greenfield runbook, "Failure and rollback"                                |
| Turning off Forensics / Operations Ledger                                                                           | greenfield runbook, "Turning off a service this deployment does not need" |

This document adds only what a fresh account with no inherited state needs and
the greenfield runbook does not cover:

- §2 day-one inventory,
- §3 fresh identity provisioning (tenants, Keycloak users, the CA),
- §4 **per-site cutover** — the section that takes customer sites offline if it
  is done wrong,
- §5 DNS and hostname cutover,
- §6 the no-go checklist.

## 2. Day-one inventory — what the first apply creates

The cluster shape is a Product Owner decision recorded in the C4a task of
`docs/superpowers/plans/2026-07-29-c-infra-plan.md`:

| Item             | Day-one value              | Note                                                                                          |
| ---------------- | -------------------------- | --------------------------------------------------------------------------------------------- |
| Cluster location | **zonal, `asia-south1-a`** | one zone, not a region                                                                        |
| Node pool        | **one** pool, `app-e2`     | there is no `rollout-e2`                                                                      |
| Machine type     | **`e2-standard-2`**        | `e2-highmem-2` is the accepted memory escape hatch, pre-approved                              |
| Autoscaling      | **1 → 3 nodes**            | the 1→3 range **is** the rollout surge                                                        |
| Boot disk        | **50 GiB** balanced        |                                                                                               |
| Node networking  | **public nodes**           | `enable_private_nodes = false`                                                                |
| Cloud NAT        | **none**                   | needs its own flag; see the trap below                                                        |
| Redis            | **in-cluster**             | no Memorystore instance is ever created (C5)                                                  |
| MongoDB          | **in-cluster** StatefulSet | unchanged; workload-inventory row 8                                                           |
| Cloud SQL        | still managed              | Keycloak and Forensics; reaches the cluster over private-service-access                       |
| Network tier     | Premium                    | the global external LB requires it (`deploy/terraform/modules/global-edge/main.tf:1052,1066`) |

**The Cloud NAT trap.** Public nodes alone do not remove Cloud NAT.
`google_compute_router.nat` and `google_compute_router_nat.nat` are gated on
`var.create_network` alone (`deploy/terraform/modules/gke-foundation/main.tf:243-261`
on this branch), and a new project always creates its own VPC — so the NAT
gateway is built and billed regardless of how the nodes are configured. This is
the single most likely way for a new account to silently reproduce the measured
NAT cost line. C4a adds a `create_cloud_nat` variable for exactly this; confirm
on the **first plan** that no `google_compute_router_nat` resource appears.

**Not yet on this branch.** The C4a module variables (`cluster_location`,
`enable_private_nodes`, `create_cloud_nat`) and the day-one shape emitted by
`tools/deploy/render-greenfield-target-profile.mjs` land on the Track C infra
lane, not here. On this branch
`deploy/terraform/modules/gke-foundation/main.tf:335` and `:357` still hardcode
`location = var.region` and `enable_private_nodes = true`. Verify C4a is
integrated before rendering a target profile, or the profile will describe a
regional private-node cluster.

**The config validator is deliberately not retargeted.**
`tools/deploy/validate-veyviz-product-greenfield-config.mjs` pins the current
account's declared state — cluster name at `:106-111`, the exact
`{app-e2, rollout-e2}` pool set at `:125-198`, and the edge domain sets at
`:207,211`. It gates the account that still serves customers. The orchestrator
skips it when a target profile is supplied, so it must **not** be edited to
describe the new project.

### Accepted operating characteristic: in-cluster Redis on a single node

`redis-core` is one StatefulSet pod on a one-node cluster. Every time that pod
is rescheduled — node upgrade, eviction, OOM, autoscaler churn — the following
happens, and nobody authorizes it in advance:

- **web sessions drop and in-flight OAuth callbacks fail** (`apps/web/lib/auth/auth-redis.ts:13-18`
  treats web-auth Redis as critical and queues callbacks while reconnecting).
  Users re-login. Workload-inventory rows 1 and 7;
- **mobile sign-in fails closed** for the window — the AUTH-001 rate-limit
  buckets fail closed by design (`context/DECISIONS.md`, AUTH-001);
- **live video drops** — the live-video database holds fencing tokens; sessions
  re-fence and restart. Workload-inventory rows 24-29;
- **the watchlist change stream is lost.** It is transient by contract; external
  pull-sync clients recover through 410 Gone → re-snapshot
  (`docs/web-simplification/guardrails/external-client-contract-map.md`,
  §Sync domains);
- **realtime alert websockets blip.** Durable delivery is unaffected — the
  notification outboxes are Mongo, not Redis
  (`docs/web-simplification/guardrails/notification-delivery-matrix.md`).

Record this in the change ticket as an accepted characteristic of the
deployment, not as a one-off notice. "Everyone re-logs in" is a routine
consequence of a node upgrade on this shape.

## 3. Fresh identity provisioning — nothing is inherited

### 3.1 What Terraform silently regenerates, with no operator step

This is the dangerous part: **Terraform does not warn you.** It creates new
cryptographic material, the apply succeeds, and the failure surfaces days later
at a customer site.

| Material                                                                 | Resource                                                                                                                                | Published as                                                                |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Service-client issuing CA                                                | `tls_self_signed_cert.service_client_ca` / `tls_private_key.service_client_ca` (`deploy/terraform/modules/tenant-cell/main.tf:632-652`) | `<prefix>-topology-service-client-ca-cert` / `-ca-private-key` (`:286-287`) |
| Device CA                                                                | `tls_self_signed_cert.live_video_device_ca` / `tls_private_key.live_video_device_ca` (`:654-674`)                                       | `<prefix>-live-video-device-ca-cert` / `-ca-private-key` (`:297-298`)       |
| Every internal service token, Keycloak client secret, bootstrap password | `random_password.runtime_secret`                                                                                                        | the `<prefix>-…` secret set                                                 |

Both CAs are RSA-2048, self-signed, `validity_period_hours = 87600` (ten
years). Their public halves become the ingest edge's trust anchors:
`deploy/terraform/envs/prod/main.tf:60-67` feeds them into
`ingest_mtls_trust_anchor_pem_certificates`, which becomes the Certificate
Manager trust config at
`deploy/terraform/modules/global-edge/main.tf:384-412`, enforced by
`client_validation_mode = "REJECT_INVALID"` at `:424`.

**State the consequence plainly to whoever signs off:** every certificate ever
issued to a connector or a device is signed by a CA that does not exist in the
new account. On cutover day each customer site is dark until it is re-enrolled,
and no Terraform change fixes it.

The runtime side confirms there is no fallback that could rescue you.
`services/device-identity/src/domain/certificate-authority.service.ts:104-121`
reads the CA from `SERVICE_CLIENT_CA_CERT_PATH` / `SERVICE_CLIENT_CA_KEY_PATH`
and `DEVICE_CA_CERT_PATH` / `DEVICE_CA_KEY_PATH`, which the chart mounts from
Secret Manager through CSI
(`deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml:7896-7902`).
The self-generating fallback at `:87-102` and `:123-149` therefore never fires
in a deployed cell — the Terraform CA is always the issuer.

### 3.2 Tenants

Every tenant starts from nothing. Per tenant, follow
`docs/operations/hosted-tenant-provisioning-handbook.md` **end to end**. It is
source-driven by design: §3 records that there is no safe "Create tenant"
button and §4 that the Keycloak console must not be used to create a production
tenant by hand.

The tenant is declared in Helm values (`tenantCatalog.tenants[]` in the cell's
values file — see the existing shape at
`deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml:774` onward) and its
per-realm bootstrap credentials are declared in the Terraform inputs
(`keycloak_realm_bootstrap_credentials`, consumed at
`deploy/terraform/modules/tenant-cell/main.tf:150-155`). Both halves must land
in the same source change or the config gate fails before Terraform runs.

### 3.3 Keycloak users

The Helm bootstrap job creates the realm (`ensureRealm`,
`deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml:407-446`) and its
clients (`:834-846`), then creates exactly two users per tenant plus any
declared shared viewers (`:849-853`), through `ensureUser` (`:612`).

Facts an operator needs before promising anything to a customer:

- **Passwords are set non-temporary** — `credentials: [{ type: 'password',
value: password, temporary: false }]` (`:642`). There is no forced change on
  first login.
- **The realm password policy is `length(15) and maxLength(128) and
notUsername(undefined)`** (`:428`). Any password an admin sets must satisfy
  it.
- **Registration is off** (`registrationAllowed: false`, `:415`). Nobody
  self-serves.
- **`resetPasswordAllowed` is `true` at the realm** (`:416`), but **no product
  surface exposes a reset.** There is no reset flow product-wide and the mobile
  design decision records that the "Forgot password?" link is deliberately
  absent (`docs/superpowers/specs/2026-07-29-mobile-v2-server-unblocks-design.md:20`,
  F11). **Treat password reset as admin-only.** Do not tell a customer they can
  self-recover.

**The at-least-one-admin-per-tenant requirement therefore falls out of the
admin-only reset decision, not out of a policy setting.** If a tenant's only
admin loses their password, nobody inside that tenant can restore it — recovery
requires an operator with Secret Manager access to read or rotate the bootstrap
admin password secret. Per tenant, before the tenant is handed over:

1. confirm the realm exists and has exactly one enabled admin and one enabled
   viewer (handbook §21);
2. retrieve the bootstrap credentials through the custodian process (handbook
   §22) — the admin and viewer values must differ;
3. create the real operator accounts;
4. **tell every operator their password changed**, because the account did. An
   operator carrying credentials from the old account will fail to sign in and
   will report it as an outage.

### 3.4 Certificate authority — what depends on it

Nothing about device or service-client enrolment can start until the CA exists,
which means until the first `Foundation` apply has run and the chart is
installed. Order is:

```
Foundation apply (creates both CAs in Secret Manager)
  → Runtime install (device-identity mounts them)
    → Edge apply (trust anchors reach the ingest LB)
      → then, and only then, per-site enrolment (§4)
```

Running enrolment before the Edge apply issues certificates the edge does not
yet trust; the connector will hold a valid certificate and still be rejected.

## 4. Per-site cutover — the critical section

**Read the whole section before touching one site.**

### 4.1 Why a site goes dark

Every connector and the Pukalakkatt AI runtime authenticate by **mutual TLS**
against a certificate authority that will not exist in the new project, and
they are configured with the **old account's hostnames**. Two independent
reasons for the same outage:

- the client certificate chains to the old account's CA; the new account's
  ingest edge rejects it (`REJECT_INVALID`,
  `deploy/terraform/modules/global-edge/main.tf:424`);
- the client's endpoints point at the old hostnames, which the new account does
  not serve (§5).

Workload-inventory rows that define the blast radius: **row 30**
(`machine-ingress-tcp-gateway` — the **only** ingress for edge cameras, HAProxy
TCP passthrough on 8554/8883 behind Tailscale, `replicas: 1`); **row 31**
(`redis-publisher-gateway` — carries all vendor publishing); **row 20**
(`device-identity-service` — on the hot path of every mTLS ingest request).
When a site's connector cannot authenticate, that site has no camera ingest, no
SD tiles (row 27/28), no live video (rows 24-29), and no alert stills.

### 4.2 Before the first site: build the inventory while you still can

**How many service clients and devices exist per tenant is not in this
repository.** Read the list out of device-identity in the **current** account
before that account is torn down; after teardown the list is gone.

Per tenant, record: every `deviceId`, its camera and agent mappings, its MQTT
username, and every service-client `clientId` with its `requestedPurposes`.
Also record, per site, who physically has access to the connector host and
what the remote-access path is — that is what determines the calendar, not the
API calls.

Ask each site, at planning time and not on the day: **does any customer network
allowlist our current IP addresses?** The new account's TURN address and load
balancer addresses are new IPs in a new project. A customer-side firewall change
has its own lead time and is not visible from this repository.

### 4.3 Do it once per site, and do the hostname with it

C6 moves ingest to `hubingest.veyviz.com`. A connector needs the **new
certificate and the new endpoint**. Doing either alone leaves the site down and
buys a second site visit. One touch, both changes.

### 4.4 The per-site sequence

Preconditions, all of them, before site 1:

- [ ] the new account is built (§2) and the chart is installed;
- [ ] both CAs exist and the Edge apply has published them as trust anchors
      (§3.4);
- [ ] the tenant is provisioned and admin/viewer first-login proof passes
      (handbook §21-24);
- [ ] the operator accounts exist and credentials are handed over out of band;
- [ ] the hostname rename (§5) has landed in the deployed images and chart;
- [ ] the old account is **still serving**. Do not decommission anything.

Then, **for one site at a time**:

**Step 1 — seed topology.** The site's cameras and agents must exist in the new
account before a bootstrap token can be issued. `issueDeviceBootstrapToken`
refuses a device with no mappings
(`services/device-identity/src/domain/device-identity-authority.service.ts:307-309`),
refuses camera mappings missing `agentId` (`:310-312`), and validates the
mappings against topology (`:313`). A missing camera row here surfaces as a
`400` at token issuance, not as a certificate failure later.

**Step 2 — register the subject in the new account.**

- Device: `POST /api/device/bootstrap-token` — admin role, permission
  `topology.device_identity.configure`, throttled 10/min
  (`services/api-gateway/src/api/device/device.controller.ts:213-217`).
  The device row must already be enrolled and `active`
  (`device-identity-authority.service.ts:302-304`).
- Service client: `POST /api/service-clients` then
  `POST /api/service-clients/bootstrap-token` — admin role, permission
  `topology.service_identity.configure`, throttled 10/min
  (`services/api-gateway/src/api/service-clients/service-clients.controller.ts:65-67,82-86`).
  A service client with no `requestedPurposes` is refused
  (`device-identity-authority.service.ts:423-425`).

The token is **one-time and short-lived**: default 15 minutes, clamped to
1-60 (`:824-827`). The response carries `caCertificatePem`,
`caCertificateFingerprint` and `caIssuer` (`:493-495`) — that is the new
account's CA, and it is what the connector must trust. Record the fingerprint;
it is how you prove on site that you installed the right one.

**Step 3 — exchange the token for a certificate.**

- Device: `POST /api/device/bootstrap-cert` — **unauthenticated by design**
  (`services/api-gateway/src/auth/oidc.guard.ts:70`), throttled 5/min
  (`device.controller.ts:230-231`). Body carries the one-time token and a CSR.
- Service client: `POST /api/service-clients/bootstrap-cert` — same, guard
  allowlist at `oidc.guard.ts:72`, throttle at
  `service-clients.controller.ts:103-104`.

CSR rules, enforced server-side: the CSR `commonName` must equal the
`deviceId` / `clientId`
(`services/device-identity/src/domain/certificate-authority.service.ts:29-34`)
and the key must be at least RSA-2048 (`:192-196`). Issued certificates default
to 365 days, configurable by `DEVICE_CERT_VALIDITY_DAYS` /
`SERVICE_CLIENT_CERT_VALIDITY_DAYS` and clamped 1-3650 (`:204-209`).

`tools/external-service/service_client_bootstrap.py` already automates the
service-client half; pass `--bootstrap-url` and `--rotate-url` explicitly rather
than relying on its defaults, which still name the old hostname (`:22`, `:27`).

**Step 4 — install on the connector, with the endpoints, in one visit.**

Back up the existing material first — this is the only thing that makes step 7
possible. The connector writes `device.crt`, `device.key` and `device-ca.crt`
on first bootstrap
(`docs/connector-enterprise-bootstrap-checklist.md:112`;
`docs/connector-pi-deployment-user-guide.md:300-304`), so a re-bootstrap very
likely overwrites them in place — **not read from connector code, see §7 item 2.** Copy the three files somewhere the site keeps, then install
the new triple and update the endpoints in the connector's `server.env`:
`BOOTSTRAP_ENDPOINT`, `PUBLISH_TICKET_ENDPOINT`, `ROTATE_CERT_ENDPOINT`,
`MQTT_URI` (`connector-enterprise-bootstrap-checklist.md:126-132`).

> The connector implementation is **not in this repository**. File names, paths
> and env keys above come from the two connector documents cited. Confirm them
> against the build actually deployed at the site before you plan the visit.

**Step 5 — verify this site before moving to the next.** All of it, in order:

1. `Last Seen` on the device row moves forward while the connector is online
   (`connector-pi-deployment-user-guide.md:310-320`);
2. the active certificate is present on the device row, and its issuer matches
   the fingerprint recorded in step 2;
3. camera ingest: the site's cameras appear as publishing;
4. SD tiles render for this site (rows 27-28);
5. live video plays end to end for at least one camera at this site (rows
   24-29, and row 29 `turn` is `replicas: 1` — a single relay carries all of
   it);
6. one alert from this site arrives with its still image;
7. if the site has an AI runtime service client, one ingest call succeeds
   (`POST /api/media/alerts` is on the mTLS service-client path,
   `oidc.guard.ts` `MTLS_SERVICE_CLIENT_PATHS`).

**Do not start site N+1 until every line above passes for site N.** The point
of one-at-a-time is that a systemic fault costs you one dark site, not all of
them.

**Step 6 — record.** Per site: date, device ids, client ids, CA fingerprint,
who did it, and where the backed-up old certificate triple is stored.

**Step 7 — rollback, if re-enrolment fails.**

The old account is still running and still trusts the old CA, so rollback for a
single site is: **restore the backed-up `device.crt` / `device.key` /
`device-ca.crt`, restore the old endpoints in `server.env`, restart the
connector.** That site returns to the old account; every other site is
unaffected. This is the only rollback that does not need a new certificate, and
it is why step 4 backs the files up first.

Two traps in the forward direction:

- **A partially-successful enrolment blocks a retry.** Once a certificate has
  been issued, `assertNoActiveCertificate`
  (`device-identity-authority.service.ts:636-644`) rejects a further
  bootstrap-token with `active certificate already exists; use rotate-cert`. To
  retry cleanly, revoke first — device `deviceRevokeActive` (`:352`), service
  client `serviceClientRevokeActive` (`:461`) — or rotate over mTLS
  (`POST /api/device/rotate-cert`, `device.controller.ts:256-258`, guarded by
  `DeviceMtlsGuard`), which requires the connector to already hold a working
  certificate for **this** account.
- **Revoking a device kicks its publishers.** `deviceRevokeActive` tears down
  the device's RTSP publish paths (`:352-359`). Expect the site's streams to
  drop the moment you revoke, not when you install the replacement.

### 4.5 The tailnet question — not decided, ask before the first apply

Tailscale lives outside GCP. The MagicDNS names
`veyviz-product-machine-ingress` and `veyviz-product-redis-publisher`
(`deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml:999` and
`:989`; the RTSP and MQTTS URLs the connectors actually dial are at
`:1001-1002`) belong to whichever cluster's Tailscale operator registered them,
on tailnet
`tail4507f4.ts.net`. **If the new cluster joins the same tailnet while the old
cluster is alive, the two contend for those hostnames.**

Whether the operator intends a new tailnet, or a renamed set of hosts on the
existing one, **is not decided and is not recorded anywhere in this
repository.** Get the answer before the first `Foundation` apply, because the
hostnames are baked into the connector's `MQTT_URI` and into the chart values,
and changing them later is a second site visit.

The OAuth client must be authorized for the four tags the chart requests
(`tag:veyviz-k8s-operator`, `tag:veyviz-k8s-prod-proxy`,
`tag:veyviz-redis-publisher-prod`, `tag:veyviz-machine-ingress-prod`) — see the
greenfield runbook, "Private input". If the tailnet policy does not allow it,
the runtime phase must fail rather than weaken the tags or publish machine
ingress to the public Internet.

## 5. DNS and hostname cutover

The new edge is `hub.veyviz.com` (application) and `hubingest.veyviz.com`
(ingest), replacing `app.veyviz.com` and `ingest.veyviz.com`.

**Use `docs/web-simplification/hostname-rename-inventory.md` as the
authoritative inventory.** It classifies all 331 tracked files that carry a
legacy hostname — 33 functional, 105 test, 30 live docs, 163 historical
artifacts that must not be rewritten — and ships
`tools/repo/check-hostname-rename.mjs` to prove the rename landed completely.
Do not re-derive that list; it has already been measured, and a naive grep
over-counts. (Both files land on the Track C infra lane; confirm they are
integrated before relying on them.)

Two findings from that inventory bear directly on a new account:

- **`hub.veyviz.com` is not a new name.** It is already the default in the
  chart and in Terraform; only the per-cell values files and the tfvars
  override it to `app.veyviz.com`. On the application side the rename is
  largely **deleting overrides**, not substituting strings.
- **`hubingest.veyviz.com` is genuinely new** — zero references outside the C6
  plan. The ingest side is a real substitution everywhere.

### 5.1 Where the issuer and certificate subject names come from

Both derive from the **application hostname**, so they move automatically when
it does — and break automatically if it moves in only one place.

- **Keycloak issuer.** `KEYCLOAK_ISSUER` is built as
  `https://<hub-domain-overlay>/keycloak/realms/<tenant-realm-overlay>`
  (`deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml:811`, and
  again at `:921` and `:1719`). `hub-domain-overlay` is a plain runtime value —
  `app.veyviz.com` at
  `deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml:676` today.
  **One value changes every service's issuer.**
- **Keycloak client redirect URIs and web origins.** The bootstrap job builds
  `https://${appHost}/api/auth/callback/keycloak`, `webOrigins` and `baseUrl`
  from the same host (`keycloak-prod-bootstrap.yaml:464-470`). A mismatch here
  is a login failure, not a warning.
- **Browser origins.** `browser-origin-list` and
  `public-https-browser-origins-overlay` (values `:674-675`) must move with it.
- **Forensics source hosts.** `forensics-approved-source-hosts` (values `:703`)
  carries **both** legacy hostnames as one comma-separated string.
- **TLS certificate subject names.** The managed certificates are built from
  `edge_browser_admin_domains`, `edge_hub_domains`, `edge_idp_admin_domains`
  and `edge_ingest_domain` in the Terraform inputs, threaded through
  `deploy/terraform/envs/prod/main.tf:82,95,99,103`. The subject names are the
  domains you declare; there is no separate place to set them.

**Verify both in the rendered chart before the account is provisioned** —
`helm template` and read the `KEYCLOAK_ISSUER` values and the declared domain
lists. A wrong issuer is discovered at first login, after the account exists.

### 5.2 Two gates fail the moment the rename lands

Both must move in the same commit as the values they check:

- `tools/deploy/validate-veyviz-product-greenfield-config.mjs:207,211` asserts
  `edge_browser_admin_domains` and `edge_hub_domains` are exactly
  `['app.veyviz.com']`. **This gate belongs to the current account** — see §2;
  do not retarget it, but know that it fails if the current account's tfvars is
  renamed.
- `tools/security/check-tenant-isolation-source.mjs:431,436` and
  `tools/security/audit-tenant-isolation-boundary.mjs:597` assert the exact
  configmap literal `INGEST_API_BASE: https://ingest.veyviz.com/ingest-api`.

### 5.3 The hostnames that are authorization inputs, not labels

`services/device-identity/src/domain/service-client-lifecycle-owner.service.ts:23`
and `:135` are fallback bases used when `INGEST_API_BASE` / `APP_HOST` and
`INGEST_BOOTSTRAP_BASE` are absent — and the resolved values are handed to the
connector at bootstrap as the endpoints it will call
(`:25-42`, `:129-138`). The same pattern for devices sits at
`services/device-identity/src/device-identity-policy.service.ts:46` and `:56`.

A stale fallback does not fail loudly. It silently issues a freshly enrolled
connector an enrolment package pointing at a hostname the new account does not
own, and the site is dark with a valid certificate. **Set the env vars
explicitly in the new account's values rather than relying on the fallback.**

### 5.4 DNS mechanics

Terraform owns the zone and the records for portable profiles. The order in the
greenfield runbook's `Edge → Dns → Certificates` phases is unchanged: the edge
apply creates the addresses, the `Dns` phase records the handoff artifact
read-only, the external domain owner applies the records and delegates the
zone's name servers, and only then does `Certificates` poll until both managed
certificates are `ACTIVE`.

For a fresh account this is genuinely additive — new hostnames, new records —
so there is no moment where an existing hostname resolves to the wrong place.
The old hostnames keep pointing at the old account for as long as it runs,
which is what makes the per-site rollback in §4.4 step 7 work.

Also update the live-verification environment before anyone runs the
post-deploy gates: `AGENTS.md` and `AGENTS.human.md` record `E2E_WEB_BASE_URL`,
`RUNTIME_BASE_URL`, `RUNTIME_GATEWAY_HEALTH_URL` and `RUNTIME_LOGIN_URL`. If
they are not updated the gates pass against the **old** account and prove
nothing about the new one. (`context/RUNBOOK.md` contains no hostname; the C6
plan's claim that it does is wrong — see the inventory's §6 finding 4.)

## 6. No-go checklist

Every line is a stop. If any is unchecked, the account is not ready to carry a
customer site.

**Backups — the one that is already known broken.**

- [ ] **C0a has landed.** The nightly logical-backup CronJob passes the backup
      URI to `mongodump` raw
      (`deploy/helm/veyviz-hub/templates/mongodb-logical-backup.yaml:66-67`),
      and the Secret Manager payload carries an explicit `/admin` path
      (`deploy/terraform/modules/tenant-cell/main.tf:235`). `mongodump` treats a
      database path in the URI as `--db`, so the job dumps only `admin` — which
      is why the current account's archives are roughly 5 KB and almost
      certainly contain no customer data. The chart's own restore-proof job
      already strips the path (`mongodb-logical-backup.yaml:187-189`); the
      nightly job does not. **Verified on this branch on 2026-07-30: the fix is
      not present here and is not present on any lane branch.** Deploying today
      would install the same broken job into the new account.
- [ ] **A real archive has been restored and counted.** Not the in-chart
      `mongodb.backup.proofJob`: it takes its own fresh dump, restores into the
      production mongod, and compares collection counts rather than document
      counts. It would pass while the object in the bucket is empty. Restore the
      newest **nightly GCS archive** into a scratch mongod, verify its SHA-256
      against the manifest, and count documents per database for all 14
      databases in `mongodb.backup.restoreDatabases`.
- [ ] **A backup alert exists that is not a GMP workload metric.** Build it on
      GCS system metrics (`storage/object_count`, `storage/total_bytes`) in
      Terraform. On a day-one account ship only the "no new object in 26 h"
      condition; a byte-delta floor applied to an empty account fires forever
      and trains the operator to ignore it — which is exactly how the 5 KB
      archives ran unnoticed for twelve days.

**Cluster shape.**

- [ ] The first plan shows **no** `google_compute_router_nat` resource (§2).
- [ ] The cluster is zonal and there is exactly one node pool.
- [ ] The effective firewall set on the new public-node cluster has been
      inspected. "Public nodes are ingress-safe by default" is
      **expected-but-unverified** — the VPC is custom-mode so it ships with no
      default allow-ingress rules, but GKE's own `gke-*` rules have not been
      enumerated against a live public-node cluster.
- [ ] The rendered chart's total requests fit the node. Read the fit gate as CPU
      ≤ ~1700 m and memory ≤ ~5 GiB (`e2-standard-2` allocatable minus
      DaemonSets). Today's rendered requests are 2.030 vCPU / 7.312 GiB
      (`docs/web-simplification/guardrails/workload-inventory.md` request
      column) and **do not fit on either axis**; the Track D right-sizing work
      must land first. `tools/deploy/check-greenfield-node-capacity.mjs` is
      still budgeted for `e2-standard-4` and will report a false pass.

**Identity.**

- [ ] Both CAs exist in Secret Manager and their public halves are attached to
      the ingest trust config.
- [ ] Every tenant is provisioned through the handbook, with realm, admin and
      viewer verified in the Keycloak console.
- [ ] Every tenant has at least one working admin, proven by an actual login,
      **before** any site is cut over. Admin-only reset means a tenant with no
      working admin cannot self-recover.
- [ ] The device and service-client inventory has been read out of the **old**
      account and recorded (§4.2). After teardown it is gone.

**Hostnames.**

- [ ] `node tools/repo/check-hostname-rename.mjs` exits 0.
- [ ] The rendered chart's `KEYCLOAK_ISSUER` values and declared certificate
      domains name the new hostnames (§5.1).
- [ ] `INGEST_API_BASE`, `INGEST_BOOTSTRAP_BASE`, `CONNECTOR_API_BASE`,
      `CONNECTOR_BOOTSTRAP_BASE` and `APP_HOST` are set explicitly, not left to
      the source fallbacks (§5.3).
- [ ] `AGENTS.md` / `AGENTS.human.md` live-verification variables point at the
      new account.

**Tailnet.**

- [ ] The tailnet decision is recorded in writing (§4.5) and the OAuth client is
      authorized for all four tags.

**Old account.**

- [ ] The old account is still running and is not scheduled for teardown until
      the last site has passed §4.4 step 5.

## 7. What could not be verified from source

Stated explicitly so nobody reads silence as confirmation.

1. **The connector implementation is not in this repository.** Every connector
   file path, env key and on-disk certificate name in §4.4 comes from
   `docs/connector-enterprise-bootstrap-checklist.md` and
   `docs/connector-pi-deployment-user-guide.md`. Those documents also carry
   VM-era paths and a different repository root. Confirm against the build
   actually deployed at each site before planning a visit.
2. **Whether a re-bootstrap overwrites the existing certificate triple in
   place** is inferred from "generated by runtime on first start"
   (`connector-enterprise-bootstrap-checklist.md:112`), not read from connector
   code. The backup-first instruction in step 4 is written to be correct either
   way.
3. **The tailnet ownership decision does not exist** in this repository (§4.5).
4. **Customer-side IP allowlists** are not visible from here (§4.2).
5. **The GKE-created firewall rules on a public-node cluster** have not been
   enumerated against a live cluster.
6. **Whether GKE tolerates `master_ipv4_cidr_block` alongside
   `enable_private_nodes = false`** has not been confirmed against a real plan;
   C4a emits the `private_cluster_config` block only for private nodes to avoid
   depending on it. Confirm on the new account's first plan and record the
   answer.
7. **Whether anything in the VPC needs Cloud NAT egress** has not been
   surveyed. Cloud SQL reaches the cluster over private-service-access peering,
   not NAT, and no Memorystore is created — but confirm on the first plan
   rather than assuming.
8. **Per-tenant device and service-client counts** are unknown; they exist only
   in the running device-identity of the current account.
