jest.mock('node:fs', () => ({ ...jest.requireActual('node:fs'), readFileSync: jest.fn(() => 'fixture-token') }));
import { AlertsLedgerFactsService } from './alerts-ledger-facts.service';

const opening = { ruleId: 'rule-a', episodeId: 'episode-a', registryId: 'camera-a', openingAlertId: 'alert-a', sourceEventId: 'source-a' };
const fact = { tenantId: 'tenant-a', factId: 'fact-a', incidentId: 'incident-a', cameraId: 'camera-a', opening,
  eventId: 'event-a', sourceEventIds: ['source-a'], taskVersion: 2, eventType: 'operations.ledger.task.transition.v1', actorId: 'human-a', occurredAt: 10,
  action: 'resolve', evidenceRefs: { recordingId: 'recording-a' } };
function fixture() {
  let entry: any = null;
  const session = { withTransaction: jest.fn(async (fn: () => Promise<unknown>) => fn()), endSession: jest.fn() };
  const db = { startSession: jest.fn().mockResolvedValue(session) };
  const app = { ruleEpisodeSharesConnection: jest.fn(() => true), verifiedRuleEpisodeForTriage: jest.fn(async () => ({ ...opening, severity: 'high', siteId: 'site-a' })) };
  const journal = { ownerConnection: () => db, sharesConnection: jest.fn(() => true),
    appendInSession: jest.fn(async (input: any) => {
      if (entry) return { created: false, event: entry };
      entry = { revision: 1, incidentId: input.incidentId, cameraId: input.cameraId, ledgerFactDigest: input.ledgerFactDigest };
      return { created: true, event: entry };
    }) };
  const service = new AlertsLedgerFactsService(app as never, journal as never);
  return { service, app, journal, session };

}
describe('Alerts Ledger fact owner receipt', () => {
  it('accepts only its dedicated credential and rejects missing, shared or wrong tokens', () => {
    const f = fixture(); const previous = process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE;
    process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE = 'fixture';
    expect(() => f.service.authorizeLedgerFact('fixture-token')).not.toThrow();
    for (const token of [undefined, '', 'shared-generic-token', 'wrong'])
      expect(() => f.service.authorizeLedgerFact(token)).toThrow('LEDGER_FACT_AUTHORITY_UNAVAILABLE');
    delete process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE;
    expect(() => f.service.authorizeLedgerFact('fixture-token')).toThrow('LEDGER_FACT_AUTHORITY_UNAVAILABLE');
    if (previous !== undefined) process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE = previous;
  });
  it('commits one scoped journal fact and replays its original receipt', async () => {
    const f = fixture();
    const first = await f.service.accept(fact);
    expect(await f.service.accept(fact)).toEqual(first);
    expect(f.app.verifiedRuleEpisodeForTriage).toHaveBeenCalledTimes(2);
    expect(f.journal.appendInSession).toHaveBeenCalledTimes(2);
    expect(f.journal.appendInSession).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a', incidentId: 'incident-a', cameraId: 'camera-a', actorId: 'human-a', evidenceRefs: fact.evidenceRefs }), f.session);
  });
  it('rejects mismatched camera, owner opening and conflicting duplicate before a wrong journal write', async () => {
    const f = fixture();
    await expect(f.service.accept({ ...fact, cameraId: 'camera-b' })).rejects.toThrow('LEDGER_FACT_CAMERA_CONFLICT');
    f.app.verifiedRuleEpisodeForTriage.mockResolvedValueOnce({ ...opening, sourceEventId: 'changed', severity: 'high', siteId: 'site-a' });
    await expect(f.service.accept(fact)).rejects.toThrow('LEDGER_FACT_OPENING_CONFLICT');
    expect(f.journal.appendInSession).not.toHaveBeenCalled();
    await f.service.accept(fact);
    await expect(f.service.accept({ ...fact, action: 'verify' })).rejects.toThrow('LEDGER_FACT_JOURNAL_CONFLICT');
    expect(f.journal.appendInSession).toHaveBeenCalledTimes(2);
  });
});
