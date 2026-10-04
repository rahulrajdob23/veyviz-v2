# AI06/AI07 validator runtime wiring audit

Read-only audit on 2026-10-03. Native assignment/broker/connector/pull proof is local controlled-runtime evidence; canonical deployment readiness is not established. No runtime configuration, secret payload, network policy, container or deployment was changed. Custody: AI06-AI07-runtime-wiring-custody.json.

## Required runtime inputs

- Both DeviceIdentity and Forensics: DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET_FILE or DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET; dedicated matching secret, at least 32 bytes. Existing-file input takes precedence. Absent secret returns explicit503. No shared INTERNAL_SERVICE_TOKEN or Gateway/Forensics JWT identity fallback exists. Source: DI client37-44; Forensics validation controller21-43.
- DeviceIdentity: FORENSICS_SERVICE_HOST (default forensics-service), FORENSICS_SERVICE_PORT (default7001); FORENSICS_SERVICE_TLS_ENABLED, falling back to INTERNAL_SERVICE_TLS_ENABLED, defaulttrue. TLS CA INTERNAL_SERVICE_CA_CERT_FILE, default /run/internal-http-pki/internal-http-ca.crt; missing CA outside test rejects construction. TLS verification remains enabled, server name is target host. Source: client24-33; internal-client-tls15-43.
- Forensics: FORENSICS_AI_INBOX_ENABLED must be literal true or1. Native supported profile is exactly forensics.face_search.v1/version1/read_investigation; committed active configuration must exist for the same tenant/serviceClient. Native owner getCurrent reads authoritative PG revisions; missing/disabled/revoked configuration503. Capacity1 is the newly approved server policy, not a measured throughput limit. Source: execution-config82-98,227-236.
- Existing dependencies still required: native DeviceIdentity/Forensics databases, configured native migrations, trusted Topology references, verified internal TLS endpoint/CA and existing audit/bootstrap owners. This audit does not inspect secret values or prove cloud access.

## Canonical definitions inspected

Both runtime-bundle.yaml and runtime-bundle-cost-cell.yaml lack the new dedicated validator secret key/ref and FORENSICS_AI_INBOX_ENABLED. DI ConfigMap has no explicit FORENSICS_SERVICE_HOST/PORT/TLS override; default target remains code-defined. Existing TLS infrastructure is present, but does not supply the new purpose-pinned credential.

Main template anchors: device-identity-config1158; forensics-service-config1251; DI deployment8077; Forensics deployment8229; forensics-ingress-boundary11387; DI SecretProviderClass13155; Forensics SecretProviderClass13200. Cost-cell equivalents:1191/1285,8161/8314,11504,13299/13345.

DI secret owner provides its database, existing internal service tokens and service-client/device CA credentials; Forensics secret owner provides database/CA, existing service JWT(s), dependency JWT and processor bearer token. Neither provides DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET. Existing unrelated credentials must not be repurposed.

Forensics ingress policy in each template permits api-gateway-core and tenancy-service TCP7001 only. It lacks the required device-identity-service caller. This is a source-rendering prerequisite finding, not a live-network probe. No dedicated DI egress selector was identified in these two bundles; any additional external/common egress policy requires separate rendered-runtime review before rollout.

BASE FILE ONLY: docker-compose.vm.yml has forensics-service750 with existing env-file dependency and database/processor keys, but no device-identity-service stanza and no explicit new validator secret or inbox flag. Local override has no such additions; on-prem file contains only a commented Forensics stanza1714. The effective local verification is FOUR-file Compose, not base-only: execution/baseline/compose.current.override.yml adds actual device-identity-service plus Forensics, internal TLS/CA and native database config. Therefore absent DI from the base VM file is NOT an effective current-local-profile blocker. Override key-only audit confirms the new dedicated validator secret and inbox flag are not explicitly present there; root owns effective runtime wiring and any in-memory secret provision. Unresolved YAML !override tag means this key inspection is not an authoritative merged Compose render. Repository .env.local.vm is absent. Authorized external operator env was not inspected/copied. Parent isolated verification can provide the dedicated matching synthetic secret only in memory/process environment, clear FILE precedence, enable inbox, configure verified native endpoints and commit active owner configuration through supported APIs; this does not make the canonical full stack configured.

## Exact qualification and next prerequisites

The original native assignment runner110-111 explicitly generates the dedicated synthetic secret in process and enables inbox; later separate worker proof does not expose connector credentials to that worker. These controlled values are why local proof succeeded independently of canonical runtime wiring.

Before canonical runtime validation, configuration ownership must supply the dedicated secret to both owners, enable the supported inbox deliberately, confirm correct target/TLS CA, allow exact DI-to-Forensics TCP7001 ingress under existing network controls, and provision an active authorized execution configuration. No secret creation/payload, cloud policy, Helm/Compose edit or rollout is authorized by this note. No unsupported capability/profile is inferred.
