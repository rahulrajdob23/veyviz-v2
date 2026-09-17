# Pack 07 — One-Click AI Enablement Orchestrator

**Outcome:** a tenant administrator (or a Veyviz operator) selects cameras and an AI
capability pack, clicks Enable AI, and the platform creates the service identity, delivers
bootstrap material, configures subscriptions, and reports a truthful `READY` /
`NEEDS_ACTION` / `FAILED` — with no manual certificate, allowlist, or ACL steps.

**Depends on:** Pack 01 (aggregate + operations live in `services/tenancy`), Pack 03
(runtime projection mechanism for allowlists). Pack 08 supplies the Redis-publisher leg.
**Blocks:** Pack 09's "AI on/off" question in the signup questionnaire.

## Current state (verified in this repo, 2026-08-04)

The security primitives are strong and already tenant-scoped end to end:

- Service clients are tenant-scoped at the schema level: `device_identity_service_clients`
  PK is `(tenant_id, client_id)`
  (`services/device-identity/migrations/001_device_identity_authority.sql:47-53`);
  certificates and bootstrap tokens are likewise tenant-keyed (`:56-63`, `:68-77`).
- Purposes map to least-privilege runtime permissions via
  `SERVICE_CLIENT_CAPABILITY_PERMISSIONS`
  (`services/device-identity/src/domain/device-identity-authority.service.ts:23-33`):
  `alerts_ingest → alerts.ingest.write`, `recordings_ingest → recordings.ingest.write`,
  `lpr_recognitions_ingest`, `watchlist_sync`, `topology_sync`, `calibration_readiness`,
  `ai_rule_measurements_ingest`, `forensics_callbacks`, `self_cert_rotation`.
- Bootstrap tokens: 32 random bytes, stored as SHA-256, TTL clamped 1–60 min (default 15),
  single-consume via `used_at is null` update, and restored if certificate issuance fails
  (`device-identity-authority.service.ts:466-545`,
  `persistence/device-identity.store.ts:299-366`).
- Webhook subscriptions (watchlist/topology/forensics) enforce HTTPS, reject
  localhost/raw-IP destinations, and allow one enabled forensics processor per tenant —
  enforced in code **and** by a partial unique index
  (`integration-subscriptions.service.ts:277-357`, migration `:114-116`).
- A working tenant-admin UI exists: `apps/web/app/[locale]/settings/service-clients/**` +
  BFF routes under `apps/web/app/web-api/service-clients/**`, with an E2E test
  (`apps/web/tests/e2e/service-client-onboarding.spec.ts`).
- External ingest terminates at the api-gateway over mTLS
  (`deploy/k8s/base/external-ingest/machine-ingress-binding.yaml:24-73`).

**Two claims in the owner's cross-repo review are stale for this repo — do not "fix" them:**

1. *"Rotation revokes the active certificate before issuing the replacement."* **No.** The
   replacement is signed first, and revoke+insert commit in one DB transaction, so the
   active certificate is never observably revoked without its replacement
   (`device-identity-authority.service.ts:555-605`, `device-identity.store.ts:372-386`).
   No dual-certificate work is needed for rotation correctness. (A configurable overlap
   window — both certs valid for N minutes — is still a nice-to-have for slow-restarting
   vendors; treat as optional WI-6.)
2. *"`parseAuthority` checks only that the PEM parses."* **No longer.** It now verifies
   key-pair match with a live proof-of-possession signature, ≥2048-bit RSA, the CA basic
   constraint, and the validity window (`certificate-authority.service.ts:196-303`).
   Remaining real gaps: no keyUsage/EKU check, no chain support, RSA-only.

**The genuinely missing pieces:**

- No aggregate ties a service client + certificate + subscriptions + camera scope +
  optional Redis publisher into one customer-visible "AI integration" with one status.
- Destination allowlists are **global environment configuration** rendered from Helm
  (`runtimePlaceholders.integration-sync-allowed-webhook-base-urls`,
  `.watchlist-sync-…`, `.topology-sync-…`, `.forensics-approved-processor-base-urls`;
  `deploy/helm/veyviz-hub/values.yaml:1027-1029,1167-1170` →
  `templates/runtime-bundle.yaml:1049-1129`). Registering a vendor's callback URL is a
  **deployment**, which no onboarding flow can hide. This is the pack's hardest wiring.
- Certificate revocation propagates through the gateway's status cache with a documented
  worst case of **10 minutes** (`mtls-certificate-status.service.ts:64-69,176-179` —
  TTL 30 s, grace 600 s). Fine for outages; too slow for "Disable AI now" and for Pack 06
  suspension.
- `camera.streams.read` is tenant-wide; per-camera scope is never consulted (recorded in
  `context/CURRENT_TASK.md`, direct-video entry). Camera selection in the flow is
  therefore **advisory** until camera-scoped enforcement exists.

## Work items

### WI-1 — `AiIntegration` aggregate (in `services/tenancy`)

Fields: `id`, `tenantId`, `name`, `mode` (`managed | external | edge`), `desiredState`,
`observedState`, `capabilityPack` (list of device-identity purposes), `siteIds`,
`cameraIds`, `serviceClientId`, `certificateSerial`, `redisPublisherId?`,
`subscriptionIds`, `entitlementRevision`, `lastHeartbeatAt`, `lastCanaryAt`, `readiness`
(staged, see WI-5), `failureCode`. The aggregate stores **references**; device-identity
and redis-publisher-lifecycle remain the executing authorities.

Acceptance: creating/enabling/disabling an integration is an Operation (Pack 01 record)
with a timeline; deleting the aggregate refuses while the referenced service client still
has an unrevoked certificate.

### WI-2 — Guided Enable-AI flow

Steps the orchestrator executes (each idempotent, each an operation step):

1. **Entitlement check** — capability pack and camera count against the tenant's
   entitlement snapshot (Pack 01).
2. **Camera validation** — reuse the topology RPC device-identity already calls
   (`topology-identity-dependencies.client.ts:39-44`); reject ambiguous agent/camera
   mappings with an actionable message.
3. **Service client** — create with **only** the purposes the pack needs; reuse the
   existing creation path, do not fork it.
4. **Bootstrap package** — one-time download containing gateway URL, tenant ID, client
   ID, bootstrap token, CA bundle. Vendor generates its own key + CSR (existing flow).
   Package marked consumed on first fetch; unconsumed packages expire with the token TTL.
   Never store or return a vendor private key.
5. **Subscriptions** — create watchlist/topology/forensics subscriptions from the pack
   definition, against destinations that cleared WI-3.
6. **Optional Redis publisher** — delegate to Pack 08's lifecycle; not default-on.
7. **Canary** (WI-5) → readiness.

UI: extend the existing `settings/service-clients` area with an "AI integrations" screen
(new strings in `en` + `ar`; `check:i18n` will fail otherwise). Operator portal gets the
same view read-only via Pack 02.

### WI-3 — Approved-destination registry (replaces hidden Helm allowlist edits)

- New tenancy-owned registry: `ApprovedDestination { tenantId | global, domain, baseUrl,
  status: requested|approved|revoked, approvedBy, ticketRef }`.
- Projection: the registry is distributed to device-identity at runtime via the Pack 03
  projection mechanism; `assertAllowedWebhookTarget`
  (`integration-subscriptions.service.ts:277-316`) consults the projected set **first**
  and falls back to the existing env allowlists so nothing currently working breaks.
- Approval is a platform-operator action (Pack 05 permission
  `platform.ai.manage`); tenant admins can *request* a destination, never approve one.
- Keep the existing HTTPS/localhost/IP validations exactly as they are.

Acceptance: registering a new vendor callback URL requires zero deploys; an unapproved
URL is rejected with a stable error code; removing approval takes effect within one
projection interval.

### WI-4 — Fast revocation path

- Add a push invalidation: when device-identity revokes a certificate or service client,
  publish an invalidation the gateway consumes to evict its
  `mtls-certificate-status` cache entry immediately (new cross-service command →
  regenerate the internal command catalog, `pnpm run contracts:catalog`, and update the
  RPC adapter — this is mandatory repo process).
- Target: revocation effective at the edge in ≤ 60 s worst case, versus today's 10 min.
- Pack 06 (suspend) consumes this same path; build it once here.

### WI-5 — Staged readiness canary

Replace "pod runs, cert exists" with staged gates persisted on the aggregate:

```
IDENTITY_ISSUED → CERT_SEEN_AT_EDGE → SYNTHETIC_EVENT_ACCEPTED →
OWNER_PERSISTED → READ_MODEL_PROJECTED → CUSTOMER_VISIBLE →
WRONG_TENANT_REFUSED → WRONG_CAMERA_REFUSED → READY
```

- Reuse/extend `tools/product-proof/check-service-client-hd-ai-stream.mjs` and its
  siblings as the canary engine, but run them as a service-side job with results written
  to the operation, not as a human-run script.
- Negative proofs are mandatory: an expired/revoked cert refused, a wrong-tenant envelope
  refused, an out-of-scope camera refused (advisory until camera scoping lands — mark the
  gate `SKIPPED_TENANT_WIDE_SCOPE` rather than lying with a pass).

### WI-6 — Optional hardening (schedule after WI-1..5)

- CA validation: add keyUsage/EKU checks; decide EC support or explicitly refuse EC PEMs
  with a clear message.
- Optional rotation overlap window (both certificates valid N minutes) for vendors that
  restart slowly.
- Per-camera scope enforcement for `camera.streams.read` — significant cross-service
  work; scope it separately once the owner prioritizes it.

## Per-camera model — CORRECTED 2026-08-04 (owner direction; supersedes the
## "camera selection is advisory" framing above and reframes WI-6)

The owner's correction: per-camera AI selection is first a **commercial** object — how
we bill — not a security wall. The system's job is to *inform* each AI service of
exactly which cameras it is engaged for, *ensure* it works those cameras, and *notice*
when it doesn't. Hard read-side walls come later, when a customer's reason for
limiting cameras is privacy rather than price. Do not build the expensive wall first.

Five layers, cheapest and strongest first. The first three use machinery that already
exists in this repo.

**Layer 1 — The order (billing truth).** The camera × service grid lives on the
`AiIntegration` aggregate and the entitlement snapshot. It is authoritative for money
regardless of anything the AI physically does. Billing for a camera-service pair
starts at that camera's go-live (calibration confirmed + canary passed), never at
signup — a customer whose NVR arrives next month pays nothing for AI until video
exists.

**Layer 2 — The instruction (how the AI knows its cameras).** This is not a new
channel. The tenant's AI runs as a registered **service client** (device-identity,
tenant-scoped, purpose-limited — the existing registration flow), and topology already
maintains an **AI camera registry** external AI consumes
(`services/topology/src/services/ai-camera-registry.service.ts`), plus the
topology-sync webhook subscription. Work item: the registry and sync payloads served
to a given service client list **only the cameras assigned to that integration** in
the grid. The AI's work list *is* the assignment — a well-behaved vendor never has to
filter, and never learns what else exists.

**Layer 3 — The supply (physical control).** A camera with no AI service selected
publishes **no AI-grade stream at all** — the per-camera AI/HD feed switch already
exists in topology's camera model and the stream-policy owner. Nothing to process is
stronger than a rule about processing. Work item: drive that existing switch from the
grid instead of from operator hand-config.

**Layer 4 — The checkpoint (write-side enforcement — build in this pack).** Every
result an AI submits names a camera; ingest already validates camera-agent consistency
(the alerts owner rejects a mismatched agent/camera today). Extend it: a result whose
camera is **not in the submitting service client's assignment** is refused with a
stable code and **flagged** — not silently dropped — because it means a misconfigured
or misbehaving vendor, and flags feed the integration's observed state and the
operator portal. This is cheap, tenant-scoped, and enforceable now.

**Layer 5 — The watch (verification).** Per camera-service pair on the aggregate:
`lastResultAt`, result-rate, and a quiet-camera alarm ("camera 7 is engaged for
watchlist, video is healthy, no results for 24h → NEEDS_ACTION"). The staged canary
(WI-5) runs per pair at go-live. Billing, layer 4 flags, and the quiet-camera alarm
triangulate: paid-and-silent, or unpaid-and-talking, both surface within a day.

**The read-side wall (deferred, with a trigger).** Strict "this AI *cannot pull*
camera 9's stream" means per-camera scoping of stream tickets — the old WI-6. Build it
when a customer's constraint is privacy (a cash-room camera no vendor may see; two
rival vendors on one site), and sell it only once built. Until then the product says
what is true: "your AI is engaged for, fed, and audited against exactly these
cameras" — not "cannot technically access".

Canary consequence: the `WRONG_CAMERA_REFUSED` gate in WI-5 now tests **layer 4** (a
result for an unassigned camera is refused) and passes honestly today-forward; the
stream-pull variant stays `SKIPPED_TENANT_WIDE_SCOPE` until the read-side wall lands.

## Cross-repo boundary (unverified here)

The managed AI runtime (deployment specs, cluster connectors) lives in the external AI
repository. The owner's review records P0s there: the provisioner always selects
`LocalConnector`, which writes kubeconfigs to temp files, has a no-op network-policy
implementation, and seeds default data-service credentials. **This repository's pack
treats the AI runtime as an adapter behind a versioned contract**: `deployIntegration /
pauseIntegration / undeployIntegration / reportObserved(integrationId, revision)`.
Acceptance for `mode: managed` integrations is gated on that repo fixing its connector
selection and credential handling — track it in the cross-repo release manifest
(Pack 10), do not re-implement it here.

## Repo gates this pack will trip

- `pnpm run contracts:catalog` + `contracts:check` (new tenancy↔device-identity and
  gateway invalidation commands).
- `check:i18n` (new UI strings, en + ar).
- `check:tenant-isolation:*` — new read/write surfaces need tenant-scope rules added in
  the same change.
- Helm parity (`audit-helm-runtime-bundle-parity`) if any env var changes ride along.

## Verification

- Unit: aggregate state machine; destination registry precedence (projected set beats
  env fallback; env-only still works).
- Integration (staging): full Enable-AI on a fresh tenant with a stub vendor container;
  all staged gates green; then revoke and prove edge refusal ≤ 60 s.
- Negative: bootstrap package fetched twice → second fetch refused; token expired →
  package dead; unapproved destination → stable error.
