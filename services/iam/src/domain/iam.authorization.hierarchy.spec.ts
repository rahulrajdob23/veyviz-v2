import { of } from 'rxjs';
import { IamService, PermissionResolveContext } from './iam.service';
import { TopologyCameraReferencesClient } from '../clients/topology-camera-references.client';
import { TopologyReferenceValidationService } from '../../../topology/src/services/topology-reference-validation.service';

// Pure model fixtures; no identities or grants are created in a retained store.
function fixture(scope = 'site', scopeId = 'site-a', constraints?: Record<string, unknown>, permissionId: string | string[] = 'camera.streams.read') {
  const rows: Record<string, Array<Record<string, unknown>>> = {
    agents: [{ tenantId: 'tenant-a', id: 'floor-a', siteId: 'site-a' }],
    cameras: [{ tenantId: 'tenant-a', id: 'camera-a', cameraId: 'alias-a', agentId: 'floor-a', siteId: 'site-a', zoneId: 'zone-a' }],
    sites: [{ tenantId: 'tenant-a', id: 'site-a' }, { tenantId: 'tenant-a', id: 'site-b' }],
    zones: [{ tenantId: 'tenant-a', id: 'zone-a', floorId: 'floor-a' }, { tenantId: 'tenant-a', id: 'empty-zone', floorId: 'floor-a' }],
  };
  const matches = (row: Record<string, unknown>, filter: Record<string, unknown>): boolean =>
    Object.entries(filter).every(([key, value]) => key === '$or'
      ? (value as Record<string, unknown>[]).some((part) => matches(row, part))
      : value && typeof value === 'object' && '$ne' in value ? row[key] !== (value as { $ne: unknown }).$ne : row[key] === value);
  const model = (name: string) => ({ find: jest.fn((filter) => ({ limit: () => ({ lean: () => ({
    exec: async () => rows[name].filter((row) => matches(row, filter)).slice(0, 2),
  }) }) })) });
  const topology = new TopologyReferenceValidationService(model('agents') as never, model('cameras') as never,
    model('sites') as never, model('zones') as never);
  const references = new TopologyCameraReferencesClient();
  const send = jest.fn((_command, payload) => of(topology.resolvePermissionContext(payload.tenantId, payload.context, payload.principalType)));
  // firstValueFrom unwraps an Observable<Promise> through await in the real client.
  (references as any).getClient = () => ({ send });
  const find = (result: unknown) => ({ find: jest.fn(() => ({ lean: () => ({ exec: async () => result }) })) });
  const bindings = [{ tenantId: 'tenant-a', principalId: 'viewer-a', principalType: 'user', roleId: 'role-a', scope, scopeId, constraints }];
  const bindingModel = { find: jest.fn((filter: Record<string, unknown>) => ({ lean: () => ({
    exec: async () => bindings.filter((binding) => matches(binding, filter)),
  }) })) };
  const iam = new IamService({} as never, {} as never,
    find((Array.isArray(permissionId) ? permissionId : [permissionId]).map((id) => ({ roleId: 'role-a', permissionId: id }))) as never,
    bindingModel as never,
    {} as never, {} as never, undefined, references);
  const resolve = (context?: PermissionResolveContext, principalType = 'user') =>
    iam.resolvePrincipalPermissions('tenant-a', 'viewer-a', principalType, context);
  return { rows, bindings, bindingModel, topology, references, send, resolve };
}

describe('IAM authoritative hierarchy evaluation', () => {
  const token = process.env.INTERNAL_SERVICE_TOKEN;
  beforeAll(() => { process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token'; });
  afterAll(() => { process.env.INTERNAL_SERVICE_TOKEN = token; });

  it('authorizes zone creation through the unique current floor site, preserving IP constraints and fresh reassignment', async () => {
    const f = fixture('site', 'site-a', { network: { sourceCidrs: ['203.0.113.0/24'] } }, 'topology.zones.write');
    const context = { zoneCreation: { floorId: 'floor-a' }, sourceIp: '203.0.113.10' };
    await expect(f.resolve(context)).resolves.toEqual({ data: ['topology.zones.write'] });
    expect(f.send).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({ context: expect.objectContaining({ zoneCreation: { floorId: 'floor-a' } }) }));
    await expect(f.resolve({ ...context, sourceIp: '198.51.100.1' })).resolves.toEqual({ data: [] });
    f.rows.agents[0].siteId = 'site-b';
    await expect(f.resolve(context)).resolves.toEqual({ data: [] });
    expect(context.zoneCreation.floorId).toBe('floor-a');
  });

  it('denies unknown foreign ambiguous archived revoked and wrong-site zone parents including global grants', async () => {
    for (const change of [
      (f: ReturnType<typeof fixture>) => { f.rows.agents = []; },
      (f: ReturnType<typeof fixture>) => { f.rows.agents[0].tenantId = 'foreign'; },
      (f: ReturnType<typeof fixture>) => { f.rows.agents.push({ ...f.rows.agents[0] }); },
      (f: ReturnType<typeof fixture>) => { f.rows.sites[0].status = 'archived'; },
      (f: ReturnType<typeof fixture>) => { f.rows.sites[0].tenantId = 'foreign'; },
      (f: ReturnType<typeof fixture>) => { f.rows.sites.push({ ...f.rows.sites[0] }); },
      (f: ReturnType<typeof fixture>) => { f.bindings.length = 0; },
      (f: ReturnType<typeof fixture>) => { f.bindings[0].tenantId = 'foreign'; },
    ]) {
      const f = fixture('global', undefined, undefined, 'topology.zones.write'); change(f);
      await expect(f.resolve({ zoneCreation: { floorId: 'floor-a' } })).resolves.toEqual({ data: [] });
    }
    await expect(fixture('site', 'site-b', undefined, 'topology.zones.write').resolve({ zoneCreation: { floorId: 'floor-a' } })).resolves.toEqual({ data: [] });
    await expect(fixture('camera', 'camera-a', undefined, 'topology.zones.write').resolve({ zoneCreation: { floorId: 'floor-a' } })).resolves.toEqual({ data: [] });
    await expect(fixture('global').resolve({ zoneCreation: { floorId: 'floor-a' } })).resolves.toEqual({ data: ['camera.streams.read'] });
  });

  it('denies mixed or machine zone creation intent before binding evaluation', async () => {
    const f = fixture('global', undefined, undefined, 'topology.zones.write');
    for (const context of [
      { zoneCreation: { floorId: 'floor-a' }, siteId: 'site-a' },
      { zoneCreation: { floorId: 'floor-a' }, zoneId: 'zone-a' },
      { zoneCreation: { floorId: 'floor-a' }, cameraId: 'camera-a' },
      { zoneCreation: { floorId: 'floor-a' }, siteUpsert: true as const },
      { zoneCreation: { floorId: 'floor-a' }, cameraRegistration: { agentId: 'floor-a' } },
    ]) await expect(f.resolve(context)).resolves.toEqual({ data: [] });
    for (const type of ['client', 'device'])
      await expect(f.resolve({ zoneCreation: { floorId: 'floor-a' } }, type)).resolves.toEqual({ data: [] });
    expect(f.bindingModel.find).not.toHaveBeenCalled();
  });

  it('authorizes owner-confirmed absent site creation with only the constrained global site write', async () => {
    const f = fixture('global', undefined, { network: { sourceCidrs: ['203.0.113.0/24'] } },
      ['topology.sites.write', 'report.jobs.execute', 'camera.streams.read']);
    const context = { siteId: 'new-site', siteUpsert: true as const, sourceIp: '203.0.113.10' };
    await expect(f.resolve(context)).resolves.toEqual({ data: ['topology.sites.write'] });
    expect(f.send).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({ tenantId: 'tenant-a', principalType: 'user', context: { siteId: 'new-site', zoneId: undefined, cameraId: undefined, siteUpsert: true } }));
    expect(f.bindingModel.find).toHaveBeenCalledWith({ tenantId: 'tenant-a', principalType: 'user', principalId: 'viewer-a' });
    await expect(f.resolve({ ...context, sourceIp: '198.51.100.1' })).resolves.toEqual({ data: [] });
    await expect(fixture('global', undefined, { time: { notAfter: '2000-01-01T00:00:00Z' } }, 'topology.sites.write').resolve(context)).resolves.toEqual({ data: [] });
    await expect(fixture('global', undefined, { scope: { siteIds: ['site-a'] } }, 'topology.sites.write').resolve(context)).resolves.toEqual({ data: [] });
  });

  it('preserves existing site-scoped upserts and denies fabricated scoped creations', async () => {
    const f = fixture('site', 'site-a', undefined, 'topology.sites.write');
    await expect(f.resolve({ siteId: 'site-a', siteUpsert: true })).resolves.toEqual({ data: ['topology.sites.write'] });
    await expect(f.resolve({ siteId: 'site-b', siteUpsert: true })).resolves.toEqual({ data: [] });
    await expect(f.resolve({ siteId: 'new-site', siteUpsert: true })).resolves.toEqual({ data: [] });
    await expect(fixture('site', 'new-site', undefined, 'topology.sites.write').resolve({ siteId: 'new-site', siteUpsert: true })).resolves.toEqual({ data: [] });
  });

  it('keeps ambiguous, unmarked, mixed-scope, foreign-binding and machine site creation denied', async () => {
    const f = fixture('global', undefined, undefined, 'topology.sites.write');
    for (const context of [
      { siteId: 'new-site' },
      { siteId: 'new-site', siteUpsert: true as const, cameraId: 'camera-a' },
      { siteId: 'new-site', siteUpsert: true as const, zoneId: 'zone-a' },
      { siteId: 'new-site', siteUpsert: true as const, cameraRegistration: { agentId: 'floor-a' } },
    ]) await expect(f.resolve(context)).resolves.toEqual({ data: [] });
    for (const type of ['client', 'device'])
      await expect(f.resolve({ siteId: 'new-site', siteUpsert: true }, type)).resolves.toEqual({ data: [] });
    f.rows.sites.push({ tenantId: 'tenant-a', id: 'new-site' }, { tenantId: 'tenant-a', id: 'new-site' });
    await expect(f.resolve({ siteId: 'new-site', siteUpsert: true })).resolves.toEqual({ data: [] });
    const foreign = fixture('global', undefined, undefined, 'topology.sites.write');
    foreign.bindings[0].tenantId = 'tenant-b';
    await expect(foreign.resolve({ siteId: 'new-site', siteUpsert: true })).resolves.toEqual({ data: [] });
    await expect(fixture('global').resolve({ siteId: 'new-site', siteUpsert: true })).resolves.toEqual({ data: [] });
  });

  it('preserves legitimate site-scoped creation through the real IAM-to-owner registration context', async () => {
    const f = fixture('site', 'site-a', undefined, 'camera.registry.write');
    const context = { cameraId: 'new-id', siteId: 'site-a', cameraRegistration: { agentId: 'floor-a' } };
    await expect(f.resolve(context)).resolves.toEqual({ data: ['camera.registry.write'] });
    expect(f.send).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({ context: expect.objectContaining({ cameraRegistration: { agentId: 'floor-a' } }) }));
    await expect(f.resolve({ ...context, cameraId: 'camera-a', siteId: 'site-b' })).resolves.toEqual({ data: [] });
    await expect(f.resolve({ ...context, cameraRegistration: undefined })).resolves.toEqual({ data: [] });
    const foreign = fixture('site', 'site-b', undefined, 'camera.registry.write');
    await expect(foreign.resolve(context)).resolves.toEqual({ data: [] });
    const cameraOnly = fixture('camera', 'new-id', undefined, 'camera.registry.write');
    await expect(cameraOnly.resolve(context)).resolves.toEqual({ data: [] });
  });

  it.each([
    ['site', 'site-a', { cameraId: 'camera-a' }],
    ['site', 'site-a', { zoneId: 'empty-zone' }],
    ['zone', 'zone-a', { cameraId: 'camera-a' }],
    ['camera', 'camera-a', { cameraId: 'camera-a' }],
    ['camera', 'camera-a', { cameraId: 'alias-a' }],
    ['camera', 'alias-a', { cameraId: 'camera-a' }],
    ['site', 'site-a', { siteId: 'site-a', zoneId: 'zone-a', cameraId: 'alias-a' }],
  ])('allows %s/%s through the real native selector for %j', async (scope, id, context) => {
    await expect(fixture(scope, id).resolve(context)).resolves.toEqual({ data: ['camera.streams.read'] });
  });

  it.each([
    { siteId: 'site-b', cameraId: 'camera-a' },
    { zoneId: 'empty-zone', cameraId: 'camera-a' },
    { siteId: 'site-b', zoneId: 'zone-a' },
    { cameraId: 'unknown' }, { zoneId: 'unknown' }, { siteId: 'unknown' },
  ])('denies contradictory or unknown context %j, including a global binding', async (context) => {
    await expect(fixture('global').resolve(context)).resolves.toEqual({ data: [] });
  });

  it('denies foreign, missing-parent and ambiguous native records', async () => {
    for (const change of [
      (rows: ReturnType<typeof fixture>['rows']) => { rows.cameras[0].tenantId = 'foreign'; },
      (rows: ReturnType<typeof fixture>['rows']) => { rows.agents = []; },
      (rows: ReturnType<typeof fixture>['rows']) => { rows.sites = []; },
      (rows: ReturnType<typeof fixture>['rows']) => { rows.cameras.push({ ...rows.cameras[0], id: 'other' }); },
      (rows: ReturnType<typeof fixture>['rows']) => { rows.zones[0].floorId = 'foreign'; },
    ]) {
      const f = fixture('global'); change(f.rows);
      await expect(f.resolve({ cameraId: 'alias-a' })).resolves.toEqual({ data: [] });
    }
  });

  it('does not infer camera zone membership from its floor', async () => {
    const f = fixture(); delete f.rows.cameras[0].zoneId;
    await expect(f.resolve({ cameraId: 'camera-a' })).resolves.toEqual({ data: ['camera.streams.read'] });
    await expect(f.resolve({ cameraId: 'camera-a', zoneId: 'zone-a' })).resolves.toEqual({ data: [] });
    await expect(fixture('zone', 'zone-a').resolve({ cameraId: 'camera-a' })).resolves.toEqual({ data: ['camera.streams.read'] });
  });

  it('preserves IP, time and ancestry constraints and the requested context', async () => {
    const f = fixture('site', 'site-a', { scope: { siteIds: ['site-a'], zoneIds: ['zone-a'], cameraIds: ['camera-a'] },
      network: { sourceCidrs: ['203.0.113.0/24'] }, time: { notAfter: '2099-01-01T00:00:00Z' } });
    const context = { cameraId: 'alias-a', sourceIp: '203.0.113.10' };
    await expect(f.resolve(context)).resolves.toEqual({ data: ['camera.streams.read'] });
    expect(context).toEqual({ cameraId: 'alias-a', sourceIp: '203.0.113.10' });
    await expect(f.resolve({ ...context, sourceIp: '198.51.100.1' })).resolves.toEqual({ data: [] });
    await expect(fixture('site', 'site-a', { time: { notAfter: '2000-01-01T00:00:00Z' } }).resolve(context)).resolves.toEqual({ data: [] });
    await expect(fixture('site', 'site-a', { scope: { zoneIds: ['empty-zone'] } }).resolve(context)).resolves.toEqual({ data: [] });
  });

  it('reads fresh native ancestry after reassignment and fails closed on lookup failure', async () => {
    const f = fixture();
    await expect(f.resolve({ cameraId: 'camera-a' })).resolves.toEqual({ data: ['camera.streams.read'] });
    f.rows.cameras[0].siteId = 'site-b'; f.rows.agents[0].siteId = 'site-b';
    await expect(f.resolve({ cameraId: 'camera-a' })).resolves.toEqual({ data: [] });
    expect(f.send).toHaveBeenCalledTimes(2);
    jest.spyOn(f.references, 'resolveContext').mockRejectedValue(new Error('topology unavailable'));
    await expect(f.resolve({ cameraId: 'camera-a' })).rejects.toThrow('topology unavailable');
  });

  it('keeps machine clients on canonical camera identifiers', async () => {
    const f = fixture();
    f.bindings[0].principalType = 'client';
    await expect(f.resolve({ cameraId: 'alias-a' }, 'client')).resolves.toEqual({ data: [] });
    await expect(f.resolve({ cameraId: 'camera-a' }, 'client')).resolves.toEqual({ data: ['camera.streams.read'] });
  });
});
