/* eslint-disable @typescript-eslint/no-explicit-any */
import { CamerasService } from './cameras.service';
import { cameraScopeUnitBoundary, fixtureAuthority } from './__fixtures__/camera-scope-command.fixture';

function createLeanExec<T>(value: T) {
  const exec = jest.fn().mockResolvedValue(value);
  const lean = jest.fn().mockReturnValue({ exec });
  return { lean, exec };
}

describe('CamerasService capability settings', () => {
  describe('authorized camera registration snapshot', () => {
    const body = { id: 'stable-registry', agentId: 'floor-a', cameraId: 'local-a', siteId: 'site-a', name: 'Renamed' };
    const setup = (initialZone: string | undefined = 'zone-a') => {
      const state: any = {
        camera: { ...body, _id: 'document-a', name: 'Original', labels: ['preserved'], permitted: false, ...(initialZone ? { zoneId: initialZone } : {}) },
        floor: { _id: 'floor-document-a', id: 'floor-a', siteId: 'site-a' },
        site: { _id: 'site-document-a', id: 'site-a', status: 'active' },
        zones: [{ _id: 'zone-document-a', id: 'zone-a', floorId: 'floor-a' }, { _id: 'zone-document-b', id: 'zone-b', floorId: 'floor-a' }],
      };
      const query = (get: () => unknown) => {
        const chain: any = { limit: jest.fn().mockReturnThis(), session: jest.fn().mockReturnThis(),
          lean: jest.fn().mockReturnThis(), exec: jest.fn(async () => get()) };
        return chain;
      };
      const model: any = {
        find: jest.fn(() => query(() => state.camera ? [{ ...state.camera }] : [])),
        findOne: jest.fn(() => query(() => state.camera ? { ...state.camera } : null)),
        findOneAndUpdate: jest.fn((_filter, update) => query(() => {
          state.camera = { ...state.camera, ...update.$set };
          for (const key of Object.keys(update.$unset ?? {})) delete state.camera[key];
          return { ...state.camera };
        })),
      };
      const boundary = cameraScopeUnitBoundary();
      const { session } = boundary;
      const outbox: any = { withTransaction: jest.fn(async (_label, operation) => operation(session)), appendCameraUpsert: jest.fn() };
      const sites: any = { assertActive: jest.fn() };
      const registry: any = { upsert: jest.fn() };
      const service = new CamerasService(model, registry, { requestRefresh: jest.fn() } as any,
        { record: jest.fn() } as any, outbox, sites,
        { find: jest.fn(() => query(() => [state.floor])) } as any,
        { find: jest.fn(({ id }) => query(() => state.zones.filter((zone: any) => zone.id === id))) } as any,
        { find: jest.fn(() => query(() => state.site ? [state.site] : [])) } as any, boundary.commands as never, boundary.remote as never);
      return { service, state, model, outbox, sites, registry, session, boundary };
    };

    it('fails closed before camera mutation when current authority is missing', async () => {
      const { service, model, boundary } = setup();
      const scope = await service.resolveWriteScope(body, 'tenant-a');
      await expect(service.upsert(body, 'tenant-a', 'actor-a', {}, undefined, scope)).rejects.toThrow('Camera authority is unavailable');
      expect(boundary.commands.reserve).not.toHaveBeenCalled();
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it.each([undefined, null, 'zone-b'])('preserves omitted zone and persists explicit zone %j under the stable ID', async (zoneId) => {
      const { service, model, state, session } = setup();
      const input = { ...body, ...(zoneId !== undefined ? { zoneId } : {}) };
      const scope = await service.resolveWriteScope(input, 'tenant-a');
      expect(scope.destination.zoneId).toBe(zoneId === null ? undefined : zoneId ?? 'zone-a');
      await service.upsert(input, 'tenant-a', 'actor-a', {}, undefined, scope, { ...fixtureAuthority, actorId: 'actor-a' });
      expect(state.camera.id).toBe('stable-registry');
      expect(state.camera.zoneId).toBe(scope.destination.zoneId);
      expect(state.camera.labels).toEqual(['preserved']); expect(state.camera.permitted).toBe(false);
      expect(model.findOneAndUpdate).toHaveBeenCalledWith(expect.objectContaining({
        tenantId: 'tenant-a', id: 'stable-registry', _id: 'document-a', siteId: 'site-a', agentId: 'floor-a', cameraId: 'local-a', zoneId: 'zone-a',
      }), expect.any(Object), expect.objectContaining({ upsert: false, session }));
    });

    it('supports an unassigned camera being assigned and a new registration', async () => {
      const { service, state, model } = setup(undefined);
      delete state.camera.zoneId;
      const assigned = { ...body, zoneId: 'zone-b' };
      await service.upsert(assigned, 'tenant-a', 'actor', {}, undefined, await service.resolveWriteScope(assigned, 'tenant-a'), { ...fixtureAuthority, actorId: 'actor' });
      expect(state.camera.zoneId).toBe('zone-b');
      state.camera = undefined;
      const scope = await service.resolveWriteScope(body, 'tenant-a');
      expect(scope.current).toBeUndefined();
      await service.upsert(body, 'tenant-a', 'actor', {}, undefined, scope, { ...fixtureAuthority, actorId: 'actor' });
      expect(model.findOneAndUpdate).toHaveBeenLastCalledWith({ tenantId: 'tenant-a', id: body.id }, expect.any(Object), expect.objectContaining({ upsert: true }));
    });

    it.each(['wrong-floor-zone', 'forged-site', 'unknown-zone', 'archived-site', 'duplicate-camera'])('rejects %s before mutation', async (variant) => {
      const { service, state, model } = setup();
      let input = { ...body, zoneId: 'zone-b' };
      if (variant === 'wrong-floor-zone') state.zones[1].floorId = 'other-floor';
      if (variant === 'forged-site') input = { ...input, siteId: 'foreign-site' };
      if (variant === 'unknown-zone') input.zoneId = 'foreign-zone';
      if (variant === 'archived-site') state.site = undefined;
      if (variant === 'duplicate-camera') model.find.mockReturnValue({ limit: () => ({ session: () => ({ lean: () => ({ exec: async () => [state.camera, state.camera] }) }) }) });
      await expect(service.resolveWriteScope(input, 'tenant-a')).rejects.toThrow();
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it.each(['camera-parent', 'camera-recreated', 'floor-parent', 'zone-parent', 'new-collision'])('rejects concurrent %s with no registry/outbox side effects', async (variant) => {
      const { service, state, model, registry, outbox } = setup();
      if (variant === 'new-collision') state.camera = undefined;
      const scope = await service.resolveWriteScope(body, 'tenant-a');
      if (variant === 'camera-parent') state.camera.zoneId = 'zone-b';
      if (variant === 'camera-recreated') state.camera._id = 'replacement-document';
      if (variant === 'floor-parent') state.floor.siteId = 'other-site';
      if (variant === 'zone-parent') state.zones[0].floorId = 'other-floor';
      if (variant === 'new-collision') state.camera = { ...body, _id: 'concurrent-document' };
      await expect(service.upsert(body, 'tenant-a', 'actor', {}, undefined, scope, fixtureAuthority)).rejects.toThrow();
      expect(model.findOneAndUpdate).not.toHaveBeenCalled(); expect(registry.upsert).not.toHaveBeenCalled();
      expect(outbox.appendCameraUpsert).not.toHaveBeenCalled();
    });

    it('requires an owner transaction and converts a conditional write miss to conflict', async () => {
      const { service, model, outbox, boundary } = setup();
      const scope = await service.resolveWriteScope(body, 'tenant-a');
      boundary.commands.apply.mockImplementationOnce(async (_block, _authorize, _cohort, mutation) => { await mutation(null as never); });
      await expect(service.upsert(body, 'tenant-a', 'actor', {}, undefined, scope, fixtureAuthority)).rejects.toThrow('requires an owner transaction');
      model.findOneAndUpdate.mockReturnValue(createLeanExec(null));
      await expect(service.upsert(body, 'tenant-a', 'actor', {}, undefined, scope, fixtureAuthority)).rejects.toThrow('identity or parents changed');
    });

    it.each([11000, 112])('converts owner write race %s to a conflict without projecting', async (code) => {
      const { service, model, registry, outbox } = setup();
      const scope = await service.resolveWriteScope(body, 'tenant-a');
      model.findOneAndUpdate.mockReturnValue({ lean: () => ({ exec: async () => { throw { code }; } }) });
      await expect(service.upsert(body, 'tenant-a', 'actor', {}, undefined, scope, fixtureAuthority)).rejects.toThrow('identity or parents changed');
      expect(registry.upsert).not.toHaveBeenCalled(); expect(outbox.appendCameraUpsert).not.toHaveBeenCalled();
    });
  });
  it('bounds registry keyset reads by tenant and site', async () => {
    const chain: any = { sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue([]) };
    const find = jest.fn().mockReturnValue(chain);
    const service = new CamerasService({ find } as never, undefined as never, undefined as never,
      undefined as never, undefined as never, undefined as never);
    await service.registryPage('tenant-a', 'site-a', 'camera-0999', 1000);
    expect(find).toHaveBeenCalledWith({ tenantId: 'tenant-a', siteId: 'site-a', id: { $gt: 'camera-0999' } });
    expect(chain.sort).toHaveBeenCalledWith({ id: 1 });
    expect(chain.limit).toHaveBeenCalledWith(1001);
  });
  it('keeps name order with unique tie-breakers for scoped camera pagination', async () => {
    const exec = jest.fn().mockResolvedValue([]);
    const query: any = { sort: jest.fn().mockReturnThis(), skip: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(), lean: jest.fn().mockReturnValue({ exec }) };
    const find = jest.fn().mockReturnValue(query);
    const service = new CamerasService({ find } as never, undefined as never, undefined as never,
      undefined as never, undefined as never, { assertActive: jest.fn().mockResolvedValue(undefined) } as never);
    await service.list({ siteId: 'site-a', page: 2, limit: 200 }, 'tenant-a');
    expect(find).toHaveBeenCalledWith({ tenantId: 'tenant-a', siteId: 'site-a' });
    expect(query.sort).toHaveBeenCalledWith({ name: 1, id: 1, _id: 1 });
    expect(query.skip).toHaveBeenCalledWith(200);
    expect(query.limit).toHaveBeenCalledWith(200);
  });
  it('looks up exact canonical or local references with tenant and optional agent scope while preserving the existing local camera filter', async () => {
    const exec = jest.fn().mockResolvedValue([]);
    const chain: any = { sort: jest.fn().mockReturnThis(), skip: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(), lean: jest.fn().mockReturnValue({ exec }) };
    const find = jest.fn().mockReturnValue(chain);
    const service = new CamerasService({ find } as never, undefined as never, undefined as never,
      undefined as never, undefined as never, { assertActive: jest.fn().mockResolvedValue(undefined) } as never);
    for (const agentId of ['agent-a', undefined]) {
      await expect(service.list({ cameraRef: 'exact-ref', agentId, page: 1, limit: 2 }, 'tenant-a'))
        .resolves.toEqual({ data: [], meta: { page: 1, limit: 2 } });
      expect(find).toHaveBeenLastCalledWith({ tenantId: 'tenant-a', ...(agentId ? { agentId } : {}),
        $or: [{ id: 'exact-ref' }, { cameraId: 'exact-ref' }] });
      expect(chain.skip).toHaveBeenLastCalledWith(0);
      expect(chain.limit).toHaveBeenLastCalledWith(2);
    }
    await service.list({ cameraId: 'local-only', agentId: 'agent-a' }, 'tenant-a');
    expect(find).toHaveBeenLastCalledWith({ tenantId: 'tenant-a', agentId: 'agent-a', cameraId: 'local-only' });
  });
  const createTopologySyncOutbox = () => ({
    withTransaction: jest.fn().mockRejectedValue(new Error('unexpected unguarded transaction')),
    appendCameraUpsert: jest.fn().mockResolvedValue(undefined),
    appendCameraDelete: jest.fn().mockResolvedValue(undefined),
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('records LNPR capability audit entries when the flag changes', async () => {
    const existingCamera = {
      id: 'agent-01-cam-01',
      tenantId: 'demo',
      agentId: 'agent-01',
      cameraId: 'cam-01',
      siteId: 'site-1',
      zoneId: 'zone-1',
      name: 'Gate Camera 01',
      permitted: true,
      rtspUrl: 'rtsp://gate',
      lnprEnabled: false,
      gateControlEnabled: false,
    };
    const updatedCamera = {
      ...existingCamera,
      lnprEnabled: true,
      lnprConfig: {
        enabled: true,
        updatedAt: 1_717_171_717_000,
        updatedBy: 'admin@example.com',
        updatedBySubject: 'admin-user',
      },
    };
    const findOne = createLeanExec(existingCamera);
    const findOneAndUpdate = createLeanExec(updatedCamera);
    const cameraModel: any = {
      findOne: jest.fn().mockReturnValue(findOne),
      findOneAndUpdate: jest.fn().mockReturnValue(findOneAndUpdate),
    };
    const aiRegistry = {
      upsert: jest.fn().mockResolvedValue(undefined),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    const runtimeConfigRefresh = {
      requestProcessorRefresh: jest.fn().mockResolvedValue(undefined),
      requestTranscoderRefresh: jest.fn().mockResolvedValue(undefined),
      requestRefresh: jest.fn().mockResolvedValue(undefined),
    };
    const policyAudit = {
      record: jest.fn().mockResolvedValue(undefined),
    };
    const topologySyncOutbox = createTopologySyncOutbox();
    jest.spyOn(Date, 'now').mockReturnValue(1_717_171_717_000);
    const boundary = cameraScopeUnitBoundary();

    const service = new CamerasService(
      cameraModel,
      aiRegistry as any,
      runtimeConfigRefresh as any,
      policyAudit as any,
      topologySyncOutbox as any,
     { assertActive: jest.fn().mockResolvedValue(undefined) } as never, undefined, undefined, undefined, boundary.commands as never, boundary.remote as never);

    const result = await service.upsert(
      {
        id: 'agent-01-cam-01',
        agentId: 'agent-01',
        cameraId: 'cam-01',
        siteId: 'site-1',
        zoneId: 'zone-1',
        name: 'Gate Camera 01',
        rtspUrl: 'rtsp://gate',
        lnprEnabled: true,
      },
      'demo',
      'admin-user',
      {
        requestId: 'req-123',
        sourceIp: '203.0.113.9',
        userAgent: 'jest',
      },
      'admin@example.com', undefined, { ...fixtureAuthority, actorId: 'admin-user' },
    );

    expect(cameraModel.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'demo', id: 'agent-01-cam-01' },
      expect.objectContaining({
        $set: expect.objectContaining({
          lnprEnabled: true,
          lnprConfig: {
            enabled: true,
            updatedAt: 1_717_171_717_000,
            updatedBy: 'admin@example.com',
            updatedBySubject: 'admin-user',
          },
        }),
      }),
      expect.objectContaining({ upsert: true, new: true, setDefaultsOnInsert: true }),
    );
    expect(policyAudit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'demo',
        actorId: 'admin-user',
        action: 'camera.lnpr.update',
        decision: 'allow',
        requestId: 'req-123',
        sourceIp: '203.0.113.9',
        userAgent: 'jest',
        context: expect.objectContaining({
          cameraId: 'agent-01-cam-01',
          previousEnabled: false,
          nextEnabled: true,
        }),
      }),
    );
    expect(topologySyncOutbox.appendCameraUpsert).toHaveBeenCalledWith(
      boundary.session,
      'demo',
      updatedCamera,
    );
    expect(result).toEqual(updatedCamera);
  });

  it('preserves existing LNPR settings when an upsert omits capability flags', async () => {
    const existingCamera = {
      id: 'agent-01-cam-01',
      tenantId: 'demo',
      agentId: 'agent-01',
      cameraId: 'cam-01',
      siteId: 'site-1',
      zoneId: 'zone-1',
      name: 'Gate Camera 01',
      permitted: true,
      rtspUrl: 'rtsp://gate',
      lnprEnabled: true,
      gateControlEnabled: false,
      lnprConfig: {
        enabled: true,
        updatedAt: 1_700_000_000_000,
        updatedBy: 'ops-user',
        updatedBySubject: 'ops-subject',
      },
    };
    const findOne = createLeanExec(existingCamera);
    const findOneAndUpdate = createLeanExec(existingCamera);
    const cameraModel: any = {
      findOne: jest.fn().mockReturnValue(findOne),
      findOneAndUpdate: jest.fn().mockReturnValue(findOneAndUpdate),
    };
    const policyAudit = {
      record: jest.fn().mockResolvedValue(undefined),
    };
    const topologySyncOutbox = createTopologySyncOutbox();
    const boundary = cameraScopeUnitBoundary();

    const service = new CamerasService(
      cameraModel,
      {
        upsert: jest.fn().mockResolvedValue(undefined),
        remove: jest.fn().mockResolvedValue(undefined),
      } as any,
      {
        requestProcessorRefresh: jest.fn().mockResolvedValue(undefined),
        requestTranscoderRefresh: jest.fn().mockResolvedValue(undefined),
        requestRefresh: jest.fn().mockResolvedValue(undefined),
      } as any,
      policyAudit as any,
      topologySyncOutbox as any,
     { assertActive: jest.fn().mockResolvedValue(undefined) } as never, undefined, undefined, undefined, boundary.commands as never, boundary.remote as never);

    await service.upsert(
      {
        id: 'agent-01-cam-01',
        agentId: 'agent-01',
        cameraId: 'cam-01',
        siteId: 'site-1',
        zoneId: 'zone-1',
        name: 'Gate Camera 01',
        rtspUrl: 'rtsp://gate',
      },
      'demo',
      'admin-user',
      {}, undefined, undefined, { ...fixtureAuthority, actorId: 'admin-user' },
    );

    expect(cameraModel.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'demo', id: 'agent-01-cam-01' },
      expect.objectContaining({
        $set: expect.objectContaining({
          lnprEnabled: true,
          gateControlEnabled: false,
          lnprConfig: existingCamera.lnprConfig,
        }),
      }),
      expect.objectContaining({ upsert: true }),
    );
    expect(policyAudit.record).not.toHaveBeenCalled();
  });

  it.each([
    [{}, ['gate'], false, 'zone-1'],
    [{ labels: [], permitted: true, zoneId: null }, [], true, undefined],
    [{ zoneId: 'zone-2' }, ['gate'], false, 'zone-2'],
  ])('preserves omitted settings and persists explicit updates: %j', async (input, labels, permitted, zoneId) => {
    let stored: Record<string, any> = {
      id: 'stable-registry-id', tenantId: 'demo', agentId: 'floor-a', cameraId: 'cam-1',
      siteId: 'site-1', name: 'Original', zoneId: 'zone-1', labels: ['gate'], permitted: false,
    };
    const cameraModel: any = {
      findOne: jest.fn().mockImplementation(() => createLeanExec({ ...stored })),
      findOneAndUpdate: jest.fn().mockImplementation((_filter, update) => {
        stored = { ...stored, ...update.$set };
        for (const key of Object.keys(update.$unset ?? {})) delete stored[key];
        return createLeanExec({ ...stored });
      }),
    };
    const aiRegistry = { upsert: jest.fn().mockResolvedValue(undefined) };
    const outbox = createTopologySyncOutbox();
    const boundary = cameraScopeUnitBoundary();
    const service = new CamerasService(cameraModel, aiRegistry as any,
      { requestRefresh: jest.fn().mockResolvedValue(undefined) } as any,
      { record: jest.fn().mockResolvedValue(undefined) } as any, outbox as any,
      { assertActive: jest.fn().mockResolvedValue(undefined) } as any, undefined, undefined, undefined, boundary.commands as never, boundary.remote as never);
    const result = await service.upsert({ id: 'stable-registry-id', agentId: 'floor-a',
      cameraId: 'cam-1', siteId: 'site-1', name: 'Renamed', ...input }, 'demo', 'system', {}, undefined, undefined, { ...fixtureAuthority, actorId: 'system' });
    expect(result).toMatchObject({ id: 'stable-registry-id', name: 'Renamed', labels, permitted });
    expect(result?.zoneId).toBe(zoneId);
    const update = cameraModel.findOneAndUpdate.mock.calls[0][1];
    if (!Object.prototype.hasOwnProperty.call(input, 'zoneId')) {
      expect(update.$set).not.toHaveProperty('zoneId');
      expect(update).not.toHaveProperty('$unset');
    }
    if ('zoneId' in input && input.zoneId === null) {
      expect(update.$unset).toEqual({ zoneId: '' });
      expect(result).not.toHaveProperty('zoneId');
    }
    expect(aiRegistry.upsert).toHaveBeenCalledWith(result);
    expect(outbox.appendCameraUpsert).toHaveBeenCalledWith(boundary.session, 'demo', result);
  });
});
