import { LedgerDeadlineReceiptReader } from './ledger-deadline-receipt-reader';
import { policyHash } from '../response-policy/response-policy.contract';
import { ruleEpisodeHash } from '../dto/rule-episode.dto';
import { sourceFactId } from './source-owner/notification-source-owner.contract';

function fixture() {
  const body = { tenantId: 'tenant', factId: 'fact', incidentId: 'incident', cameraId: 'camera',
    opening: { ruleId: 'rule', episodeId: 'episode', registryId: 'camera', openingAlertId: 'alert', sourceEventId: 'source' },
    eventId: 'event', sourceEventIds: ['source'], taskVersion: 3, eventType: 'operations.ledger.task.acceptance-overdue.v1',
    actorId: 'operations-ledger-service', occurredAt: 10, action: 'overdue', evidenceRefs: {},
    deadline: { kind: 'acceptance', taskPolicyRevision: 'r1', taskCycleId: 'cycle', deadlineAt: 5 } };
  const source = { contractVersion: 'alerts.source-actionable.v1', id: sourceFactId('tenant', 'camera', 'alert', 'exact_type'), tenantId: 'tenant', registryId: 'camera',
    eventId: 'alert', incidentId: 'incident', typeKey: 'intrusion', severity: 'high', occurredAt: 1, edge: 'exact_type', causalActionId: 'action',
    sourceRevision: 2, routingAuthorityRef: 'routing', routingRevision: 1 };
  const receipt: any = { version: 1, body, bodyHash: policyHash(body), journalRevision: 3, openingSeverity: 'high' };
  const sourceRecord = { version: 1, fact: source, factHash: ruleEpisodeHash(source), cutover: { controlRecordId: 'control', controlHash: 'a'.repeat(64), writerGeneration: 1, throughJournalRevision: 1 } };
  const client = {}, session = { client, inTransaction: () => true };
  const query = (result: unknown) => ({ session() { return this; }, lean() { return this; }, exec: async () => result });
  const rows = { findOne: jest.fn((filter: any) => query({ data: filter.kind === 'i3.ledger-deadline-receipt' ? receipt : sourceRecord })) };
  const alert = { findOne: jest.fn(() => query({})) }, journal = { findOne: jest.fn(() => query({})) };
  const connection = { getClient: () => client, model: jest.fn((name: string) => name === 'AlertsResponsePolicyRecord' ? rows : name === 'AlertEntity' ? alert : journal) };
  const sources = { readCurrentInSession: jest.fn(async () => source) };
  return { reader: new LedgerDeadlineReceiptReader(connection as never, sources as never), tx: { session } as never, receipt, sources, rows, journal };
}

describe('Ledger historical receipt reader', () => {
  it('binds the stored receipt to original SOURCE and journal inside the owner transaction', async () => {
    const f = fixture();
    await expect(f.reader.read(f.tx, 'tenant', 'fact')).resolves.toMatchObject({ receipt: { body: { deadline: { taskCycleId: 'cycle', taskPolicyRevision: 'r1' } } } });
    expect(f.sources.readCurrentInSession).toHaveBeenCalledTimes(1);
    expect(f.journal.findOne).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant', incidentId: 'incident', cameraId: 'camera', revision: 3 }));
  });
  it('rejects a SOURCE that substitutes the native frame ID for the Alerts opening event', async () => {
    const f=fixture(); f.sources.readCurrentInSession.mockResolvedValueOnce({tenantId:'tenant',registryId:'camera',incidentId:'incident',eventId:'source',severity:'high',edge:'exact_type'} as never);
    await expect(f.reader.read(f.tx,'tenant','fact')).resolves.toBeNull();
  });
  it('holds tampered, foreign or impossible receipts before reading SOURCE', async () => {
    for (const mutation of ['hash', 'tenant', 'deadline']) {
      const f = fixture();
      if (mutation === 'hash') f.receipt.bodyHash = 'b'.repeat(64);
      if (mutation === 'tenant') { f.receipt.body.tenantId = 'other'; f.receipt.bodyHash = policyHash(f.receipt.body); }
      if (mutation === 'deadline') { f.receipt.body.deadline.deadlineAt = 11; f.receipt.bodyHash = policyHash(f.receipt.body); }
      await expect(f.reader.read(f.tx, 'tenant', 'fact')).resolves.toBeNull();
      expect(f.sources.readCurrentInSession).not.toHaveBeenCalled();
    }
  });
});
