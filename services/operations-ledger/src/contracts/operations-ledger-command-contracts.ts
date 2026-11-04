import { OPERATIONS_LEDGER_COMMANDS } from '@veyviz/contracts';
export { OPERATIONS_LEDGER_COMMANDS };
export type { OperationsLedgerCommand } from '@veyviz/contracts';

export const OPERATIONS_LEDGER_PRIVATE_DB_TARGET = 'veyviz_operations_ledger';

export const OPERATIONS_LEDGER_EXTRACTION_CONTRACT = {
  ownerService: 'operations-ledger-service',
  privateDb: OPERATIONS_LEDGER_PRIVATE_DB_TARGET,
  appUser: 'veyviz_operations_ledger_app',
  commandCount: OPERATIONS_LEDGER_COMMANDS.length,
  analyticsCompatibilityPreserved: false,
  productionReady: true,
} as const;
