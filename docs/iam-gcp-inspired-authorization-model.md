# Veyviz IAM and Access Control: Human Guide to the Current Implementation

As-of snapshot: March 11, 2026
Scope of this document: what the product does today in code and runtime, not future intent.

## 1) Why this guide exists

You asked the right question: "Does IAM in this product actually make sense for real users and real operators?"

This guide answers that in plain language.

It explains:

1. What IAM is controlling today.
2. What is fully working today.
3. What is only partially working.
4. What is missing.
5. Why you can still see confusing behavior like "user has camera scope but still sees all cameras".
6. How to operate safely with current behavior.

This is not a "big architecture dream" document.
This is a "what works now on your running stack" document.

---

## 2) One continuous example we will use everywhere

To avoid confusion, we use one real-world story from start to finish.

Company: Veyviz Mall

People:

1. `admin` (full admin user)
2. `security-officer` (should ideally view only one camera)

Machine identities:

1. AI service A: `ai-service`
2. MQTT bridge service: `hub-bridge`
3. Edge device at site: `rpi-store-01`

Cameras:

1. `cam-01` (entrance)
2. `cam-10` (billing)
3. `cam-f2-01` (floor2 escalator)

When you read later sections, we will keep using these same names.

---

## 3) Plain dictionary before we start

### 3.1 Authentication

Meaning: proving "who you are".

Example:

1. `security-officer` enters username and password in login.
2. Keycloak checks credentials.
3. If correct, Keycloak gives token.

Authentication answer: "This is security-officer."

### 3.2 Authorization

Meaning: deciding "what this identity can do".

Example:

1. `security-officer` tries to open Live cameras.
2. Backend checks role + permission + scope.
3. Backend allows or denies.

Authorization answer: "This person can read streams for these cameras only."

### 3.3 Role

Meaning: named bundle of permissions.

Example:

1. Role `demo.bootstrap.viewer` includes many read permissions.
2. Role `demo.admin.full` includes broad read/write/admin permissions.

### 3.4 Permission

Meaning: one action on one resource.

Format used: `service.resource.action`

Example:

1. `camera.streams.read`
2. `alerts.alerts.write`
3. `iam.bindings.grant`

### 3.5 Binding

Meaning: attach role to one principal (user/client/device) in one scope.

Example:

1. Bind `demo.bootstrap.viewer` to `security-officer` at `global` scope.
2. Bind `demo.admin.full` to `security-officer` at `camera:cam-01` scope.

### 3.6 Scope

Meaning: where a role applies.

Current product scopes:

1. `global`
2. `site`
3. `zone`
4. `camera`

Example:

1. `camera:cam-01` means this binding should apply only for cam-01.
2. `global` means applies everywhere in tenant.

### 3.7 Tenant

Meaning: customer partition.

In local demo, tenant is `demo`.

---

## 4) Big picture: current access control model

Today Veyviz has four control layers.

### Layer A: Login (Keycloak)

1. User logs in through Keycloak.
2. Token contains identity claims like `sub`, role claims, session id.

### Layer B: Web proxy path rule (Caddy + BFF)

1. Browser is expected to call `/web-api/*`.
2. Direct browser call to `/api/*` is blocked by edge routing in your strict mode setup.
3. BFF forwards to backend with bearer token.

### Layer C: Backend route checks

For protected APIs backend checks:

1. role (for example `admin` needed on IAM routes)
2. permission (for example `iam.roles.read`)

### Layer D: Data scope filtering (only in some modules)

Some modules do additional filtering by allowed camera list.

Strongest today:

1. Live cameras
2. Dashboard snapshot/history/events

Weaker or inconsistent today:

1. Alerts
2. Analytics
3. Recordings

They do tenant filtering and route permission checks, but not always uniform camera-scope filtering in the same way as Live/Dashboard.

---

## 5) Actual login and identity flow today

### Human login flow

Step-by-step:

1. Browser opens login page.
2. Credentials are validated by Keycloak.
3. Browser app stores session (NextAuth JWT session strategy).
4. Browser calls `/web-api/...`.
5. BFF reads session, injects bearer token server-side, forwards to gateway `/api/...`.

### What identity fields are present and used

Important practical fields today:

1. `sub` (stable user id, this is the most important principal id)
2. `realm_access.roles` (for role checks like admin/viewer)
3. `sid` and `jti` (for revocation)
4. `iss` and `aud` (issuer and audience checks)

Tenant behavior today:

1. `tenant_id` claim may not be present.
2. Backend derives tenant from token issuer realm path (for example realm `demo`).

### Where identity lives during request

1. OIDC guard verifies token.
2. Guard builds `req.user` in API gateway.
3. Roles guard and permissions guard use `req.user`.

---

## 6) What identities are supported today

Current model supports these principal types in IAM schema:

1. user
2. client
3. device

Reality check for runtime enforcement:

1. User path is the most complete and most used.
2. Client and device are modeled and partially wired, but not uniformly first-class in all API permission checks.

This is why human access control feels more mature than machine access control.

---

## 7) What resources and permissions exist today

In your local runtime, permission catalog currently contains 70 permissions.

Services present in catalog now:

1. alerts
2. analytics
3. camera
4. dashboard
5. iam
6. recording
7. report
8. topology
9. watchlist
10. ws

Action words present now:

1. read
2. write
3. delete
4. execute
5. configure
6. control
7. export
8. grant
9. revoke

Important clarification:

1. Catalog is now canonical and validated.
2. Free-form random keys are not accepted when legacy/custom toggle is off.
3. So inputs like `redis.write` are rejected in current strict config.

---

## 8) Why your current security-officer behavior happened

You reported:

1. security-officer had scoped role on `camera:cam-01`
2. but user still saw all cameras

Current bindings in runtime explain this clearly:

1. security-officer has global viewer binding (`demo.bootstrap.viewer`) at `global`
2. same user also has extra binding (`demo.admin.full`) at `camera:cam-01`

Permission resolution is additive, not subtractive.

Meaning in plain language:

1. If user has one global binding that grants `camera.streams.read`, user can see all cameras.
2. A second narrow camera binding does not "cancel" the global one.

So this is not random bug. This is expected with current additive IAM semantics.

---

## 9) How to actually give one user access to only cam-01 (today)

Using our running example:

Goal: security-officer should see only `cam-01`.

Do this:

1. Remove any global role from that user that includes `camera.streams.read`.
2. Create a narrow role containing only required read permissions.
3. Bind that role with scope `camera` and scopeId `cam-01`.
4. Do not attach any other global role that grants stream read.

Verification:

1. Login as security-officer.
2. Call Live list endpoint through UI (`/web-api/live/cameras`).
3. Result should contain only `cam-01`.

If user still sees more cameras, check bindings list and remove hidden global grants.

---

## 10) Human users vs machine services: current truth

### Human users

Strength today:

1. Strong login path.
2. Backend role+permission checks are real.
3. Scoped filtering works in key user-facing modules (especially Live/Dashboard).

### Machine services

Current reality is mixed:

1. Some service clients exist in Keycloak (`ai-service`, `hub-bridge`).
2. Internal service communication still relies heavily on shared `INTERNAL_SERVICE_TOKEN` trust model.
3. Internal ingest routes like `/api/media/alerts` use internal token guard, not user IAM guard.

Meaning:

1. Human IAM is more mature.
2. Workload least-privilege identity is partially done, not fully clean enterprise style.

---

## 11) Why `/api/alerts` and `/api/media/alerts` both exist

This was one of your most important questions.

Plain answer:

1. They serve different callers.

### `/api/alerts`

Who should call:

1. Authenticated user workflows (admin/viewer UI paths)

Checks:

1. User auth
2. role/permission checks

### `/api/media/alerts`

Who should call:

1. Internal pipeline service path for ingest

Checks:

1. `x-internal-token` shared secret guard

So yes, two routes exist for two trust paths.

Your skepticism is valid: in strict enterprise design, this should evolve toward stronger workload identity than one shared internal token.

---

## 12) Device identity and certificates: what is implemented now

Current build has real device features:

1. device enroll
2. mapping management (device -> allowed agent/camera)
3. CSR submit
4. cert rotate
5. certificate fetch
6. mapping violation audit

Ingest enforcement also exists:

1. `DEVICE_MAPPING_MODE` supports `audit` and `enforce`
2. `DEVICE_ID_REQUIRED` controls strictness
3. reason codes include missing/unknown/not-allowed mismatches

Important caveat:

1. API-level mTLS guard for CSR/rotate endpoints exists.
2. In your local runtime now, `DEVICE_MTLS_ENFORCE=false`, so admin fallback is used there.

Meaning:

1. foundation exists
2. strict mTLS path is present but not fully enforced in this specific local env setting

---

## 13) Audit and revocation: what is real today

### Audit

IAM policy audit entries are recorded and retrievable.

You can see:

1. who (actor id)
2. what action
3. allow/deny decision
4. route context

### Revocation

Session/token revocation exists via `sid` or `jti`.

When revoked:

1. next API request with that session/token is denied by auth guard.

This part is meaningful and useful today.

---

## 14) Current role and binding reality in local demo

This section changes if bootstrap or admins modify IAM.

Current observed snapshot in this stack:

1. Roles count: 3
2. Permissions count: 70
3. Bindings count: 4

Roles observed:

1. `demo.admin.full`
2. `demo.bootstrap.admin`
3. `demo.bootstrap.viewer`

This is bootstrap-oriented demo data, not a finalized enterprise role matrix.

---

## 15) What is fully implemented vs partial vs missing

## Fully implemented (today)

1. Keycloak login + JWT verification.
2. Backend role/permission guard chain.
3. IAM CRUD APIs for roles/permissions/bindings/revocation/audit.
4. Canonical permission format validation.
5. Live and dashboard scoped camera filtering path.
6. Device mapping model and ingest mapping evaluation.
7. Session revocation checks.

## Partially implemented (today)

1. Client/device principal usage end-to-end across all route checks.
2. Uniform scope filtering across all modules.
3. Constraint engine beyond scope/time/network at generic request level.
4. Workload identity hardening beyond shared internal token.
5. Device mTLS strict mode in local runtime (feature exists, runtime toggle currently off for CSR API).

## Missing or weak (today)

1. Full API key lifecycle in product IAM UI/backend flow.
2. Datastore least-privilege hardening in local stack (Mongo/Redis service-specific fine-grained auth).
3. Clean split between human IAM catalog and machine ingest policy catalog.
4. Guardrails that prevent admins from accidental broad over-grant by default.

---

## 16) Practical operator playbook for current build

If you need low-confusion operation today, use this exact policy style.

### For human access

1. Start with no global grants.
2. Add only needed role.
3. Use camera/site scope bindings where needed.
4. Re-test affected UI pages as that user.

### For security-officer one-camera policy

1. Remove global viewer binding from security-officer.
2. Add scoped role on `camera:cam-01` only.
3. Verify Live and Dashboard behavior with that login.

### For AI service ingest

1. Use internal ingest route path currently designed for services.
2. Keep internal token secret and rotate periodically.
3. Prefer moving to per-service identity over time.

### For device path

1. Enroll device id.
2. Configure device-agent/device-camera mappings.
3. Ensure camera containers send `deviceId` consistently.
4. Run mapping in audit first, then enforce after clean logs.

---

## 17) Enterprise readiness statement (honest)

Current honest grade:

1. Not fake.
2. Not toy.
3. Not fully enterprise-complete.

Why this is fair:

1. Core IAM and backend enforcement are real.
2. But enterprise review will still flag inconsistent scoping and workload identity design gaps.

So the correct status sentence is:

"Veyviz has a strong IAM foundation with real backend enforcement, but needs consistency and workload least-privilege hardening before it is fully enterprise-ready."

---

## 18) Short FAQ in plain language

### Q1: "If menu is hidden, can user still call API manually?"

In this setup:

1. Direct browser `/api/*` is blocked by Caddy strict mode.
2. `/web-api/*` still reaches backend, and backend guard decides.

So UI hiding alone is not the final control.

### Q2: "Can tenant admin accidentally overgrant?"

Yes, if they assign broad global roles carelessly.

### Q3: "Can one scoped role cancel global access?"

No. Current model adds permissions. It does not subtract.

### Q4: "Can I create any permission text and expect it to work?"

No. In strict config, invalid or unknown combinations are rejected.

### Q5: "Is this same as GCP IAM?"

Concept direction is similar (role + permission + scope), but product behavior today is still mixed maturity and not feature-equal to GCP IAM.

---

## 19) Final practical summary for your team

If your team asks "what should we trust right now?", answer this:

1. Trust backend role/permission checks.
2. Trust live/dashboard scoped filtering path.
3. Do not assume every module has same fine-grained scope behavior yet.
4. Treat global bindings carefully because they override practical restrictions by addition.
5. Treat internal token routes as sensitive and temporary until stronger per-service identity is fully enforced everywhere.

That is the true current implementation in human terms.

---

## 20) Plain-Language Clarifications You Explicitly Asked For

This section is written as direct answers without shorthand.

### 20.1 "Schema has user/client/device, but guard uses user. What happens now vs after fix?"

What happens now:

1. The database schema allows binding a role to `user`, `client`, or `device`.
2. Normal HTTP permission checks currently resolve bindings using principal type `user`.
3. So if you create a binding as `client` and expect all regular APIs to honor it exactly like user bindings, behavior can be inconsistent.
4. Special paths still exist for non-user identities (for example device mTLS guard paths and internal ingest paths).

What should happen after fix:

1. Permission guard should detect request identity type.
2. Human token -> evaluate as `user`.
3. Service-account token (client credentials) -> evaluate as `client`.
4. Device-authenticated path -> evaluate as `device`.
5. Same binding semantics then apply consistently across all protected APIs.

### 20.2 "Where is the env switch?"

There are two files:

1. Local running values: `.env.local.vm`
2. Template/default values: `.env.vm.example`

Switch examples:

1. `DEVICE_MAPPING_MODE`
2. `DEVICE_ID_REQUIRED`
3. `DEVICE_MTLS_ENFORCE`
4. `KEYCLOAK_BOOTSTRAP_DEMO_USERS`
5. `IAM_CATALOG_MUTATION_ENABLED`
6. `IAM_ALLOW_LEGACY_PERMISSION_KEYS`
7. `IAM_ALLOW_CUSTOM_PERMISSION_KEYS`

### 20.3 "If I bind camera-scoped role, will only cam-01 be visible?"

Only if you avoid accidental global grants.

Correct setup:

1. Remove global binding for that user.
2. Keep only camera-scoped binding for `cam-01`.
3. Keep role permissions minimal (`camera.streams.read`, and dashboard read only if needed).

If this is not done:

1. A global binding granting `camera.streams.read` still allows all cameras.
2. Scoped binding does not cancel global binding.

### 20.4 "Do we verify JWT before role/permission?"

Yes.

Request order:

1. OIDC/JWT verification guard.
2. Roles guard.
3. Permissions guard.

So role+permission checks happen only after token validation succeeds.

### 20.5 "What is unauthorized mapping when DEVICE_MAPPING_MODE=enforce?"

Simple meaning:

1. Incoming event says device is `rpi-store-01` and camera is `cam-10`.
2. System checks if `rpi-store-01` is allowed to send for `cam-10` (or its agent).
3. If not allowed, ingest is denied in enforce mode.

### 20.6 "What value does deviceId + mapping bring?"

Without mapping:

1. Any sender who can hit ingest path can claim any camera id in payload.

With mapping:

1. Sender identity must match allowed device-to-camera/device-to-agent mapping.
2. Wrong claims are rejected (or audited in audit mode).

Result:

1. Reduces spoofed state updates.
2. Gives audit trail for attempted misuse.

### 20.7 "What relaxation happens when DEVICE_MTLS_ENFORCE=false?"

Current relaxation example:

1. Device CSR endpoint is reachable by admin-authenticated fallback even when mTLS certificate headers are not present.
2. If strict mode is ON, request must include verified client-cert headers and device permission path checks.

So "relaxed" means "admin fallback allowed for local convenience", not "no security at all".

### 20.8 "Examples for incomplete uniform scope filtering"

Live/Dashboard strong path:

1. Request includes auth context.
2. Topology resolves allowed camera ids from IAM scope.
3. Response filtered by those allowed camera ids.

Alerts/Analytics/Recordings current mixed path:

1. Route permission checks exist.
2. Tenant filters exist.
3. But camera-level filtering is not uniformly applied through the same auth-context resolver path across all these modules.

### 20.9 "What is INTERNAL_SERVICE_TOKEN broad trust?"

Current design:

1. Multiple internal service calls are authorized by one shared secret header.
2. If that secret leaks, many internal routes can be called as trusted service traffic.

Enterprise hardening target:

1. Per-service identity (service account and/or mTLS identity).
2. Per-service least privilege policy.

### 20.10 "What is KEYCLOAK_BOOTSTRAP_DEMO_USERS?"

It is a project-specific startup flag in this repository.

Meaning:

1. If true, startup script creates/updates demo IAM roles and demo bindings automatically.
2. Useful for local demo speed.
3. Risky for strict behavior tests because it can re-add broad defaults (for example global viewer binding).

### 20.11 "What is IAM_CATALOG_MUTATION_ENABLED?"

Catalog = list of allowed permission definitions.

Meaning of this switch:

1. If true, permission catalog write operations are allowed (subject to governance tenant checks).
2. If false, catalog changes are blocked from runtime APIs.

Why production usually sets it false:

1. Prevent accidental permission model drift.
2. Permission schema changes should be controlled through release process.

### 20.12 "What is API key lifecycle?"

Lifecycle means all stages:

1. Create key
2. Show once
3. Use key
4. Rotate key
5. Revoke key
6. Audit key usage
7. Expire key

Current IAM UI does not provide full end-to-end API key lifecycle flow.

### 20.13 "How to choose scopes and granularity as an admin?"

Current practical rule:

1. Use `global` only when truly full tenant-wide access is intended.
2. Use `site` for site-wide operations.
3. Use `zone` for limited floor/zone operations.
4. Use `camera` for per-camera visibility/control restrictions.
5. Prefer narrow scope first, then broaden only when operations break for valid reasons.

Related operator docs in this repo:

1. `docs/local-end-to-end-product-test-runbook.md` (hands-on test and IAM examples)
2. `docs/iam-gcp-inspired-authorization-model.md` (current behavior and caveats)
3. `docs/enterprise-iam-closure-plan.md` (enterprise closure work plan)
