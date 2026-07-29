import { MobileReadService } from './mobile-read.service';

describe('MobileReadService', () => {
  it('delegates mobile DTO composition to the mobile-experience owner', async () => {
    const experience = {
      cameras: jest.fn().mockResolvedValue({
        rows: [{ id: 'camera-1', status: 'offline' }],
        meta: { total: 1 },
      }),
    };
    const service = new MobileReadService(experience as never);

    await expect(
      service.cameras(
        'tenant-a',
        { page: 1, limit: 20 },
        undefined,
        '127.0.0.1',
        'request-1',
      ),
    ).resolves.toEqual({
      rows: [{ id: 'camera-1', status: 'offline' }],
      meta: { total: 1 },
    });
    expect(experience.cameras).toHaveBeenCalledWith(
      'tenant-a',
      { page: 1, limit: 20 },
      undefined,
      '127.0.0.1',
      'request-1',
    );
  });

  describe('me', () => {
    const owner = { tenantId: 'tenant-a', principal: { id: 'user-1' } };
    const user = { sub: 'user-1', tenantId: 'tenant-a' } as never;
    const previous = process.env.TENANT_DISCOVERY_CONFIG_JSON;

    afterEach(() => {
      if (previous === undefined) {
        delete process.env.TENANT_DISCOVERY_CONFIG_JSON;
      } else {
        process.env.TENANT_DISCOVERY_CONFIG_JSON = previous;
      }
    });

    it('annotates the owner payload with the configured tenant display label', async () => {
      process.env.TENANT_DISCOVERY_CONFIG_JSON = JSON.stringify({
        tenants: [{ realm: 'tenant-a', displayName: 'Tenant A Studios' }],
      });
      const experience = { me: jest.fn().mockResolvedValue(owner) };
      const service = new MobileReadService(experience as never);

      await expect(service.me(user, '127.0.0.1', 'request-1')).resolves.toEqual(
        {
          ...owner,
          tenantDisplayName: 'Tenant A Studios',
        },
      );
      expect(experience.me).toHaveBeenCalledWith(
        user,
        '127.0.0.1',
        'request-1',
      );
    });

    it('leaves the owner payload untouched when no label is configured', async () => {
      process.env.TENANT_DISCOVERY_CONFIG_JSON = JSON.stringify({
        tenants: [{ realm: 'tenant-b', displayName: 'Tenant B' }],
      });
      const experience = { me: jest.fn().mockResolvedValue(owner) };
      const service = new MobileReadService(experience as never);

      await expect(service.me(user, '127.0.0.1', 'request-1')).resolves.toEqual(
        owner,
      );
    });
  });
});
