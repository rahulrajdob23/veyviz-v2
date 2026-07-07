# Veyviz Enterprise IAM Closure Plan

As-of: March 12, 2026

This document is an execution plan to close the remaining IAM and access-control gaps and reach enterprise-grade consistency.

## 1) Scope and Objective

Objective:

1. Make authorization behavior consistent across modules.
2. Separate human identity and machine identity clearly.
3. Remove broad shared-trust paths where practical.
4. Provide a predictable admin operating model with clear guardrails.

Out of scope for this document:

1. New product features unrelated to access control.
2. UI redesign unrelated to authorization correctness.

## 2) Current Gaps (Source of Risk)

1. Camera-level scope filtering is strongest in Live/Dashboard and inconsistent across Alerts/Analytics/Recordings.
2. IAM binding schema supports `user|client|device`, but normal HTTP permission guard path is mostly user-centric.
3. Internal service calls rely heavily on shared `INTERNAL_SERVICE_TOKEN`.
4. Local demo bootstrap can reintroduce broad global bindings by default.
5. Catalog mutation is environment-toggle driven and can be too permissive in local/accidental deployments.
6. Data-plane constraints (`redis`, `mongo`, `limits`) are modeled but not uniformly enforced in generic request path.
7. API key lifecycle is not delivered as full product workflow.
8. Datastore least-privilege (service-specific Mongo/Redis privileges) is not fully hardened.

## 3) Target End-State (Acceptance Definition)

Enterprise-ready means all conditions below are true:

1. Every protected user-facing read endpoint returns only resources allowed by tenant + scope.
2. Every protected write/execute endpoint checks tenant + role + permission + scope (where applicable).
3. Client credentials and device identities are first-class principals in enforcement, not only in schema.
4. Service-to-service trust is least-privilege and attributable per service identity.
5. Demo/bootstrap shortcuts are disabled by default in production profiles.
6. Permission catalog changes are governed and auditable by explicit controlled process.
7. API key lifecycle is complete (issue, rotate, revoke, audit, expiry).
8. A published admin handbook exists with practical scope/role recipes and anti-pattern warnings.

## 4) Workstreams and Milestones

## Workstream A: Uniform Scope Filtering

Goal:

1. Apply the same scope-resolution discipline used by Live/Dashboard to Alerts/Analytics/Recordings data reads.

Tasks:

1. Add auth-context propagation for these modules from API gateway to backend service boundaries.
2. Implement camera/site/zone filtering at data retrieval point, not only in UI.
3. Add regression tests proving scoped users cannot see out-of-scope resources.

Acceptance tests:

1. User bound to `camera:cam-01` sees only cam-01 records in Alerts/Analytics/Recordings relevant views.
2. Manual API call to same endpoints does not bypass filtering.

## Workstream B: Principal-Type Correctness (`user|client|device`)

Goal:

1. Enforce bindings by actual caller type in normal request path.

Tasks:

1. Extend permission guard identity resolution to classify request principal type.
2. For client-credentials token path, resolve as `client`.
3. For device-authenticated route path, resolve as `device`.
4. Add compatibility logic/migration for existing user-only assumptions.

Acceptance tests:

1. Client binding grants are effective only for bound client principal.
2. Device bindings are evaluated in device-authenticated paths without user fallback confusion.

## Workstream C: Workload Identity Hardening

Goal:

1. Reduce shared-secret blast radius and attribute service actions by service identity.

Tasks:

1. Introduce per-service auth policy for internal routes.
2. Keep shared token only as temporary fallback with strict deprecation timeline.
3. Move ingest-critical paths to stronger service identity verification (service account/mTLS policy).

Acceptance tests:

1. Compromise of one service credential does not automatically grant all internal route access.
2. Audit records identify exact calling service identity.

## Workstream D: Device Identity Strictness

Goal:

1. Keep one-device/many-camera model secure without breaking realtime behavior.

Tasks:

1. Keep `DEVICE_MAPPING_MODE=enforce` and `DEVICE_ID_REQUIRED=true` in production profiles.
2. Enable strict mTLS mode for device CSR/rotate operational profile.
3. Publish end-user camera-agent setup recipe for certificate enrollment and rotation.

Acceptance tests:

1. Wrong device-to-camera claims are rejected.
2. Missing deviceId is rejected in enforce mode.
3. Non-mTLS CSR/rotate calls are rejected in strict profile.

## Workstream E: IAM Governance and Catalog Control

Goal:

1. Prevent unreviewed permission-surface drift.

Tasks:

1. Production profile sets catalog mutation disabled.
2. Governance tenant process documented for controlled catalog updates.
3. UI validation and API validation remain aligned on canonical permission format.

Acceptance tests:

1. Non-governance tenant cannot mutate catalog.
2. Unknown non-canonical permission keys are blocked when strict toggles are on.

## Workstream F: API Key Lifecycle

Goal:

1. Deliver complete machine-access key management flow.

Tasks:

1. Add backend API for key issue/list/rotate/revoke/expiry.
2. Add UI and audit events for each key operation.
3. Add enforcement path where keys map to scoped principals/permissions.

Acceptance tests:

1. Issued key works only within assigned scope.
2. Rotated/revoked key stops immediately.
3. Audit trail shows who created/rotated/revoked.

## Workstream G: Datastore Least Privilege

Goal:

1. Minimize damage if one service is compromised.

Tasks:

1. Move from broad shared datastore credentials to service-scoped credentials/ACLs.
2. Restrict write/read/admin capabilities by service responsibility.
3. Document emergency break-glass access process.

Acceptance tests:

1. Service A credential cannot perform privileged actions reserved for service B.
2. Redis/Mongo unauthorized operations fail by policy.

## Workstream H: Admin Operator Handbook

Goal:

1. Make access control usable by real admins without guesswork.

Tasks:

1. Publish plain-language handbook with examples:
   - "user should see only cam-01"
   - "AI service write-only alerts ingest"
   - "tenant admin cannot over-grant"
2. Include anti-patterns:
   - global + scoped additive confusion
   - demo bootstrap side effects
3. Include troubleshooting matrix:
   - 401/403 causes
   - token audience mismatch
   - scope mismatch

Acceptance tests:

1. New admin can complete scoped setup from docs without developer assistance.

## 5) Execution Order (Recommended)

1. A: Uniform Scope Filtering
2. B: Principal-Type Correctness
3. C: Workload Identity Hardening
4. D: Device Identity Strictness
5. E: Catalog Governance
6. H: Admin Handbook
7. F: API Key Lifecycle
8. G: Datastore Least Privilege

Reason for this order:

1. It first fixes visible authorization correctness and trust boundaries.
2. Then adds machine identity product completeness and datastore hardening.

## 6) Environment Baseline Policy

Production-recommended baseline:

1. `KEYCLOAK_BOOTSTRAP_DEMO_USERS=false`
2. `IAM_CATALOG_MUTATION_ENABLED=false`
3. `IAM_ALLOW_LEGACY_PERMISSION_KEYS=false`
4. `IAM_ALLOW_CUSTOM_PERMISSION_KEYS=false`
5. `DEVICE_MAPPING_MODE=enforce`
6. `DEVICE_ID_REQUIRED=true`
7. `DEVICE_MTLS_ENFORCE=true` (for strict device cert operations profile)

## 7) Verification Matrix (Must Pass Before Enterprise Sign-off)

1. Scoped user cannot see out-of-scope camera data in all major modules.
2. Client principal binding works independently from user binding.
3. Device principal path cannot be spoofed by payload-only identity.
4. Shared internal token routes are minimized and controlled.
5. Catalog mutation is blocked outside governance process.
6. Revocation behavior is immediate and observable.
7. Audit trail provides accountable actor identity for IAM-sensitive changes.

## 8) Definition of Done

This closure plan is complete only when:

1. All Workstreams A-H are implemented.
2. Verification matrix passes in CI and staging.
3. Admin handbook and runbook are updated and versioned with release.
4. Security review signs off with no critical IAM/workload identity findings.
