# Native LPR Authority Production Proof

## Goal

Make native LPR the authoritative path only when `LPR_SERVICE_AUTHORITY_ENABLED=true`, while preserving rollback to Analytics compatibility when the flag is absent or false.

## Source Scope

- `services/lpr/**` owns native recognition ingest materialization, visit-session rebuilds, vehicle policies, purposes, visitor logs, visit decisions, authority flags, alert notification integration, tenant-scoped reads, and DB-backed outbox records.
- `services/api-gateway/src/api/lpr/**` owns public `/api/lpr` routing and keeps the HTTP contract stable.
- `services/analytics/src/domains/lpr/**` remains the legacy compatibility command surface and rollback path.
- `apps/web/app/[locale]/lnpr/page.tsx` and `apps/web/lib/lnpr.ts` required no source changes because the public `/api/lpr` response shape stays compatible.

## Default And Flag Behavior

- Default behavior: when `LPR_SERVICE_AUTHORITY_ENABLED` is unset or not `true`, API Gateway continues to call Analytics for `/api/lpr` policy, purpose, recognition ingest, rebuild, visitor-log, authority-flag, and visit-decision operations.
- Native behavior: when `LPR_SERVICE_AUTHORITY_ENABLED=true`, API Gateway sends the same public operations to native LPR TCP commands such as `lpr.recognitions.ingest`, `lpr.vehicle_policies.upsert`, and `lpr.visit_sessions.decision`.
- Fallback behavior: native-to-Analytics fallback is allowed only when `LPR_SERVICE_AUTHORITY_FALLBACK_TO_ANALYTICS=true`; otherwise native failures surface and do not silently cut over.

## Authority Coverage

- Recognition ingest writes a tenant-scoped LPR outbox event and materializes native `lnpr_events` plus `lpr_visit_sessions`.
- Visit sessions are created from recognition facts, can be rebuilt from native LNPR facts with scoped dry-run/clear behavior, and preserve AI-rule context.
- Vehicle policies and purposes are applied in native Mongo collections and affect new visit materialization.
- Visitor logs, visit decisions, and authority flags mutate native visit sessions only after tenant and camera-scope checks.
- Authority flags call `alerts.notify` with `lpr_authority_flagged` payloads.
- Visit decisions stay distinct from durable vehicle policy changes.

## Ledger Boundary

Current branch support includes a durable native LPR outbox and a native TCP handoff to the Operations Ledger owner service. Native LPR visit decisions call `operations.ledger.lpr_visit_decision.record`, and the Operations Ledger service records a tenant-scoped durable `lpr.visit_decision_recorded.v1` outbox event.

## Analytics Compatibility

Analytics LPR commands are preserved as rollback/fallback compatibility. Under native authority, Analytics should consume summarized/read-model facts rather than own authoritative LPR mutations.

## Proof

- Flag-off rollback proof: `LprAuthorityRoutingService` keeps `/api/lpr` on Analytics when the authority flag is absent.
- Flag-on native proof: gateway routes policy writes and visit decisions to native LPR commands with internal token and tenant/camera scope.
- Recognition proof: native materializer accepts HTTP-style and internal-style LPR recognitions, applies matching tenant vehicle policy, and writes event/session facts.
- Visit session proof: native rebuild supports scoped clear/dry-run semantics and refuses unsafe unscoped clears.
- Policy proof: native vehicle policy upsert is tenant-scoped and preserves legacy public policy mode shape.
- Decision proof: `denied_entry` and `authorized_once` class decisions are accepted as visit decisions, not vehicle policies.
- Tenant isolation proof: native mutations include tenant filters and camera-scope filters for visit-session operations.
- Rollback proof: flag false leaves Analytics routing unchanged; explicit fallback flag is required for automatic native failure fallback.

## Live Proof Status

No live deployment, live DB mutation, backfill execution, or runtime cutover was performed by this agent. Use `artifacts/product-proof/native-lpr-authority-live-proof-template.json` as the operator template after deployment approval.

## Migration And Index Impact

- Schema migration required: no.
- New index required for this source change: no.
- Production-scale recommendation: verify existing Mongo indexes on `{ tenantId, sourceEventId }`, `{ tenantId, normalizedPlateText }`, `{ tenantId, entryAt }`, and LPR outbox idempotency before high-volume cutover.

## Rollback

Set `LPR_SERVICE_AUTHORITY_ENABLED=false` or remove it. This returns public `/api/lpr` operations to Analytics compatibility without code rollback. If native was enabled and fallback is desired during incident response, set `LPR_SERVICE_AUTHORITY_FALLBACK_TO_ANALYTICS=true` while investigating native service health.
