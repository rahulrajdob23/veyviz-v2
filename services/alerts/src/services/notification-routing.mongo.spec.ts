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
  beforeEach(async () => { await connection.model<NotificationRoutingEntity>(NotificationRoutingEntity.name).deleteMany({}); });
  const save = (tenant: string, contact = 'stage@example.test') => service.setSettings(tenant,
    { recipients: [{ id: 'operator', label: 'Operator', channel: 'email', contact }] });

  it('does not import or version a legacy book on decision reads; real saves distinguish A to B to A and tenants', async () => {
    const model = connection.model<NotificationRoutingEntity>(NotificationRoutingEntity.name);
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
    const model = connection.model<NotificationRoutingEntity>(NotificationRoutingEntity.name);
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
      await connection.model<NotificationRoutingEntity>(NotificationRoutingEntity.name).findOne({ tenantId: 'tenant-a' }).session(session).lean();
      await save('tenant-a', 'changed@example.test');
      expect(await service.assertVersionInSession(session, version)).toBe(false);
      await expect(session.commitTransaction()).rejects.toBeDefined();
    } finally {
      if (session.inTransaction()) await session.abortTransaction();
      await session.endSession();
    }
    expect(await connection.model<NotificationRoutingEntity>(NotificationRoutingEntity.name).findOne({ tenantId: 'tenant-a' }).lean())
      .toMatchObject({ routingRevision: 2, recipients: [{ contact: 'changed@example.test' }] });
  });
  it('records explicit consent with CAS and audit, and legacy saves revoke the binding', async () => {
    await save('tenant-a'); await save('tenant-b');
    const request = { recipientId: 'operator', principalId: 'human-a', consent: 'opted_in' as const, expectedRevision: 1, commandId: 'command-a' };
    expect((await service.readVersioned('tenant-a'))!.recipients[0].i4Binding).toBeUndefined();
    await expect(service.setI4Binding('tenant-a', request, 'admin-a')).resolves.toEqual({ revision: 2 });
    await expect(service.setI4Binding('tenant-a', request, 'admin-a')).resolves.toEqual({ revision: 2 });
    await expect(service.setI4Binding('tenant-a', { ...request, principalId: 'human-b' }, 'admin-a')).rejects.toThrow();
    await expect(service.setI4Binding('tenant-a', { ...request, commandId: 'other' }, 'admin-a')).rejects.toThrow();
    expect((await service.readVersioned('tenant-a'))!.recipients[0].i4Binding).toEqual({ principalId: 'human-a', consent: 'opted_in' });
    expect((await service.readVersioned('tenant-b'))!.recipients[0].i4Binding).toBeUndefined();
    expect(await connection.model<NotificationRoutingEntity>(NotificationRoutingEntity.name).findOne({ tenantId: 'tenant-a' }).lean()).toMatchObject({ i4BindingAudit: [{ actorId: 'admin-a', commandId: 'command-a' }] });
    await save('tenant-a');
    expect((await service.readVersioned('tenant-a'))!.recipients[0].i4Binding).toBeUndefined();
  });
  it('records explicit per-edge subscriptions under the existing revision and audit, with no legacy-write expansion', async () => {
    await save('tenant-a'); await save('tenant-b');
    const subscriptions={groupOpen:true,eventTypes:['person_down']};
    const request={recipientId:'operator',principalId:'human-a',consent:'opted_in' as const,subscriptions,expectedRevision:1,commandId:'edges-a'};
    await expect(service.setI4Binding('tenant-a',request,'admin-a')).resolves.toEqual({revision:2});
    await expect(service.setI4Binding('tenant-a',request,'admin-a')).resolves.toEqual({revision:2});
    await expect(service.setI4Binding('tenant-a',{...request,subscriptions:{...subscriptions,groupOpen:false}},'admin-a')).rejects.toThrow('notification_binding_command_conflict');
    await expect(service.setI4Binding('tenant-b',{...request,subscriptions:{groupOpen:true,eventTypes:['bad type']}},'admin-a')).rejects.toThrow('Invalid notification subscriptions');
    expect((await service.readVersioned('tenant-a'))!.recipients[0].i4Binding).toEqual({principalId:'human-a',consent:'opted_in',subscriptions});
    expect((await service.readVersioned('tenant-b'))!.recipients[0].i4Binding).toBeUndefined();
    const row=await connection.model<NotificationRoutingEntity>(NotificationRoutingEntity.name).findOne({tenantId:'tenant-a'}).lean();
    expect(row).toMatchObject({routingRevision:2,i4BindingAudit:[{commandId:'edges-a',actorId:'admin-a',subscriptions}]});
    await service.setSettings('tenant-a',{recipients:[{id:'operator',label:'Operator',channel:'email',contact:'stage@example.test',i4Binding:{principalId:'forged',consent:'opted_in',subscriptions}}]});
    expect((await service.readVersioned('tenant-a'))!.recipients[0].i4Binding).toBeUndefined();
  });
  it('admits only one concurrent binding write at the same tenant revision', async () => {
    await save('tenant-a');
    const base = { recipientId: 'operator', consent: 'opted_in' as const, expectedRevision: 1 };
    const results = await Promise.allSettled([
      service.setI4Binding('tenant-a', { ...base, principalId: 'user-a', commandId: 'cmd-a' }, 'admin-a'),
      service.setI4Binding('tenant-a', { ...base, principalId: 'user-b', commandId: 'cmd-b' }, 'admin-b'),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
    const row = await connection.model<NotificationRoutingEntity>(NotificationRoutingEntity.name).findOne({ tenantId: 'tenant-a' }).lean();
    expect(row).toMatchObject({ routingRevision: 2 });
    expect(row?.i4BindingAudit).toHaveLength(1);
  });
  it('replays a concurrent identical binding command without duplicating its audit record', async () => {
    await save('tenant-a');
    const body = { recipientId: 'operator', principalId: 'user-a', consent: 'opted_in' as const, expectedRevision: 1, commandId: 'same-command' };
    const values = await Promise.all([service.setI4Binding('tenant-a', body, 'admin-a'), service.setI4Binding('tenant-a', body, 'admin-a')]);
    expect(values).toEqual([{ revision: 2 }, { revision: 2 }]);
    const row = await connection.model<NotificationRoutingEntity>(NotificationRoutingEntity.name).findOne({ tenantId: 'tenant-a' }).lean();
    expect(row?.i4BindingAudit).toHaveLength(1);
  });
});
