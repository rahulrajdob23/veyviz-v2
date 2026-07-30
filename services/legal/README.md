# Legal Runtime Package

Production ready: `true`.

Runtime traffic switched: `true`.

API Gateway changed: `true`.

DB migration performed: `true`.

Legal document model move performed: `true`.

Legal workspace integrated: `true`.

Legal build passes: `true`.

Legal tests pass: `true`.

## Runtime Package

The package is a standalone NestJS TCP microservice (`src/main.ts`, port
`LEGAL_SERVICE_PORT`/`LEGAL_PORT`, default `7007`). Its module registers a
health controller and the live command controller:

- `src/legal.module.ts`
- `src/health/legal-health.controller.ts`
- `src/legal-command.controller.ts`
- `src/legal.service.ts`
- `src/models/legal-document.model.ts`
- `src/models/legal-acceptance.model.ts`

The health controller reports tenant-safe metadata only; it does not expose
tenant rows, secrets, or internal tokens. Some of its check `reasonCode`
values (`legal-runtime-source-switched-live-rollout-pending`,
`topology-legal-command-names-preserved`, `database-migration-not-performed`)
are stale leftovers from the pre-cutover phase and no longer describe this
service's live state; they are left as-is here because fixing them is outside
this document's scope.

## Commands

`legal-command.controller.ts` registers live `@MessagePattern` RPC handlers,
guarded by `requireInternalServiceToken`, for:

- `legal.documents.current`
- `legal.acceptance.status`
- `legal.acceptance.accept`
- `legal.acceptance.audit.list`

API Gateway calls all four commands from
`services/api-gateway/src/api/legal/legal.service.ts` (`sendLegal(...)`),
routed by the `legal-acceptance.guard.ts` global guard and the
`/api/legal/*` controller. The internal command catalog currently records
`gatewaySenders: []` for all four commands; that field is known to be
unreliable for RPC-only callers (it only tracks a specific detection
pattern) and should not be read as "no consumer" — grep the gateway source
for the ground truth, as done above.

## Data Ownership

- Runtime owner: `legal-service` (this package). It owns its data end to end.
- Database: dedicated MongoDB `veyviz_legal` (`LEGAL_MONGO_DB`), resolved via
  `resolveServiceMongoAuthority` in `src/config/mongo.module.ts` — not shared
  with topology-service or any other service's database.
- Models: `LegalDocumentEntity` and `LegalAcceptanceEntity` live in this
  package's own `src/models/`. `topology-service` no longer defines or reads
  either entity.
- The historical Postgres-backed fork of this service
  (`src/domains/legal.service.ts`, `src/persistence/legal-pg.ts`) was deleted
  on 2026-07-26 (see `context/CURRENT_TASK.md`); the Mongo-backed
  `LegalService` above was already the sole live implementation at that
  point, so no command or route was lost.

## Deployment

- Helm template: `deploy/helm/veyviz-hub/templates/legal-service.yaml`
  (ServiceAccount, ConfigMap, Deployment, Service, SecretProviderClass),
  gated by `legalService.enabled` (`true` in
  `deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml`).
- Compatibility fallback: `legal-service-compatibility.yaml` renders a
  `legal-service` Service alias pointing at `topology-service` pods, but only
  when `legalService.enabled` is `false` for a given cell. In any cell with
  `legalService.enabled: true` (including production), this alias does not
  render and every call reaches the real legal-service pods.

## Policy Audit Dependency

Policy Audit's dependency on legal acceptance data is unchanged by this
service's extraction; it continues to read acceptance state through the
same command names listed above.

## Guardrails

- No topology route removal — legal's extraction did not remove any
  topology-service route or model that other callers still depend on.
- No change to the `legal.*` command contract shape; the four command names
  above are stable across the pre- and post-extraction implementations.
- Any further change to this service's data authority (host, database, or
  model shape) is a cross-service contract change and must update
  `libs/data-authority` and the internal command catalog together.
