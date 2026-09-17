import { SiteOperatorFactConfigurationController } from './site-operator-fact-configuration.controller';
import type { TopologyDomainService } from './topology.service';

describe('SiteOperatorFactConfigurationController', () => {
  it('keeps owner, administrator read and administrator save commands separate', async () => {
    const service = {
      operatorFactConfiguration: jest.fn().mockResolvedValue({ authority: {}, approvals: [] }),
      operatorFactConfigurationAdminRead: jest
        .fn()
        .mockResolvedValue({ data: { status: 'unavailable' } }),
      operatorFactConfigurationAdminSave: jest
        .fn()
        .mockResolvedValue({ data: { status: 'configured' } }),
    };
    const controller = new SiteOperatorFactConfigurationController(
      service as unknown as TopologyDomainService,
    );
    const owner = { tenantId: 'tenant-a', siteId: 'site-a', internalToken: 'owner-token' };
    const admin = {
      ...owner,
      actor: {
        id: 'admin-a',
        tenantId: 'tenant-a',
        principalType: 'user' as const,
      },
      authContext: {
        principalType: 'user' as const,
        principalIds: ['admin-a'],
        permissionId: 'topology.sites.write',
      },
    };
    const save = { ...admin, body: { expectedConfigurationRevision: 0 } };

    await controller.ownerRead(owner);
    await controller.adminRead(admin);
    await controller.adminSave(save);

    expect(service.operatorFactConfiguration).toHaveBeenCalledWith(owner);
    expect(service.operatorFactConfigurationAdminRead).toHaveBeenCalledWith(admin);
    expect(service.operatorFactConfigurationAdminSave).toHaveBeenCalledWith(save);
  });
});
