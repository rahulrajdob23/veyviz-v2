const mockDeadlineAppend = jest.fn(async () => undefined);
const mockDeadlineInSession = jest.fn(async (_tenant: string, _scope: string, _session: unknown, work: (tx: unknown) => Promise<unknown>) => work({ append: mockDeadlineAppend, get: async () => null }));
jest.mock('../response-policy/response-policy.store', () => ({ MongoResponsePolicyStore: jest.fn().mockImplementation(() => ({ inSession: mockDeadlineInSession })) }));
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
  const workspace = { sharesConnection: jest.fn(() => true), transaction: jest.fn(async (_tenant: string, fn: (session: unknown) => Promise<unknown>) => fn(session)) };
  const service = new AlertsLedgerFactsService(app as never, journal as never, workspace as never);
  return { service, app, journal, session, workspace };

}
describe('Alerts Ledger fact owner receipt', () => {
  it('retains a validated acceptance receipt inside the same owner transaction', async () => {
    mockDeadlineAppend.mockClear(); mockDeadlineInSession.mockClear();
    const f = fixture();
    const deadline = { ...fact, eventType: 'operations.ledger.task.acceptance-overdue.v1', actorId: 'operations-ledger-service', action: 'overdue',
      deadline: { kind: 'acceptance', taskPolicyRevision: 'r1', taskCycleId: 'cycle', deadlineAt: 5 } };
    await expect(f.service.accept(deadline)).resolves.toMatchObject({ accepted: true, revision: 1 });
    expect(mockDeadlineInSession).toHaveBeenCalledWith('tenant-a', expect.stringMatching(/^i3-ledger-deadline:/), f.session, expect.any(Function));
    expect(mockDeadlineAppend).toHaveBeenCalledWith('i3.ledger-deadline-receipt', expect.any(String),
      expect.objectContaining({ body: deadline, bodyHash: expect.any(String), journalRevision: 1, openingSeverity: 'high' }));
    await expect(f.service.accept({ ...deadline, deadline: { ...deadline.deadline, deadlineAt: 11 } })).rejects.toThrow('INVALID_LEDGER_FACT');
    await expect(f.service.accept({ ...deadline, actorId: 'human-a' })).rejects.toThrow('INVALID_LEDGER_FACT');
  });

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
  it('rejects a different workspace connection before any owner lookup or journal write', async () => {
    const f = fixture();
    f.workspace.sharesConnection.mockReturnValue(false);
    await expect(f.service.accept(fact)).rejects.toThrow('alerts_ledger_fact_models_require_same_mongo_connection');
    expect(f.workspace.transaction).not.toHaveBeenCalled();
    expect(f.app.verifiedRuleEpisodeForTriage).not.toHaveBeenCalled();
    expect(f.journal.appendInSession).not.toHaveBeenCalled();
  });
  it('does not consult the owner or append after the tenant fence rejects', async () => {
    const f = fixture();
    f.workspace.transaction.mockRejectedValueOnce(new Error('ALERTS_WORKSPACE_PURGED'));
    await expect(f.service.accept(fact)).rejects.toThrow('ALERTS_WORKSPACE_PURGED');
    expect(f.app.verifiedRuleEpisodeForTriage).not.toHaveBeenCalled();
    expect(f.journal.appendInSession).not.toHaveBeenCalled();
  });
  it('commits one scoped journal fact and replays its original receipt', async () => {
    const f = fixture();
    const first = await f.service.accept(fact);
    expect(await f.service.accept(fact)).toEqual(first);
    expect(f.app.verifiedRuleEpisodeForTriage).toHaveBeenCalledTimes(2);
    expect(f.journal.appendInSession).toHaveBeenCalledTimes(2);
    expect(f.journal.appendInSession).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a', incidentId: 'incident-a', cameraId: 'camera-a', actorId: 'human-a', evidenceRefs: fact.evidenceRefs }), f.session);
  });
  it('keeps physical camera identity while authorizing against canonical registry', async () => {
    const f = fixture();
    const distinct = { ...fact, cameraId: 'display-camera-a', registryId: 'camera-a' };
    await expect(f.service.accept(distinct)).resolves.toMatchObject({ accepted: true });
    expect(f.app.verifiedRuleEpisodeForTriage).toHaveBeenCalledWith(expect.objectContaining({ registryId: 'camera-a' }), f.session);
    expect(f.journal.appendInSession).toHaveBeenCalledWith(expect.objectContaining({ cameraId: 'camera-a', ledgerCameraId: 'display-camera-a' }), f.session);
    await expect(f.service.accept({ ...distinct, registryId: 'foreign-camera' })).rejects.toThrow('LEDGER_FACT_CAMERA_CONFLICT');
    await expect(f.service.accept({ ...distinct, unexpected: 'field' })).rejects.toThrow('INVALID_LEDGER_FACT');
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
