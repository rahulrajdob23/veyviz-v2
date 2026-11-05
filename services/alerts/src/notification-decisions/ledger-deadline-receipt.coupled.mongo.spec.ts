// Cloud-only: real Mongo receipt/journal transaction; SOURCE and opening checks are explicit fixture boundaries.
import { createConnection, type Connection } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { AlertEntity, AlertSchema } from '../models/alert.model';
import { AlertsIncidentJournalEntity, AlertsIncidentJournalSchema, AlertsIncidentJournalCursorEntity, AlertsIncidentJournalCursorSchema } from '../models/alerts-incident-journal.model';
import { AlertsIncidentJournalService } from '../services/alerts-incident-journal.service';
import { AlertsLedgerFactsService } from '../services/alerts-ledger-facts.service';
import { RESPONSE_POLICY_MODEL, ResponsePolicyRecordSchema, MongoResponsePolicyStore } from '../response-policy/response-policy.store';
import { LedgerDeadlineReceiptReader } from './ledger-deadline-receipt-reader';
import { sourceFactId, SOURCE_FACT_KIND, sourceControlPolicyId } from './source-owner/notification-source-owner.contract';
import { ruleEpisodeHash } from '../dto/rule-episode.dto';

const uri = (() => { const value = process.env.ALERTS_INTEGRATION_MONGO_URI; if (!value || !process.env.BUILD_ID) throw new Error('owned_cloud_mongo_required'); return value; })();
describe('Ledger deadline receipt real Mongo transaction', () => {
  const dbName = `i3_ledger_receipt_${randomUUID().replaceAll('-', '')}`;
  let connection: Connection;
  const opening = { ruleId: 'rule', episodeId: 'episode', registryId: 'camera', openingAlertId: 'alert', sourceEventId: 'source' };
  const body = { tenantId: 'tenant', factId: 'fact', incidentId: 'incident', cameraId: 'camera', opening, eventId: 'event', sourceEventIds: ['source'],
    taskVersion: 3, eventType: 'operations.ledger.task.acceptance-overdue.v1', actorId: 'operations-ledger-service', occurredAt: 10, action: 'overdue', evidenceRefs: {},
    deadline: { kind: 'acceptance', taskPolicyRevision: 'r1', taskCycleId: 'cycle', deadlineAt: 5 } };
  const source = { contractVersion: 'alerts.source-actionable.v1', id: sourceFactId('tenant', 'camera', 'source', 'exact_type'), tenantId: 'tenant', registryId: 'camera',
    eventId: 'source', incidentId: 'incident', typeKey: 'intrusion', severity: 'high', occurredAt: 1, edge: 'exact_type', causalActionId: 'action',
    sourceRevision: 2, routingAuthorityRef: 'routing', routingRevision: 1 };
  beforeAll(async () => {
    connection = await createConnection(uri, { dbName }).asPromise();
    const hello = await connection.db!.admin().command({ hello: 1 }); if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('replica required');
    await connection.model(RESPONSE_POLICY_MODEL, ResponsePolicyRecordSchema).createIndexes();
    await connection.model(AlertEntity.name, AlertSchema).createIndexes();
    await connection.model(AlertsIncidentJournalEntity.name, AlertsIncidentJournalSchema).createIndexes();
    await connection.model(AlertsIncidentJournalCursorEntity.name, AlertsIncidentJournalCursorSchema).createIndexes();
  }, 30000);
  afterAll(async () => { if (connection) { try { if (connection.name !== dbName || !/^i3_ledger_receipt_[a-f0-9]{32}$/.test(dbName)) throw new Error('foreign cleanup refused'); await connection.dropDatabase(); } finally { await connection.close(); } } });
  it('persists an immutable receipt with its journal event and rejects changed replay', async () => {
    const journal = new AlertsIncidentJournalService(connection.model(AlertsIncidentJournalEntity.name) as never, connection.model(AlertsIncidentJournalCursorEntity.name) as never);
    const app = { ruleEpisodeSharesConnection: () => true, verifiedRuleEpisodeForTriage: async () => ({ ...opening, severity: 'high', siteId: 'site' }) };
    const workspace = { sharesConnection: () => true, transaction: async (_tenant: string, work: (session: any) => Promise<unknown>) => {
      const session = await connection.startSession(); try { return await session.withTransaction(() => work(session)); } finally { await session.endSession(); }
    } };
    const service = new AlertsLedgerFactsService(app as never, journal, workspace as never);
    const first = await service.accept(body); expect(await service.accept(body)).toEqual(first);
    await expect(service.accept({ ...body, deadline: { ...body.deadline, taskCycleId: 'foreign-cycle' } })).rejects.toThrow('LEDGER_FACT_JOURNAL_CONFLICT');
    expect(await connection.model(AlertsIncidentJournalEntity.name).countDocuments({ tenantId: 'tenant' })).toBe(1);
    const records = connection.model(RESPONSE_POLICY_MODEL);
    expect(await records.countDocuments({ tenantId: 'tenant', kind: 'i3.ledger-deadline-receipt' })).toBe(1);
    await records.create({ tenantId: 'tenant', policyId: sourceControlPolicyId('tenant'), kind: SOURCE_FACT_KIND, key: source.id,
      data: { version: 1, fact: source, factHash: ruleEpisodeHash(source), cutover: { controlRecordId: 'control', controlHash: 'a'.repeat(64), writerGeneration: 1, throughJournalRevision: 1 } } });
    await connection.model(AlertEntity.name).collection.insertOne({ tenantId: 'tenant', id: 'source', incidentId: 'incident', cameraId: 'camera', incidentJournalRevision: 2, type: 'intrusion', severity: 'high', ts: 1, siteId: 'site' });
    const reader = new LedgerDeadlineReceiptReader(connection, { readCurrentInSession: async () => source as never });
    const store = new MongoResponsePolicyStore(connection);
    const read = await store.transaction('tenant', 'test-policy', tx => reader.read(tx, 'tenant', 'fact'));
    expect(read?.receipt.body.deadline).toMatchObject({ taskCycleId: 'cycle', taskPolicyRevision: 'r1', deadlineAt: 5 });
    expect(await store.transaction('tenant', 'test-policy', tx => reader.read(tx, 'other', 'fact'))).toBeNull();
  }, 30000);
});
