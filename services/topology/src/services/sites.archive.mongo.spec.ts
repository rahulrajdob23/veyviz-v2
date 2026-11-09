import { createConnection } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { SiteEntity, SiteSchema } from '../models/site.model';
import { CameraEntity, CameraSchema } from '../models/camera.model';
import { AgentEntity, AgentSchema } from '../models/agent.model';
import { ZoneEntity, ZoneSchema } from '../models/zone.model';
import { TopologySyncEventEntity, TopologySyncEventSchema } from '../models/topology-sync-event.model';
import { SyncCounterEntity, SyncCounterSchema } from '../models/sync-counter.model';
import { SitesService } from './sites.service';
import { CamerasService } from './cameras.service';
import { AgentsService } from './agents.service';
import { ZonesService } from './zones.service';
import { TopologySyncOutboxService } from './topology-sync-outbox.service';
import { TopologyReferenceValidationService } from './topology-reference-validation.service';
import type { AiCameraRegistryService } from './ai-camera-registry.service';
import type { RuntimeConfigRefreshService } from './runtime-config-refresh.service';
import { GenericCameraScopeTenantGuardEntity, GenericCameraScopeTenantGuardSchema, GenericCameraScopeHeadEntity, GenericCameraScopeHeadSchema, GenericCameraScopeCommandEntity, GenericCameraScopeCommandSchema } from '../models/generic-camera-scope.model';
import { GenericCameraScopeCommandService } from './generic-camera-scope-command.service';

const uri = process.env.OPERATOR_FIRST_TEST_MONGO_URI;
(uri ? describe : describe.skip)('site archive with real Mongo owner transactions', () => {
  jest.setTimeout(30_000);
  async function fixture() {
    const connection = await createConnection(uri!, { dbName: `site_archive_${randomUUID().replaceAll('-', '')}` }).asPromise();
    const sites = connection.model(SiteEntity.name, SiteSchema);
    const cameras = connection.model(CameraEntity.name, CameraSchema);
    const agents = connection.model(AgentEntity.name, AgentSchema);
    const zones = connection.model(ZoneEntity.name, ZoneSchema);
    const events = connection.model(TopologySyncEventEntity.name, TopologySyncEventSchema);
    const counters = connection.model(SyncCounterEntity.name, SyncCounterSchema);
    const guards = connection.model(GenericCameraScopeTenantGuardEntity.name, GenericCameraScopeTenantGuardSchema);
    const heads = connection.model(GenericCameraScopeHeadEntity.name, GenericCameraScopeHeadSchema);
    const commands = connection.model(GenericCameraScopeCommandEntity.name, GenericCameraScopeCommandSchema);
    await Promise.all([sites, cameras, agents, zones, events, counters, guards, heads, commands].map((model) => model.init()));
    await sites.create([{ tenantId: 'tenant-a', id: 'site-a', name: 'Historical Site' }, { tenantId: 'tenant-b', id: 'site-a', name: 'Other tenant' }]);
    await agents.create({ tenantId: 'tenant-a', id: 'floor-a', siteId: 'site-a', name: 'Floor A', lastSeen: 1 });
    await zones.create({ tenantId: 'tenant-a', id: 'zone-a', floorId: 'floor-a', name: 'Zone A', bounds: { x: 0.5, y: 0.5, width: 0.1, height: 0.1 } });
    await cameras.create({ tenantId: 'tenant-a', id: 'camera-a', agentId: 'floor-a', cameraId: 'video-a', siteId: 'site-a', zoneId: 'zone-a', name: 'Camera A', rtspUrl: 'rtsp://example.invalid/a', permitted: true, lnprEnabled: true, enabledAiRuleIntents: ['queue_zone'], streamPolicy: { sdEnabled: true, aiHdEnabled: true, version: 7 } });
    const outbox = new TopologySyncOutboxService(events, counters, agents);
    const scopeCommands = new GenericCameraScopeCommandService(guards, heads, commands, cameras, sites, agents, zones, counters, outbox);
    // Wire-contract test double for the remote Alerts owner; the local command/guard is real Mongo.
    const ack = (input: any, state: 'blocked' | 'confirmed') => ({ version: input.version, tenantId: input.tenantId,
      commandId: input.commandId, requestHash: input.requestHash, cohortDigest: input.cohortDigest,
      members: input.members.map((member: any) => ({ registryId: member.registryId, requestedGeneration: member.generation,
        generation: member.generation, state, result: 'accepted' })) });
    const scopeAuthority = { block: jest.fn(async (input: any) => ack(input, 'blocked')), confirm: jest.fn(async (input: any) => ack(input, 'confirmed')) };
    const runtime = { requestRefresh: jest.fn().mockResolvedValue({ generation: 8 }), waitForAppliedGeneration: jest.fn().mockResolvedValue({ appliedGeneration: 8, targetStates: { acl: { state: 'Applied' }, processor: { state: 'Applied' }, transcoder: { state: 'Applied' } } }), confirmCameraWithdrawal: jest.fn().mockResolvedValue(false) };
    const ai = { upsert: jest.fn().mockResolvedValue(undefined) };
    const service = new SitesService(sites, agents, cameras, zones, outbox, ai as unknown as AiCameraRegistryService, runtime as unknown as RuntimeConfigRefreshService, scopeCommands, scopeAuthority as never);
    const recordingsArchive = jest.spyOn(service as unknown as { archiveRecordings(tenantId: string, siteId: string): Promise<{ state: 'pending' | 'applied'; uploadsExpireAt: number }> }, 'archiveRecordings')
      .mockResolvedValue({ state: 'applied', uploadsExpireAt: 0 });
    const actor = { id: 'admin-a', tenantId: 'tenant-a', principalType: 'user' as const };
    const siteAuthority = async (who: typeof actor) => {
      const row = await sites.findOne({ tenantId: 'tenant-a', id: 'site-a' }).lean().exec();
      return { principalType: 'user' as const, actorId: who.id, authorize: async () => true,
        expectedSite: row ? { exists: true, groupId: row.groupId, status: row.status } : { exists: false } };
    };
    const deleteSite = async (id: string, tenantId: string, who: typeof actor) => service.delete(id, tenantId, who, await siteAuthority(who));
    const upsertSite = async (input: Record<string, unknown>, tenantId: string, who: typeof actor, id: string) => service.upsert(input, tenantId, who, id, await siteAuthority(who));
    return { connection, sites, cameras, agents, zones, events, outbox, service, runtime, ai, actor, recordingsArchive, scopeCommands, scopeAuthority, deleteSite, upsertSite };
  }

  it('retains identities and historical membership, disables new activity, and does not call pending publication applied', async () => {
    const f = await fixture();
    try {
      const agentBefore = await f.agents.find({}).lean().exec();
      const zonesBefore = await f.zones.find({}).lean().exec();
      const otherBefore = await f.sites.findOne({ tenantId: 'tenant-b' }).lean().exec();
      const result = await f.deleteSite('site-a', 'tenant-a', f.actor);
      expect(result).toMatchObject({ id: 'site-a', status: 'archived', archivedBy: 'admin-a', archiveRuntime: { state: 'pending', generation: 8 } });
      expect(await f.agents.find({}).lean().exec()).toEqual(agentBefore);
      expect(await f.zones.find({}).lean().exec()).toEqual(zonesBefore);
      expect(await f.sites.findOne({ tenantId: 'tenant-b' }).lean().exec()).toEqual(otherBefore);
      expect(await f.cameras.findOne({ tenantId: 'tenant-a' }).lean().exec()).toMatchObject({ id: 'camera-a', cameraId: 'video-a', agentId: 'floor-a', siteId: 'site-a', zoneId: 'zone-a', permitted: false, siteArchived: true, lnprEnabled: false, enabledAiRuleIntents: [], streamPolicy: { sdEnabled: false, aiHdEnabled: false, version: 8 } });
      const journal = await f.events.find({}).sort({ seq: 1 }).lean().exec();
      expect(journal.map((row) => row.type)).toEqual(['topology.camera.upsert', 'topology.site.upsert']);
      expect(journal.some((row) => row.tombstone)).toBe(false);
      const references = new TopologyReferenceValidationService(f.agents, f.cameras, f.sites, f.zones);
      await expect(references.resolvePermissionContext('tenant-a', { cameraId: 'camera-a' }, 'user')).resolves.toMatchObject({ data: { siteId: 'site-a' } });
      await expect(references.validateAiCameraScope('tenant-a', { connectorAgentId: 'floor-a', cameraRef: 'camera-a', scopeKind: 'zone', scopeRef: 'zone-a' })).resolves.toEqual({ valid: false });
      await expect(f.service.assertActive('site-a', 'tenant-a')).rejects.toBeInstanceOf(ConflictException);
      const authority = { principalType: 'user' as const, actorId: 'admin-a', authorize: async () => true };
      const cameraWriter = new CamerasService(f.cameras, f.ai as unknown as AiCameraRegistryService, f.runtime as unknown as RuntimeConfigRefreshService, {} as never, f.outbox, f.service, f.agents, f.zones, f.sites, f.scopeCommands, f.scopeAuthority as never);
      await expect(cameraWriter.upsert({ id: 'camera-a', siteId: 'site-a', agentId: 'floor-a', cameraId: 'video-a', name: 'Re-enabled', permitted: true }, 'tenant-a', 'admin-a', {}, undefined, undefined, authority)).rejects.toBeInstanceOf(ConflictException);
      const agentWriter = new AgentsService(f.agents, f.cameras, f.zones, f.service, f.outbox, f.scopeCommands, f.scopeAuthority as never);
      await expect(agentWriter.create({ id: 'new-floor', siteId: 'site-a', name: 'New floor' }, 'tenant-a', { ...authority, expectedAgentSite: null })).rejects.toBeInstanceOf(ConflictException);
      const zoneWriter = new ZonesService(f.zones, f.cameras, f.outbox, f.service, f.agents, f.sites, f.scopeCommands, f.scopeAuthority as never);
      await expect(zoneWriter.upsert({ id: 'new-zone', floorId: 'floor-a', name: 'New zone', bounds: { x: 0, y: 0, width: 0.1, height: 0.1 } }, 'tenant-a', undefined, authority)).rejects.toBeInstanceOf(ConflictException);
      expect(await f.agents.countDocuments({ id: 'new-floor' })).toBe(0);
      expect(await f.zones.countDocuments({ id: 'new-zone' })).toBe(0);
      const firstArchiveTime = result.archivedAt;
      f.runtime.confirmCameraWithdrawal.mockResolvedValue(true);
      const settled = await f.deleteSite('site-a', 'tenant-a', { ...f.actor, id: 'second-admin' });
      expect(settled).toMatchObject({ archivedAt: firstArchiveTime, archivedBy: 'admin-a', archiveRuntime: { state: 'applied', generation: 8 } });
      expect(await f.events.countDocuments()).toBe(2);
    } finally { await f.connection.dropDatabase(); await f.connection.close(); }
  });

  it.each(['applied', 'failed', 'unpublished'] as const)('checks the persisted generation before repairing a %s withdrawal', async (previousState) => {
    const f = await fixture();
    try {
      let nextGeneration = 966;
      f.runtime.requestRefresh.mockImplementation(async () => ({ generation: nextGeneration++ }));
      f.runtime.waitForAppliedGeneration.mockRejectedValueOnce(new Error('initial apply timeout'));
      const pending = await f.deleteSite('site-a', 'tenant-a', f.actor);
      expect(pending.archiveRuntime).toMatchObject({ state: 'pending', runtimeApplied: false, generation: 966 });
      const camerasBefore = await f.cameras.find({}).lean().exec();
      if (previousState === 'failed') f.runtime.waitForAppliedGeneration.mockRejectedValueOnce(new Error('previous apply failed'));
      f.runtime.waitForAppliedGeneration.mockImplementation(async (_targets, generation) => ({ appliedGeneration: generation,
        targetStates: { acl: { state: 'Applied' }, processor: { state: 'Applied' }, transcoder: { state: 'Applied' } } }));
      f.runtime.confirmCameraWithdrawal.mockResolvedValue(true);
      if (previousState === 'unpublished') f.runtime.confirmCameraWithdrawal.mockResolvedValueOnce(false);
      const settled = await f.deleteSite('site-a', 'tenant-a', { ...f.actor, id: 'second-admin' });
      const expectedGeneration = previousState === 'applied' ? 966 : 967;
      expect(settled).toMatchObject({ archivedAt: pending.archivedAt, archivedBy: 'admin-a',
        archiveRuntime: { state: 'applied', runtimeApplied: true, generation: expectedGeneration, recordings: { state: 'applied', uploadsExpireAt: 0 } } });
      expect(f.runtime.requestRefresh).toHaveBeenCalledTimes(previousState === 'applied' ? 1 : 2);
      expect(f.runtime.waitForAppliedGeneration.mock.calls.map(([, generation]) => generation))
        .toEqual(previousState === 'applied' ? [966, 966] : [966, 966, 967]);
      expect(f.ai.upsert).toHaveBeenCalledTimes(previousState === 'applied' ? 1 : 2);
      expect(await f.cameras.find({}).lean().exec()).toEqual(camerasBefore);
      expect(await f.events.countDocuments()).toBe(2);
    } finally { await f.connection.dropDatabase(); await f.connection.close(); }
  });

  it('rolls back every retained row when an outbox append fails', async () => {
    const f = await fixture();
    try {
      const siteBefore = await f.sites.find({}).lean().exec();
      const cameraBefore = await f.cameras.find({}).lean().exec();
      jest.spyOn(f.outbox, 'appendCameraUpsert').mockRejectedValueOnce(new Error('injected owner journal failure'));
      await expect(f.deleteSite('site-a', 'tenant-a', f.actor)).rejects.toThrow('injected owner journal failure');
      expect(await f.sites.find({}).lean().exec()).toEqual(siteBefore);
      expect(await f.cameras.find({}).lean().exec()).toEqual(cameraBefore);
      expect(await f.events.countDocuments()).toBe(0);
      expect(f.ai.upsert).not.toHaveBeenCalled();
      expect(f.runtime.requestRefresh).not.toHaveBeenCalled();
      expect(f.recordingsArchive).not.toHaveBeenCalled();
    } finally { await f.connection.dropDatabase(); await f.connection.close(); }
  });

  it('refuses an active write from a snapshot started before archive publication', async () => {
    const f = await fixture();
    const session = await f.connection.startSession();
    try {
      session.startTransaction({ readConcern: { level: 'snapshot' } });
      expect(await f.sites.findOne({ tenantId: 'tenant-a', id: 'site-a' }).session(session).lean().exec()).not.toHaveProperty('status', 'archived');
      await f.deleteSite('site-a', 'tenant-a', f.actor);
      await expect(f.service.assertActive('site-a', 'tenant-a', session)).rejects.toMatchObject({ code: 112 });
      await session.abortTransaction();
      await expect(f.service.assertActive('site-a', 'tenant-a')).rejects.toBeInstanceOf(ConflictException);
      expect(await f.cameras.findOne({ tenantId: 'tenant-a' }).lean().exec()).toHaveProperty('permitted', false);
    } finally { if (session.inTransaction()) await session.abortTransaction(); await session.endSession(); await f.connection.dropDatabase(); await f.connection.close(); }
  });

  it('keeps runtime withdrawal independent of media outage and waits for upload expiry', async () => {
    const f = await fixture();
    try {
      f.runtime.confirmCameraWithdrawal.mockResolvedValue(true);
      f.recordingsArchive.mockRejectedValueOnce(new Error('owner unavailable'))
        .mockResolvedValue({ state: 'pending', uploadsExpireAt: Date.now() + 60_000 });
      const unavailable = await f.deleteSite('site-a', 'tenant-a', f.actor);
      expect(unavailable.archiveRuntime).toMatchObject({ state: 'pending', runtimeApplied: true });
      expect(unavailable.archiveRuntime?.recordings).toBeUndefined();
      const pending = await f.deleteSite('site-a', 'tenant-a', f.actor);
      expect(pending.archiveRuntime).toMatchObject({ state: 'pending', runtimeApplied: true, recordings: { state: 'pending' } });
      f.recordingsArchive.mockResolvedValue({ state: 'applied', uploadsExpireAt: 0 });
      const settled = await f.deleteSite('site-a', 'tenant-a', f.actor);
      expect(settled.archiveRuntime).toMatchObject({ state: 'applied', runtimeApplied: true, recordings: { state: 'applied', uploadsExpireAt: 0 } });
      expect(settled.archivedAt).toBe(pending.archivedAt);
      expect(f.runtime.requestRefresh).toHaveBeenCalledTimes(1);
      expect(await f.events.countDocuments()).toBe(2);
      await f.deleteSite('site-a', 'tenant-a', f.actor);
      expect(f.recordingsArchive).toHaveBeenCalledTimes(3);
    } finally { await f.connection.dropDatabase(); await f.connection.close(); }
  });

  it('downgrades legacy applied truth on media outage and retries only the missing barrier', async () => {
    const f = await fixture();
    try {
      f.runtime.confirmCameraWithdrawal.mockResolvedValue(true);
      await f.deleteSite('site-a', 'tenant-a', f.actor);
      await f.sites.updateOne({ tenantId: 'tenant-a', id: 'site-a' }, {
        $unset: { 'archiveRuntime.recordings': '', 'archiveRuntime.runtimeApplied': '' },
      }).exec();
      f.recordingsArchive.mockRejectedValueOnce(new Error('owner unavailable'));
      const pending = await f.deleteSite('site-a', 'tenant-a', f.actor);
      expect(pending.archiveRuntime).toMatchObject({ state: 'pending', runtimeApplied: true });
      expect(pending.archiveRuntime?.recordings).toBeUndefined();
      const settled = await f.deleteSite('site-a', 'tenant-a', f.actor);
      expect(settled.archiveRuntime).toMatchObject({ state: 'applied', recordings: { state: 'applied' } });
      expect(f.runtime.requestRefresh).toHaveBeenCalledTimes(1);
      expect(await f.events.countDocuments()).toBe(2);
    } finally { await f.connection.dropDatabase(); await f.connection.close(); }
  });

  it('creates a site-owned floor once, rejects stale or duplicate commands, and isolates tenants', async () => {
    const f = await fixture();
    try {
      const command = { name: 'Ground floor', expectedRevision: 0, commandId: randomUUID() };
      await expect(f.service.createFloor('tenant-a', 'site-a', command, { ...f.actor, id: 'a'.repeat(257) })).rejects.toThrow('authenticated site administrator');
      const first = await f.service.createFloor('tenant-a', 'site-a', command, f.actor);
      expect(first.data).toMatchObject({ revision: 1, floor: { name: 'Ground floor' } });
      expect(first.data.floor.id).not.toBe('floor-a');
      expect(await f.service.createFloor('tenant-a', 'site-a', command, f.actor)).toEqual(first);
      await expect(f.service.createFloor('tenant-a', 'site-a', command, { ...f.actor, id: 'other-admin' })).rejects.toBeInstanceOf(ConflictException);
      await expect(f.service.createFloor('tenant-a', 'site-a', { ...command, name: 'Changed' }, f.actor)).rejects.toBeInstanceOf(ConflictException);
      await expect(f.service.createFloor('tenant-a', 'site-a', { ...command, commandId: randomUUID() }, f.actor)).rejects.toBeInstanceOf(ConflictException);
      await expect(f.service.createFloor('tenant-a', 'site-a', { ...command, commandId: randomUUID(), expectedRevision: 1 }, f.actor)).rejects.toBeInstanceOf(ConflictException);
      expect((await f.service.readFloors('tenant-a', 'site-a')).data).toEqual({ revision: 1, floors: [first.data.floor] });
      expect((await f.service.readFloors('tenant-b', 'site-a')).data).toEqual({ revision: 0, floors: [] });
      const concurrent = await Promise.allSettled([
        f.service.createFloor('tenant-a', 'site-a', { name: 'Level one', expectedRevision: 1, commandId: randomUUID() }, f.actor),
        f.service.createFloor('tenant-a', 'site-a', { name: 'Level two', expectedRevision: 1, commandId: randomUUID() }, f.actor),
      ]);
      expect(concurrent.filter(result => result.status === 'fulfilled')).toHaveLength(1);
      expect(concurrent.filter(result => result.status === 'rejected')).toHaveLength(1);
      const floorsBeforeRename = (await f.service.readFloors('tenant-a', 'site-a')).data.floors;
      expect(floorsBeforeRename).toHaveLength(2);
      expect((await f.service.list('tenant-a')).data[0]).not.toHaveProperty('floorIdentities');
      const updated = await f.upsertSite({ name: 'Renamed' }, 'tenant-a', f.actor, 'site-a');
      expect(updated).not.toHaveProperty('floorIdentities');
      expect((await f.service.readFloors('tenant-a', 'site-a')).data.floors).toEqual(floorsBeforeRename);
      expect(await f.deleteSite('site-a', 'tenant-a', f.actor)).not.toHaveProperty('floorIdentities');
      await expect(f.service.readFloors('tenant-a', 'site-a')).rejects.toThrow('Site not found');
      await expect(f.service.createFloor('tenant-a', 'site-a', command, f.actor)).rejects.toThrow('Site not found');
    } finally { await f.connection.dropDatabase(); await f.connection.close(); }
  });

  it('returns one receipt for concurrent retries of the same floor command', async () => {
    const f = await fixture();
    try {
      const command = { name: 'Ground floor', expectedRevision: 0, commandId: randomUUID() };
      const results = await Promise.all([
        f.service.createFloor('tenant-a', 'site-a', command, f.actor),
        f.service.createFloor('tenant-a', 'site-a', command, f.actor),
      ]);
      expect(results[0]).toEqual(results[1]);
      expect((await f.service.readFloors('tenant-a', 'site-a')).data.floors).toEqual([results[0].data.floor]);
    } finally { await f.connection.dropDatabase(); await f.connection.close(); }
  });

  it('does not apply a pending floor command to a replaced site document', async () => {
    const f = await fixture();
    try {
      const owner = f.service as unknown as { activeFloorSite(tenantId: string, siteId: string): Promise<SiteEntity & { _id: unknown }> };
      const original = owner.activeFloorSite.bind(f.service);
      jest.spyOn(owner, 'activeFloorSite').mockImplementationOnce(async (tenantId, siteId) => {
        const before = await original(tenantId, siteId);
        await f.sites.deleteOne({ tenantId, id: siteId }).exec();
        await f.sites.create({ tenantId, id: siteId, name: 'Replacement' });
        return before;
      });
      await expect(f.service.createFloor('tenant-a', 'site-a', {
        name: 'Ground floor', expectedRevision: 0, commandId: randomUUID(),
      }, f.actor)).rejects.toBeInstanceOf(ConflictException);
      expect((await f.service.readFloors('tenant-a', 'site-a')).data).toEqual({ revision: 0, floors: [] });
    } finally { jest.restoreAllMocks(); await f.connection.dropDatabase(); await f.connection.close(); }
  });

  it('keeps a concurrently confirmed archive applied after a late pending reply', async () => {
    const f = await fixture();
    let release!: () => void;
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const wait = new Promise<void>(resolve => { release = resolve; });
    try {
      f.runtime.confirmCameraWithdrawal.mockResolvedValue(true);
      f.recordingsArchive.mockImplementationOnce(async () => {
        entered(); await wait;
        return { state: 'pending', uploadsExpireAt: Date.now() + 60_000 };
      });
      const delayed = f.deleteSite('site-a', 'tenant-a', f.actor);
      await started;
      expect((await f.deleteSite('site-a', 'tenant-a', f.actor)).archiveRuntime?.state).toBe('applied');
      release();
      expect((await delayed).archiveRuntime?.state).toBe('applied');
      expect(await f.events.countDocuments()).toBe(2);
    } finally { release(); await f.connection.dropDatabase(); await f.connection.close(); }
  });
});
