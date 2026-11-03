import { randomUUID } from 'node:crypto';
import { createConnection, type Connection, type Model } from 'mongoose';
import { LedgerFactDispatcher } from './services/ledger-fact-dispatcher';
import { OperationsLedgerOutboxEventEntity, OperationsLedgerOutboxEventSchema } from './models/operations-ledger-outbox-event.model';
import { OperationsAlertTriageTransitionEntity, OperationsAlertTriageTransitionSchema } from './models/operations-alert-triage-transition.model';

const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;
const databaseName = `veyviz_floor_no_index_${randomUUID().replace(/-/g, '')}`;
(uri ? describe : describe.skip)('compatible Ledger floor while reservation indexes build — real Mongo', () => {
  let connection: Connection;
  let outbox: Model<OperationsLedgerOutboxEventEntity>;
  let transitions: Model<OperationsAlertTriageTransitionEntity>;
  const prior = process.env.LEDGER_FACT_RESERVATIONS_ENABLED;
  beforeAll(async () => {
    if (!/^veyviz_floor_no_index_[a-f0-9]{32}$/.test(databaseName)) throw new Error('Refusing non-fixture database');
    connection = await createConnection(uri!, { dbName: databaseName, autoIndex: false, autoCreate: false }).asPromise();
    outbox = connection.model(OperationsLedgerOutboxEventEntity.name, OperationsLedgerOutboxEventSchema);
    transitions = connection.model(OperationsAlertTriageTransitionEntity.name, OperationsAlertTriageTransitionSchema);
    await outbox.createCollection();
    await transitions.createCollection();
  }, 60000);
  afterAll(async () => {
    if (prior === undefined) delete process.env.LEDGER_FACT_RESERVATIONS_ENABLED;
    else process.env.LEDGER_FACT_RESERVATIONS_ENABLED = prior;
    if (connection) { await connection.dropDatabase(); await connection.close(); }
  }, 60000);
  it('leaves an unreserved pending fact untouched and sends nothing before both indexes exist', async () => {
    process.env.LEDGER_FACT_RESERVATIONS_ENABLED = 'false';
    const eventType = 'operations.ledger.task.transition.v1';
    await outbox.create({ id: 'fact-a', tenantId: 'tenant-a', eventId: 'event-a', eventType,
      sourceService: 'operations-ledger', direction: 'outbound', idempotencyKey: 'fact-a', status: 'pending',
      availableAt: new Date(0), envelope: { tenantId: 'tenant-a', eventId: 'event-a', eventType,
        cameraId: 'camera-a', sourceEventIds: ['source-a'], actorId: 'operator-a', taskVersion: 2,
        action: 'resolve', occurredAt: 1000 } });
    const collection = connection.db!.collection('operations_ledger_outbox_events');
    expect((await collection.listIndexes().toArray()).map(x => x.name)).toEqual(['_id_']);
    const send = jest.fn();
    const dispatcher = new LedgerFactDispatcher(outbox, transitions) as any;
    dispatcher.client = { send };
    expect(await dispatcher.dispatchOne()).toBe(false);
    expect(send).not.toHaveBeenCalled();
    const row = await outbox.findOne({ id: 'fact-a' }).lean();
    expect(row?.status).toBe('pending');
    expect(row?.attempts).toBe(0);
    expect(row?.ledgerFactDelivery).toBeUndefined();
    await collection.createIndex({ tenantId: 1, 'ledgerFactDelivery.body.cameraId': 1, 'ledgerFactDelivery.body.sourceEventIds': 1 },
      { name: 'operations_ledger_fact_reservation_lookup', partialFilterExpression: { 'ledgerFactDelivery.body.cameraId': { $exists: true } } });
    await collection.createIndex({ tenantId: 1, 'ledgerFactDelivery.state': 1 },
      { name: 'operations_ledger_fact_reservation_state', partialFilterExpression: { 'ledgerFactDelivery.state': { $exists: true } } });
    const indexes = await collection.listIndexes().toArray();
    expect(indexes.find(x => x.name === 'operations_ledger_fact_reservation_lookup')).toMatchObject({ key: { tenantId: 1, 'ledgerFactDelivery.body.cameraId': 1, 'ledgerFactDelivery.body.sourceEventIds': 1 }, partialFilterExpression: { 'ledgerFactDelivery.body.cameraId': { $exists: true } } });
    expect(indexes.find(x => x.name === 'operations_ledger_fact_reservation_state')).toMatchObject({ key: { tenantId: 1, 'ledgerFactDelivery.state': 1 }, partialFilterExpression: { 'ledgerFactDelivery.state': { $exists: true } } });
    expect(send).not.toHaveBeenCalled();
  }, 60000);
});
