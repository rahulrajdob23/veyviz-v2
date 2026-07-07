# Database Authority And Isolation

## Status

Phase 3A creates the database authority catalog and configurable isolation model for future database-per-service work. Phase 3B adds service-specific database environment schema and startup validation scaffolding for that catalog. These phases do not change runtime database wiring, Mongo connection behavior, database names, users, secrets, migrations, Terraform, Helm, Kubernetes manifests, Docker Compose, or production deployment settings.

## Current Problem

Many services still have shared Mongo URI or database fallback behavior. The current inventory tracks those shared defaults as future remediation work rather than treating them as a Phase 3A failure.

Shared defaults are risky because durable ownership is blurred when services can silently share the same physical database and broad user credentials. That risk grows as service boundaries move from modules to independently operated services.

## Target Architecture

Each service owns its durable data. The permanent production default is one logical database and one logical database user per service on a shared managed cluster.

The physical cluster remains configurable:

- `logical-db-per-service`: production default; one managed cluster can host multiple logical databases and least-privilege users.
- `dedicated-domain-cluster`: high-risk or high-volume domains can move to their own managed cluster.
- `dedicated-service-cluster`: a specific service can move to its own managed cluster.
- `shared-dev-database`: development compatibility mode only.

Code should not require a rewrite to move a service from a shared managed cluster to a dedicated domain or service cluster. The service should resolve a service-specific endpoint, database name, and secret reference from configuration.

## Service Authority Catalog

The source of truth for the target model is `@veyviz/data-authority` in `libs/data-authority/src/database-authority.ts`.

| Service           | Bounded Context    | Provider   | Logical DB               | Target Isolation Mode  |
| ----------------- | ------------------ | ---------- | ------------------------ | ---------------------- |
| alerts            | alerts             | mongodb    | veyviz_alerts            | logical-db-per-service |
| analytics         | analytics-core     | mongodb    | veyviz_analytics         | logical-db-per-service |
| lpr               | lpr                | mongodb    | veyviz_lpr               | logical-db-per-service |
| operations-ledger | operations-ledger  | postgresql | veyviz_operations_ledger | logical-db-per-service |
| topology          | topology-inventory | mongodb    | veyviz_topology          | logical-db-per-service |
| device-identity   | device-identity    | postgresql | veyviz_device_identity   | logical-db-per-service |
| runtime-config    | runtime-config     | mongodb    | veyviz_runtime_config    | logical-db-per-service |
| watchlist         | watchlist          | mongodb    | veyviz_watchlist         | logical-db-per-service |
| recordings        | recordings         | mongodb    | veyviz_recordings        | logical-db-per-service |
| reports           | reports            | mongodb    | veyviz_reports           | logical-db-per-service |
| forensics         | forensics          | postgresql | forensics                | logical-db-per-service |
| legal             | legal              | postgresql | veyviz_legal             | logical-db-per-service |
| policy-audit      | policy-audit       | postgresql | veyviz_policy_audit      | logical-db-per-service |

Operations Ledger, Device Identity, Legal, and Policy Audit are modeled as PostgreSQL target authorities because they are ledger, certificate, revocation, acceptance, or audit-like domains. Forensics remains PostgreSQL and already has stronger isolation than most services.

## Service Database Config Schema

Phase 3B adds `libs/data-authority/src/service-database-config.ts` as pure TypeScript startup validation scaffolding. It exports `SERVICE_DATABASE_CONFIG_SCHEMAS`, `requireServiceDatabaseConfigSchema`, and `validateServiceDatabaseConfigEnvironment` so a later runtime phase can validate service-specific database environment variables before a service starts.

The schema records future service-specific environment names using the normalized Phase 3B contract:

- `<SERVICE>_DATABASE_ISOLATION_MODE`
- `<SERVICE>_DATABASE_CLUSTER_REF`
- `<SERVICE>_MONGO_URI` / `<SERVICE>_MONGO_URI_FILE`
- `<SERVICE>_MONGO_DB`
- `<SERVICE>_MONGO_USER`
- `<SERVICE>_MONGO_PASSWORD` / `<SERVICE>_MONGO_PASSWORD_FILE`
- `<SERVICE>_MONGO_TLS_MODE`
- `<SERVICE>_DB_URL` / `<SERVICE>_DB_URL_FILE`
- `<SERVICE>_DB_NAME`
- `<SERVICE>_DB_USER`
- `<SERVICE>_DB_PASSWORD` / `<SERVICE>_DB_PASSWORD_FILE`
- `<SERVICE>_DB_SSLMODE`
- `VEYVIZ_DATABASE_ISOLATION_MODE`
- `ALLOW_SHARED_DEV_DATABASE`

`VEYVIZ_DATABASE_ISOLATION_MODE` is a global default. A service-specific `<SERVICE>_DATABASE_ISOLATION_MODE` overrides it. The effective isolation mode must never be `shared-dev-database` in production.

This is schema-only. Runtime services do not import the new module yet. The checker `tools/architecture/check-database-config-schema.mjs` fails if the Phase 3B scaffolding is accidentally wired into `services`, `apps`, `deploy`, `docker-compose.vm.yml`, or `.env.vm.example` before an approved runtime cutover phase.

### Phase 3B Remediation

The env schema uses the normalized `<SERVICE>_DATABASE_ISOLATION_MODE` and `<SERVICE>_DATABASE_CLUSTER_REF` naming convention. Earlier draft names without `_MODE` or with `DB_CLUSTER_REF`, `MONGO_DATABASE`, or `MONGO_USERNAME` are not the target contract.

### Phase 4A-C Runtime Health Status

Phase 4A-C does not change database authority, database names, database users, Mongo connection behavior, migrations, manifests, Docker Compose, Terraform, Helm, secrets, or production configuration. The new `reports` and `api-gateway` health checks return metadata-only readiness responses and do not read tenant records or use database isolation as a substitute for tenant authorization.

`@veyviz/reports` and `@veyviz/api-gateway` import `@veyviz/contracts` so their runtime health responses use the shared `HealthResponse` contract. That dependency is source-contract usage only; it does not opt reports into a service-specific database runtime cutover and does not change reports DB opt-in behavior.

### Phase 4A-F Read-Only Readiness Evidence

Phase 4A-F does not change database authority, database names, database users, Mongo connection behavior, migrations, manifests, Docker Compose, Terraform, Helm, secrets, or production configuration. The QA health evidence is metadata-only, does not query tenant data, and does not use database isolation as a substitute for tenant authorization.

Temporary QA dependencies remain documented as QA health evidence only. Any retention or cleanup decision for QA runtime dependencies requires separate approval.

### Phase 4A-Y Health Readiness Closure

Phase 4A-Y closes the health/readiness track without changing database authority, database names, database users, Mongo connection behavior, migrations, manifests, Docker Compose, Terraform, Helm, secrets, or production configuration.

DB opt-in expansion beyond reports, shared Mongo fallback removal, and QA cleanup or teardown execution remain explicitly deferred and require separate approval.

### Phase 4B-A QA Dependency Retention Decision

Phase 4B-A retains qa-reports-mongo and topology-health-redis for the current internal QA runtime. It does not approve DB opt-in expansion beyond reports, shared Mongo fallback removal, cleanup/teardown execution, production promotion, or any database mutation.

### Phase 5A Recordings DB Opt-In Resolver

Phase 5A expands approved runtime DB opt-in source wiring from reports to reports plus recordings only. Recordings keeps the legacy shared Mongo fallback unless `RECORDINGS_DATABASE_CONFIG_OPT_IN` is truthy, validates service-specific recordings DB metadata through `@veyviz/data-authority`, and does not migrate, seed, delete, export, or query tenant data. DB isolation still does not replace tenant authorization.

### Phase 5B QA Recordings DB Opt-In Runtime Evidence

Phase 5B validates recordings DB opt-in in QA using the temporary QA Mongo health-smoke infrastructure. It does not validate a least-privilege recordings DB user, does not create DB users, does not migrate tenant data, and does not remove shared Mongo fallback. Future production-like recordings DB work must use a service-specific least-privilege DB user under separate approval.

### Phase 5G DB Opt-In Track Closure

Phase 5G closes the DB opt-in track for `reports` and `recordings` only. Recordings now has source opt-in, QA runtime validation, least-privilege secret execution, and runtime re-validation evidence. Reports remains the previously approved DB opt-in service.

The expansion status is `hold`. No next DB opt-in service is approved, all other services remain blocked from runtime DB opt-in, shared Mongo fallback removal remains blocked, and production promotion remains blocked. This phase changes no database names, database users, migrations, secrets, service source, deployment manifests, Docker Compose, Terraform, Helm, Kubernetes resources, tenant semantics, or external contracts.

### Phase 8Z Database Authority Status

Phase 8Z keeps database isolation evidence unchanged: reports and recordings are the only services with completed DB opt-in track evidence, and database isolation is not complete for the whole product. The recordings residual risk remains that the least-privilege recordings DB user is non-durable while QA Mongo uses `emptyDir`; durable restoration requires a separate approved DB mutation or storage decision.

Phase 8Z performs no DB mutation, DB user creation, migration, seed, delete, secret value access, service source change, deployment manifest change, production config change, or production promotion.

### Phase 6A Observability DB Boundary

Phase 6A does not change database authority, database names, database users, migrations, secrets, connection strings, service Mongo modules, DB opt-in status, shared Mongo fallback status, or production database wiring.

The observability plan requires future traces, logs, and metrics to avoid database credentials, private connection strings, tenant payloads, and raw query payloads. Database isolation still does not replace tenant authorization, and DB expansion remains held until separate evidence and approval exist.

## Phase 3C Generated DB Env Reference

Phase 3C generates reference-only service-specific DB environment examples from `@veyviz/data-authority`.

Generated files:

- `docs/architecture/generated/service-database-env.example`
- `docs/architecture/generated/service-database-env-reference.md`
- `artifacts/architecture/latest/service-database-env-reference.json`

These files are not runtime inputs. They must not be copied into production as-is. Runtime service wiring remains unchanged.

## Phase 3D Reports Opt-In DB Resolver

Phase 3D wires the Phase 3B DB config schema into `services/reports` only, behind `REPORTS_DATABASE_CONFIG_OPT_IN=true`.

Default behavior remains unchanged. If the flag is absent, reports continues to use the existing global `MONGO_URI_FILE` / `MONGO_URI` / `MONGO_DB` fallback path.

This is not a production DB cutover. It only creates an opt-in path for later non-production validation of service-specific `REPORTS_*` database keys.

### Phase 3D Remediation

The shared DB config validator treats connection file and inline connection values as alternatives:

- `<SERVICE>_MONGO_URI_FILE` or `<SERVICE>_MONGO_URI`
- `<SERVICE>_DB_URL_FILE` or `<SERVICE>_DB_URL`

File-based secrets remain preferred for production, but the schema supports both forms for controlled non-production validation.

## Phase 3E Reports DB Opt-In Validation Pack

Phase 3E adds resolver unit tests and a non-production validation pack for the reports DB opt-in path.

It does not enable the opt-in path in any deployment config.

## Phase 3F Reports Non-Production Overlay

Phase 3F adds a non-production-only Kustomize overlay for reports DB opt-in validation. It does not change production config or apply the overlay.

## Phase 3G Reports Manual Non-Production Validation Runbook

Phase 3G adds the operator-run non-production validation runbook and evidence templates for the reports DB opt-in overlay.

Canonical paths:

- `docs/architecture/reports-db-opt-in-manual-nonprod-runbook.md`
- `artifacts/architecture/reports-db-opt-in-manual-nonprod-evidence-template.json`

Compatibility paths:

- `docs/architecture/reports-db-opt-in-manual-validation-runbook.md`
- `artifacts/architecture/reports-db-opt-in-manual-validation-evidence-template.json`

This phase does not apply the overlay, does not change production config, does not change runtime wiring, and does not alter tenant authorization. The operator-only apply command exists only inside the manual runbook for a future human-run non-production validation, and Codex must not perform that step.

## Phase 3H DB Opt-In Expansion Gate

Phase 3H blocks DB opt-in expansion beyond reports until human/operator non-production validation evidence is captured and approved.

The example validation result is not evidence and does not unlock expansion.

## Phase 3I QA Readiness Boundary

Phase 3I does not create DBs, DB users, secrets, GKE clusters, or deployment overlays. It only records QA project readiness for future reports DB opt-in validation.

## Phase 3J QA Foundation Planning

Phase 3J plans the QA infrastructure needed for future reports DB opt-in validation. It does not create DBs, secrets, GKE clusters, Artifact Registry repositories, or service accounts.

## Phase 3K-A QA API Baseline

Phase 3K-A only normalizes the QA API baseline for future provisioning. It does not create DBs, secrets, GKE clusters, Artifact Registry repositories, or service accounts.

## Phase 3K-B QA Artifact Registry Boundary

Phase 3K-B creates only the QA Artifact Registry Docker repository. It does not create DBs, secrets, GKE clusters, service accounts, or workload resources.

## Phase 3K-C QA Identity Boundary

Phase 3K-C plans the QA identities that will later access reports DB secrets and validation resources. It does not create service accounts, IAM bindings, DBs, secrets, Kubernetes ServiceAccounts, or deployments.

## Phase 3K-D QA Runtime Identity Foundation

Phase 3K-D creates the QA Google service account identities needed for later reports DB opt-in validation. It does not grant secret access, create DBs, or create Workload Identity bindings.

## Phase 3K-E QA Secret Metadata Boundary

Phase 3K-E creates empty QA Secret Manager secret metadata for future reports DB opt-in validation. It does not create DBs, secret versions, IAM bindings, GKE clusters, or workload resources.

## Phase 3K-F QA Secret Access Boundary

Phase 3K-F plans future secret-level access for reports DB opt-in validation. It does not grant access, create secret versions, or store secret payloads.

## Phase 3K-G QA Secret Access Boundary

Phase 3K-G grants secret-level access to the approved reports/API Gateway/migration identities only. It does not create DBs, secret versions, GKE clusters, or workload resources.

## Phase 3K-H-PLAN QA Network Boundary

Phase 3K-H-PLAN plans the network posture required before reports DB opt-in runtime validation. It does not create DBs, networks, firewall rules, GKE clusters, or workload resources.

## Phase 3K-I-PLAN QA GKE Boundary

Phase 3K-I-PLAN plans the QA GKE cluster needed for later reports DB opt-in validation. It does not create a cluster, DB, secret version, workload identity binding, or workload resource.

## Phase 3K-J QA Network Foundation

Phase 3K-J creates the QA network/subnet foundation required before reports DB opt-in runtime validation. It does not create DBs, GKE clusters, workload identities, secret versions, or workload resources.

## Phase 3K-K-PLAN Reports DB Connection Boundary

Phase 3K-K-PLAN plans how the QA reports Mongo connection will be supplied for future opt-in validation. It does not create a database, DB user, secret value, or runtime cutover.

## Phase 3K-L-PLAN QA Image Boundary

Phase 3K-L-PLAN plans image build/tagging for future reports DB opt-in validation. It does not build, push, deploy, or change runtime DB configuration.

## Phase 3K-M-PLAN Reports Secret Value Boundary

Phase 3K-M-PLAN plans the operator process for future reports Mongo URI/password secret versions. It does not create secret versions, DB users, DBs, or runtime cutover.

## Phase 3K-N-PLAN QA Workload Identity Boundary

Phase 3K-N-PLAN plans Kubernetes identities for future reports DB opt-in validation. It does not create namespaces, Kubernetes ServiceAccounts, Workload Identity bindings, DBs, secret versions, or workload resources.

## Phase 3K-O-PLAN QA GKE Node Identity Boundary

Phase 3K-O-PLAN plans the cluster/node service account required before future QA GKE creation. It does not create DBs, secret versions, GKE clusters, service accounts, IAM bindings, or workload resources.

## Phase 3K-P QA GKE Node Identity Creation

Phase 3K-P creates the Google service account identity required before future QA GKE creation. It does not create DBs, secret versions, IAM grants, GKE clusters, or workload resources.

## Phase 3K-Q QA GKE Node IAM Boundary

Phase 3K-Q grants only minimal GKE node and image-pull IAM for the future QA cluster. It does not create DBs, secret versions, GKE clusters, workloads, or runtime DB cutover.

## Phase 3K-Y Reports DB Closure Boundary

Phase 3K-Y-STD closes the Phase 3 QA runtime foundation without expanding database opt-in scope. Reports DB opt-in remains reports-only, the temporary QA Mongo stack remains a QA-only smoke dependency until a separate operator decision, and DB isolation does not replace tenant authorization. This phase does not create, seed, migrate, delete, export, or import tenant data and does not change production database wiring.

## Phase 4A-A Health Readiness DB Boundary

Phase 4A-A defines future health/readiness criteria only. It does not create, seed, migrate, delete, export, or import tenant data; does not expand reports DB opt-in beyond reports; and does not change production or QA database wiring. Future deep readiness must use synthetic or metadata-only checks, and DB isolation does not replace tenant authorization.

## Phase 4A-B Health Contract DB Boundary

Phase 4A-B adds shared health response types only. It does not create, seed, migrate, delete, export, or import tenant data; does not expand reports DB opt-in beyond reports; and does not change production or QA database wiring. The shared contract requires tenant safety fields so future readiness implementations cannot use DB isolation as a replacement for tenant authorization.

## Phase 6D Reports Observability DB Boundary

Phase 6D validates reports observability evidence only. It does not create, seed, migrate, delete, export, import, query, or move tenant data; does not create DB users; does not change secrets; does not expand DB opt-in beyond reports and recordings; and does not change production or QA database wiring. Observability evidence remains metadata-only and does not replace tenant authorization.

## Phase 6E Observability Expansion DB Boundary

Phase 6E is a decision-only observability gate. It approves `api-gateway` as the next future observability candidate but does not create, seed, migrate, delete, export, import, query, or move tenant data; does not create DB users; does not change secrets; does not expand DB opt-in beyond reports and recordings; and does not change production or QA database wiring.

Future API Gateway telemetry must remain metadata-only and must not record database credentials, private connection strings, tenant payloads, raw query payloads, or database names as external contracts. Database isolation still does not replace tenant authorization.

## Phase 6G Observability QA Evidence DB Boundary

Phase 6G validates API Gateway observability metadata only. It does not create, seed, migrate, delete, export, import, query, or move tenant data; does not create DB users; does not change secrets; does not expand DB opt-in beyond reports and recordings; and does not change production or QA database wiring.

The evidence remains metadata-only and records no database credentials, private connection strings, tenant payloads, raw query payloads, or database names as external contracts. Database isolation still does not replace tenant authorization.

## Phase 6H NATS Eventing Decision DB Boundary

Phase 6H is a NATS evaluation decision only. It does not create, seed, migrate, delete, export, import, query, or move tenant data; does not create DB users; does not change secrets; does not expand DB opt-in beyond reports and recordings; and does not change production or QA database wiring.

Any future eventing architecture must keep database authority separate from tenant authorization. Event metadata must not include database credentials, private connection strings, raw query payloads, or tenant payloads outside an explicitly approved contract.

## Phase 6I NATS Eventing Architecture DB Boundary

Phase 6I plans NATS eventing only. It does not create, seed, migrate, delete, export, import, query, or move tenant data; does not create DB users; does not change secrets; does not expand DB opt-in beyond reports and recordings; and does not change production or QA database wiring.

The planned event envelope may carry tenant identifiers and correlation metadata, but it must not carry database credentials, private connection strings, raw query payloads, report contents, media payloads, or tenant payloads outside an explicitly approved contract. Database isolation still does not replace tenant authorization.

## Phase 6J NATS Runtime Pilot Boundary DB Boundary

Phase 6J decides a future reports publish-only Core NATS pilot boundary only. It does not create, seed, migrate, delete, export, import, query, or move tenant data; does not create DB users; does not change secrets; does not expand DB opt-in beyond reports and recordings; and does not change production or QA database wiring.

The future pilot envelope may carry tenant identifiers and correlation metadata, but must not carry database credentials, private connection strings, raw report contents, raw media payloads, raw query payloads, or tenant payloads. Database isolation still does not replace tenant authorization.

## Phase 6K NATS Runtime Pilot Implementation DB Boundary

Phase 6K implements reports-only Core NATS publish-only source code and does not create, seed, migrate, delete, export, import, query, or move tenant data. It does not create DB users, change DB secrets, change Mongo modules, remove shared Mongo fallback, expand DB opt-in beyond reports and recordings, or change production or QA database wiring.

The implemented event envelope carries tenant identifier and correlation metadata only. It rejects metadata keys for database credentials, private connection strings, raw report contents, raw media payloads, raw query payloads, and tenant payloads. Database isolation still does not replace tenant authorization.

## Phase 3K-S-PLAN QA GKE Final Gate

Phase 3K-S-PLAN confirms infrastructure readiness before future QA GKE creation. It does not create DBs, secret versions, GKE clusters, workloads, or runtime DB cutover.

## Phase 3K-T-PLAN QA GKE Command Boundary

Phase 3K-T-PLAN resolves only the future cluster creation command syntax. It does not create DBs, secret versions, GKE clusters, workloads, or runtime DB cutover.

## Phase 3K-U-STD QA Standard GKE Bootstrap Boundary

Phase 3K-U-STD creates the QA Standard GKE bootstrap and pushes QA images only. It does not create DBs, add secret values, deploy workloads, expand reports DB opt-in beyond reports, or perform runtime DB cutover. Tenant authorization and tenant-scoped data access remain unchanged.

## Phase 3K-V-STD QA Runtime Smoke Boundary

Phase 3K-V-STD deploys a temporary in-cluster QA MongoDB for reports runtime smoke only. Reports DB opt-in is enabled for reports only. It does not expand DB opt-in to another service, does not change production DB configuration, and does not change tenant authorization or tenant-scoped data access.

## Phase 3K-W-STD QA Authenticated Reports Smoke Boundary

Phase 3K-W-STD added QA-only internal authenticated smoke coverage for reports. It did not expose public ingress, change production config, change service source, or change external contracts. It does not expand DB opt-in beyond reports, does not alter the temporary QA reports MongoDB authority, and does not change tenant filters, tenant authorization, or tenant-scoped data access.

## Phase 3K-X-STD QA Runtime Validation Evidence Boundary

Phase 3K-X-STD validates the existing QA reports runtime and ingress decision only. It does not create, delete, migrate, seed, or replace any database, does not expand reports DB opt-in beyond reports, and does not alter the temporary QA MongoDB authority. Tenant filters, tenant authorization, and tenant-scoped data access remain unchanged.

## Multi-Tenant Rules

Database isolation does not replace tenant authorization. `tenantId` remains the data partition key inside each service-owned database, and every tenant-scoped read or write must continue to enforce tenant authorization before touching data.

A shared cell still requires logical tenant separation. Dedicated databases or clusters reduce blast radius, but they do not permit code to omit tenant filters, realm checks, service-client tenant binding, connector tenant binding, camera ownership checks, agent ownership checks, zone ownership checks, or site ownership checks.

Service-client identity, connector identity, camera id, agent id, zone id, site id, realm, and cell semantics remain unchanged by this phase.

## External Contract Boundary

Phase 3A has no impact on external AI, service-client, connector, Redis, mTLS, watchlist, topology, LPR, alerts ingest, recordings ingest, report generation, or forensics contracts.

External AI and connector clients must continue to use public machine-ingress mTLS, documented Redis stream names, and documented HTTP routes. They must not call internal Nest TCP services or depend on service database names.

## Migration Sequence

1. Add this catalog and source-level guardrail.
2. Add service-specific DB environment names and startup validation scaffolding.
3. Add secret references for each service authority.
4. Change service-local Mongo modules to prefer service-specific configuration while preserving tenant filters.
5. Backfill or migrate data per service under shadow validation.
6. Remove foreign model ownership from services that currently import another bounded context's models.
7. Add CI enforcement that shared defaults do not regress after each runtime cutover.

## Cost Strategy

One managed Mongo cluster can host multiple logical databases and least-privilege users. That is the default production target because it gives service ownership without forcing one expensive cluster per service.

Dedicated clusters are configuration and Terraform knobs for high-risk or high-volume domains. They should be used when isolation, compliance, performance, or operational blast radius justifies the additional cost.

## Rollback Strategy

Future runtime phases should keep old DB configs available until shadow validation proves the service-specific target is healthy. Cutovers should happen per service, with backup and restore drills before production data movement.

Rollback should be service-local: restore the previous service DB endpoint and secret reference, keep tenant filters intact, and verify public routes plus machine-ingress contracts before widening traffic.

## Phase 6L NATS Runtime Validation

Phase 6L does not change database authority or isolation. It validates QA Core NATS reports publication only, using metadata-only event envelopes. No DB migration, seed, delete, user creation, shared Mongo fallback removal, database secret rotation, production database config, tenant semantic change, or authorization change occurred.

Reports remains responsible for tenant-safe DB access through the existing tenant/auth boundaries. The NATS subject tenant partition is derived from authenticated tenant context and does not replace database tenant filters or authorization checks.

## Phase 6M JetStream Necessity Decision

Phase 6M does not change database authority or isolation. It keeps JetStream blocked and does not approve persistence, retention, replay, streams, durable consumers, outbox, Redis bridge, DB migration, DB seed, DB delete, DB user creation, production database config, shared Mongo fallback removal, tenant semantic change, or tenant authorization change.

The reports Core NATS pilot remains metadata-only and publish-only. It does not create a durable event authority and does not replace tenant-scoped database access controls.

## Phase 6N QA Core NATS Pilot Retention Decision

Phase 6N does not change database authority or isolation. It keeps the QA Core NATS reports pilot running for further evidence, but approves no eventing expansion, broker teardown, JetStream, persistence, retention, replay, streams, durable consumers, outbox, Redis bridge, DB migration, DB seed, DB delete, DB user creation, production database config, shared Mongo fallback removal, tenant semantic change, or tenant authorization change.

The pilot remains metadata-only and publish-only. It does not create a durable event authority and does not replace tenant-scoped database access controls.

## Phase 6O Eventing Pilot Track Closure

Phase 6O does not change database authority or isolation. It closes the eventing pilot decision track while keeping the QA Core NATS reports pilot retained, and approves no eventing expansion, broker teardown, JetStream, persistence, retention, replay, streams, durable consumers, outbox, Redis bridge, DB migration, DB seed, DB delete, DB user creation, production database config, shared Mongo fallback removal, tenant semantic change, or tenant authorization change.

The retained pilot remains metadata-only and publish-only. It does not create a durable event authority and does not replace tenant-scoped database access controls.

## Phase 8A Production Readiness Gate Plan

Phase 8A does not change database authority or isolation. Reports and recordings remain the only approved runtime DB opt-in services, DB expansion remains held beyond those services, and shared Mongo fallback removal remains blocked.

The production-readiness gate requires backup/restore proof, DR procedure proof, tenant-negative tests, auth and permission regression tests, and external contract non-regression before production promotion can be considered.

## Future Phases

- Phase 3B: service-specific DB environment schema and startup validation.
- Phase 3C: service-specific DB environment docs and generated env examples.
- Phase 3D: Mongo module fallback removal.
- Phase 3E: CI enforcement for service-specific DB authority.
- Later: physical dedicated-domain-cluster and dedicated-service-cluster Terraform/config knobs.
