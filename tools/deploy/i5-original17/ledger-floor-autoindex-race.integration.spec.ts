import { createConnection, type Connection } from 'mongoose';
import { OperationsLedgerOutboxEventEntity, OperationsLedgerOutboxEventSchema } from './models/operations-ledger-outbox-event.model';
const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;
const build = process.env.BUILD_ID?.replace(/-/g, '') ?? '';
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const connections: Connection[] = [];
async function waitFor(c: Connection, field: string) {
  for (let i = 0; i < 600; i++) { const row = await c.db!.collection('_fixture_barrier').findOne({ _id: 'job' } as any); if (row?.[field] === true) return; await sleep(50); }
  throw new Error('fixture_barrier_timeout_' + field);
}
(uri ? describe : describe.skip)('floor automatic indexes and native add-only Job — real Mongo', () => {
  afterAll(async () => {
    for (const c of connections) {
      const done = await c.db!.collection('_fixture_barrier').findOne({ _id: 'job' } as any);
      if (done?.done === true) await c.dropDatabase();
      await c.close();
    }
  }, 60000);
  for (const mode of ['auto', 'runner', 'overlap'] as const) {
    it(mode + ': both writers complete with exact indexes and no drops', async () => {
      const databaseName = `veyviz_floor_race_${build}_${mode}`;
      if (!/^veyviz_floor_race_[a-f0-9]{32}_(auto|runner|overlap)$/.test(databaseName)) throw new Error('Refusing non-fixture database');
      const c = await createConnection(uri!, { dbName: databaseName }).asPromise();
      connections.push(c);
      await c.db!.createCollection('operations_ledger_outbox_events');
      const collection = c.db!.collection('operations_ledger_outbox_events');
      await collection.createIndex({ sentinel: 1 }, { name: 'fixture_existing_sentinel' });
      expect(OperationsLedgerOutboxEventSchema.options.autoIndex).not.toBe(false);
      const model = () => c.model(OperationsLedgerOutboxEventEntity.name, OperationsLedgerOutboxEventSchema);
      if (mode === 'auto') await model().init();
      await c.db!.collection('_fixture_barrier').updateOne({ _id: 'ready' } as any, { $set: { ready: true } }, { upsert: true });
      if (mode === 'overlap') {
        await waitFor(c, 'planned');
        await model().init();
        await c.db!.collection('_fixture_barrier').updateOne({ _id: 'job' } as any, { $set: { modelIndexed: true } });
      }
      await waitFor(c, 'done');
      if (mode === 'runner') await model().init();
      const indexes = await collection.listIndexes().toArray();
      expect(indexes.find(x => x.name === 'fixture_existing_sentinel')?.key).toEqual({ sentinel: 1 });
      for (const [name, key, partial] of [
        ['operations_ledger_fact_reservation_lookup', { tenantId: 1, 'ledgerFactDelivery.body.cameraId': 1, 'ledgerFactDelivery.body.sourceEventIds': 1 }, { 'ledgerFactDelivery.body.cameraId': { $exists: true } }],
        ['operations_ledger_fact_reservation_state', { tenantId: 1, 'ledgerFactDelivery.state': 1 }, { 'ledgerFactDelivery.state': { $exists: true } }],
      ] as const) {
        const index = indexes.find(x => x.name === name)!;
        expect(index).toBeDefined();
        expect(Object.entries(index.key)).toEqual(Object.entries(key));
        expect(index.partialFilterExpression).toEqual(partial);
        // Mongo may report a Mongoose-created index with background:true; all other metadata stays strict.
        expect(!Object.prototype.hasOwnProperty.call(index, 'background') || index.background === true).toBe(true);
        expect(Object.keys(index).sort()).toEqual(['key', 'name', 'partialFilterExpression', 'v', ...(Object.prototype.hasOwnProperty.call(index, 'background') ? ['background'] : [])].sort());
      }
    }, 90000);
  }
});
