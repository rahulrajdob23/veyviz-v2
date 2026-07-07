export const OPERATIONS_LEDGER_COMMANDS = [
  'operations.ledger.events',
  'operations.ledger.events.review',
  'operations.ledger.exceptions.get',
  'operations.ledger.exceptions.decision',
  'operations.ledger.areas',
  'operations.ledger.areas.upsert',
  'operations.ledger.rules',
  'operations.ledger.rule_templates',
  'operations.ledger.rule_instances.create',
  'operations.ledger.rule_instances.update',
  'operations.ledger.contexts',
  'operations.ledger.contexts.create',
  'operations.ledger.contexts.update',
  'operations.ledger.camera_capabilities',
  'operations.ledger.evidence_health',
  'operations.ledger.camera_capabilities.update',
  'operations.ledger.area_camera_mappings',
  'operations.ledger.report_data',
  'operations.ledger.reports.create',
  'operations.ledger.reports.get',
  'operations.ledger.lpr_visit_decision.record',
  'operations.ledger.calibration_published',
] as const;

export type OperationsLedgerCommand = (typeof OPERATIONS_LEDGER_COMMANDS)[number];

export const OPERATIONS_LEDGER_PRIVATE_DB_TARGET = 'veyviz_operations_ledger';

export const OPERATIONS_LEDGER_EXTRACTION_CONTRACT = {
  ownerService: 'operations-ledger-service',
  privateDb: OPERATIONS_LEDGER_PRIVATE_DB_TARGET,
  appUser: 'veyviz_operations_ledger_app',
  commandCount: OPERATIONS_LEDGER_COMMANDS.length,
  analyticsCompatibilityPreserved: true,
  productionReady: false,
} as const;
