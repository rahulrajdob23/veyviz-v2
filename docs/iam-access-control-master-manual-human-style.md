# Veyviz IAM and Access Control - Master Manual (Human-Style, Question-First)

As-of snapshot: March 15, 2026  
Purpose: explain what Veyviz access control does **today**, in plain language, with one continuous example, and no unexplained jargon.

---

## 0) How to read this manual

This document follows the way you usually ask:

1. Direct question.
2. Plain meaning.
3. Concrete example using the same actors.
4. Exact operator/admin steps.
5. Current limitation (if any).

One continuous scenario is used everywhere so examples connect:

- Tenant: `demo`
- Admin user: `admin`
- Restricted user: `security-officer`
- Service clients: `ai-service`, `hub-bridge`
- Physical forwarding machine: `rpi-store-01`
- Cameras:
  - `cam-01` (entrance)
  - `cam-10` (billing)
  - `cam-f2-01` (floor2 escalator)

---

## 1) "What is IAM here in simple words?"

IAM means **Identity and Access Management**.

- Identity = "who is calling?"
- Access management = "what can this caller do?"

In Veyviz today:

1. Login identity mostly comes from Keycloak token.
2. API access is checked by backend guards.
3. Role-permission bindings decide allow/deny.
4. Scope (global/site/zone/camera) decides where permissions apply.

Important practical point:

- IAM controls **application API permissions**.
- IAM is not the same thing as Mongo/Redis credential policy.

---

## 2) "What is the difference between user, client, and device?"

### Plain meaning

1. `user`: a human account (email/password login).
2. `client`: a machine software identity (service account style, for example `ai-service`).
3. `device`: hardware identity (for example `rpi-store-01`).

### Why this matters

The same permission string can mean different things depending on caller type.

Example:

- Human `security-officer` reads live stream.
- Service `ai-service` writes alerts.
- Device `rpi-store-01` sends camera state.

These should not be mixed as one identity type.

### Current implementation truth

- IAM schema supports all three principal types.
- Normal HTTP permission path is still mostly user-centric in some flows.
- Device flows and some machine flows are implemented, but principal-type enforcement is not fully uniform across all routes yet.

---

## 3) "How does login work from first click?"

### Step-by-step (human login)

1. User opens `https://hub.localtest.me`.
2. User is sent to Keycloak login page.
3. User enters username/password.
4. Keycloak validates credentials.
5. Keycloak issues token (digital pass proving identity).
6. Browser uses Veyviz web flow (`/web-api/*`) for product calls.
7. Backend verifies token and extracts identity claims (for example user id, tenant, roles).
8. Permission guard checks required permission for endpoint.
9. If allowed, response is returned.
10. If denied, backend returns forbidden response.

### Example

- `security-officer` clicks Live tab.
- Request goes to protected live API.
- Backend checks permission like `camera.streams.read`.
- If user has permission + allowed scope, camera appears.
- If not, deny or filtered result.

---

## 4) "Why do we have /web-api and /api?"

### Plain meaning

1. `/web-api/*` = browser-safe path via web layer (BFF pattern).
2. `/api/*` = backend API gateway endpoints.

### Why both exist

- Browser path (`/web-api`) keeps token handling on server side.
- Internal/backend services use `/api` path.

### Current strict local model (Mode B style)

- Browser should use `/web-api/*`.
- Protected `/api/*` are not all exposed on public edge domain.
- CLI/internal tests may still use `localhost:3001/api/*` when enabled.

### Example

Listing roles:

- Browser-safe: `https://hub.localtest.me/web-api/iam/roles`
- Direct edge `/api` may be blocked in strict routing policy.

---

## 5) "What is principalId and what is sub?"

### Plain meaning

1. `sub` means Subject (the stable identity id inside token).
2. `principalId` means "the identity id we bind role to".

So most of the time:

- For user binding, principalId is token `sub`.

### Example

If JWT payload has:

```json
{
  "sub": "3f6c5a8b-...-9d1e",
  "preferred_username": "security-officer"
}
```

Then IAM user binding should use principalId = `3f6c5a8b-...-9d1e`.

---

## 6) "How do I give user access to only cam-01?"

### Correct logic

1. Create a role with needed read permissions only.
2. Bind that role to user with scope `camera` and scopeId `cam-01`.
3. Remove any broad global role that grants same permission globally.

### Why users get confused here

Permission resolution is additive:

- If user has global allow + narrow scoped allow, global still allows all.
- Narrow scope does not cancel global scope.

### Concrete example

If `security-officer` has:

1. `demo.bootstrap.viewer` at `global`
2. camera-scoped role at `camera:cam-01`

Result: user can still see all cameras because global role already grants broad camera read.

### Operator checklist

1. Remove broad global viewer binding for that user.
2. Keep only scoped role binding for required camera.
3. Retest using direct API and UI.

---

## 7) "If menu is hidden, can user still call API directly?"

Yes, user can attempt direct call.  
No, user should not get data if backend checks are correct.

### Example

1. UI hides Alerts menu for user.
2. User manually calls alerts endpoint.
3. Backend permission guard checks token + permission + scope.
4. Response:
   - deny (`403`) if not allowed, or
   - filtered data only if partially scoped.

This is why backend enforcement is the real security control, not UI hiding.

---

## 8) "What are service accounts here? Are hub-web, hub-api, hub-e2e, ai-service, hub-bridge service accounts?"

These are Keycloak clients (client registrations).  
Not all clients are used the same way.

Typical interpretation in this stack:

1. `hub-web`: web app client.
2. `hub-api`: API audience/resource client identity.
3. `hub-e2e`: test automation client.
4. `ai-service`: machine service client (service-account style usage).
5. `hub-bridge`: machine service client (service-account style usage).

### Important distinction

- "Client exists in Keycloak" does not automatically mean "fully enforced machine IAM path is done for every API."

---

## 9) "How does admin give permissions to ai-service or hub-bridge?"

### Intended operating model

1. Create role containing only needed machine permissions.
2. Bind role to principal type `client` and principal id = client id (for example `ai-service`).
3. Service obtains short-lived token using client credentials flow.
4. Gateway validates token and applies permission checks.

### Current state truth

- Core pieces exist (client identities, token flow in bridge path, IAM model support).
- Full end-to-end principal-type enforcement consistency is still being closed across all routes.

---

## 10) "If bootstrap is off, admin may lose IAM access. Then what?"

### Current practical approach

Initial setup needs bootstrap path once.  
After first proper IAM setup, bootstrap shortcuts must be turned off.

### Manual-ops model

1. Bootstrap enabled only for first setup window.
2. Admin creates permanent IAM role/binding for IAM management permissions.
3. Operator disables bootstrap flags and redeploys.
4. Keep documented break-glass procedure for emergency only.

### Why this exists

Without initial bootstrap, first admin can get locked out from creating first IAM grants.

---

## 11) "How do alert categories work now?"

### Plain meaning

Alert types stay flexible, but their category is fixed to one of two values:

1. `operational`
2. `suspicious`

That means the operator can still decide whether a type belongs in operational or suspicious, but the platform does not invent new category names on the fly.

### How it is configured

1. Open Settings -> Alert Types.
2. Use the category switcher to view `Operational` or `Suspicious`.
3. Add a new type in the active category, or move an existing type between categories.
4. Use `Load defaults` only to seed missing starter templates for the selected category.

### What changes and what does not

1. Changing a taxonomy category affects future alert classification.
2. Historical alerts keep their stored category unless the operator runs an explicit backfill.
3. `watchlist_match` is treated as suspicious by default.
4. Mutation access remains controlled by the existing alert-taxonomy configuration permission.

### Example

- `admin` decides that `fight` belongs under suspicious for the tenant.
- `admin` updates the taxonomy in Settings.
- New `fight` alerts now appear under suspicious.
- If the team wants reports to reflect the new split historically, they run the backfill explicitly.

---

## 11) "What is DEVICE_MAPPING_MODE, DEVICE_ID_REQUIRED, DEVICE_MTLS_ENFORCE?"

### DEVICE_MAPPING_MODE

Controls behavior for device-to-camera/agent mapping check.

1. `audit`: log violations but do not block.
2. `enforce`: block unauthorized mapping.

### DEVICE_ID_REQUIRED

1. `true`: missing device identity is violation (and blocked in enforce path).
2. `false`: missing device identity tolerated in relaxed rollout.

### DEVICE_MTLS_ENFORCE

Controls strictness for certificate-based device operations.

1. `true`: strict mTLS device auth required.
2. `false`: relaxed/admin fallback allowed in local/dev style setups.

---

## 12) "What does 'trusted device identity from connection context' mean?"

### Plain meaning

Do not trust only message text like `"deviceId": "rpi-store-01"`.  
Trust who broker authenticated at connection level.

### Detailed flow with mTLS

1. Device connects to MQTT broker using TLS client certificate.
2. Broker verifies certificate against trusted CA.
3. Broker knows authenticated device identity from cert.
4. Device publishes state messages.
5. Backend path uses broker-authenticated identity as trust source.
6. Payload deviceId is treated as metadata and cross-checked.
7. Mismatch becomes violation (audit or deny depending mode).

### Security benefit

Attacker cannot just fake payload text without also owning valid device certificate.

---

## 13) "What is device enrollment and why do we do it?"

### Why enroll

Enrollment creates a known hardware identity record in platform, so device auth and mapping can be controlled.

### What admin gets

1. Device identity record (`deviceId`, site/camera metadata).
2. Certificate lifecycle control (CSR submission, rotate, list cert history).
3. Ownership mapping control (which agent/camera pairs this device is allowed to claim).

### What is not enough by itself

Enrollment alone is not complete anti-spoofing unless broker/device auth identity is enforced in runtime path.

---

## 14) "How do I map one physical Pi to many cameras/floors?"

Yes, this is supported by design.

### Example

One device: `rpi-store-01`  
Allowed mappings:

1. `agentId=veyviz_mall_floor1`, `cameraId=cam-01`
2. `agentId=veyviz_mall_floor1`, `cameraId=cam-10`
3. `agentId=veyviz_mall_floor2`, `cameraId=cam-f2-01`

### Admin steps in product

1. Open `/devices`.
2. Select `rpi-store-01`.
3. Add allowed agents.
4. Add allowed cameras.
5. Save mappings.
6. Use resolve/debug panel to confirm effective mapping.

---

## 15) "What is CSR in plain words and where does it come from?"

CSR = Certificate Signing Request.

Plain meaning:

- Device creates private key + public key on device.
- Device sends public-key request text (CSR) to server.
- Server signs it and returns certificate.

Important:

- Private key should stay on device.
- CSR is generated by device software/command, then pasted/submitted via flow.

---

## 16) "If AI service writes alerts, why do we have alerts.write permission?"

Because permission describes allowed action regardless of who performs it.

Two common paths:

1. Human admin API path:
   - protected by user role/permission checks.
2. Internal ingest path:
   - often protected by service-level guard/internal auth model.

So `alerts.write` is meaningful for both human and machine policy models, but enforcement path can differ based on endpoint design.

---

## 17) "Is IAM same as DB/Redis access control?"

No. These are different layers.

1. IAM (app layer):
   - who can call which Veyviz API action.
2. Datastore ACL/credentials (infrastructure layer):
   - which service can run which Redis command or Mongo operation.

Enterprise-grade setup needs both.

---

## 18) "Can admin configure Mongo/Redis ACL from Access Control tab?"

Current recommended model: no.

Reason:

1. Product admins should manage business permissions.
2. Platform/security operators manage datastore credentials and ACL policies.

This separation reduces accidental high-impact datastore misconfiguration.

---

## 19) Exact "good vs bad" runtime examples

### Example A: Human scoped camera view

Good:

1. `security-officer` has only camera-scoped binding for `cam-01`.
2. No global camera-read role exists.
3. Live view shows only `cam-01`.

Bad:

1. Same user also has global viewer role with camera read.
2. User sees all cameras.

### Example B: Device mapping

Good:

1. Authenticated device identity = `rpi-store-01`.
2. Payload says `agentId=floor2`, `cameraId=cam-f2-01`.
3. Mapping table allows this pair for `rpi-store-01`.
4. Accept.

Bad:

1. Authenticated device identity = `rpi-store-01`.
2. Payload claims camera not mapped to this device.
3. In enforce mode, reject and audit violation.

---

## 20) Current local env defaults (important for testing interpretation)

As checked in current local profile:

1. `KEYCLOAK_BOOTSTRAP_DEMO_USERS=true`
2. `DEVICE_MTLS_ENFORCE=false`
3. `DEVICE_MAPPING_MODE=enforce`
4. `DEVICE_ID_REQUIRED=true`
5. `IAM_CATALOG_MUTATION_ENABLED=true`

Meaning:

1. Local is intentionally convenient for setup/demo in some areas.
2. Production profile should be stricter.

---

## 21) What is fully implemented vs partial vs pending

### Fully or mostly solid today

1. Core role-permission model with bindings.
2. IAM API surface for roles/permissions/bindings/revocation/audit.
3. Device mapping model and violation auditing.
4. Strict browser routing model (`/web-api` path discipline) support.
5. Scope-aware backend filtering for Live and Dashboard.
6. Scope-aware backend filtering for Alerts, Analytics, and Recordings on the main read paths.
7. Bearer-token permission checks now carry caller `principalType` instead of always hardcoding `user`.

### Partial or inconsistent today

1. Principal-type correctness is much better on normal bearer-token business routes, but internal-token ingestion paths are still a separate trust model.
2. Backend scope filtering is now aligned across the main camera-driven modules, but UI card-by-card hiding is still not perfectly uniform everywhere.
3. Workload identity hardening beyond shared internal token is still incomplete on internal service paths.
4. Device anti-spoofing is partially implemented, but runtime broker-authenticated device identity is not yet the final end-to-end trust source on every ingest path.

### Pending for full enterprise closure

1. Full UI feature-hiding consistency so analytics cards and other feature panels match permission model exactly.
2. Complete first-class `client` and `device` principal enforcement wherever machine or device callers should be first-class identities.
3. Replace or sharply reduce shared internal-token trust on sensitive internal routes.
4. Full per-service datastore least privilege (Mongo users/roles + Redis ACL).
5. Strict production profile governance defaults and automated policy checks in CI/release gates.

---

## 22) Admin quick recipes

### Recipe 1: User should only view cam-01

1. Remove global viewer role from that user.
2. Create/read-only camera role.
3. Bind role to user at scope `camera` with scopeId `cam-01`.
4. Verify via UI and direct API check.

### Recipe 2: Give ai-service read-only analytics

1. Create machine role with only analytics read permissions needed.
2. Bind role to client principal `ai-service`.
3. Service uses client credentials token.
4. Verify denied on write endpoints.

### Recipe 3: One Pi, many cameras

1. Enroll `rpi-store-01`.
2. Add mappings for each allowed agent/camera pair.
3. Ensure container payload includes correct IDs.
4. Verify unmapped pair is rejected.

---

## 23) Final practical guidance

If behavior looks "illogical", check in this order:

1. Is there hidden broad global binding on this principal?
2. Is request using correct path (`/web-api` for browser)?
3. Is endpoint guarded by permission and not just authentication?
4. Is scope filtering implemented for this module?
5. Is this user path, client path, or device path?
6. Is local environment running relaxed toggles?

This sequence catches most real operator confusion quickly.

---

## 24) Related docs

1. `docs/iam-gcp-inspired-authorization-model.md`
2. `docs/local-end-to-end-product-test-runbook.md`
3. `docs/enterprise-iam-closure-plan.md`

---

## 25) Deep clarifications you kept asking for

This section exists because the short answers were not enough. It answers the exact confusion points in plain language using the same example actors.

### 25.1 "Client exists in Keycloak" does not automatically mean "machine IAM is fully done"

Plain meaning:

1. Keycloak knows the client exists.
2. That client can usually get a token.
3. But each backend route still needs runtime code that correctly treats that caller as a machine client.

Example:

- `ai-service` exists in Keycloak.
- That means Keycloak can issue a token to `ai-service`.
- It does not automatically mean every Veyviz API route is already written to enforce permissions for `ai-service` in the right machine-specific way.

Current truth after the latest runtime changes:

- normal bearer-token business routes now use the caller `principalType`
- internal-token-only ingestion routes still do not become proper client-IAM routes just because the Keycloak client exists

### 25.2 How should a service obtain the token, and from where?

Use `ai-service` as the example.

1. Admin or platform operator creates or confirms the Keycloak client `ai-service`.
2. Admin or platform operator gets the client secret from Keycloak client credentials screen.
3. The service sends a request to Keycloak token endpoint.
4. Keycloak returns a short-lived token.
5. The service uses that token in `Authorization: Bearer <token>`.

Token endpoint in this repo:

`https://hub.localtest.me/keycloak/realms/demo/protocol/openid-connect/token`

Request body example:

- `grant_type=client_credentials`
- `client_id=ai-service`
- `client_secret=<secret>`

Where does the secret come from in this repo?

1. Keycloak admin console, or
2. realm import env values such as `KEYCLOAK_AI_SERVICE_SECRET`, or
3. local env values such as `BRIDGE_CLIENT_SECRET` for `hub-bridge`

Real evidence:

- `services/mqtt-bridge/src/index.ts` already does this for `hub-bridge`

### 25.3 Are there unprotected APIs in this application?

Not all routes are protected the same way.

There are three useful categories:

1. public utility routes
2. bearer-token business routes
3. internal-token or special-guard routes

Public utility routes:

- `/api/health`
- `/api/healthz`

Bearer-token business routes:

- `/api/alerts`
- `/api/analytics/*`
- `/api/dashboard/*`
- `/api/live/*`
- `/api/recordings/*`
- `/api/iam/*`
- admin device management routes under `/api/device/*`

Internal-token or special-guard routes:

- `/api/media/alerts`
- `/api/media/recordings`
- `/api/live/state/*`
- `/api/heartbeats/*`
- `/api/internal/*`
- `/metrics`

So the human answer is:

- yes, a few routes are intentionally public
- many important routes are protected
- some are protected by bearer token and IAM checks
- some are protected by internal service token or a dedicated device guard instead

### 25.4 Which routes now align well, and which ones still use a different trust path?

Routes that now align well for bearer-token caller identity and permission checks:

- `/api/alerts`
- `/api/analytics/*`
- `/api/dashboard/*`
- `/api/live/*`
- `/api/recordings/*`
- `/api/iam/*`
- admin device routes like list, enroll, mappings, certificate read paths

Plain meaning:

- if a human or machine caller uses a bearer token on these routes, backend now preserves whether the caller is a `user`, `client`, or `device` instead of always flattening it to `user`

Routes that still use a different protection model:

- `/api/media/*`
- `/api/live/state/*`
- `/api/heartbeats/*`
- `/api/internal/*`
- `/metrics`

Plain meaning:

- these routes still trust internal service token style protection or special guards
- they are not the same thing as full user-or-client IAM on every request

### 25.5 Should scope apply only in Live tab?

No. That would be wrong for a production product.

Correct rule:

- if caller is scoped to `cam-01`, the caller should see only `cam-01` data across the product wherever the feature is based on camera data

That means:

1. Live should show only `cam-01`
2. Dashboard should use only `cam-01` data
3. Alerts should show only alerts for `cam-01`
4. Analytics should use only `cam-01` data
5. Recordings should show only `cam-01` recordings

What changed now in backend:

- Alerts, Analytics, and Recordings now join Live and Dashboard in camera-scope-aware filtering on the main backend paths

### 25.6 Then how do different analytics cards get controlled?

Camera scope and feature entitlement are different.

Example:

You may want `security-officer` to see analytics for `cam-01`, but only some analytics cards.

Then do both:

1. bind camera scope to `cam-01`
2. grant only the analytics permissions you want

Example:

- allow `analytics.kpis.read`
- allow `analytics.trends.read`
- do not allow `analytics.hot_cold_zones.read`
- do not allow `analytics.conversion.read`

Result you want:

- KPI and trends data show only `cam-01`
- Hot/Cold and Conversion should not be available to that user

### 25.7 Why did global role override narrow camera scope?

Because access is additive.

Example:

- global binding says user can read all camera streams
- camera-scoped binding says user can read only `cam-01`

Result:

- user still reads all cameras because the global permission already allows it

Narrow binding does not cancel broad binding.

### 25.8 What is the recommended super-admin and break-glass model?

Recommended model:

1. normal admin for daily operations
2. super admin only for platform-level emergencies and high-risk recovery

Break-glass means emergency temporary elevated access.

Example:

1. normal admins are locked out of IAM
2. platform operator enables emergency recovery path
3. super admin restores correct bindings
4. emergency path is disabled again
5. audit log records what happened

### 25.9 Which container job creates local device CA and service certificates?

Not Caddy.

Current local repo truth:

- `mqtt-pki-init` in `docker-compose.vm.yml`

What it creates:

1. local device CA
2. MQTT server certificate
3. local service client certificates such as `veyviz-bridge`, `veyviz-signaling`, `veyviz-processor`

This is private CA material for local and private deployment use.

### 25.10 How does system know "this is really rpi-store-01"?

There are two layers:

1. strong identity source
2. payload metadata

Strong identity source examples:

- certificate common name
- broker username bound to device

Payload metadata examples:

- `deviceId`
- `cameraId`
- `agentId`

Correct security rule:

- trust the strong authenticated identity first
- treat payload identity fields as additional metadata to cross-check

### 25.11 Is anti-spoofing fully implemented end to end?

Not fully.

What is already implemented:

1. device registration
2. device mappings
3. audit or enforce mode
4. required device id option
5. CSR and certificate rotation APIs
6. device certificate guard for CSR and rotate-cert paths

What is still not fully closed:

- runtime MQTT ingest should trust authenticated device identity from the connection path itself as the primary truth source on every message path

That is why the honest answer is:

- foundation exists
- enforcement exists in important parts
- full runtime anti-spoofing closure is still a pending enterprise-hardening item

---

## 26) Private key, public key, CSR, and `DEVICE_MTLS_ENFORCE` explained end to end

### 26.1 What is a private key, public key, and CSR?

Use `rpi-store-01` as the example.

1. Device creates a key pair.
2. Private key stays secret on the device.
3. Public key can be shared.
4. CSR is a request asking the server to sign that public key into a certificate.

Example with `openssl` on the device:

```bash
openssl genrsa -out device.key 2048
openssl req -new -key device.key -subj "/CN=rpi-store-01/O=Veyviz" -out device.csr
```

Plain meaning:

- `device.key` = secret private key
- `device.csr` = request text sent to server

Server signs the request and returns a certificate.

### 26.2 What does the private key do?

It proves that the device really owns that identity.

Plain meaning:

- the device signs part of the TLS handshake with the private key
- the server verifies that using the public key from the certificate

Important rule:

- private key never goes to server
- private key should never be pasted into the Veyviz UI

### 26.3 What does `DEVICE_MTLS_ENFORCE=false` mean?

Current local default in `.env.local.vm`.

Meaning:

- strict device certificate proof is not required for CSR and rotate-cert API paths
- admin fallback is allowed on those routes

Example:

1. `admin` logs in
2. `admin` calls `/api/device/csr`
3. because strict device mTLS is off, admin can reach that path without verified device certificate headers

### 26.4 What does `DEVICE_MTLS_ENFORCE=true` mean?

Stricter production-style default in `.env.vm.example`.

Meaning:

- CSR and rotate-cert routes require verified client certificate context
- request must include verified certificate headers and device identity headers
- device permission must also match

Current gateway guard checks headers such as:

- `x-client-cert-verified`
- `x-client-cert-fingerprint`
- `x-device-id`
- `x-client-cert-tenant`

### 26.5 How do I test `DEVICE_MTLS_ENFORCE=true`?

1. set `DEVICE_MTLS_ENFORCE=true` in env
2. redeploy API gateway
3. call `/api/device/csr` without verified certificate headers
4. expect failure
5. call same path through a proxy or ingress that performs mTLS and injects verified headers
6. expect success only if the device also has the required device permission

Important limit:

- this flag covers device certificate management API routes
- it is not by itself the complete MQTT ingest security model

---

## 27) MongoDB and Redis least-privilege guide

These controls are not set from the Access Control tab.

They are platform controls.

### 27.1 MongoDB least privilege

Goal:

- each service gets its own MongoDB login
- each service can only reach the data it actually needs

Example:

- analytics service should not be able to mutate IAM data
- alerts service should not be able to delete topology collections if it never needs to

Basic `mongosh` example:

```javascript
use admin

db.createUser({
  user: 'analytics_svc',
  pwd: '<strong-password>',
  roles: [
    { role: 'readWrite', db: 'veyviz_analytics' }
  ]
})
```

Then:

1. create one user per service
2. change that service's `MONGO_URI` to use its own credential
3. stop reusing one broad shared app credential

### 27.2 Redis ACL

ACL means Access Control List.

Plain meaning:

- allow or deny exact commands
- allow or deny exact key patterns

Example:

```text
ACL SETUSER analytics_svc on >strong-password ~analytics:* +GET +SET +DEL +EXPIRE
ACL SETUSER bridge_svc on >strong-password ~live:* ~frame:* +GET +SET +PUBLISH +SUBSCRIBE
```

Plain meaning:

- `analytics_svc` can only use certain commands on keys starting with `analytics:`
- `bridge_svc` can only use certain commands on keys starting with `live:` or `frame:`

Then:

1. create one Redis user per service
2. configure each service with its own Redis username and password
3. stop using one shared default Redis user for everything

### 27.3 Current truth

Current local stack is not yet fully on per-service Mongo and per-service Redis least privilege.

That is still part of enterprise closure work.

---

## 28) Permission appendix: what each permission means in human terms

This appendix is based on the current `@RequirePermission(...)` usage in `services/api-gateway/src`.

### 28.1 Alerts

1. `alerts.alerts.read` = read alert records. Example: open Alerts page and list alert rows.
2. `alerts.alerts.write` = create or write alert records through routes designed for that action. Example: an admin or machine workflow creates an alert item.
3. `alerts.stats.read` = read alert summary counts. Example: show number of critical and warning alerts.
4. `alerts.types.configure` = configure alert type definitions. Example: add a new alert type or change existing alert type settings.

### 28.2 Analytics

1. `analytics.perimeters.read` = read analytics perimeter definitions and list them. Example: open perimeter list.
2. `analytics.perimeters.delete` = delete a perimeter. Example: remove a stale analytics boundary.
3. `analytics.history.read` = read historical analytics events. Example: open history chart for a zone or unit.
4. `analytics.kpis.read` = read KPI summary cards. Example: total visitors and occupancy cards.
5. `analytics.global_kpis.read` = read broader global KPI cards. Example: true occupancy and density summaries.
6. `analytics.tree_grid.read` = read hierarchical analytics table. Example: zone to unit tree grid.
7. `analytics.trends.read` = read trend charts. Example: hourly or daily trend line.
8. `analytics.floor_traffic.read` = read floor traffic view. Example: flow data for a floor.
9. `analytics.infrastructure.read` = read infrastructure analytics data. Example: system or camera-side operational analytics.
10. `analytics.leaderboards.read` = read ranking views. Example: top stores or busiest zones.
11. `analytics.hot_cold_zones.read` = read hot and cold zone insights. Example: busiest and quietest areas.
12. `analytics.conversion.read` = read conversion analytics. Example: passage-to-store conversion rate.
13. `analytics.directory.read` = read analytics directory tables. Example: store, passage, and perimeter directory rows.
14. `analytics.camera_resets.execute` = reset analytics state for a camera. Example: admin resets analytics counters for a camera.

### 28.3 Cameras and live operations

1. `camera.streams.read` = read live camera streams. Example: see camera tiles in Live page.
2. `camera.ptz.control` = control camera actions. Example: move PTZ camera or request HD forward.
3. `camera.registry.read` = read camera registry entries. Example: list cameras in setup screen.
4. `camera.registry.write` = create or update camera registry entries. Example: add new camera metadata.
5. `camera.registry.delete` = delete camera registry entries. Example: remove camera from registry.

### 28.4 Dashboard

1. `dashboard.snapshots.read` = read dashboard snapshot data. Example: current occupancy overview.
2. `dashboard.history.read` = read dashboard historical data. Example: history chart on dashboard.
3. `dashboard.events.read` = read live dashboard event stream. Example: SSE dashboard updates.

### 28.5 IAM

1. `iam.roles.read` = list IAM roles. Example: open roles tab.
2. `iam.roles.write` = create or update IAM roles. Example: make a role with read-only analytics permissions.
3. `iam.roles.delete` = delete IAM roles. Example: remove unused role.
4. `iam.permissions.read` = list permission catalog entries. Example: view all known permission keys.
5. `iam.permissions.write` = add or update permission catalog entries when mutation is allowed. Example: create a new governed permission key.
6. `iam.permissions.delete` = delete permission catalog entry when mutation is allowed. Example: remove unused catalog entry.
7. `iam.bindings.read` = read bindings. Example: see which role is bound to which principal.
8. `iam.bindings.grant` = create binding. Example: bind `security-officer` to `cam-01` role.
9. `iam.bindings.revoke` = delete binding. Example: remove user's old global viewer access.
10. `iam.audit.read` = read IAM audit trail. Example: see who changed a role.
11. `iam.revocations.read` = read revocation records. Example: list revoked sessions.
12. `iam.revocations.revoke` = revoke a session or token reference. Example: force sign-out for a compromised session.

### 28.6 Recordings

1. `recording.files.read` = list recording metadata. Example: open recordings page.
2. `recording.signed_urls.export` = create temporary playback URL. Example: generate signed link to play recording.
3. `recording.files.delete` = delete recording metadata and backing object when configured. Example: admin removes recording.

### 28.7 Reports

1. `report.summary.read` = read report summary data. Example: open reports dashboard.
2. `report.template_data.read` = read report template data. Example: fetch data used to build report.
3. `report.jobs.execute` = run report generation. Example: trigger report job.
4. `report.uploads.write` = upload report artifact. Example: store generated report file.
5. `report.recipients.read` = read report recipients. Example: list who receives reports.
6. `report.recipients.configure` = configure report recipients. Example: add email recipient for reports.

### 28.8 Topology and device identity

1. `topology.agents.read` = read agent records. Example: list floors or forwarding agents.
2. `topology.agents.write` = create or update agent records. Example: add a floor agent.
3. `topology.agents.delete` = delete agent record. Example: remove unused floor agent.
4. `topology.sites.read` = read site records. Example: list sites.
5. `topology.sites.write` = create or update site records. Example: add a site.
6. `topology.sites.delete` = delete site record. Example: remove site.
7. `topology.zones.read` = read zone records. Example: list zones.
8. `topology.zones.write` = create or update zone records. Example: create floor zone.
9. `topology.zones.delete` = delete zone record. Example: remove obsolete zone.
10. `topology.features.read` = read feature records. Example: list topology feature definitions.
11. `topology.features.write` = create or update feature records. Example: add topology feature metadata.
12. `topology.features.delete` = delete feature records. Example: remove feature entry.
13. `topology.polygons.read` = read polygons. Example: open polygon overlays for a camera.
14. `topology.polygons.write` = create or update polygons. Example: save region polygon for camera.
15. `topology.polygons.delete` = delete polygons. Example: remove saved region.
16. `topology.device_identity.configure` = manage device enrollment and mappings. Example: enroll `rpi-store-01`, add its allowed cameras.

### 28.9 Watchlist

1. `watchlist.people.read` = read watchlist people entries. Example: open watchlist page.
2. `watchlist.people.write` = create or update watchlist person. Example: add person of interest.
3. `watchlist.people.delete` = delete watchlist person. Example: remove old entry.

### 28.10 WebSocket tickets

1. `ws.tickets.execute` = generate websocket ticket. Example: request temporary websocket access token for live connection.

---

## 29) Scope explained in the exact way admins need to think about it

This section answers the confusion you repeatedly raised:

`If I give user access only to cam-01, should the whole product follow that everywhere?`

The correct production answer is:

Yes, the whole product should follow that camera scope everywhere the data belongs to that camera.

But there is one more rule:

Seeing a camera is not the same thing as seeing every feature.

So there are always two checks together:

1. feature permission check
2. resource scope check

Plain meaning:

1. feature permission check answers: `what kind of thing is this user allowed to open or do?`
2. resource scope check answers: `for which exact camera, site, floor, or zone is that permission valid?`

### 29.1 One connected example from start to end

Assume mall has 4 cameras:

1. `cam-01`
2. `cam-02`
3. `cam-03`
4. `cam-04`

Assume user is named `security-officer`.

Assume you want this user to be allowed only for `cam-01`.

Then the intended product behavior is:

1. Live page should show only `cam-01`.
2. Dashboard should show only counts, tiles, charts, and overlays tied to `cam-01`.
3. Alerts page should show only alerts produced for `cam-01`.
4. Analytics page should show only analytics rows, cards, charts, and drill-down data tied to `cam-01`.
5. Recordings page should show only recordings tied to `cam-01`.

If any of those pages show data from `cam-02`, `cam-03`, or `cam-04`, then the scope model is not being applied correctly for that module.

### 29.2 Why one permission alone is not enough

Suppose you give the user this permission:

1. `camera.streams.read`

That permission by itself answers only this:

`This user is allowed to read camera streams.`

It does not yet answer:

`Which camera streams?`

That second answer comes from scope.

So the full rule is not:

`security-officer has camera.streams.read`

The full rule is:

`security-officer has camera.streams.read for camera cam-01`

That is why roles and scopes must be read together.

### 29.3 What should happen in a well-behaved production product

If a user has only `cam-01` scope:

1. the UI should not list other cameras
2. the backend should not return other cameras even if user manually calls API
3. charts should be built only from allowed camera data
4. counts and totals should be filtered before the response is returned
5. drill-down panels should deny access for out-of-scope items

This is the enterprise-correct behavior.

### 29.4 What is the split between “scope” and “feature”

Example A:

User has:

1. analytics read permission
2. camera scope only for `cam-01`

Then user may open analytics, but only data tied to `cam-01` should appear.

Example B:

User has:

1. camera scope only for `cam-01`
2. no analytics permission

Then user should not see analytics feature at all, even though the camera scope exists.

So:

1. scope does not create feature access by itself
2. feature permission does not remove the need for scope filtering

Both are required.

### 29.5 What this means for analytics cards

Your concern was correct:

`not every user needs every analytics card or analytics feature`

That means analytics should be split into smaller feature permissions where useful.

Example:

1. `analytics.global_kpis.read`
2. `analytics.trends.read`
3. `analytics.leaderboards.read`
4. `analytics.hot_cold_zones.read`
5. `analytics.conversion.read`
6. `analytics.directory.read`
7. `analytics.history.read`

Then product behavior should be:

1. if user lacks `analytics.conversion.read`, conversion section should not render
2. if user lacks `analytics.history.read`, drill-down history panel should deny
3. if user has `analytics.trends.read` but only `cam-01` scope, trends should use only `cam-01` data

That is exactly the split:

1. permission chooses feature
2. scope chooses resource

### 29.6 What was wrong before and what was corrected

Before this closure work, parts of the product were mixed:

1. Live and Dashboard were closer to correct scoped behavior
2. Alerts, Analytics, and Recordings were not all enforcing scope the same way
3. some pages could still show broader data than intended

The backend closure work already moved Alerts, Analytics, and Recordings closer to the same scope model as Live and Dashboard.

The UI closure work also started hiding analytics sections when the backend denies them instead of showing generic failure noise.

### 29.7 Important rule about broad role plus narrow role

This is the exact reason your earlier tests were confusing.

Suppose same user has:

1. one broad global role that allows camera read for all cameras
2. one narrow camera-scoped role for `cam-01`

Result:

user still sees all cameras

Why:

because current IAM binding model is additive

Plain meaning:

1. a narrow allow does not cancel a broad allow
2. if broad global access already exists, adding a narrow scoped access does not reduce it

So if you want `only cam-01`, you must remove the broader global grant first.

### 29.8 Admin mental model you should follow

If your goal is:

`this user should only work with cam-01`

Then admin should think in this order:

1. what feature should the user get
2. what exact resource should that feature apply to
3. are there any old broader grants already attached to this user

Example:

1. user needs Live + Dashboard + Alerts + Analytics
2. user should only see `cam-01`
3. admin must ensure no older global viewer role is still attached

Then the correct result is:

1. user can open those modules
2. only `cam-01` data appears
3. out-of-scope cameras and related data stay hidden or denied

### 29.9 One final sentence to remember

In a production Veyviz-style product:

permission decides `what kind of access`

scope decides `to which exact thing that access applies`

If both are not enforced together in backend and reflected in UI, the product is not enterprise-complete.

---

## 30) Which API paths are user-protected, which are internal-only, and which still use special trust rules?

This matters because not every route in the product is meant for the same kind of caller.

### 30.1 Human user protected routes

These are the routes normal logged-in people use through the product UI.  
They are protected by:

1. login token validation
2. role check (`admin` or `viewer` style realm role gate)
3. permission check (`alerts.alerts.read`, `camera.streams.read`, and so on)
4. scope filtering where the module supports it

Current major user-protected route groups are:

1. Dashboard
2. Alerts
3. Analytics
4. Live
5. Recordings
6. Sites
7. Floors / Agents
8. Zones
9. Cameras / Camera Registry
10. Polygons
11. Features
12. Reports
13. Watchlist
14. IAM
15. Device management

Plain meaning:

If a person clicks a normal screen in the product, this is the route family they usually hit.

### 30.2 Internal-only service routes

These are not meant for a normal browser user.

They are meant for backend service-to-service traffic and currently use the internal service guard, not the normal user permission guard.

Current internal-only groups include:

1. internal audit ingest
2. media ingest routes
3. live state ingest
4. heartbeats ingest

Plain meaning:

These are the pipes used when one backend part of Veyviz talks to another backend part of Veyviz.

### 30.3 Device-auth special routes

Some device certificate routes have special behavior because they can be protected either by:

1. strict device mTLS identity, or
2. admin fallback when strict device mode is intentionally turned off

That behavior is controlled by `DEVICE_MTLS_ENFORCE`.

### 30.4 Public or bootstrap-ish routes

These are not business-data routes in the normal sense.

Examples:

1. login/session bootstrap paths
2. Keycloak login and token paths
3. selected health or static paths

These are not "unprotected data APIs".  
They are simply not the same kind of protected business operation as "read alerts" or "delete camera".

### 30.5 Which parts are strongest today, and which parts still have special handling?

Strongest current human-scope behavior:

1. Live
2. Dashboard
3. Alerts
4. Analytics
5. Recordings
6. topology helper reads now filtered by allowed camera-derived scope

Special trust model still present:

1. internal ingest paths that use shared internal token
2. device certificate operation paths when `DEVICE_MTLS_ENFORCE=false`
3. machine `client` and `device` principal handling is improved, but route-by-route consistency still depends on whether that route is actually intended to support non-human callers

---

## 31) Admin operating guide: how an admin should actually work with this product

This section is written as an operator guide, not as a developer note.

### 31.1 What is a normal admin in this product?

A normal admin is the day-to-day operator who manages:

1. users and their bindings
2. roles
3. permission assignments
4. site topology
5. device enrollment and mapping
6. operational settings that are expected in regular business use

Plain meaning:

A normal admin runs the product.

### 31.2 What is a super admin in this manual?

In this manual, "super admin" means an intentionally stronger operational identity used only for high-risk platform actions.

Important truth:

This is a recommended operating model.  
It is not a special built-in hard-coded magic role in the code today.

So if you want a super admin model, you create it as a deliberate IAM design:

1. create a stronger role set
2. bind it only to a very small number of trusted people
3. use it only for platform recovery and high-risk changes

### 31.3 What should normal admin do, and what should super admin do?

Normal admin should do:

1. user onboarding
2. scoped role assignment
3. camera/site/zone/floor management
4. report recipient configuration
5. device enrollment and mapping
6. regular IAM maintenance

Super admin should do:

1. first-time bootstrap correction
2. emergency IAM recovery
3. repair after accidental lockout
4. high-risk revocation cleanup
5. recovery from broken global grants
6. platform-wide policy correction

### 31.4 Why should these be separate?

Because daily operations and emergency recovery are not the same risk.

Example:

1. A normal admin should be able to give a user access to one camera.
2. A super admin should be the only person who can recover the system if all IAM grants become broken.

That separation reduces damage from mistakes.

### 31.5 How should an admin think before making any access change?

Always think in this order:

1. who is the caller
2. what feature should they be allowed to use
3. to which exact thing should that access apply
4. do they already have any broader older grants that would override the narrow intent

If an admin skips step 4, most access mistakes happen there.

---

## 32) The permission catalog in plain English: what each permission family does

This section groups the current real permission keys used by the API gateway.

### 32.1 Dashboard permissions

1. `dashboard.snapshots.read`
   - meaning: user can read the snapshot-style dashboard view
   - example: open the main dashboard card view
2. `dashboard.history.read`
   - meaning: user can read dashboard history/trend data
   - example: open historical dashboard trend panels
3. `dashboard.events.read`
   - meaning: user can read dashboard event stream data
   - example: open event feed cards on dashboard

### 32.2 Alerts permissions

1. `alerts.alerts.read`
   - meaning: read alert records
   - example: open Alerts page and list alert items
2. `alerts.alerts.write`
   - meaning: create or update alert records on the human-facing alerts route
   - example: an authorized machine or admin workflow inserts an alert through that route design
3. `alerts.stats.read`
   - meaning: read alert summary counts
   - example: open alert counters by severity
4. `alerts.types.configure`
   - meaning: configure alert taxonomy/types
   - example: add a new alert type in settings

### 32.3 Analytics permissions

1. `analytics.perimeters.read`
   - meaning: read perimeter analytics definitions and perimeter-linked analytics
   - example: open perimeter-based analytics data
2. `analytics.history.read`
   - meaning: read analytics history and drill-down history
   - example: open drill-down timeline for one analytic item
3. `analytics.kpis.read`
   - meaning: read KPI cards
   - example: show count cards in Analytics page
4. `analytics.global_kpis.read`
   - meaning: read cross-view KPI summaries
   - example: show broader KPI summary widgets
5. `analytics.tree_grid.read`
   - meaning: read hierarchical analytics tables
   - example: open grouped analytics tree/table view
6. `analytics.trends.read`
   - meaning: read analytics trends
   - example: open trend charts
7. `analytics.floor_traffic.read`
   - meaning: read floor traffic data
   - example: show traffic movement for one floor
8. `analytics.infrastructure.read`
   - meaning: read infrastructure-linked analytics data
   - example: open analytics tied to deployed infrastructure objects
9. `analytics.leaderboards.read`
   - meaning: read leaderboard-style ranking panels
   - example: open top-performing area ranking
10. `analytics.hot_cold_zones.read`
   - meaning: read hot/cold zone analytics
   - example: show the heat-style zone card section
11. `analytics.conversion.read`
   - meaning: read conversion-style analytics
   - example: show passage-to-entry conversion widgets
12. `analytics.directory.read`
   - meaning: read analytics directory/listing views
   - example: list analytic objects in directory section
13. `analytics.perimeters.delete`
   - meaning: delete perimeter analytics objects
   - example: remove a saved perimeter definition
14. `analytics.camera_resets.execute`
   - meaning: perform analytics reset-style operation against a camera context
   - example: reset camera-linked analytics state

### 32.4 Camera and live permissions

1. `camera.streams.read`
   - meaning: read live camera streams
   - example: open Live page and watch camera feed
2. `camera.ptz.control`
   - meaning: control PTZ functions
   - example: pan or tilt supported camera
3. `camera.registry.read`
   - meaning: read registered camera records
   - example: open camera registry list in topology
4. `camera.registry.write`
   - meaning: create or update camera registry records
   - example: add or edit camera registration
5. `camera.registry.delete`
   - meaning: delete camera registry records
   - example: remove camera from topology

### 32.5 Recording permissions

1. `recording.files.read`
   - meaning: read recording metadata and list recordings
   - example: open Recordings page
2. `recording.signed_urls.export`
   - meaning: generate temporary playback/export URL
   - example: click to open a temporary recording URL
3. `recording.files.delete`
   - meaning: delete recording metadata and backing media when supported
   - example: remove stored recording

### 32.6 Reports permissions

1. `report.jobs.execute`
   - meaning: run report generation
   - example: click send/generate report
2. `report.summary.read`
   - meaning: read report summary information
   - example: open report summary panels
3. `report.uploads.write`
   - meaning: upload report artifact
   - example: save generated report file
4. `report.template_data.read`
   - meaning: read report template source data
   - example: fetch data used to fill template
5. `report.recipients.read`
   - meaning: read report recipient configuration
   - example: list who gets scheduled reports
6. `report.recipients.configure`
   - meaning: change report recipients
   - example: add or remove report email/WhatsApp recipients

### 32.7 Topology and device permissions

1. `topology.sites.read` / `write` / `delete`
   - meaning: manage site records
   - example: add site `demo-mall`
2. `topology.agents.read` / `write` / `delete`
   - meaning: manage floors or forwarding-agent records
   - example: add floor `floor-1`
3. `topology.zones.read` / `write` / `delete`
   - meaning: manage zone records
   - example: add escalator zone under floor 2
4. `topology.features.read` / `write` / `delete`
   - meaning: manage topology feature records
   - example: add a topology feature definition
5. `topology.polygons.read` / `write` / `delete`
   - meaning: manage saved polygon overlays
   - example: draw a region polygon on a camera
6. `topology.device_identity.configure`
   - meaning: enroll devices, rotate device certs, and manage device mappings
   - example: enroll `rpi-store-01`, then map it to `cam-01`

### 32.8 IAM permissions

1. `iam.roles.read` / `write` / `delete`
   - meaning: manage roles
   - example: create role `ops.cam01.viewer`
2. `iam.permissions.read` / `write` / `delete`
   - meaning: manage permission catalog entries
   - example: add a new canonical permission only if governance allows it
3. `iam.bindings.read`
   - meaning: inspect which role is attached to which principal
   - example: review current user-role attachments
4. `iam.bindings.grant`
   - meaning: create binding between principal and role
   - example: attach `ops.cam01.viewer` to `security-officer`
5. `iam.bindings.revoke`
   - meaning: remove a binding
   - example: remove old global viewer binding
6. `iam.revocations.read`
   - meaning: inspect revocation records
   - example: list revoked sessions
7. `iam.revocations.revoke`
   - meaning: revoke a token/session reference
   - example: force a sign-out after compromise
8. `iam.audit.read`
   - meaning: read IAM change history
   - example: see who changed bindings yesterday

### 32.9 Watchlist and websocket permissions

1. `watchlist.people.read` / `write` / `delete`
   - meaning: manage watchlist people
   - example: add or remove person of interest
2. `ws.tickets.execute`
   - meaning: generate websocket access ticket
   - example: open a live websocket session ticket

---

## 33) The scope catalog in plain English: what each scope means

The currently supported binding scopes in code are:

1. `global`
2. `site`
3. `zone`
4. `camera`

### 33.1 `global`

Meaning:

The role applies everywhere in the tenant.

Example:

If `security-officer` gets `camera.streams.read` at `global`, that user can read every camera stream in that tenant.

### 33.2 `site`

Meaning:

The role applies only inside one site.

Example:

If user gets Alerts read at `site:demo-mall`, the user should see only alerts tied to that site.

### 33.3 `zone`

Meaning:

The role applies only inside one zone.

Example:

If user gets analytics read at `zone:billing`, only analytics tied to that zone should appear.

### 33.4 `camera`

Meaning:

The role applies only to one camera.

Example:

If user gets `camera.streams.read` at `camera:cam-01`, Live should show `cam-01` only.

### 33.5 How permissions and scopes work together

Use the same question pair every time:

1. permission question: `what kind of thing can this identity do?`
2. scope question: `for which exact resource is that allowed?`

Example:

`analytics.trends.read` + `camera:cam-01`

means:

1. user may open trends feature
2. only trend data tied to `cam-01` should be shown

### 33.6 The most important admin mistake to avoid

Do not leave an old broad binding in place.

Example:

1. old binding: global viewer role with read access
2. new binding: camera-scoped role for `cam-01`

Result:

The user still sees everything because the model is additive.

---

## 34) How admin should create common access combinations

### 34.1 Viewer for one camera only

Goal:

User should see only `cam-01` in Live, Dashboard, Alerts, Analytics, and Recordings.

Admin action:

1. create a role with only needed read permissions
2. bind that role to the user at `scope=camera`, `scopeId=cam-01`
3. remove any older broader global viewer binding

Minimum common permission set for that pattern:

1. `camera.streams.read`
2. `dashboard.snapshots.read`
3. `dashboard.history.read` if dashboard trends are needed
4. `alerts.alerts.read`
5. the specific analytics read permissions actually needed
6. `recording.files.read` if recordings are needed

### 34.2 Analyst for one site

Goal:

User can read analytics and alerts for one site, not the whole tenant.

Admin action:

1. create role with alerts and analytics read permissions
2. bind role at `scope=site`, `scopeId=<site-id>`
3. do not give global read grants for the same features

### 34.3 Live operator for one camera with PTZ

Goal:

User can watch one PTZ camera and control it.

Admin action:

1. create role with:
   - `camera.streams.read`
   - `camera.ptz.control`
2. bind role at `scope=camera`, `scopeId=<camera-id>`

### 34.4 Normal admin for daily operations

Goal:

Admin can manage product data and normal users, but this identity is used daily, so do not overload it with emergency-only power.

Common daily admin permission families:

1. topology read/write/delete as needed
2. camera registry read/write/delete
3. report recipient read/configure
4. alerts type configuration if that is part of daily operations
5. IAM role/binding read/write if this admin is responsible for user access
6. device identity configuration if this admin manages devices

### 34.5 Super admin / break-glass operator

Goal:

Emergency recovery identity, not daily-use identity.

Recommended content:

1. full IAM recovery permissions
2. revocation permissions
3. audit read
4. device identity configuration
5. only the minimum other platform-recovery rights actually required

Operational rule:

Keep this identity separate from day-to-day admin use.

---

## 35) Where does a machine client secret come from, and how does machine login work?

### 35.1 Where does the secret come from?

A machine client secret comes from the Keycloak client configuration for that client.

In this repo, the local realm import already defines clients such as:

1. `hub-web`
2. `hub-e2e`
3. `ai-service`
4. `hub-bridge`

Examples from the repo:

1. `keycloak/realm-demo.json` contains client definitions
2. some secrets are injected by environment placeholders such as `KEYCLOAK_CLIENT_SECRET_WEB`
3. the MQTT bridge service reads `BRIDGE_CLIENT_SECRET` to get its token

Plain meaning:

The secret is not invented at request time.  
It is a stored secret belonging to that machine client registration.

### 35.2 How machine login works

Example with `ai-service`:

1. admin or platform operator creates or confirms `ai-service` in Keycloak
2. operator stores the secret securely in deployment config
3. `ai-service` sends a token request to Keycloak token endpoint
4. Keycloak returns a short-lived access token
5. `ai-service` sends that token as `Authorization: Bearer <token>`
6. API gateway validates the token
7. Veyviz applies the route's required permission checks

### 35.3 Does every API support machine client behavior equally today?

No.

Current truth:

1. the data model supports `client`
2. the runtime now preserves principal type where applicable
3. but only routes that are actually designed for machine access should be treated that way
4. internal-token-only routes are still a separate trust model

---

### 35.4 How to grant one camera, one site, or all cameras to an AI service

Use one machine client and one read role.

Example:

1. machine client id: `ai-live-reader`
2. role id: `machine.live.reader`
3. role permission: `camera.streams.read`

Then choose the binding scope based on how much access the AI service should get.

One exact camera:

1. `principalType=client`
2. `principalId=ai-live-reader`
3. `roleId=machine.live.reader`
4. `scope=camera`
5. `scopeId=veyviz_mall_floor3-cam-01`

Important:

For machine clients, use the globally unique camera resource id such as `veyviz_mall_floor3-cam-01`, not the alias `cam-01`.

All cameras in one site:

1. `principalType=client`
2. `principalId=ai-live-reader`
3. `roleId=machine.live.reader`
4. `scope=site`
5. `scopeId=veyviz-mall`

All cameras in the whole tenant:

1. `principalType=client`
2. `principalId=ai-live-reader`
3. `roleId=machine.live.reader`
4. `scope=global`

Plain meaning:

1. `scope=camera` = one camera only
2. `scope=site` = every camera in that site
3. `scope=global` = every camera in that tenant

`agentId` is still required later when the AI service asks for a stream.
It tells Hub which published stream path to return.
It is not the permission scope itself.

---

## 36) Device identity end to end, in plain language

This is the full device story using `rpi-store-01`.

### 36.1 What is the broker?

The broker is the MQTT server.  
In this stack, that is the `mqtt` container running VerneMQ.

### 36.2 Who creates the local device certificate authority materials?

In local Docker runtime, the job is:

1. `mqtt-pki-init`

It creates the local MQTT/device certificate materials used by the broker and local services.

This is not Caddy.  
This is not Let’s Encrypt client certificate issuance.

### 36.3 What is the certificate story?

1. Device creates a private key and a public key.
2. Device creates a CSR.
3. Server-side device certificate flow signs the public key and issues a certificate.
4. Device keeps:
   - private key
   - issued certificate
   - CA certificate it should trust

Private key meaning:

It is the secret that proves the device really owns the issued certificate.

Public key meaning:

It is the shareable half that gets certified.

### 36.4 How does the system know this is really `rpi-store-01`?

In strict connection-identity model:

1. device opens MQTT TLS connection
2. broker asks for device certificate
3. device proves possession of private key during TLS handshake
4. broker verifies certificate chain and trust
5. broker now trusts the connection as the device identity tied to that certificate

Plain meaning:

The device is not trusted because it merely typed `deviceId=rpi-store-01` in a JSON payload.  
It is trusted because it completed the cryptographic handshake using the private key that matches the issued certificate.

### 36.5 What is payload `deviceId` then?

Payload `deviceId` is still useful, but it is not the strongest proof by itself.

It is used as metadata for:

1. traceability
2. debugging
3. consistency checks

It should be cross-checked against:

1. trusted connection identity
2. stored allowed device-camera or device-agent mapping

### 36.6 What is anti-spoofing in this product?

Strong anti-spoofing means all three are true:

1. the device is registered
2. the runtime connection identity is strongly authenticated
3. the device is allowed to speak for the claimed camera/agent mapping

Example:

1. `rpi-store-01` is enrolled
2. `rpi-store-01` is mapped to `cam-01`
3. attacker sends payload text pretending to be `rpi-store-01`

If runtime trusts only payload text, spoofing is still possible.

If runtime trusts broker-authenticated device identity plus mapping, spoofing is blocked.

### 36.7 Is anti-spoofing fully implemented today?

Implemented today:

1. device enrollment and mapping model
2. device certificate operation flow
3. MQTT mTLS-capable local stack
4. mapping audit/enforce support

Still not the final perfect state on every path:

1. some device trust still depends on route-specific behavior and deployment configuration
2. internal ingest hardening is stronger than before, but enterprise closure still depends on keeping strict runtime settings on

In plain language:

The foundation is real.  
The final strength depends on running the strict path, not the relaxed one.

### 36.8 Where do admins add device mappings?

Use:

1. `/devices` page
2. Ownership Mapping section

Admin action:

1. select device
2. add allowed agents
3. add allowed cameras
4. save

That mapping decides which camera or floor a device is allowed to report for.

---

## 37) `DEVICE_MTLS_ENFORCE=false` versus `true`, in exact operational terms

This flag affects device certificate operation endpoints in the API gateway.

### 37.1 When `DEVICE_MTLS_ENFORCE=false`

Meaning:

Strict device-certificate identity is not required on those device certificate operation routes.

Actual behavior:

1. admin can use the device certificate operations through admin fallback
2. route does not require verified device certificate headers
3. this is easier for local bring-up, weaker for strict production

### 37.2 When `DEVICE_MTLS_ENFORCE=true`

Meaning:

Those device certificate operation routes require verified mTLS headers.

Actual behavior:

1. request must carry verified client-certificate status
2. request must include device fingerprint and device id headers
3. gateway checks device permission on device principal path
4. missing verified certificate data is rejected

### 37.3 How to set it

Local env files already expose it:

1. `.env.local.vm`
2. `.env.vm.example`

Set:

1. `DEVICE_MTLS_ENFORCE=true` for strict path
2. `DEVICE_MTLS_ENFORCE=false` for relaxed admin fallback path

Then rebuild/restart the affected gateway container.

### 37.4 How to test it

Test relaxed path:

1. set `DEVICE_MTLS_ENFORCE=false`
2. login as admin
3. call device CSR/rotate route
4. expect admin fallback path to work if admin is allowed

Test strict path:

1. set `DEVICE_MTLS_ENFORCE=true`
2. send request through a proxy or ingress that forwards verified client-cert headers
3. ensure:
   - `x-client-cert-verified=SUCCESS`
   - `x-client-cert-fingerprint=<fingerprint>`
   - `x-device-id=<device-id>`
   - `x-client-cert-tenant=<tenant>`
4. expect request without those headers to fail

---

## 38) Mongo and Redis least-privilege hardening guide

This section is about infrastructure security, not normal IAM UI bindings.

### 38.1 Current truth in this repo

Current local stack is still broad here:

1. many services use shared `MONGO_URI`
2. many services use shared `REDIS_URL`
3. Redis is separated by logical database number in places, but not yet by true per-service ACL user everywhere

So full datastore least-privilege is not finished in the current local profile.

### 38.2 What "least privilege" means here

Mongo goal:

Each service gets only the collections and actions it truly needs.

Redis goal:

Each service gets only the commands and key prefixes it truly needs.

### 38.3 Mongo hardening example

Example target:

`topology-service` should manage topology collections, but should not get broad unrelated write access.

Illustrative Mongo shell approach:

```javascript
use admin

db.createRole({
  role: "topology_role",
  privileges: [
    {
      resource: { db: "veyviz", collection: "cameras" },
      actions: ["find", "insert", "update", "remove"]
    },
    {
      resource: { db: "veyviz", collection: "agents" },
      actions: ["find", "insert", "update", "remove"]
    },
    {
      resource: { db: "veyviz", collection: "sites" },
      actions: ["find", "insert", "update", "remove"]
    },
    {
      resource: { db: "veyviz", collection: "zones" },
      actions: ["find", "insert", "update", "remove"]
    }
  ],
  roles: []
})

db.createUser({
  user: "topology_svc",
  pwd: "replace-with-strong-secret",
  roles: [{ role: "topology_role", db: "admin" }]
})
```

Then set only `topology-service` to use a URI like:

```text
mongodb://topology_svc:replace-with-strong-secret@mongo:27017/veyviz?authSource=admin
```

Do the same pattern for:

1. alerts
2. analytics
3. recordings
4. reports
5. watchlist
6. topology

with different users and only the privileges each service needs.

### 38.4 Redis hardening example

Example target:

`topology-service` should only use topology-related keys.

Illustrative Redis ACL approach:

```text
ACL SETUSER topology_svc on >replace-with-strong-secret ~topology:* +get +set +del +hget +hset +publish +subscribe
ACL SETUSER alerts_svc   on >replace-with-strong-secret ~alerts:* ~watchlist:* +get +set +del +hget +hset +publish +subscribe
ACL SETUSER analytics_svc on >replace-with-strong-secret ~analytics:* +get +set +del +hget +hset +publish +subscribe
```

Then give each service its own URL, for example:

```text
redis://topology_svc:replace-with-strong-secret@redis:6379/0
```

### 38.5 How to move this repo toward that model

1. create one Mongo user per service
2. create one Redis ACL user per service
3. add service-specific env values in compose or deployment manifests
4. stop reusing one shared broad `MONGO_URI` and `REDIS_URL`
5. redeploy each service with its own datastore identity

### 38.6 Is this configured from the Access Control tab?

No.

That tab controls application permissions.  
Mongo and Redis privilege is deployment/platform configuration.

---

## 39) Final mental model for admin and super admin

Read this sentence slowly because it is the core of the whole product:

1. identity answers `who is calling`
2. permission answers `what kind of action is allowed`
3. scope answers `to which exact resource that action applies`
4. backend enforcement is the real lock
5. UI should mirror the backend decision so users see only what they are actually allowed to use

For a normal admin:

1. think feature first
2. then think resource scope
3. then check for older broader grants

For a super admin:

1. use stronger rights only for platform recovery
2. do not use those rights for normal daily work
3. fix broken grants, then step back out of emergency mode

That is the correct way to operate Veyviz as a production system.
