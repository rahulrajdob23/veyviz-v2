import { AiHdClientAccessService } from './ai-hd-client-access.service';

function fixture() {
  const camera = { id: 'box-cam', site: 'site-a', zoneId: 'zone-a',
    streamPolicy: { aiHdDelivery: 'direct', aiHdAllowedClients: ['allowed'] } };
  const cameras = { registry: jest.fn().mockResolvedValue({ items: [camera] }) };
  const clients = { listServiceClientPrincipalOptions: jest.fn().mockResolvedValue({ data:
    ['allowed', 'elsewhere', 'no-permission', 'revoked'].map(clientId => ({
      clientId, displayName: clientId, adminStatus: clientId === 'revoked' ? 'revoked' : 'active',
    })) }) };
  const permissions = {
    resolvePermissions: jest.fn(async (_tenant, _type, id) => id === 'allowed' ? ['camera.streams.read'] : []),
    resolveScopedPermissionsInAnyScope: jest.fn(async (_tenant, _type, id) => id === 'elsewhere' ? ['camera.streams.read'] : []),
  };
  return { service: new AiHdClientAccessService(cameras as never, clients as never, permissions as never),
    cameras, clients, permissions };
}

describe('camera AI-client access', () => {
  it('uses owner-resolved camera scope, not registration alone', async () => {
    const { service, permissions } = fixture();
    const result = await service.list('tenant-a', 'box-cam');
    expect(result.items.map(x => [x.clientId, x.eligible, x.ineligibilityReason])).toEqual([
      ['allowed', true, undefined], ['elsewhere', false, 'camera_scope_denied'],
      ['no-permission', false, 'missing_stream_permission'], ['revoked', false, 'inactive'],
    ]);
    expect(permissions.resolvePermissions).toHaveBeenCalledWith('tenant-a', 'client', 'allowed', {
      cameraId: 'box-cam', siteId: 'site-a', zoneId: 'zone-a',
    });
  });
  it('denies unknown cameras and client IDs', async () => {
    const { service } = fixture();
    await expect(service.list('tenant-a', 'other-camera')).rejects.toThrow('camera not found');
    await expect(service.validateSave('tenant-a', 'box-cam', {
      aiHdEnabled: true, aiHdDelivery: 'direct', aiHdAllowedClients: ['unregistered'],
    })).rejects.toThrow('not eligible');
  });
  it('rechecks stored selections when enabling AI without changing delivery', async () => {
    const { service, permissions } = fixture();
    permissions.resolvePermissions.mockResolvedValue([]);
    await expect(service.validateSave('tenant-a', 'box-cam', { aiHdEnabled: true })).rejects.toThrow('not eligible');
  });
  it('reports authority outage and never grants optimistic access', async () => {
    const { service, permissions } = fixture();
    permissions.resolvePermissions.mockRejectedValue(new Error('unavailable'));
    const result = await service.list('tenant-a', 'box-cam');
    expect(result.items[0].ineligibilityReason).toBe('identity_unavailable');
    await expect(service.validateSave('tenant-a', 'box-cam', { aiHdEnabled: true })).rejects.toThrow('authorization unavailable');
  });
  it('allows disabling AI during an authority outage', async () => {
    const { service, cameras } = fixture();
    await service.validateSave('tenant-a', 'box-cam', { aiHdEnabled: false });
    expect(cameras.registry).not.toHaveBeenCalled();
  });
});
