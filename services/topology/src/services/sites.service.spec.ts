import type { Model } from 'mongoose';
import type { AgentEntity } from '../models/agent.model';
import type { CameraEntity } from '../models/camera.model';
import { SiteEntity } from '../models/site.model';
import type { ZoneEntity } from '../models/zone.model';
import { SitesService } from './sites.service';
import type { TopologySyncOutboxService } from './topology-sync-outbox.service';

describe('SitesService owner contract', () => {
  it('returns tenant-bearing site rows from the requested tenant only', async () => {
    const site = {
      id: 'site-a',
      tenantId: 'tenant-a',
      name: 'Site A',
      groupId: 'group-a',
    } as SiteEntity;
    const siteModel = {
      find: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnThis(),
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue([site]),
      }),
    } as unknown as Model<SiteEntity>;
    const service = new SitesService(
      siteModel,
      {} as Model<AgentEntity>,
      {} as Model<CameraEntity>,
      {} as Model<ZoneEntity>,
      {} as TopologySyncOutboxService,
    );

    await expect(service.list('tenant-a')).resolves.toEqual({
      data: [
        {
          id: 'site-a',
          tenantId: 'tenant-a',
          name: 'Site A',
          groupId: 'group-a',
        },
      ],
    });
    expect(siteModel.find).toHaveBeenCalledWith({ tenantId: 'tenant-a' });
  });
});
