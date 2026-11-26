import { createInternalTcpClient } from '../common/internal-tcp-client';

export function createTicketingLedgerTcpClient() {
  if (process.env.OPERATIONS_LEDGER_TICKETING_TLS_ENABLED !== 'true' ||
      process.env.OPERATIONS_LEDGER_TICKETING_TLS_PORT !== '7441') return null;
  return createInternalTcpClient({
    hostEnvKeys: ['OPERATIONS_LEDGER_SERVICE_HOST', 'OPERATIONS_LEDGER_HOST'],
    portEnvKeys: ['OPERATIONS_LEDGER_TICKETING_TLS_PORT'],
    tlsEnabledEnvKeys: ['OPERATIONS_LEDGER_TICKETING_TLS_ENABLED'],
    tlsCaCertFile: process.env.OPERATIONS_LEDGER_TICKETING_CA_FILE?.trim() || undefined,
    defaultHost: 'operations-ledger-service',
  });
}
