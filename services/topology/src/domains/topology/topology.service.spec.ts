/* eslint-disable @typescript-eslint/no-explicit-any */
import { TopologyDomainService } from './topology.service';

describe('TopologyDomainService retained responsibilities', () => {
  const originalInternalToken = process.env.INTERNAL_SERVICE_TOKEN;
  const originalInternalTokenFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;
  const originalDeviceIdentityToken = process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN;

  beforeEach(() => {
    delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = 'test-device-identity-token';
  });

  afterEach(() => {
    if (originalInternalTokenFile === undefined) delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    else process.env.INTERNAL_SERVICE_TOKEN_FILE = originalInternalTokenFile;
    process.env.INTERNAL_SERVICE_TOKEN = originalInternalToken;
    process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = originalDeviceIdentityToken;
    jest.restoreAllMocks();
  });

  function build(overrides: Record<string, unknown> = {}) {
    const dependency = (name: string, fallback: unknown = {}) => overrides[name] ?? fallback;
    return new TopologyDomainService(
      dependency('agents') as any,
      dependency('cameras') as any,
      { assertActive: jest.fn().mockResolvedValue(undefined), assertActiveCamera: jest.fn().mockResolvedValue(undefined), assertActiveAgent: jest.fn().mockResolvedValue(undefined), assertActiveZone: jest.fn().mockResolvedValue(undefined), ...(dependency('sites') as object) } as any,
      dependency('zones') as any,
      dependency('polygons') as any,
      dependency('cameraCalibrations') as any,
      dependency('features') as any,
      dependency('iam') as any,
      dependency('referenceValidation') as any,
      dependency('topologySync') as any,
      dependency('cameraCalibrationFrames') as any,
      dependency('cameraCalibrationReadiness') as any,
      dependency('aiRuleCriteria') as any,
      dependency('drawingRevisions') as any,
      dependency('runtimeConfigRefresh') as any,
      dependency('tenantPurgeService') as any,
      dependency('siteOperatorFacts') as any,
    );
  }

  const envelope = { internalToken: 'test-internal-token', tenantId: 'tenant-a' };
  const deviceIdentityEnvelope = {
    internalToken: 'test-device-identity-token',
    tenantId: 'tenant-a',
  };

  it.each([null, [], 'page', { limit: 1001 }, { limit: '1' }, { extra: true }])(
    'rejects malformed page input before reading registry: %j', async (page) => {
      const registryPage = jest.fn();
      const service = build({ cameras: { registryPage } });
      await expect(service.camerasRegistry({ ...envelope, page: page as any }))
        .rejects.toThrow('camera page');
      expect(registryPage).not.toHaveBeenCalled();
    },
  );

  it('continues sparse authorized registry pages and rechecks revocation and cursor scope', async () => {
    const authContext = { principalType: 'user' as const, principalIds: ['viewer'], permissionId: 'camera.streams.read' };
    const firstItems = Array.from({ length: 1000 }, (_, i) => ({ id: `camera-${String(i).padStart(4, '0')}`, site: 'site-a' }));
    const registryPage = jest.fn().mockResolvedValueOnce({ items: firstItems, hasMore: true })
      .mockResolvedValue({ items: [{ id: 'camera-1000', site: 'site-a' }], hasMore: false });
    const resolveAllowedCameraIdsForPermission = jest.fn().mockResolvedValueOnce(new Set())
      .mockResolvedValueOnce(new Set(['camera-1000'])).mockResolvedValueOnce(new Set());
    const service = build({ cameras: { registryPage }, iam: { resolveAllowedCameraIdsForPermission } });
    const payload = { ...envelope, siteId: 'site-a', authContext, page: { limit: 1000 } };
    const first: any = await service.camerasRegistry(payload);
    expect(first.data).toEqual([]);
    expect(first.nextCursor).toBeDefined();
    const encrypted = Buffer.from(first.nextCursor, 'base64url');
    expect(encrypted.includes(Buffer.from('camera-0999'))).toBe(false);
    expect(() => JSON.parse(encrypted.toString('utf8'))).toThrow();
    const next = { ...payload, page: { ...payload.page, cursor: first.nextCursor } };
    expect((await service.camerasRegistry(next) as any).data).toEqual([{ id: 'camera-1000', site: 'site-a' }]);
    expect((await service.camerasRegistry(next) as any).data).toEqual([]);
    expect(registryPage).toHaveBeenLastCalledWith('tenant-a', 'site-a', 'camera-0999', 1000);
    await expect(service.camerasRegistry({ ...next, tenantId: 'tenant-b' })).rejects.toThrow('cursor');
    await expect(service.camerasRegistry({ ...next, siteId: 'site-b' })).rejects.toThrow('cursor');
    await expect(service.camerasRegistry({ ...next, authContext: { ...authContext, principalIds: ['different-viewer'] } })).rejects.toThrow('cursor');
    const legacy = Buffer.from(JSON.stringify(['tenant-a', 'site-a', 'camera-0999'])).toString('base64url');
    await expect(service.camerasRegistry({ ...next, page: { limit: 1000, cursor: legacy } })).rejects.toThrow('cursor');
    await expect(service.camerasRegistry({ ...payload, authContext: undefined })).rejects.toThrow('authorization');
  });

  it('returns all 1001 authorized cameras across the source boundary', async () => {
    const items = Array.from({ length: 1001 }, (_, i) => ({ id: `camera-${String(i).padStart(4, '0')}`, site: 'site-a' }));
    const registryPage = jest.fn().mockResolvedValueOnce({ items: items.slice(0, 1000), hasMore: true })
      .mockResolvedValueOnce({ items: items.slice(1000), hasMore: false });
    const resolveAllowedCameraIdsForPermission = jest.fn(async ({ cameras }: any) => new Set(cameras.map((camera: any) => camera.cameraId)));
    const service = build({ cameras: { registryPage }, iam: { resolveAllowedCameraIdsForPermission } });
    const payload = { ...envelope, siteId: 'site-a', authContext: { principalType: 'user' as const,
      principalIds: ['viewer'], permissionId: 'camera.streams.read' }, page: { limit: 1000 } };
    const first: any = await service.camerasRegistry(payload);
    const second: any = await service.camerasRegistry({ ...payload, page: { ...payload.page, cursor: first.nextCursor } });
    expect([...first.data, ...second.data]).toEqual(items);
    expect(second.nextCursor).toBeUndefined();
  });

  describe('zone upsert current source and destination authority', () => {
    const authContext = { principalType: 'user' as const, principalIds: ['user-a', 'group-b'], permissionId: 'topology.zones.write', sourceIp: '203.0.113.10' };
    const body = { id: ' ZONE A ', floorId: 'floor-b', name: 'Zone A', bounds: { x: 0, y: 0, width: 0.1, height: 0.1 } };
    const scope = { id: 'zone-a', floorId: 'floor-b', siteId: 'site-b', current: { floorId: 'floor-a', siteId: 'site-a', documentId: 'document-a' } };

    it.each([{ grantedSites: ['site-a'] }, { grantedSites: ['site-b'] }, { grantedSites: [] }])('denies existing-ID upserts or moves when only these sites are authorized: %j', async ({ grantedSites }) => {
      const zones = { resolveUpsertScope: jest.fn().mockResolvedValue(scope), upsert: jest.fn() };
      const iam = { hasZoneWritePermission: jest.fn(async ({ siteId }) => (grantedSites as string[]).includes(siteId)) };
      await expect(build({ zones, iam }).zonesUpsert({ ...envelope, body, authContext })).rejects.toThrow('every affected site');
      expect(zones.upsert).not.toHaveBeenCalled();
      expect(iam.hasZoneWritePermission).toHaveBeenCalledTimes(2);
    });

    it('preserves moves with grants on both sites and passes the owner snapshot outside the request body', async () => {
      const zones = { resolveUpsertScope: jest.fn().mockResolvedValue(scope), upsert: jest.fn().mockResolvedValue({ id: 'zone-a' }) };
      const iam = { hasZoneWritePermission: jest.fn().mockResolvedValue(true) };
      await expect(build({ zones, iam }).zonesUpsert({ ...envelope, requestId: 'zone-request', body, authContext })).resolves.toEqual({ id: 'zone-a' });
      for (const siteId of ['site-a', 'site-b']) expect(iam.hasZoneWritePermission).toHaveBeenCalledWith({
        tenantId: 'tenant-a', siteId, principalIds: ['user-a', 'group-b'], sourceIp: '203.0.113.10', requestId: 'zone-request',
      });
      expect(zones.resolveUpsertScope).toHaveBeenCalledWith(body, 'tenant-a');
      expect(zones.upsert).toHaveBeenCalledWith(body, 'tenant-a', scope);
    });

    it.each([false, true])('authorizes new and same-site zone writes exactly once (existing=%s)', async (existing) => {
      const sameSite = { id: 'zone-a', floorId: 'floor-a', siteId: 'site-a', ...(existing ? { current: { floorId: 'floor-a', siteId: 'site-a' } } : {}) };
      const zones = { resolveUpsertScope: jest.fn().mockResolvedValue(sameSite), upsert: jest.fn() };
      const iam = { hasZoneWritePermission: jest.fn().mockResolvedValue(true) };
      await build({ zones, iam }).zonesUpsert({ ...envelope, body, authContext });
      expect(iam.hasZoneWritePermission).toHaveBeenCalledTimes(1);
      expect(zones.upsert).toHaveBeenCalledWith(body, 'tenant-a', sameSite);
    });

    it.each([undefined, { ...authContext, principalType: 'client' }, { ...authContext, principalType: 'device' },
      { ...authContext, permissionId: 'topology.sites.write' }, { ...authContext, principalIds: [] },
      { ...authContext, principalIds: [''] }, { ...authContext, sourceIp: 42 }])('denies invalid human authority before scope or mutation: %j', async (auth) => {
      const zones = { resolveUpsertScope: jest.fn(), upsert: jest.fn() };
      await expect(build({ zones }).zonesUpsert({ ...envelope, body, authContext: auth as any })).rejects.toThrow('authenticated user');
      expect(zones.resolveUpsertScope).not.toHaveBeenCalled(); expect(zones.upsert).not.toHaveBeenCalled();
    });

    it('fails closed on unavailable IAM without persisting or changing the target', async () => {
      const zones = { resolveUpsertScope: jest.fn().mockResolvedValue(scope), upsert: jest.fn() };
      const iam = { hasZoneWritePermission: jest.fn().mockRejectedValue(new Error('unavailable')) };
      await expect(build({ zones, iam }).zonesUpsert({ ...envelope, body, authContext })).rejects.toThrow('Zone authorization is unavailable');
      expect(zones.upsert).not.toHaveBeenCalled(); expect(body.id).toBe(' ZONE A ');
    });
  });

  describe('camera writes require current source and destination authority', () => {
    const authContext = { principalType: 'user' as const, principalIds: ['user-a'], permissionId: 'camera.registry.write', sourceIp: '203.0.113.10' };
    const body = { id: 'stable-a', agentId: 'floor-b', cameraId: 'local-a', siteId: 'site-b', zoneId: 'zone-b' };
    const scope = { id: 'stable-a', current: { siteId: 'site-a', agentId: 'floor-a', cameraId: 'local-a', zoneId: 'zone-a', snapshot: 'saved' },
      destination: { siteId: 'site-b', agentId: 'floor-b', zoneId: 'zone-b', parents: 'parents' } };

    it.each(['source-only', 'destination-only', 'revoked'])('rejects %s without touching owner state', async (grant) => {
      const cameras = { resolveWriteScope: jest.fn().mockResolvedValue(scope), upsert: jest.fn() };
      const iam = { hasCameraWritePermission: jest.fn(async ({ cameraId }: { cameraId?: string }) => grant === 'source-only' ? !!cameraId : grant === 'destination-only' ? !cameraId : false) };
      await expect(build({ cameras, iam }).camerasUpsert({ ...envelope, body, authContext })).rejects.toThrow('Camera write not permitted');
      expect(cameras.upsert).not.toHaveBeenCalled();
      expect(iam.hasCameraWritePermission).toHaveBeenCalledTimes(2);
    });

    it.each([undefined, 'zone-b'])('does not let an old-zone-only writer reassign or clear into zone %j', async (zoneId) => {
      const selected = { ...scope, destination: { ...scope.destination, siteId: 'site-a', agentId: 'floor-a', zoneId } };
      const cameras = { resolveWriteScope: jest.fn().mockResolvedValue(selected), upsert: jest.fn() };
      const iam = { hasCameraWritePermission: jest.fn(async (context: { cameraId?: string; zoneId?: string }) => context.cameraId === 'stable-a' && context.zoneId === 'zone-a') };
      await expect(build({ cameras, iam }).camerasUpsert({ ...envelope, body, authContext })).rejects.toThrow('Camera write not permitted');
      expect(cameras.upsert).not.toHaveBeenCalled();
    });

    it.each(['move', 'assign', 'clear', 'same', 'create'])('checks the exact required contexts for %s', async (action) => {
      const selected = action === 'create' ? { ...scope, current: undefined } : action === 'same'
        ? { ...scope, destination: { ...scope.destination, siteId: 'site-a', agentId: 'floor-a', zoneId: 'zone-a' } }
        : action === 'clear' ? { ...scope, destination: { ...scope.destination, siteId: 'site-a', agentId: 'floor-a', zoneId: undefined } }
        : action === 'assign' ? { ...scope, current: { ...scope.current, zoneId: undefined } } : scope;
      const cameras = { resolveWriteScope: jest.fn().mockResolvedValue(selected), upsert: jest.fn().mockResolvedValue({ id: 'stable-a' }) };
      const iam = { hasCameraWritePermission: jest.fn().mockResolvedValue(true) };
      await build({ cameras, iam }).camerasUpsert({ ...envelope, requestId: 'camera-request', body, authContext });
      expect(iam.hasCameraWritePermission).toHaveBeenCalledTimes(action === 'same' || action === 'create' ? 1 : 2);
      if (action !== 'create') expect(iam.hasCameraWritePermission).toHaveBeenCalledWith(expect.objectContaining({
        siteId: selected.current!.siteId, zoneId: selected.current!.zoneId, cameraId: 'stable-a', principalIds: ['user-a'], requestId: 'camera-request',
      }));
      if (action !== 'same') {
        const destinationCall = iam.hasCameraWritePermission.mock.calls.at(-1)![0] as Record<string, unknown>;
        expect(destinationCall).toMatchObject({ siteId: selected.destination.siteId, zoneId: selected.destination.zoneId });
        expect(destinationCall).not.toHaveProperty('cameraId');
      }
      expect(cameras.upsert).toHaveBeenCalledWith(body, 'tenant-a', 'system', expect.any(Object), undefined, selected);
    });

    it.each([undefined, { ...authContext, principalType: 'device' }, { ...authContext, principalType: 'client' },
      { ...authContext, principalIds: [] }, { ...authContext, permissionId: 'topology.sites.write' }])('rejects absent or machine authority: %j', async (auth) => {
      const cameras = { resolveWriteScope: jest.fn(), upsert: jest.fn() };
      await expect(build({ cameras }).camerasUpsert({ ...envelope, body, authContext: auth as any })).rejects.toThrow('Camera write not permitted');
      expect(cameras.resolveWriteScope).not.toHaveBeenCalled(); expect(cameras.upsert).not.toHaveBeenCalled();
    });

    it('fails closed on unavailable IAM', async () => {
      const cameras = { resolveWriteScope: jest.fn().mockResolvedValue(scope), upsert: jest.fn() };
      await expect(build({ cameras, iam: { hasCameraWritePermission: jest.fn().mockRejectedValue(new Error('offline')) } })
        .camerasUpsert({ ...envelope, body, authContext })).rejects.toThrow('Camera write permission unavailable');
      expect(cameras.upsert).not.toHaveBeenCalled();
    });
  });

  describe('Drawing presentation internal owner read', () => {
    it('forwards the bounded request without credentials or unrelated envelope fields', async () => {
      const result = { tenantId: 'tenant-a', items: [] };
      const drawingRevisions = { listPresentation: jest.fn().mockResolvedValue(result) };
      await expect(build({ drawingRevisions }).drawingPresentationList({ ...envelope,
        requestId: 'request-a', registryIds: ['registry-a', 'registry-b'],
      })).resolves.toEqual(result);
      expect(drawingRevisions.listPresentation).toHaveBeenCalledWith({ tenantId: 'tenant-a', registryIds: ['registry-a', 'registry-b'] });
    });

    it.each([{ tenantId: 'tenant-a', registryIds: ['registry-a'] },
      { ...envelope, internalToken: 'wrong', registryIds: ['registry-a'] },
      { internalToken: envelope.internalToken, registryIds: ['registry-a'] },
    ])('rejects unauthenticated or tenantless reads before invoking the Drawing owner', async input => {
      const drawingRevisions = { listPresentation: jest.fn() };
      await expect(build({ drawingRevisions }).drawingPresentationList(input)).rejects.toThrow();
      expect(drawingRevisions.listPresentation).not.toHaveBeenCalled();
    });
  });

  describe('site archive authorization', () => {
    const actor = { id: 'admin-a', tenantId: 'tenant-a', principalType: 'user' as const };
    const payload = { ...envelope, id: 'site-a', actor, authContext: { principalType: 'user' as const, principalIds: ['admin-a'], permissionId: 'topology.sites.delete' } };

    it('requires the owner to resolve exact site delete permission before archiving', async () => {
      const sites = { delete: jest.fn().mockResolvedValue({ id: 'site-a', status: 'archived' }) };
      const iam = { hasSiteArchivePermission: jest.fn().mockResolvedValue(true) };
      await expect(build({ sites, iam }).sitesDelete(payload)).resolves.toMatchObject({ status: 'archived' });
      expect(iam.hasSiteArchivePermission).toHaveBeenCalledWith({ tenantId: 'tenant-a', siteId: 'site-a', principalIds: ['admin-a'], sourceIp: undefined, requestId: undefined });
      expect(sites.delete).toHaveBeenCalledWith('site-a', 'tenant-a', actor);
    });

    it.each(['denied', 'unavailable', 'actor-mismatch'])('does not archive when authorization is %s', async (failure) => {
      const sites = { delete: jest.fn() };
      const iam = { hasSiteArchivePermission: failure === 'unavailable' ? jest.fn().mockRejectedValue(new Error('owner unavailable')) : jest.fn().mockResolvedValue(false) };
      const input = failure === 'actor-mismatch' ? { ...payload, actor: { ...actor, tenantId: 'other-tenant' } } : payload;
      await expect(build({ sites, iam }).sitesDelete(input)).rejects.toThrow();
      expect(sites.delete).not.toHaveBeenCalled();
      if (failure === 'actor-mismatch') expect(iam.hasSiteArchivePermission).not.toHaveBeenCalled();
    });
  });

  describe('site-read scope including empty sites', () => {
    const authContext = {
      principalType: 'user' as const,
      principalIds: ['viewer-a', 'alias-a'],
      permissionId: 'topology.sites.read',
      sourceIp: '198.51.100.20',
    };
    const rows = [
      { id: 'site-a', name: 'Allowed camera site' },
      { id: 'site-b', name: 'Other camera site' },
      { id: 'empty-owned', name: 'Allowed empty site' },
      { id: 'empty-other', name: 'Other empty site' },
    ];
    const cameraItems = [
      { id: 'camera-a', site: 'site-a', agentId: 'agent-a' },
      { id: 'camera-b', site: 'site-b', agentId: 'agent-b' },
    ];

    function siteReader(items = cameraItems) {
      const sites = { list: jest.fn().mockResolvedValue({ tenantId: 'tenant-a', data: rows }) };
      const cameras = { registry: jest.fn().mockResolvedValue({ items }) };
      const iam = {
        resolveAllowedCameraIdsForPermission: jest.fn().mockResolvedValue(new Set(['camera-a'])),
        hasSiteReadPermission: jest
          .fn()
          .mockImplementation(async ({ siteId }: { siteId: string }) => siteId === 'empty-owned'),
      };
      return { service: build({ sites, cameras, iam }), sites, cameras, iam };
    }

    it.each([
      ['null', null],
      ['string', 'viewer-a'],
      ['number', 1],
      ['boolean', false],
      ['array', []],
      ['array with authority fields', Object.assign([], authContext)],
      ['nonplain object', Object.assign(new Date(), authContext)],
      ['custom prototype', Object.assign(Object.create({}), authContext)],
      ['empty object', {}],
      ['missing principal type', { ...authContext, principalType: undefined }],
      ['unknown principal type', { ...authContext, principalType: 'service' }],
      ['uppercase principal type', { ...authContext, principalType: 'USER' }],
      ['padded principal type', { ...authContext, principalType: ' user ' }],
      ['missing principal IDs', { ...authContext, principalIds: undefined }],
      ['null principal IDs', { ...authContext, principalIds: null }],
      ['string principal IDs', { ...authContext, principalIds: 'viewer-a' }],
      ['empty principal IDs', { ...authContext, principalIds: [] }],
      ['blank principal ID', { ...authContext, principalIds: [' '] }],
      ['mixed blank principal ID', { ...authContext, principalIds: ['viewer-a', ''] }],
      ['mixed nonstring principal ID', { ...authContext, principalIds: ['viewer-a', 1] }],
      ['sparse principal IDs', { ...authContext, principalIds: Array(1) }],
      ['missing permission', { ...authContext, permissionId: undefined }],
      ['empty permission', { ...authContext, permissionId: '' }],
      ['other permission', { ...authContext, permissionId: 'camera.streams.read' }],
      ['uppercase permission', { ...authContext, permissionId: 'TOPOLOGY.SITES.READ' }],
      ['padded permission', { ...authContext, permissionId: ' topology.sites.read ' }],
      ['null source IP', { ...authContext, sourceIp: null }],
      ['nonstring source IP', { ...authContext, sourceIp: 1 }],
    ])('rejects provided malformed auth context (%s) before inventory or IAM reads', async (_name, context) => {
      const { service, sites, cameras, iam } = siteReader();
      await expect(service.sitesList({ ...envelope, authContext: context as any })).rejects.toThrow(
        'Site read requires valid authorization context',
      );
      expect(sites.list).not.toHaveBeenCalled();
      expect(cameras.registry).not.toHaveBeenCalled();
      expect(iam.resolveAllowedCameraIdsForPermission).not.toHaveBeenCalled();
      expect(iam.hasSiteReadPermission).not.toHaveBeenCalled();
    });

    it.each([undefined, 'wrong'])('checks internal token %j before provided auth context', async (internalToken) => {
      const { service, sites, cameras, iam } = siteReader();
      for (const context of [undefined, null, authContext]) {
        await expect(service.sitesList({ ...envelope, internalToken, authContext: context as any })).rejects.toThrow(
          'invalid internal token',
        );
      }
      expect(sites.list).not.toHaveBeenCalled();
      expect(cameras.registry).not.toHaveBeenCalled();
      expect(iam.resolveAllowedCameraIdsForPermission).not.toHaveBeenCalled();
      expect(iam.hasSiteReadPermission).not.toHaveBeenCalled();
    });

    it.each(['user', 'client', 'device'] as const)('preserves scoped %s authority and normalizes both IAM reads consistently', async (principalType) => {
      const { service, iam } = siteReader();
      await expect(service.sitesList({ ...envelope, authContext: {
        ...authContext, principalType, principalIds: [' viewer-a ', 'viewer-a', ' alias-a '], sourceIp: ' 198.51.100.20 ',
      } })).resolves.toEqual({ tenantId: 'tenant-a', data: [rows[0], rows[2]] });
      const expectedAuthority = {
        principalType, principalIds: ['viewer-a', 'alias-a'], sourceIp: '198.51.100.20',
      };
      expect(iam.resolveAllowedCameraIdsForPermission).toHaveBeenCalledWith(expect.objectContaining({
        ...expectedAuthority, permissionId: 'topology.sites.read',
      }));
      expect(iam.hasSiteReadPermission).toHaveBeenCalledWith(expect.objectContaining(expectedAuthority));
    });

    it('accepts a plain auth context with a null prototype', async () => {
      const { service } = siteReader();
      await expect(service.sitesList({ ...envelope, authContext: Object.assign(Object.create(null), authContext) }))
        .resolves.toEqual({ tenantId: 'tenant-a', data: [rows[0], rows[2]] });
    });

    it('keeps camera scope and includes only independently authorized empty sites', async () => {
      const { service, iam } = siteReader();
      await expect(
        service.sitesList({ ...envelope, authContext, requestId: 'read-1' }),
      ).resolves.toEqual({
        tenantId: 'tenant-a',
        data: [rows[0], rows[2]],
      });
      expect(iam.hasSiteReadPermission).toHaveBeenCalledTimes(2);
      for (const siteId of ['empty-owned', 'empty-other']) {
        expect(iam.hasSiteReadPermission).toHaveBeenCalledWith({
          tenantId: 'tenant-a',
          siteId,
          principalType: 'user',
          principalIds: ['viewer-a', 'alias-a'],
          sourceIp: '198.51.100.20',
          requestId: 'read-1',
        });
      }
    });

    it('preserves a site-scoped empty-camera admin without granting other empty sites', async () => {
      const { service, iam } = siteReader([]);
      await expect(service.sitesList({ ...envelope, authContext })).resolves.toEqual({
        tenantId: 'tenant-a',
        data: [rows[2]],
      });
      expect(iam.resolveAllowedCameraIdsForPermission).not.toHaveBeenCalled();
      expect(iam.hasSiteReadPermission).toHaveBeenCalledTimes(4);
    });

    it('preserves tenant-wide read access to camera-backed and empty sites', async () => {
      const { service, iam } = siteReader();
      iam.resolveAllowedCameraIdsForPermission.mockResolvedValue(new Set(['camera-a', 'camera-b']));
      iam.hasSiteReadPermission.mockResolvedValue(true);
      await expect(service.sitesList({ ...envelope, authContext })).resolves.toEqual({
        tenantId: 'tenant-a',
        data: rows,
      });
    });

    it('returns no sites when both camera and exact empty-site reads are denied', async () => {
      const { service, iam } = siteReader();
      iam.resolveAllowedCameraIdsForPermission.mockResolvedValue(new Set());
      iam.hasSiteReadPermission.mockResolvedValue(false);
      await expect(service.sitesList({ ...envelope, authContext })).resolves.toEqual({
        tenantId: 'tenant-a',
        data: [],
      });
    });

    it('fails closed when the empty-site authorization service is unavailable', async () => {
      const { service, iam } = siteReader();
      iam.hasSiteReadPermission.mockRejectedValue(new Error('IAM unavailable'));
      await expect(service.sitesList({ ...envelope, authContext })).rejects.toThrow(
        'IAM unavailable',
      );
    });

    it.each([{}, { authContext: undefined }])('preserves the existing trusted internal inventory path: %j', async (context) => {
      const { service, cameras, iam } = siteReader();
      await expect(service.sitesList({ ...envelope, ...context })).resolves.toEqual({
        tenantId: 'tenant-a',
        data: rows,
      });
      expect(cameras.registry).not.toHaveBeenCalled();
      expect(iam.resolveAllowedCameraIdsForPermission).not.toHaveBeenCalled();
      expect(iam.hasSiteReadPermission).not.toHaveBeenCalled();
    });
  });

  it('routes contextual IAM references to the native selector with token and tenant checks', async () => {
    const referenceValidation = {
      resolvePermissionContext: jest.fn().mockResolvedValue({ data: null }),
    };
    const cameras = { registry: jest.fn() };
    const service = build({ referenceValidation, cameras });
    const context = { zoneId: 'empty-zone' };
    await expect(
      service.topologyIamCameraReferencesList({ ...envelope, context, principalType: 'user' }),
    ).resolves.toEqual({ data: null });
    expect(referenceValidation.resolvePermissionContext).toHaveBeenCalledWith(
      'tenant-a',
      context,
      'user',
    );
    expect(cameras.registry).not.toHaveBeenCalled();
    await expect(
      service.topologyIamCameraReferencesList({
        ...envelope,
        context,
        internalToken: 'wrong',
        principalType: 'user',
      }),
    ).rejects.toThrow('invalid internal token');
    await expect(
      service.topologyIamCameraReferencesList({
        ...envelope,
        context,
        principalType: 'invalid' as any,
      }),
    ).rejects.toThrow('invalid permission context');
    await expect(
      service.topologyIamCameraReferencesList({
        ...envelope,
        context: [] as any,
        principalType: 'user',
      }),
    ).rejects.toThrow('invalid permission context');
    expect(referenceValidation.resolvePermissionContext).toHaveBeenCalledTimes(1);
  });

  it('delegates inventory mutations to topology-owned services', async () => {
    const sites = { upsert: jest.fn().mockResolvedValue({ id: 'site-a' }) };
    const zones = { upsert: jest.fn().mockResolvedValue({ id: 'zone-a' }) };
    const scope = { id: 'camera-a', destination: { siteId: 'site-a', agentId: 'floor-a', parents: 'parents' } };
    const cameras = { resolveWriteScope: jest.fn().mockResolvedValue(scope), upsert: jest.fn().mockResolvedValue({ id: 'camera-a' }) };
    const service = build({ sites, zones, cameras, iam: { hasCameraWritePermission: jest.fn().mockResolvedValue(true) } });

    await service.sitesUpsert({ ...envelope, body: { id: 'site-a' } });
    await service.camerasUpsert({
      ...envelope,
      actorId: 'admin-a',
      authContext: { principalType: 'user', principalIds: ['admin-a'], permissionId: 'camera.registry.write' },
      body: { id: 'camera-a' },
    });

    expect(sites.upsert).toHaveBeenCalledWith({ id: 'site-a' }, 'tenant-a', undefined, undefined);
    expect(cameras.upsert).toHaveBeenCalledWith(
      { id: 'camera-a' },
      'tenant-a',
      'admin-a',
      expect.any(Object),
      undefined,
      scope,
    );
  });

  it('preserves the trusted site actor and PUT target separately from the client body', async () => {
    const sites = { upsert: jest.fn().mockResolvedValue({ id: 'site-a' }) };
    const iam = { hasSiteWritePermission: jest.fn().mockResolvedValue(true) };
    const service = build({ sites, iam });
    const actor = { id: 'admin-a', tenantId: 'tenant-a', principalType: 'user' as const };
    const body = {
      name: 'Site A',
      reportingTime: {
        ianaTimezone: 'UTC',
        businessDayStartsAt: '00:00',
        boundaryDisambiguation: 'reject',
        expectedPolicyVersion: 0,
      },
    };
    const authContext = {
      principalType: 'user' as const,
      principalIds: ['admin-a', 'alias-a'],
      permissionId: 'topology.sites.write',
      sourceIp: '198.51.100.20',
    };
    await service.sitesUpsert({ ...envelope, id: 'site-a', body, actor, authContext });
    expect(iam.hasSiteWritePermission).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      siteId: 'site-a',
      principalIds: ['admin-a', 'alias-a'],
      sourceIp: '198.51.100.20',
      requestId: undefined,
    });
    expect(sites.upsert).toHaveBeenCalledWith(body, 'tenant-a', actor, 'site-a');
    await expect(
      service.sitesUpsert({ ...envelope, internalToken: 'wrong', body, actor }),
    ).rejects.toThrow('invalid internal token');
    expect(sites.upsert).toHaveBeenCalledTimes(1);
  });

  describe('reporting-time owner authorization', () => {
    const policyCommand = {
      ...envelope,
      id: 'site-b',
      body: { name: 'Site B', reportingTime: { ianaTimezone: 'UTC' } },
      actor: { id: 'admin-a', tenantId: 'tenant-a', principalType: 'user' as const },
      authContext: {
        principalType: 'user' as const,
        principalIds: ['admin-a'],
        permissionId: 'topology.sites.write',
        sourceIp: '198.51.100.20',
      },
    };

    it('denies an exact-site IAM refusal before any persistence call', async () => {
      const sites = { upsert: jest.fn() };
      const iam = { hasSiteWritePermission: jest.fn().mockResolvedValue(false) };
      await expect(build({ sites, iam }).sitesUpsert(policyCommand)).rejects.toThrow(
        'not permitted',
      );
      expect(iam.hasSiteWritePermission).toHaveBeenCalledWith(
        expect.objectContaining({ siteId: 'site-b', tenantId: 'tenant-a' }),
      );
      expect(sites.upsert).not.toHaveBeenCalled();
    });

    it('fails closed when IAM is unavailable before any persistence call', async () => {
      const sites = { upsert: jest.fn() };
      const iam = {
        hasSiteWritePermission: jest.fn().mockRejectedValue(new Error('connection refused')),
      };
      await expect(build({ sites, iam }).sitesUpsert(policyCommand)).rejects.toThrow(
        'Site authorization is unavailable',
      );
      expect(sites.upsert).not.toHaveBeenCalled();
    });

    it.each([
      { authContext: undefined },
      { authContext: { ...policyCommand.authContext, principalType: 'client' } },
      { authContext: { ...policyCommand.authContext, principalIds: [] } },
      { authContext: { ...policyCommand.authContext, principalIds: ['other-user'] } },
      { authContext: { ...policyCommand.authContext, permissionId: 'topology.sites.read' } },
      { actor: { ...policyCommand.actor, tenantId: 'tenant-b' } },
      { actor: { ...policyCommand.actor, principalType: 'device' } },
      { actor: undefined },
    ])('denies untrusted or mismatched attribution before IAM: %j', async (override) => {
      const sites = { upsert: jest.fn() };
      const iam = { hasSiteWritePermission: jest.fn() };
      await expect(
        build({ sites, iam }).sitesUpsert({ ...policyCommand, ...override } as any),
      ).rejects.toThrow('authenticated user authorization');
      expect(iam.hasSiteWritePermission).not.toHaveBeenCalled();
      expect(sites.upsert).not.toHaveBeenCalled();
    });

    it('rejects a conflicting body id before IAM and preserves the path target', async () => {
      const sites = { upsert: jest.fn() };
      const iam = { hasSiteWritePermission: jest.fn() };
      await expect(
        build({ sites, iam }).sitesUpsert({
          ...policyCommand,
          body: { ...policyCommand.body, id: 'site-a' },
        }),
      ).rejects.toThrow('site target mismatch');
      expect(iam.hasSiteWritePermission).not.toHaveBeenCalled();
      expect(sites.upsert).not.toHaveBeenCalled();
    });

    it.each([undefined, 'site-created'])(
      'authorizes the same POST id it persists: %s',
      async (id) => {
        const sites = { upsert: jest.fn().mockResolvedValue({}) };
        const iam = { hasSiteWritePermission: jest.fn().mockResolvedValue(true) };
        await build({ sites, iam }).sitesUpsert({
          ...policyCommand,
          id: undefined,
          body: { ...policyCommand.body, ...(id ? { id } : {}) },
        });
        const target = iam.hasSiteWritePermission.mock.calls[0][0].siteId;
        expect(iam.hasSiteWritePermission.mock.calls[0][0].siteUpsert).toBe(true);
        expect(target).toEqual(id ?? expect.stringMatching(/^[a-f0-9-]{36}$/));
        expect(sites.upsert).toHaveBeenCalledWith(
          { ...policyCommand.body, id: target },
          'tenant-a',
          policyCommand.actor,
          undefined,
        );
      },
    );
  });

  it('serves drawing, calibration, and feature operations', async () => {
    const polygons = { list: jest.fn().mockResolvedValue({ data: [] }) };
    const cameraCalibrations = { getForCamera: jest.fn().mockResolvedValue({ data: null }) };
    const features = { list: jest.fn().mockResolvedValue({ data: [] }) };
    const service = build({ polygons, cameraCalibrations, features });

    await service.polygonsList({ ...envelope, cameraId: 'camera-a' });
    await service.cameraCalibrationGet({ ...envelope, registryId: 'camera-a' });
    await service.featuresList(envelope);

    expect(polygons.list).toHaveBeenCalledWith('tenant-a', 'camera-a');
    expect(cameraCalibrations.getForCamera).toHaveBeenCalledWith('tenant-a', 'camera-a', undefined);
    expect(features.list).toHaveBeenCalledWith('tenant-a');
  });

  it('routes an exact calibration revision through the authenticated owner without latest fallback', async () => {
    const cameraCalibrations = { getForCamera: jest.fn(), getHistoricalRevision: jest.fn().mockResolvedValue({ data: { published: { calibrationVersion: 1 } } }) };
    const service = build({ cameraCalibrations });
    await expect(service.cameraCalibrationGet({ ...envelope, registryId: 'camera-a', calibrationVersion: 1 })).resolves.toMatchObject({ data: { published: { calibrationVersion: 1 } } });
    expect(cameraCalibrations.getHistoricalRevision).toHaveBeenCalledWith('tenant-a', 'camera-a', 1);
    expect(cameraCalibrations.getForCamera).not.toHaveBeenCalled();
    await expect(service.cameraCalibrationGet({ ...envelope, registryId: 'camera-a', calibrationVersion: 1, publishRequestId: 'other' })).rejects.toMatchObject({ status: 400 });
  });

  it('serves operator facts only from the requested site owner after internal authentication', async () => {
    const siteOperatorFacts = {
      ownerSnapshot: jest.fn().mockResolvedValue({
        authority: { tenantId: 'tenant-a', siteId: 'site-a', areas: [], boundarySets: [] },
        approvals: [],
      }),
    };
    const service = build({ siteOperatorFacts });

    await service.operatorFactConfiguration({ ...envelope, siteId: 'site-a' });
    expect(siteOperatorFacts.ownerSnapshot).toHaveBeenCalledWith('tenant-a', 'site-a', undefined);

    await expect(
      service.operatorFactConfiguration({ ...envelope, internalToken: 'wrong', siteId: 'site-a' }),
    ).rejects.toThrow('invalid internal token');
    await expect(
      service.operatorFactConfiguration({ ...envelope, siteId: ' site-a' }),
    ).rejects.toThrow('siteId is required');
    expect(siteOperatorFacts.ownerSnapshot).toHaveBeenCalledTimes(1);
  });

  it.each([{ allowedCameraIds: [] }, { allowedCameraIds: ['canonical-camera-a'] }])(
    'preserves camera scope %j at the native operator-fact owner',
    async ({ allowedCameraIds }) => {
      const siteOperatorFacts = {
        ownerSnapshot: jest.fn().mockResolvedValue({ authority: {}, approvals: [] }),
      };
      const service = build({ siteOperatorFacts });
      await service.operatorFactConfiguration({ ...envelope, siteId: 'site-a', allowedCameraIds });
      expect(siteOperatorFacts.ownerSnapshot).toHaveBeenCalledWith(
        'tenant-a',
        'site-a',
        allowedCameraIds,
      );
    },
  );

  describe('operator-fact setup administrator authorization', () => {
    const command = {
      ...envelope,
      siteId: 'site-a',
      body: { expectedConfigurationRevision: 0 },
      actor: { id: 'admin-a', tenantId: 'tenant-a', principalType: 'user' as const },
      authContext: {
        principalType: 'user' as const,
        principalIds: ['admin-a', 'admin-alias'],
        permissionId: 'topology.sites.write',
        sourceIp: '198.51.100.20',
      },
      requestId: 'request-a',
    };

    it('uses current exact-site read and write authority for floor identities', async () => {
      const iam = {
        hasSiteReadPermission: jest.fn().mockResolvedValue(true),
        hasSiteWritePermission: jest.fn().mockResolvedValue(true),
      };
      const sites = { readFloors: jest.fn().mockResolvedValue({ data: {} }), createFloor: jest.fn().mockResolvedValue({ data: {} }) };
      const service = build({ iam, sites });
      await service.floorIdentityRead({ ...command, authContext: { ...command.authContext, permissionId: 'topology.sites.read' } });
      await service.floorIdentityCreate(command);
      expect(iam.hasSiteReadPermission).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a', siteId: 'site-a', principalType: 'user' }));
      expect(iam.hasSiteWritePermission).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a', siteId: 'site-a' }));
      expect(sites.readFloors).toHaveBeenCalledWith('tenant-a', 'site-a');
      expect(sites.createFloor).toHaveBeenCalledWith('tenant-a', 'site-a', command.body, command.actor);
      iam.hasSiteReadPermission.mockResolvedValue(false);
      iam.hasSiteWritePermission.mockResolvedValue(false);
      await expect(service.floorIdentityRead({ ...command, authContext: { ...command.authContext, permissionId: 'topology.sites.read' } })).rejects.toThrow('not permitted');
      await expect(service.floorIdentityCreate(command)).rejects.toThrow('not permitted');
      expect(sites.readFloors).toHaveBeenCalledTimes(1);
      expect(sites.createFloor).toHaveBeenCalledTimes(1);
      iam.hasSiteReadPermission.mockRejectedValue(new Error('IAM unavailable'));
      iam.hasSiteWritePermission.mockRejectedValue(new Error('IAM unavailable'));
      await expect(service.floorIdentityRead({ ...command, authContext: { ...command.authContext, permissionId: 'topology.sites.read' } })).rejects.toThrow('authorization is unavailable');
      await expect(service.floorIdentityCreate(command)).rejects.toThrow('authorization is unavailable');
      expect(sites.readFloors).toHaveBeenCalledTimes(1);
      expect(sites.createFloor).toHaveBeenCalledTimes(1);
    });

    it('re-resolves exact-site permission and preserves trusted approval attribution', async () => {
      const iam = { hasSiteWritePermission: jest.fn().mockResolvedValue(true) };
      const siteOperatorFacts = {
        readAdmin: jest.fn().mockResolvedValue({ data: { status: 'configured' } }),
        save: jest.fn().mockResolvedValue({ data: { status: 'configured' } }),
      };
      const service = build({ iam, siteOperatorFacts });

      await service.operatorFactConfigurationAdminRead(command);
      await service.operatorFactConfigurationAdminSave(command);

      expect(iam.hasSiteWritePermission).toHaveBeenCalledTimes(2);
      expect(iam.hasSiteWritePermission).toHaveBeenCalledWith({
        tenantId: 'tenant-a',
        siteId: 'site-a',
        principalIds: ['admin-a', 'admin-alias'],
        sourceIp: '198.51.100.20',
        requestId: 'request-a',
      });
      expect(siteOperatorFacts.readAdmin).toHaveBeenCalledWith('tenant-a', 'site-a');
      expect(siteOperatorFacts.save).toHaveBeenCalledWith(
        'tenant-a',
        'site-a',
        command.body,
        { id: 'admin-a', tenantId: 'tenant-a', principalType: 'user' },
        'request-a',
      );
    });

    it.each([
      { authContext: undefined },
      { authContext: { ...command.authContext, principalType: 'client' } },
      { authContext: { ...command.authContext, permissionId: 'topology.sites.read' } },
      { authContext: { ...command.authContext, principalIds: ['different-user'] } },
      { actor: { ...command.actor, tenantId: 'tenant-b' } },
      { actor: { ...command.actor, principalType: 'device' } },
    ])('denies untrusted administrator context before persistence: %j', async (override) => {
      const iam = { hasSiteWritePermission: jest.fn() };
      const siteOperatorFacts = { readAdmin: jest.fn(), save: jest.fn() };
      const service = build({ iam, siteOperatorFacts });
      await expect(
        service.operatorFactConfigurationAdminSave({ ...command, ...override } as any),
      ).rejects.toThrow('administrator authorization');
      expect(iam.hasSiteWritePermission).not.toHaveBeenCalled();
      expect(siteOperatorFacts.save).not.toHaveBeenCalled();
    });

    it('denies an exact-site IAM refusal and fails closed when IAM is unavailable', async () => {
      const siteOperatorFacts = { readAdmin: jest.fn(), save: jest.fn() };
      const refused = build({
        iam: { hasSiteWritePermission: jest.fn().mockResolvedValue(false) },
        siteOperatorFacts,
      });
      await expect(refused.operatorFactConfigurationAdminSave(command)).rejects.toThrow(
        'not permitted',
      );
      const unavailable = build({
        iam: { hasSiteWritePermission: jest.fn().mockRejectedValue(new Error('offline')) },
        siteOperatorFacts,
      });
      await expect(unavailable.operatorFactConfigurationAdminRead(command)).rejects.toThrow(
        'authorization is unavailable',
      );
      expect(siteOperatorFacts.save).not.toHaveBeenCalled();
      expect(siteOperatorFacts.readAdmin).not.toHaveBeenCalled();
    });
  });

  it('exposes topology sync snapshot and delta reads', async () => {
    const topologySync = {
      getSnapshot: jest.fn().mockResolvedValue({ cursor: '4' }),
      listChanges: jest.fn().mockResolvedValue({ cursor: '5' }),
    };
    const service = build({ topologySync });

    await service.topologySyncSnapshot(envelope);
    await service.topologySyncChanges({
      ...envelope,
      after: '4',
      limit: 25,
      entityTypes: ['camera', 'device', 'site'],
    });

    expect(topologySync.getSnapshot).toHaveBeenCalledWith('tenant-a', false);
    expect(topologySync.listChanges).toHaveBeenCalledWith(
      'tenant-a',
      '4',
      25,
      ['camera', 'site'],
      false,
    );
    await service.topologySyncSnapshot({ ...envelope, includeMeasurementConfig: true });
    await service.topologySyncChanges({ ...envelope, after: '4', includeMeasurementConfig: true });
    expect(topologySync.getSnapshot).toHaveBeenLastCalledWith('tenant-a', true);
    expect(topologySync.listChanges).toHaveBeenLastCalledWith('tenant-a', '4', undefined, [], true);
  });

  it('keeps only narrow owner-facing inventory reference validation', async () => {
    const referenceValidation = {
      validateIdentityMappings: jest.fn().mockResolvedValue({ valid: true }),
      resolveCamera: jest.fn().mockResolvedValue({ camera: { id: 'camera-a' } }),
    };
    const service = build({ referenceValidation });

    await service.deviceIdentityReferencesValidate({
      ...envelope,
      body: {
        agents: ['agent-a'],
        cameras: [{ cameraId: 'camera-a', agentId: 'agent-a' }],
      },
    });
    await service.cameraLiveReferenceResolve({
      ...envelope,
      body: { tenantId: 'tenant-a', cameraId: 'camera-a', agentId: 'agent-a' },
    });

    expect(referenceValidation.validateIdentityMappings).toHaveBeenCalledWith(
      'tenant-a',
      ['agent-a'],
      [{ cameraId: 'camera-a', agentId: 'agent-a' }],
    );
    expect(referenceValidation.resolveCamera).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      cameraId: 'camera-a',
      agentId: 'agent-a',
    });
  });

  it('forwards canonical resolution only for an explicit boolean opt-in', async () => {
    const result = { valid: true, canonicalCameraIds: ['registry-a'] };
    const validateIdentityMappings = jest.fn().mockResolvedValueOnce({ valid: true }).mockResolvedValueOnce(result);
    const service = build({ referenceValidation: { validateIdentityMappings } });
    const mappings = { agents: ['agent-a'], cameras: [{ cameraId: 'alias-a', agentId: 'agent-a' }] };

    await expect(service.deviceIdentityReferencesValidate({
      ...envelope, body: { ...mappings, resolveCanonicalCameraIds: false },
    })).resolves.toEqual({ valid: true });
    expect(validateIdentityMappings).toHaveBeenLastCalledWith('tenant-a', mappings.agents, mappings.cameras);
    await expect(service.deviceIdentityReferencesValidate({
      ...envelope, body: { ...mappings, resolveCanonicalCameraIds: true },
    })).resolves.toEqual(result);
    expect(validateIdentityMappings).toHaveBeenLastCalledWith('tenant-a', mappings.agents, mappings.cameras, true);
    await expect(service.deviceIdentityReferencesValidate({
      ...envelope, body: { ...mappings, resolveCanonicalCameraIds: 'true' },
    })).rejects.toThrow('Invalid canonical camera resolution selector');
    expect(validateIdentityMappings).toHaveBeenCalledTimes(2);
  });

  it('requires the exact active registry camera for a scoped projection read', async () => {
    const projection = { registryId: 'registry-a', cameraId: 'alias-a' };
    const resolveMeasurementWorkCamera = jest.fn().mockResolvedValue({ id: 'registry-a' });
    const readProjection = jest.fn().mockResolvedValue({ data: projection });
    const service = build({ referenceValidation: { resolveMeasurementWorkCamera }, drawingRevisions: { readProjection } });
    const request = { ...envelope, registryId: 'registry-a', expectedCameraRef: 'registry-a' };

    await expect(service.measurementConfigProjectionRead({ ...request, expectedCameraRef: 'alias-a' }))
      .rejects.toThrow('Camera projection scope changed');
    expect(readProjection).not.toHaveBeenCalled();
    await expect(service.measurementConfigProjectionRead(request)).resolves.toEqual({ data: projection });
    expect(resolveMeasurementWorkCamera).toHaveBeenCalledWith('tenant-a', 'registry-a');
    expect(readProjection).toHaveBeenCalledWith('tenant-a', 'registry-a', undefined);

    readProjection.mockResolvedValueOnce({ data: { ...projection, registryId: 'registry-b' } });
    await expect(service.measurementConfigProjectionRead(request)).rejects.toThrow('Camera projection scope changed');
    readProjection.mockClear();
    resolveMeasurementWorkCamera.mockRejectedValueOnce(new Error('Camera parents unavailable'));
    await expect(service.measurementConfigProjectionRead(request)).rejects.toThrow('Camera parents unavailable');
    expect(readProjection).not.toHaveBeenCalled();
  });

  it('proves each requested current enabled binding without accepting a body tenant or alias as authority', async () => {
    const scope = { tenantId: 'tenant-a', registryId: 'registry-a', measurementBindingIds: ['binding-a'] };
    const camera = { id: 'registry-a', cameraId: 'alias-a', agentId: 'agent-a', siteId: 'site-a' };
    const binding = { tenantId: 'tenant-a', registryId: 'registry-a', siteId: 'site-a',
      calibrationVersion: 2, measurementBindingId: 'binding-a', enabled: true };
    const projection = { ...camera, tenantId: 'tenant-a', registryId: camera.id, calibrationVersion: 2,
      projectionSeq: 7, bindings: [binding] };
    const referenceValidation = { resolveMeasurementWorkCamera: jest.fn().mockResolvedValue(camera) };
    const drawingRevisions = { readProjection: jest.fn().mockResolvedValue({ data: projection }) };
    const service = build({ referenceValidation, drawingRevisions });
    const request = { ...envelope, body: { measurementWorkScope: scope } };
    await expect(service.deviceIdentityReferencesValidate(request)).resolves.toEqual({ ...scope,
      cameraRef: camera.cameraId, connectorAgentId: camera.agentId, siteId: camera.siteId,
      calibrationVersion: 2, projectionSeq: 7, enabled: true });
    expect(drawingRevisions.readProjection).toHaveBeenCalledWith('tenant-a', camera.id);
    for (const invalid of [null, { ...projection, registryId: 'foreign' }, { ...projection, cameraId: 'other' },
      { ...projection, bindings: [] }, { ...projection, bindings: [{ ...binding, enabled: false }] },
      { ...projection, bindings: [{ ...binding, calibrationVersion: 1 }] },
      { ...projection, bindings: [binding, binding] }]) {
      drawingRevisions.readProjection.mockResolvedValue({ data: invalid });
      await expect(service.deviceIdentityReferencesValidate(request)).rejects.toThrow('unavailable or changed');
    }
    referenceValidation.resolveMeasurementWorkCamera.mockClear();
    for (const invalid of [{ ...scope, tenantId: 'other' }, { ...scope, assignmentId: 'unproved' }])
      await expect(service.deviceIdentityReferencesValidate({ ...envelope, body: { measurementWorkScope: invalid } })).rejects.toThrow('invalid measurement work scope');
    expect(referenceValidation.resolveMeasurementWorkCamera).not.toHaveBeenCalled();
    drawingRevisions.readProjection.mockResolvedValue({ data: { ...projection,
      bindings: [binding, { ...binding, measurementBindingId: 'binding-b' }] } });
    await expect(service.deviceIdentityReferencesValidate({ ...request,
      body: { ...request.body, measurementWorkCompleteCurrentSet: true } })).rejects.toThrow('omits current enabled bindings');
    await expect(service.deviceIdentityReferencesValidate({ ...request, body: {
      measurementWorkScope: { ...scope, measurementBindingIds: ['binding-a', 'binding-b'] },
      measurementWorkCompleteCurrentSet: true,
    } })).resolves.toMatchObject({ measurementBindingIds: ['binding-a', 'binding-b'] });
    drawingRevisions.readProjection.mockResolvedValue({ data: { ...projection, bindings: [] } });
    await expect(service.deviceIdentityReferencesValidate({ ...request, body: {
      measurementWorkScope: { ...scope, measurementBindingIds: [] }, measurementWorkCompleteCurrentSet: true,
    } })).resolves.toMatchObject({ measurementBindingIds: [] });
    await expect(service.deviceIdentityReferencesValidate({ ...request, body: {
      measurementWorkScope: { ...scope, measurementBindingIds: [] },
    } })).rejects.toThrow('invalid measurement work scope');
    await expect(service.deviceIdentityReferencesValidate({ ...request, body: {
      ...request.body, measurementWorkCompleteCurrentSet: 'true',
    } } as any)).rejects.toThrow('invalid measurement work completeness selector');
  });

  it('adds current typed camera scope proof to the existing identity reference check', async () => {
    const referenceValidation = {
      validateIdentityMappings: jest.fn().mockResolvedValue({ valid: true }),
      validateAiCameraScope: jest.fn().mockResolvedValue({ valid: true }),
    };
    const service = build({ referenceValidation });
    const aiScopeCheck = {
      cameraRef: 'camera-a',
      connectorAgentId: 'agent-a',
      scopeKind: 'zone',
      scopeRef: 'zone-a',
    };

    await expect(
      service.deviceIdentityReferencesValidate({
        ...envelope,
        body: {
          agents: ['agent-a'],
          cameras: [{ cameraId: 'camera-a', agentId: 'agent-a' }],
          aiScopeCheck,
        },
      }),
    ).resolves.toEqual({ valid: true, aiScopeValid: true });
    expect(referenceValidation.validateAiCameraScope).toHaveBeenCalledWith(
      'tenant-a',
      aiScopeCheck,
    );
  });

  it('rebuilds only the requested tenant snapshot before requesting its MQTT ACL generation', async () => {
    const runtimeConfigRefresh = {
      requestAclRefresh: jest.fn().mockResolvedValue({ generation: 42 }),
    };
    const service = build({ runtimeConfigRefresh });

    const response = await service.runtimeConfigAclDeviceIdentityProjection({
      ...deviceIdentityEnvelope,
      body: { eventId: 'event-a' },
    });

    expect(runtimeConfigRefresh.requestAclRefresh).toHaveBeenCalledWith(
      'device_identity.runtime_projection_requested.v1',
      'tenant-a',
      'event-a',
    );
    expect(response).toEqual({
      data: { tenantId: 'tenant-a', eventId: 'event-a', generation: 42 },
    });
  });

  it('rejects runtime projection requests without an event id', async () => {
    const runtimeConfigRefresh = { requestAclRefresh: jest.fn() };
    const service = build({ runtimeConfigRefresh });

    await expect(
      service.runtimeConfigAclDeviceIdentityProjection({
        ...deviceIdentityEnvelope,
        body: {},
      }),
    ).rejects.toThrow('eventId is required');
    expect(runtimeConfigRefresh.requestAclRefresh).not.toHaveBeenCalled();
  });

  it('rejects the generic token for the Device Identity projection contract', async () => {
    const runtimeConfigRefresh = { requestAclRefresh: jest.fn() };
    const service = build({ runtimeConfigRefresh });

    await expect(
      service.runtimeConfigAclDeviceIdentityProjection({
        ...envelope,
        body: { eventId: 'event-a' },
      }),
    ).rejects.toThrow('invalid internal token for device identity service');
    expect(runtimeConfigRefresh.requestAclRefresh).not.toHaveBeenCalled();
  });

  it('rejects calls without the internal service token', async () => {
    const service = build({ features: { list: jest.fn() } });
    await expect(service.featuresList({ tenantId: 'tenant-a' })).rejects.toThrow(
      'invalid internal token',
    );
  });

  it('delegates topology.tenant.purge to the purge service, guarded by the internal token', async () => {
    const tenantPurgeService = {
      purgeTenant: jest.fn().mockResolvedValue({ ok: true, deleted: { agents: 3 } }),
    };
    const service = build({ tenantPurgeService });

    const result = await service.tenantPurge({ ...envelope, purgeId: 'purge-1' });

    expect(tenantPurgeService.purgeTenant).toHaveBeenCalledWith('tenant-a');
    expect(result).toEqual({ ok: true, deleted: { agents: 3 } });
  });

  it('refuses topology.tenant.purge without the internal service token', async () => {
    const tenantPurgeService = { purgeTenant: jest.fn() };
    const service = build({ tenantPurgeService });

    await expect(service.tenantPurge({ tenantId: 'tenant-a', purgeId: 'purge-1' })).rejects.toThrow(
      'invalid internal token',
    );
    expect(tenantPurgeService.purgeTenant).not.toHaveBeenCalled();
  });
});


describe('owner-proven legacy readiness',()=>{
  it('uses legacy only for explicit true; absent proof and retained work never promote a camera-wide receipt',async()=>{
    const old=process.env.INTERNAL_SERVICE_TOKEN,oldFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;process.env.INTERNAL_SERVICE_TOKEN='snapshot-test';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    try{
      const service=Object.create(TopologyDomainService.prototype) as TopologyDomainService;
      const legacy=jest.fn().mockResolvedValue('legacy'),managed=jest.fn().mockResolvedValue('managed');
      let proof:any={data:{legacyEligible:true,hasRetainedMembership:false,projectionSeq:1,calibrationVersion:1}};
      Object.assign(service,{sites:{assertActiveCamera:jest.fn()},drawingRevisions:{readProjection:jest.fn().mockResolvedValue({data:{bindings:[],projectionSeq:1,calibrationVersion:1}})},
        measurementWorkIdentity:{loadMeasurementWorkSnapshot:jest.fn(async()=>proof)},cameraCalibrationReadiness:{getForCamera:legacy,getForManagedCamera:managed}});
      const request={tenantId:'tenant',registryId:'camera',internalToken:'snapshot-test'};
      expect(await service.cameraCalibrationReadinessGet(request)).toBe('legacy');expect(legacy).toHaveBeenLastCalledWith('tenant','camera');
      proof={data:{hasRetainedMembership:false,projectionSeq:1,calibrationVersion:1}};
      expect(await service.cameraCalibrationReadinessGet(request)).toBe('legacy');expect(legacy).toHaveBeenLastCalledWith('tenant','camera',true);
      proof={data:{legacyEligible:false,hasRetainedMembership:true,projectionSeq:1,calibrationVersion:1}};
      expect(await service.cameraCalibrationReadinessGet(request)).toBe('managed');expect(managed).toHaveBeenCalledWith('tenant','camera',proof);
    }finally{if(old===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=old;if(oldFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldFile;}
  });
});


describe('owner-snapshot current output',()=>{
 it('ignores only the rebuilt timestamp while joining the same issued projection and current snapshot',async()=>{
  const old=process.env.INTERNAL_SERVICE_TOKEN,oldFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;process.env.INTERNAL_SERVICE_TOKEN='snapshot-test';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  try{
   const service=Object.create(TopologyDomainService.prototype) as TopologyDomainService;
   const projection={bindings:[],projectionSeq:1,calibrationVersion:1,projectedAt:'2026-01-02T00:00:00.000Z'},issued={...projection,projectedAt:'2026-01-01T00:00:00.000Z'};
   const snapshot={data:{projectionSeq:1,calibrationVersion:1,assignments:[]}},output={data:{bindings:[]}};
   const readProjection=jest.fn().mockResolvedValueOnce({data:projection}).mockResolvedValueOnce({data:{...projection,projectedAt:'2026-01-03T00:00:00.000Z'}});
   Object.assign(service,{sites:{assertActiveCamera:jest.fn()},drawingRevisions:{readProjection},measurementWorkIdentity:{loadMeasurementWorkSnapshot:jest.fn().mockResolvedValue(snapshot)},measurementOutput:{readIssuedProjection:jest.fn().mockResolvedValue(issued),readCurrentOutput:jest.fn().mockResolvedValue(output)}});
   await expect(service.cameraCalibrationReadinessGet({tenantId:'tenant',registryId:'camera',view:'output-v1',internalToken:'snapshot-test'})).resolves.toEqual(output);
  }finally{if(old===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=old;if(oldFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldFile;}
 });
 it('withholds an observed output when the work snapshot changes during the read',async()=>{
  const old=process.env.INTERNAL_SERVICE_TOKEN,oldFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;process.env.INTERNAL_SERVICE_TOKEN='snapshot-test';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  try{
   const service=Object.create(TopologyDomainService.prototype) as TopologyDomainService;
   const projection={bindings:[],projectionSeq:1,calibrationVersion:1},issued={...projection,projectedAt:'2026-01-01T00:00:00.000Z'},first={data:{projectionSeq:1,calibrationVersion:1,assignments:[]}},second={data:{projectionSeq:2,calibrationVersion:1,assignments:[]}};
   const load=jest.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second),read=jest.fn().mockResolvedValue({data:{bindings:[]}});
   Object.assign(service,{sites:{assertActiveCamera:jest.fn()},drawingRevisions:{readProjection:jest.fn().mockResolvedValue({data:projection})},measurementWorkIdentity:{loadMeasurementWorkSnapshot:load},measurementOutput:{readIssuedProjection:jest.fn().mockResolvedValue(issued),readCurrentOutput:read}});
   await expect(service.cameraCalibrationReadinessGet({tenantId:'tenant',registryId:'camera',view:'output-v1',internalToken:'snapshot-test'})).rejects.toThrow('changed; refresh');
   expect(read).toHaveBeenCalledWith(first,issued);expect(load).toHaveBeenCalledTimes(2);
  }finally{if(old===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=old;if(oldFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldFile;}
 });
});
