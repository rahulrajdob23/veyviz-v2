# Operations Ledger Event Transport Production Proof

Date: 2026-07-04

## Summary

Transport chosen: MongoDB DB outbox in the analytics runtime boundary.

The durable source is `operations_ledger_outbox_events`. Producers write a
versioned tenant-scoped envelope before ledger materialization. Replay consumes
pending or failed rows, marks rows processed, failed, or dead-lettered, and uses
the existing ledger idempotency and checkpoint collections to avoid duplicate
ledger records after process restart or replay.

No live deployment, live DB mutation, broker mutation, Secret Manager mutation,
or production replay was performed for this source change.

## Covered Event Types

- `analytics.queue_threshold_breached.v1`
- `analytics.restricted_zone_presence.v1`
- `lpr.plate_recognized.v1`
- `lpr.policy_matched.v1`
- `lpr.visit_decision_recorded.v1`
- `operations.ledger.decision_recorded.v1`
- `drawing.calibration_published.v1`
- `drawing.calibration_readiness_changed.v1`

## Source Guarantees

- Durable before consumption:
  - analytics queue/restricted events call `publishAnalyticsEvents`;
  - LPR visit decisions call `publishLprVisitDecision`;
  - drawing calibration readiness and published events call the calibration
    publishers.
- Replay:
  - `replayOperationsLedgerOutbox` reads due rows by tenant, status, and
    availability;
  - `tools/operations-ledger/replay-outbox.mjs` calls the internal analytics
    command `analytics.operations_ledger_outbox.replay`;
  - replay is tenant scoped and token protected through the existing internal
    service token gate.
- Idempotency:
  - outbox rows are deduplicated by `{ tenantId, idempotencyKey }`;
  - ledger records are upserted by tenant/idempotency key;
  - source stream checkpoints prevent replayed stream messages from creating
    duplicate observations or ledger events.
- Dead letters:
  - malformed calibration metadata and stale calibration correlation are written
    to `operations_dead_letters`;
  - sensitive fields such as URLs, tokens, credentials, signed payloads, API
    keys, cookies, and image bytes are redacted before persistence.
- Tenant isolation:
  - replay requires a tenant filter;
  - outbox claims, updates, checkpoints, DLQ writes, and ledger writes all carry
    tenant predicates.

## Migration And Rollback

Migration/index required: yes.

Source-only migration descriptor:
`services/analytics/src/migrations/operations-ledger-outbox-indexes.ts`.

Indexes:

- `operations_ledger_outbox_tenant_idempotency_unique`:
  `{ tenantId: 1, idempotencyKey: 1 }`, unique;
- `operations_ledger_outbox_replay_due`:
  `{ tenantId: 1, status: 1, availableAt: 1 }`;
- `operations_ledger_outbox_visibility`:
  `{ tenantId: 1, eventType: 1, status: 1 }`.

Rollback impact is source-first: stop producers by reverting the branch or
disabling the rollout, leave ledger/checkpoint/DLQ rows intact, pause replay for
affected tenants, and drop outbox indexes or collection only after explicit
operator approval and row review.

## Validation

- Red proof:
  - focused ledger spec first failed because the current service had no durable
    outbox injection or publish/replay methods;
  - the new LPR alias spec then failed because the replayed row still stamped
    `operations.ledger.decision_recorded.v1`.
- Green proof:
  - `services/analytics/src/services/operations-ledger.service.spec.ts`:
    37/37 passed;
  - focused `AnalyticsService` LPR caller regression:
    1/1 selected test passed.

Live proof template:
`artifacts/ops-proof/ledger-event-transport-live-proof-template.json`.

Source proof:
`artifacts/ops-proof/ledger-event-transport-source-proof.json`.
