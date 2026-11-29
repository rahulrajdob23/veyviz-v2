import { TopologyReferenceValidationService } from './topology-reference-validation.service';

function model(result: unknown[]) {
  const query = {
    limit: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(result),
  };
  return { find: jest.fn().mockReturnValue(query), query };
}

function fixture(cameraRows = [{ id: 'camera-a', siteId: 'site-a', zoneId: 'zone-a' }]) {
  const agents = model([{ id: 'agent-a' }]);
  const cameras = model(cameraRows);
  const sites = model([{ id: 'site-a' }]);
  const zones = model([{ id: 'zone-a' }]);
  return {
    service: new TopologyReferenceValidationService(
      agents as never,
      cameras as never,
      sites as never,
      zones as never,
    ),
    agents,
    cameras,
    sites,
    zones,
  };
}

describe('TopologyReferenceValidationService AI camera scope proof', () => {
  it('issues a canonical route for the mapped agent when two agents report the same local camera ID', async () => {
    const camera = { id: 'registry-a', cameraId: 'camera-shared', agentId: 'agent-a', siteId: 'site-a', zoneId: 'zone-a' };
    const other = { ...camera, id: 'registry-b', agentId: 'agent-b' };
    const f = fixture([camera, other]);
    f.cameras.find.mockImplementation(({ tenantId, agentId, cameraId, siteId }) => {
      f.cameras.query.exec.mockResolvedValue([camera, other].filter(row =>
        tenantId === 'tenant-a' && row.agentId === agentId && row.cameraId === cameraId && row.siteId === siteId));
      return f.cameras.query;
    });
    const mapping = { cameraId: 'camera-shared', agentId: 'agent-a', siteId: 'site-a' };
    await expect(f.service.validateIdentityMappings('tenant-a', ['agent-a'], [mapping], true))
      .resolves.toEqual({ valid: true, canonicalCameraIds: ['registry-a'] });
    expect(f.cameras.find).toHaveBeenCalledWith({
      tenantId: 'tenant-a', agentId: 'agent-a', cameraId: 'camera-shared', siteId: 'site-a',
      permitted: { $ne: false }, siteArchived: { $ne: true },
    }, { id: 1 });
    await expect(f.service.validateIdentityMappings('tenant-b', ['agent-a'], [mapping], true))
      .rejects.toThrow('not registered for this tenant');
    f.sites.query.exec.mockResolvedValue([{ id: 'site-b' }]);
    await expect(f.service.validateIdentityMappings('tenant-a', ['agent-a'], [{ ...mapping, siteId: 'site-b' }], true))
      .rejects.toThrow('not registered for this tenant');
    f.sites.query.exec.mockResolvedValue([{ id: 'site-a' }]);
    await expect(f.service.validateIdentityMappings('tenant-a', ['agent-a'], [{ ...mapping, agentId: undefined }], true))
      .rejects.toThrow('one exact camera agent');
  });

  it('rejects ambiguous canonical camera rows within the same agent', async () => {
    const camera = { id: 'registry-a', cameraId: 'alias-a', agentId: 'agent-a', siteId: 'site-a', zoneId: 'zone-a' };
    const f = fixture([camera, { ...camera, id: 'registry-b' }]);
    await expect(f.service.validateIdentityMappings('tenant-a', ['agent-a'], [camera], true))
      .rejects.toThrow('Canonical AI camera is ambiguous');
  });

  it('resolves measurement work by canonical registry ID and an active complete parent graph', async () => {
    const camera = { id: 'registry-a', cameraId: 'alias-a', agentId: 'agent-a', siteId: 'site-a', zoneId: 'zone-a' };
    const f = fixture([camera]);
    await expect(f.service.resolveMeasurementWorkCamera('tenant-a', 'registry-a')).resolves.toEqual(camera);
    expect(f.cameras.find).toHaveBeenCalledWith({ tenantId: 'tenant-a', id: 'registry-a' });
    expect(f.agents.find).toHaveBeenCalledWith({ tenantId: 'tenant-a', id: 'agent-a', siteId: 'site-a' });
    expect(f.sites.find).toHaveBeenCalledWith({ tenantId: 'tenant-a', id: 'site-a', status: { $ne: 'archived' } });
    expect(f.cameras.find).toHaveBeenCalledWith({ tenantId: 'tenant-a', agentId: 'agent-a', cameraId: 'alias-a' });
    f.cameras.query.exec.mockResolvedValueOnce([camera]).mockResolvedValueOnce([camera, { ...camera, id: 'registry-b' }]);
    await expect(f.service.resolveMeasurementWorkCamera('tenant-a', 'registry-a')).rejects.toThrow('parents');
    for (const rows of [[], [camera, camera], [{ ...camera, permitted: false }], [{ ...camera, siteArchived: true }]]) {
      f.cameras.query.exec.mockResolvedValue(rows);
      await expect(f.service.resolveMeasurementWorkCamera('tenant-a', 'registry-a')).rejects.toThrow('unavailable or ambiguous');
    }
    f.cameras.query.exec.mockResolvedValue([camera]);
    f.sites.query.exec.mockResolvedValue([]);
    await expect(f.service.resolveMeasurementWorkCamera('tenant-a', 'registry-a')).rejects.toThrow('parents');
  });

  it('resolves zone creation from exactly one tenant floor and active site', async () => {
    const f = fixture();
    f.agents.query.exec.mockResolvedValue([{ id: 'floor-a', siteId: 'site-a' }]);
    await expect(f.service.resolvePermissionContext('tenant-a', { zoneCreation: { floorId: 'floor-a' } }, 'user'))
      .resolves.toEqual({ data: { siteId: 'site-a', cameraIds: [] } });
    expect(f.agents.find).toHaveBeenCalledWith({ tenantId: 'tenant-a', id: 'floor-a' });
    expect(f.sites.find).toHaveBeenCalledWith({ tenantId: 'tenant-a', id: 'site-a', status: { $ne: 'archived' } });
    expect(f.cameras.find).not.toHaveBeenCalled(); expect(f.zones.find).not.toHaveBeenCalled();
    for (const rows of [[], [{ id: 'floor-a' }], [{ id: 'floor-a', siteId: 'site-a' }, { id: 'floor-a', siteId: 'site-a' }]]) {
      f.agents.query.exec.mockResolvedValue(rows);
      await expect(f.service.resolvePermissionContext('tenant-a', { zoneCreation: { floorId: 'floor-a' } }, 'user')).resolves.toEqual({ data: null });
    }
    f.agents.query.exec.mockResolvedValue([{ id: 'floor-a', siteId: 'site-a' }]);
    for (const rows of [[], [{ id: 'site-a' }, { id: 'site-a' }]]) {
      f.sites.query.exec.mockResolvedValue(rows);
      await expect(f.service.resolvePermissionContext('tenant-a', { zoneCreation: { floorId: 'floor-a' } }, 'user')).resolves.toEqual({ data: null });
    }
  });

  it('refuses machine mixed and malformed zone creation contexts before native lookup', async () => {
    const f = fixture();
    for (const type of ['client', 'device'] as const)
      await expect(f.service.resolvePermissionContext('tenant-a', { zoneCreation: { floorId: 'floor-a' } }, type)).resolves.toEqual({ data: null });
    for (const selectors of [{ siteId: 'site-a' }, { zoneId: 'zone-a' }, { cameraId: 'camera-a' }, { siteUpsert: true as const }, { cameraRegistration: { agentId: 'floor-a' } }])
      await expect(f.service.resolvePermissionContext('tenant-a', { zoneCreation: { floorId: 'floor-a' }, ...selectors }, 'user')).resolves.toEqual({ data: null });
    await expect(f.service.resolvePermissionContext('tenant-a', { zoneCreation: { floorId: '' } }, 'user')).rejects.toThrow('floorId is required');
    expect(f.agents.find).not.toHaveBeenCalled(); expect(f.sites.find).not.toHaveBeenCalled();
  });
  it('distinguishes absent site-only user upserts from ambiguous and ordinary missing references', async () => {
    const f = fixture();
    f.sites.query.exec.mockResolvedValue([]);
    await expect(f.service.resolvePermissionContext('tenant-a', { siteId: 'new-site', siteUpsert: true }, 'user')).resolves.toEqual({ data: { siteId: 'new-site', zoneId: undefined, cameraIds: [], siteUpsert: true } });
    expect(f.sites.find).toHaveBeenCalledWith({ tenantId: 'tenant-a', id: 'new-site' });
    await expect(f.service.resolvePermissionContext('tenant-a', { siteId: 'new-site' }, 'user')).resolves.toEqual({ data: null });
    for (const type of ['client', 'device'] as const)
      await expect(f.service.resolvePermissionContext('tenant-a', { siteId: 'new-site', siteUpsert: true }, type)).resolves.toEqual({ data: null });
    for (const context of [
      { siteId: 'new-site', siteUpsert: true as const, cameraId: 'camera-a' },
      { siteId: 'new-site', siteUpsert: true as const, zoneId: 'zone-a' },
      { siteId: 'new-site', siteUpsert: true as const, cameraRegistration: { agentId: 'agent-a' } },
    ]) await expect(f.service.resolvePermissionContext('tenant-a', context, 'user')).resolves.toEqual({ data: null });
    f.sites.query.exec.mockResolvedValue([{ id: 'new-site' }, { id: 'new-site' }]);
    await expect(f.service.resolvePermissionContext('tenant-a', { siteId: 'new-site', siteUpsert: true }, 'user')).resolves.toEqual({ data: null });
    f.sites.query.exec.mockResolvedValue([{ id: 'new-site' }]);
    await expect(f.service.resolvePermissionContext('tenant-a', { siteId: 'new-site', siteUpsert: true }, 'user')).resolves.toEqual({ data: { siteId: 'new-site', zoneId: undefined, cameraIds: [] } });
  });
  it('resolves a new registration only through a unique tenant-owned parent graph', async () => {
    const f = fixture([]);
    f.agents.query.exec.mockResolvedValue([{ id: 'agent-a', siteId: 'site-a' }]);
    await expect(f.service.resolvePermissionContext('tenant-a', { siteId: 'site-a', cameraId: 'new-id', cameraRegistration: { agentId: 'agent-a' } }, 'user')).resolves.toEqual({ data: { siteId: 'site-a', zoneId: undefined, cameraIds: [] } });
    expect(f.cameras.find).toHaveBeenCalledWith({ tenantId: 'tenant-a', id: 'new-id' }, expect.any(Object));
    f.agents.query.exec.mockResolvedValue([{ id: 'agent-a', siteId: 'site-b' }]);
    await expect(f.service.resolvePermissionContext('tenant-a', { siteId: 'site-a', cameraId: 'new-id', cameraRegistration: { agentId: 'agent-a' } }, 'user')).resolves.toEqual({ data: null });
  });

  it('refuses registration upserts whose stored target has no canonical parent', async () => {
    const f = fixture([{ id: 'existing-id', siteId: 'site-b', zoneId: 'zone-a' }]);
    f.agents.query.exec.mockResolvedValue([{ id: 'agent-a', siteId: 'site-a' }]);
    await expect(f.service.resolvePermissionContext('tenant-a', { siteId: 'site-a', cameraId: 'existing-id', cameraRegistration: { agentId: 'agent-a' } }, 'user')).resolves.toEqual({ data: null });
  });

  it('keeps existing camera authority separate from a valid requested destination', async () => {
    const f = fixture([{ id: 'stable-camera', cameraId: 'cam-1', siteId: 'site-a',
      agentId: 'floor-a', zoneId: 'zone-a' }] as any);
    f.agents.query.exec.mockResolvedValueOnce([{ id: 'floor-b', siteId: 'site-b' }])
      .mockResolvedValueOnce([{ id: 'floor-a', siteId: 'site-a' }]);
    f.zones.query.exec.mockResolvedValueOnce([{ id: 'zone-b', floorId: 'floor-b' }])
      .mockResolvedValueOnce([{ id: 'zone-a', floorId: 'floor-a' }]);
    await expect(f.service.resolvePermissionContext('tenant-a', {
      siteId: 'site-b', zoneId: 'zone-b', cameraId: 'stable-camera',
      cameraRegistration: { agentId: 'floor-b' },
    }, 'user')).resolves.toEqual({ data: {
      siteId: 'site-a', zoneId: 'zone-a', cameraIds: ['stable-camera', 'cam-1'],
    } });
    expect(f.zones.find).toHaveBeenNthCalledWith(1, { tenantId: 'tenant-a', id: 'zone-b' });
    expect(f.sites.find).toHaveBeenNthCalledWith(1, {
      tenantId: 'tenant-a', id: 'site-b', status: { $ne: 'archived' },
    });
  });

  it('rejects a requested zone outside its floor before checking the existing camera', async () => {
    const f = fixture([]);
    f.agents.query.exec.mockResolvedValue([{ id: 'floor-a', siteId: 'site-a' }]);
    f.zones.query.exec.mockResolvedValue([{ id: 'zone-b', floorId: 'floor-b' }]);
    await expect(f.service.resolvePermissionContext('tenant-a', {
      siteId: 'site-a', zoneId: 'zone-b', cameraId: 'stable-camera',
      cameraRegistration: { agentId: 'floor-a' },
    }, 'user')).resolves.toEqual({ data: null });
    expect(f.cameras.find).not.toHaveBeenCalled();
  });

  it('keeps ordinary missing-camera reads and machine registration intents denied', async () => {
    const f = fixture([]);
    f.agents.query.exec.mockResolvedValue([{ id: 'agent-a', siteId: 'site-a' }]);
    await expect(f.service.resolvePermissionContext('tenant-a', { siteId: 'site-a', cameraId: 'new-id' }, 'user')).resolves.toEqual({ data: null });
    await expect(f.service.resolvePermissionContext('tenant-a', { siteId: 'site-a', cameraId: 'new-id', cameraRegistration: { agentId: 'agent-a' } }, 'device')).resolves.toEqual({ data: null });
  });
  it('refuses malformed permission selectors before looking up native records', async () => {
    const f = fixture();
    for (const context of [{ cameraId: '' }, { zoneId: 42 }, { siteId: [] }]) {
      await expect(f.service.resolvePermissionContext('tenant-a', context as any, 'user')).rejects.toThrow('is required');
    }
    expect(f.cameras.find).not.toHaveBeenCalled();
    expect(f.zones.find).not.toHaveBeenCalled();
    expect(f.sites.find).not.toHaveBeenCalled();
  });
  it('accepts only the unique current tenant camera and its existing site', async () => {
    const f = fixture();
    await expect(
      f.service.validateAiCameraScope('tenant-a', {
        cameraRef: 'camera-a',
        connectorAgentId: 'agent-a',
        scopeKind: 'site',
        scopeRef: 'site-a',
      }),
    ).resolves.toEqual({ valid: true });
    expect(f.cameras.find).toHaveBeenCalledWith(
      {
        tenantId: 'tenant-a',
        agentId: 'agent-a',
        $or: [{ id: 'camera-a' }, { cameraId: 'camera-a' }],
      },
      { id: 1, siteId: 1, zoneId: 1 },
    );
    expect(f.sites.find).toHaveBeenCalledWith({ tenantId: 'tenant-a', id: 'site-a' }, { id: 1 });
  });

  it('accepts the camera current zone only when that tenant owns the zone', async () => {
    const f = fixture();
    await expect(
      f.service.validateAiCameraScope('tenant-a', {
        cameraRef: 'camera-a',
        connectorAgentId: 'agent-a',
        scopeKind: 'zone',
        scopeRef: 'zone-a',
      }),
    ).resolves.toEqual({ valid: true });
    expect(f.zones.find).toHaveBeenCalledWith({ tenantId: 'tenant-a', id: 'zone-a' }, { id: 1 });
  });

  it('fails closed for stale, ambiguous, cross-tenant or missing scope references', async () => {
    const wrongSite = fixture([{ id: 'camera-a', siteId: 'site-b', zoneId: 'zone-a' }]);
    await expect(
      wrongSite.service.validateAiCameraScope('tenant-a', {
        cameraRef: 'camera-a',
        connectorAgentId: 'agent-a',
        scopeKind: 'site',
        scopeRef: 'site-a',
      }),
    ).resolves.toEqual({ valid: false });

    const ambiguous = fixture([
      { id: 'camera-a', siteId: 'site-a', zoneId: 'zone-a' },
      { id: 'camera-a-alias', siteId: 'site-a', zoneId: 'zone-a' },
    ]);
    await expect(
      ambiguous.service.validateAiCameraScope('tenant-a', {
        cameraRef: 'camera-a',
        connectorAgentId: 'agent-a',
        scopeKind: 'zone',
        scopeRef: 'zone-a',
      }),
    ).resolves.toEqual({ valid: false });

    const missingSite = fixture();
    missingSite.sites.query.exec.mockResolvedValue([]);
    await expect(
      missingSite.service.validateAiCameraScope('tenant-a', {
        cameraRef: 'camera-a',
        connectorAgentId: 'agent-a',
        scopeKind: 'site',
        scopeRef: 'site-a',
      }),
    ).resolves.toEqual({ valid: false });

    const missingZone = fixture();
    missingZone.zones.query.exec.mockResolvedValue([]);
    await expect(
      missingZone.service.validateAiCameraScope('tenant-a', {
        cameraRef: 'camera-a',
        connectorAgentId: 'agent-a',
        scopeKind: 'zone',
        scopeRef: 'zone-a',
      }),
    ).resolves.toEqual({ valid: false });
  });
});
