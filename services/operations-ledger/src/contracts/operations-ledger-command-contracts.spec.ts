import {
  OPERATIONS_LEDGER_COMMANDS,
  OPERATIONS_LEDGER_EXTRACTION_CONTRACT,
} from './operations-ledger-command-contracts';

describe('operations ledger extraction contract', () => {
  it('declares the complete owner command surface', () => {
    expect(OPERATIONS_LEDGER_COMMANDS).toHaveLength(24);
    expect(OPERATIONS_LEDGER_COMMANDS).toContain('operations.ledger.events');
    expect(OPERATIONS_LEDGER_COMMANDS).toContain('operations.ledger.reports.get');
    expect(OPERATIONS_LEDGER_COMMANDS).toContain('operations.ledger.lpr_visit_decision.record');
    expect(OPERATIONS_LEDGER_COMMANDS).toContain('operations.ledger.areas.upsert');
    expect(OPERATIONS_LEDGER_COMMANDS).toContain('operations.ledger.calibration_published');
    expect(OPERATIONS_LEDGER_COMMANDS).toContain('operations.ledger.analytics_events.publish');
    expect(OPERATIONS_LEDGER_COMMANDS).toContain('operations.ledger.outbox.replay');
  });

  it('declares the owner service authoritative after migration', () => {
    expect(OPERATIONS_LEDGER_EXTRACTION_CONTRACT).toMatchObject({
      ownerService: 'operations-ledger-service',
      privateDb: 'veyviz_operations_ledger',
      appUser: 'veyviz_operations_ledger_app',
      analyticsCompatibilityPreserved: false,
      productionReady: true,
    });
  });
});
