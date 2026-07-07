# Phase 4A-B Shared Health Contract Types And Source-Level Guardrails

## Objective

Phase 4A-B creates shared source-level health contract types and guardrails in the contracts package. It prepares future runtime implementation without adding endpoints, controllers, Nest modules, Kubernetes probes, deployments, QA mutations, production configuration changes, tenant/auth middleware changes, or external contract changes.

## Source-Only Boundary

This phase is source-contract work only. It exports constants and TypeScript response shapes from `@veyviz/contracts` so future services use one health contract instead of inventing incompatible liveness, readiness, dependency readiness, or deep readiness payloads.

## Exported HTTP Paths

- `/health/live`
- `/health/ready`
- `/health/deep`

## Exported TCP Commands

- `health.live`
- `health.ready`
- `health.deep`

## HealthResponse Contract

`HealthResponse` includes the schema version, service id, health check kind, status, checked timestamp, duration, tenant safety block, external contract safety block, and a bounded list of check results.

Future implementations must use this shape for HTTP and internal TCP health responses. Phase 4A-B does not implement runtime endpoints.

## HealthTenantSafety Contract

`HealthTenantSafety` requires:

- `probeMode`
- `tenantDataExposed: false`
- `tenantAuthorizationBypassed: false`
- `crossTenantVisibilityClaimed: false`

Health checks must not expose tenant data, must not bypass tenant authorization, and tenant-aware deep checks must use synthetic or metadata-only probes. Readiness must not claim cross-tenant visibility, DB isolation does not replace tenant authorization, tenant semantics unchanged, reports DB opt-in remains reports-only, and no tenant data moved, seeded, migrated, deleted, or exported.

## HealthExternalContractSafety Contract

`HealthExternalContractSafety` requires:

- `externalContractsChanged: false`
- `serviceClientSecretsExposed: false`
- `redisCredentialsExposed: false`
- `mtlsMaterialExposed: false`
- `internalTokensExposed: false`

External AI/service-client/mTLS/Redis contracts remain unchanged. External AI services must not call internal Nest TCP services directly. Machine mTLS ingest and private Redis contracts remain separate from internal readiness checks. Readiness checks must not expose certificates, bootstrap tokens, Redis credentials, or internal tokens.

## Bounded Safe Metadata Rule

Health metadata is limited to the safe keys `dependency`, `provider`, `mode`, `region`, `cluster`, and `version`. Health responses must not use arbitrary response details, unbounded maps, tenant payloads, secrets, private connection strings, certificates, or credential material.

## Service ID List

The shared contract covers these service ids:

- `api-gateway`
- `reports`
- `alerts`
- `recordings`
- `analytics`
- `topology`
- `watchlist`
- `forensics`
- `lpr`
- `operations-ledger`
- `device-identity`
- `runtime-config`

## What Is Not Implemented Yet

- No runtime health endpoints.
- No internal TCP health command handlers.
- No service source changes.
- No controller changes.
- No Nest module changes.
- No Kubernetes probe changes.
- No deployment changes.
- No QA or production live mutations.
- No tenant/auth middleware changes.

## Future Implementation Sequence

1. 4A-C implement reports and api-gateway runtime readiness first.
2. 4A-D implement topology, alerts, and recordings readiness after dependency mapping.
3. 4A-E update Kubernetes probes only after runtime endpoints are proven.
4. 4A-F add deep tenant-safe readiness evidence.

## Phase 4A-C Runtime Use Status

Phase 4A-C uses these shared constants and types in `reports` and `api-gateway` only. `reports` implements the three canonical TCP health commands and `api-gateway` implements the three canonical HTTP health paths while preserving `/api/health` compatibility.

Both services return the shared `HealthResponse` shape with bounded metadata, tenant-safety false exposure fields, and external-contract-safety false exposure fields. No Kubernetes probes, deploy files, public ingress, production config, tenant semantics, or external contracts are changed by this runtime source phase.

## Rollback Note

No runtime rollback is required because this phase adds source contracts, docs, artifact, and checker only. Rollback is a git revert of the commit. No live GKE, Kubernetes, database, secret, image, service runtime, production config, or deployment resource is changed.

## Audit Criteria

Approve when the 4A-B source contract files, contracts root export, artifact, report, checker, and test exist; HTTP path constants and TCP command constants are defined; `HealthResponse` includes `tenantSafety` and `externalContractSafety`; tenant and external safety false fields are defined; safe metadata is bounded; no runtime endpoint is implemented; no service source or deploy config changed; architecture and contract guardrails pass; contracts and package builds pass; secret scans are clean; production path scans are clean; and the commit is pushed.
