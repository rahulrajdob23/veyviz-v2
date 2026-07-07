# Operations Ledger Runtime Final Proof

Date: 2026-07-04

## Scope

Agent 3 closed the Operations Ledger durable event transport source path for the
final production cutover pack.

Approved live environment: `vevyiz-tenants` only.

Forbidden environment: `surveillance-demo-490508` was not used.

No deployment, live replay, live DB mutation, Secret Manager mutation, Docker
build/push, or Kubernetes mutation was performed for this proof.

## Durable Transport

Transport: MongoDB DB outbox in the analytics runtime boundary.

Durable source collection: `operations_ledger_outbox_events`.

Materialized read collection: `operations_ledger_events`.

Checkpoint collection: `operations_ingestion_checkpoints`.

Dead-letter collection: `operations_dead_letters`.

Business events are written to the outbox before materialization. Replay claims
tenant-scoped due rows, consumes each envelope, and then marks the row
`processed`, `failed`, or `dead_lettered`.

## Required Event Types

- `analytics.queue_threshold_breached.v1`
- `analytics.restricted_zone_presence.v1`
- `lpr.plate_recognized.v1`
- `lpr.policy_matched.v1`
- `lpr.visit_decision_recorded.v1`
- `operations.ledger.decision_recorded.v1`
- `drawing.calibration_published.v1`
- `drawing.calibration_readiness_changed.v1`

## Behavior Proof

- Business events persist before Ledger materialization through
  `publishOperationsLedgerEnvelopes`.
- Duplicate queue and LPR events upsert by `{ tenantId, idempotencyKey }`, so
  duplicate delivery creates one Ledger record.
- Replay after restart is represented by `replayOperationsLedgerOutbox` and the
  token-protected `tools/operations-ledger/replay-outbox.mjs` command.
- Malformed durable envelopes now dead-letter instead of retrying forever.
- Stale calibration and missing calibration metadata dead-letter.
- Dead-letter payloads redact token, secret, credential, authorization, cookie,
  API key, signed URL, URL, image bytes, and similar sensitive fields.
- Tenant scoping is enforced in outbox find/update, checkpoint, DLQ, and Ledger
  record filters.
- LPR decision events materialize a human decision Ledger record.
- Queue breach and restricted-zone events materialize Operations Ledger
  exceptions through calibrated analytics rule evaluation.
- Existing resolve/review paths remain covered by focused Ledger tests.

## Source Files

- `services/analytics/src/services/operations-ledger.service.ts`
- `services/analytics/src/services/operations-ledger.service.spec.ts`
- `services/analytics/src/models/operations-ledger-outbox-event.model.ts`
- `services/analytics/src/models/operations-ledger-event.model.ts`
- `services/analytics/src/models/operations-dead-letter.model.ts`
- `services/analytics/src/models/operations-ingestion-checkpoint.model.ts`
- `services/analytics/src/migrations/operations-ledger-outbox-indexes.ts`
- `tools/operations-ledger/replay-outbox.mjs`

## Verification

Focused TDD red:

- `node_modules\.bin\jest.cmd operations-ledger.service.spec.ts --runInBand --detectOpenHandles`
  first failed because malformed durable outbox envelopes returned
  `{ failed: 1 }` instead of `{ deadLettered: 1 }`.

Focused green:

- `node_modules\.bin\jest.cmd operations-ledger.service.spec.ts --runInBand --detectOpenHandles`
  passed: 38 tests passed.

Setup needed for focused Jest in this fresh worktree:

- `libs/shared` was built locally so `@veyviz/shared` resolved for Jest.

## Deployment And Proof Status

Source proof: complete.

Live proof: template only, not executed.

Runtime mutation: none.

Live proof template:
`artifacts/ops-proof/ledger-runtime-live-proof-template.json`.

Source proof:
`artifacts/ops-proof/ledger-runtime-source-proof.json`.
