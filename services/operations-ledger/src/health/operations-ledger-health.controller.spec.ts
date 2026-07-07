import { OperationsLedgerHealthController } from './operations-ledger-health.controller';

describe('OperationsLedgerHealthController', () => {
  const previousEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...previousEnv };
  });

  it('returns live pass without tenant data', () => {
    const result = new OperationsLedgerHealthController().live();
    expect(result.status).toBe('pass');
    expect(result.tenantSafety.tenantDataExposed).toBe(false);
  });

  it('marks ready and deep pass with private DB and traffic switch metadata', () => {
    process.env.OPERATIONS_LEDGER_MONGO_DB = 'veyviz_operations_ledger';
    process.env.OPERATIONS_LEDGER_MONGO_USER = 'veyviz_operations_ledger_app';
    process.env.OPERATIONS_LEDGER_TRAFFIC_SWITCHED = 'true';
    const controller = new OperationsLedgerHealthController();
    expect(controller.ready().status).toBe('pass');
    expect(controller.deep().status).toBe('pass');
  });
});
