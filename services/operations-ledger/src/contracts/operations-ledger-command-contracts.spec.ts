import {
  OPERATIONS_LEDGER_COMMANDS,
  OPERATIONS_LEDGER_EXTRACTION_CONTRACT,
} from './operations-ledger-command-contracts';

describe('operations ledger extraction contract', () => {
  it('declares all legacy operations ledger commands', () => {
    expect(OPERATIONS_LEDGER_COMMANDS).toHaveLength(21);
    expect(OPERATIONS_LEDGER_COMMANDS).toContain('operations.ledger.events');
    expect(OPERATIONS_LEDGER_COMMANDS).toContain('operations.ledger.reports.get');
    expect(OPERATIONS_LEDGER_COMMANDS).toContain('operations.ledger.lpr_visit_decision.record');
    expect(OPERATIONS_LEDGER_COMMANDS).toContain('operations.ledger.calibration_published');
  });

  it('keeps production readiness false after direct switch', () => {
    expect(OPERATIONS_LEDGER_EXTRACTION_CONTRACT).toMatchObject({
      ownerService: 'operations-ledger-service',
      privateDb: 'veyviz_operations_ledger',
      appUser: 'veyviz_operations_ledger_app',
      runtimeTrafficSwitched: true,
      analyticsCompatibilityPreserved: true,
      productionReady: false,
    });
  });
});
