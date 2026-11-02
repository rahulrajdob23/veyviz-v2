import { randomUUID } from 'node:crypto';
import { createConnection, type Connection } from 'mongoose';
import { NotificationRoutingEntity, NotificationRoutingSchema } from '../models/notification-routing.model';
import { AlertTypeEntity, AlertTypeSchema } from '../models/alert-type.model';
import { NotificationRoutingService } from './notification-routing.service';

const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri ? describe : describe.skip)('REAL Mongo notification routing revision and transaction fences', () => {
  let connection: Connection, service: NotificationRoutingService;
  const dbName = `i4_routing_${randomUUID().replaceAll('-', '')}`;
  beforeAll(async () => {
    connection = await createConnection(uri!, { dbName }).asPromise();
    const routing = connection.model(NotificationRoutingEntity.name, NotificationRoutingSchema);
    const types = connection.model(AlertTypeEntity.name, AlertTypeSchema);
    await Promise.all([routing.init(), types.init()]);
    service = new NotificationRoutingService(routing as never, types as never);
  });
  afterAll(async () => { await connection?.close(); });
  beforeEach(async () => { await connection.model(NotificationRoutingEntity.name).deleteMany({}); });
  const save = (tenant: string, contact = 'stage@example.test') => service.setSettings(tenant,
    { recipients: [{ id: 'operator', label: 'Operator', channel: 'email', contact }] });

  it('does not import or version a legacy book on decision reads; real saves distinguish A to B to A and tenants', async () => {
    const model = connection.model(NotificationRoutingEntity.name);
    await model.create({ tenantId: 'tenant-a', recipients: [] });
    expect(await service.readVersioned('tenant-a')).toBeNull();
    expect(await service.readVersioned('missing')).toBeNull();
    expect(await model.countDocuments()).toBe(1);
    await save('tenant-a'); const a = (await service.readVersioned('tenant-a'))!;
    await save('tenant-a', 'second@example.test'); await save('tenant-a');
    const again = (await service.readVersioned('tenant-a'))!;
    expect(again.routingAuthorityRef).toBe(a.routingAuthorityRef);
    expect([a.routingRevision, again.routingRevision]).toEqual([1, 3]);
    await save('tenant-b');
    expect((await service.readVersioned('tenant-b'))!.routingRevision).toBe(1);
    expect(await model.findOne({ tenantId: 'tenant-a' }).lean()).toMatchObject({ routingRevision: 3 });
  });

  it('fences the exact current owner revision and rejects stale, wrong owner and foreign session without writes', async () => {
    await save('tenant-a'); const first = (await service.readVersioned('tenant-a'))!;
    await save('tenant-a'); const current = (await service.readVersioned('tenant-a'))!;
    const session = await connection.startSession();
    try {
      await session.withTransaction(async () => {
        expect(await service.assertVersionInSession(session, first)).toBe(false);
        expect(await service.assertVersionInSession(session, { ...current, routingAuthorityRef: 'forged' })).toBe(false);
        expect(await service.assertVersionInSession(session, current)).toBe(true);
      });
    } finally { await session.endSession(); }
    const model = connection.model(NotificationRoutingEntity.name);
    expect(await model.findOne({ tenantId: 'tenant-a' }).lean()).toMatchObject({ routingUseFence: 1, routingRevision: 2 });
    const other = await createConnection(uri!, { dbName }).asPromise(), foreign = await other.startSession();
    try {
      await foreign.withTransaction(async () => { expect(await service.assertVersionInSession(foreign, current)).toBe(false); });
    } finally { await foreign.endSession(); await other.close(); }
    expect(await model.findOne({ tenantId: 'tenant-a' }).lean()).toMatchObject({ routingUseFence: 1, routingRevision: 2 });
  });

  it('an intervening settings save prevents a transaction with the old snapshot from committing its fence', async () => {
    await save('tenant-a'); const version = (await service.readVersioned('tenant-a'))!;
    const session = await connection.startSession(); session.startTransaction();
    try {
      await connection.model(NotificationRoutingEntity.name).findOne({ tenantId: 'tenant-a' }).session(session).lean();
      await save('tenant-a', 'changed@example.test');
      expect(await service.assertVersionInSession(session, version)).toBe(false);
      await expect(session.commitTransaction()).rejects.toBeDefined();
    } finally {
      if (session.inTransaction()) await session.abortTransaction();
      await session.endSession();
    }
    expect(await connection.model(NotificationRoutingEntity.name).findOne({ tenantId: 'tenant-a' }).lean())
      .toMatchObject({ routingRevision: 2, recipients: [{ contact: 'changed@example.test' }] });
  });
});
