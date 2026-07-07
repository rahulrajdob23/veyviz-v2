export const OPERATIONS_LEDGER_OUTBOX_INDEX_MIGRATION_ID =
  '20260704_operations_ledger_outbox_indexes';

export const OPERATIONS_LEDGER_OUTBOX_COLLECTION = 'operations_ledger_outbox_events';

export const OPERATIONS_LEDGER_OUTBOX_INDEXES = [
  {
    key: { tenantId: 1, idempotencyKey: 1 },
    options: {
      name: 'operations_ledger_outbox_tenant_idempotency_unique',
      unique: true,
    },
  },
  {
    key: { tenantId: 1, status: 1, availableAt: 1 },
    options: {
      name: 'operations_ledger_outbox_replay_due',
    },
  },
  {
    key: { tenantId: 1, eventType: 1, status: 1 },
    options: {
      name: 'operations_ledger_outbox_visibility',
    },
  },
] as const;

export const OPERATIONS_LEDGER_OUTBOX_INDEX_ROLLBACK_PLAN = [
  'Pause operations-ledger outbox replay for the affected tenant or environment.',
  'Confirm no approved replay depends on operations_ledger_outbox_events rows.',
  'Revert the source branch or disable publishers before removing indexes.',
  'Drop operations_ledger_outbox_tenant_idempotency_unique, operations_ledger_outbox_replay_due, and operations_ledger_outbox_visibility only with explicit operator approval.',
  'Retain the collection until unprocessed and dead-lettered rows are reviewed.',
] as const;

export const operationsLedgerOutboxIndexMigration = {
  id: OPERATIONS_LEDGER_OUTBOX_INDEX_MIGRATION_ID,
  collection: OPERATIONS_LEDGER_OUTBOX_COLLECTION,
  indexes: OPERATIONS_LEDGER_OUTBOX_INDEXES,
  rollbackPlan: OPERATIONS_LEDGER_OUTBOX_INDEX_ROLLBACK_PLAN,
  liveDbMutationPerformed: false,
  requiresExplicitOperatorApproval: true,
} as const;
