import { MobileCameraGroupsService } from './mobile-camera-groups.service';
import { MobilePriorityService } from './mobile-priority.service';

describe('MobileCameraGroupsService', () => {
  const user = {
    sub: 'operator-1',
    tenantId: 'tenant-a',
    roles: ['viewer'],
    permissions: ['camera.registry.read'],
    raw: {},
  } as never;

  it('keeps stable site/floor/zone grouping while surfacing attention cameras separately', async () => {
    const cameras = {
      list: jest.fn().mockResolvedValue({
        data: [
          {
            id: 'cam-3',
            cameraId: 'cam-3',
            name: 'Entrance 2',
            siteId: 'site-b',
            siteName: 'Branch',
            siteDisplayOrder: 2,
            floorLabel: 'Ground',
            floorDisplayOrder: 1,
            zoneId: 'zone-2',
            zoneLabel: 'Lobby',
            zoneDisplayOrder: 1,
            cameraDisplayOrder: 1,
            status: 'online',
            pinned: true,
          },
          {
            id: 'cam-2',
            cameraId: 'cam-2',
            name: 'Cash Counter',
            siteId: 'site-a',
            siteName: 'HQ',
            siteDisplayOrder: 1,
            floorLabel: 'Ground',
            floorDisplayOrder: 1,
            zoneId: 'zone-1',
            zoneLabel: 'Retail',
            zoneDisplayOrder: 1,
            cameraDisplayOrder: 2,
            status: 'offline',
          },
          {
            id: 'cam-1',
            cameraId: 'cam-1',
            name: 'Atrium',
            siteId: 'site-a',
            siteName: 'HQ',
            siteDisplayOrder: 1,
            floorLabel: 'First',
            floorDisplayOrder: 2,
            zoneId: 'zone-3',
            zoneLabel: 'Atrium',
            zoneDisplayOrder: 1,
            cameraDisplayOrder: 1,
            health: { status: 'warning' },
            recentlyViewed: true,
          },
          {
            id: 'cam-4',
            cameraId: 'cam-4',
            name: 'Vault',
            siteId: 'site-a',
            siteName: 'HQ',
            siteDisplayOrder: 1,
            floorId: 'floor-2',
            floorLabel: 'Second',
            floorDisplayOrder: 3,
            zoneId: 'zone-4',
            zoneLabel: 'Restricted',
            zoneDisplayOrder: 1,
            cameraDisplayOrder: 1,
            status: 'critical',
            criticality: 'critical',
            criticalAlertCount: 2,
          },
        ],
        meta: { total: 4 },
      }),
    };
    const service = new MobileCameraGroupsService(
      cameras as never,
      new MobilePriorityService(),
    );

    const result = await service.liveGroups({}, 'tenant-a', user);

    expect(cameras.list).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, limit: 200 }),
      'tenant-a',
      user,
      undefined,
    );
    expect(result.data.needsAttention.map((camera) => camera.cameraId)).toEqual(
      ['cam-4', 'cam-2', 'cam-1'],
    );
    expect(result.data.needsAttention[1]).toMatchObject({
      cameraName: 'Cash Counter',
      rail: 'offline',
      siteDisplayOrder: 1,
      floorDisplayOrder: 1,
      zoneDisplayOrder: 1,
      cameraDisplayOrder: 2,
    });
    expect(result.data.sites.map((site) => site.label)).toEqual([
      'HQ',
      'Branch',
    ]);
    expect(result.data.sites[0].floors.map((floor) => floor.label)).toEqual([
      'Ground',
      'First',
      'Second',
    ]);
    expect(result.data.sites[0]).toMatchObject({ displayOrder: 1 });
    expect(result.data.sites[0].floors[0]).toMatchObject({ displayOrder: 1 });
    expect(result.data.sites[0].floors[0].zones[0]).toMatchObject({
      displayOrder: 1,
    });
    expect(result.data.totals).toEqual({
      cameras: 4,
      online: 1,
      offline: 2,
      degraded: 1,
    });
    expect(result.data.pinned.map((camera) => camera.cameraId)).toEqual([
      'cam-3',
    ]);
    expect(result.data.recentlyActive.map((camera) => camera.cameraId)).toEqual(
      ['cam-1'],
    );
    expect(result.data.critical.map((camera) => camera.cameraId)).toEqual([
      'cam-4',
    ]);
    expect(result.data.offline.map((camera) => camera.cameraId)).toEqual([
      'cam-2',
    ]);
    expect(JSON.stringify(result.data)).not.toContain('rtsp://');
    expect(result.meta.truncated).toBe(false);
  });

  it('bounds camera grouping responses and marks saturated responses as truncated', async () => {
    const cameras = {
      list: jest.fn().mockResolvedValue({
        data: Array.from({ length: 200 }, (_, index) => ({
          id: `cam-${index}`,
          cameraId: `cam-${index}`,
          name: `Camera ${index}`,
          siteId: 'site-a',
          status: 'online',
        })),
      }),
    };
    const service = new MobileCameraGroupsService(
      cameras as never,
      new MobilePriorityService(),
    );

    const result = await service.liveGroups({ limit: 200 }, 'tenant-a', user);

    expect(cameras.list).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 200 }),
      'tenant-a',
      user,
      undefined,
    );
    expect(result.meta.truncated).toBe(true);
  });

  it('rejects unsupported filters and out-of-range limits', async () => {
    const cameras = { list: jest.fn() };
    const service = new MobileCameraGroupsService(
      cameras as never,
      new MobilePriorityService(),
    );

    await expect(
      service.liveGroups({ cursor: 'not-supported' }, 'tenant-a', user),
    ).rejects.toMatchObject({ name: 'ZodError' });
    await expect(
      service.liveGroups({ limit: 201 }, 'tenant-a', user),
    ).rejects.toMatchObject({ name: 'ZodError' });
    expect(cameras.list).not.toHaveBeenCalled();
  });

  it('passes only validated filters and post-filters the permission-resolved rows', async () => {
    const cameras = {
      list: jest.fn().mockResolvedValue({
        data: [
          {
            id: 'cam-a',
            cameraId: 'cam-a',
            name: 'North Lobby',
            tenantId: 'tenant-a',
            siteId: 'site-a',
            floorId: 'floor-1',
            zoneId: 'zone-1',
            status: 'online',
          },
          {
            id: 'cam-b',
            cameraId: 'cam-b',
            name: 'South Lobby',
            tenantId: 'tenant-a',
            siteId: 'site-b',
            floorId: 'floor-2',
            zoneId: 'zone-2',
            status: 'online',
          },
        ],
        meta: { total: 2 },
      }),
    };
    const service = new MobileCameraGroupsService(
      cameras as never,
      new MobilePriorityService(),
    );

    const result = await service.liveGroups(
      {
        siteId: 'site-a',
        floorId: 'floor-1',
        zoneId: 'zone-1',
        q: 'north',
        limit: 20,
      },
      'tenant-a',
      user,
      '10.0.0.5',
    );

    expect(cameras.list).toHaveBeenCalledWith(
      {
        siteId: 'site-a',
        agentId: 'floor-1',
        zoneId: 'zone-1',
        q: 'north',
        page: 1,
        limit: 20,
      },
      'tenant-a',
      user,
      '10.0.0.5',
    );
    expect(result.data.sites).toHaveLength(1);
    expect(result.data.sites[0].id).toBe('site-a');
    expect(result.data.sites[0].floors[0].id).toBe('floor-1');
    expect(result.data.sites[0].floors[0].zones[0].id).toBe('zone-1');
    expect(result.meta.count).toBe(1);
  });

  it('fails closed for missing or cross-tenant principals and rows', async () => {
    const cameras = {
      list: jest.fn().mockResolvedValue({
        data: [
          {
            id: 'cam-foreign',
            cameraId: 'cam-foreign',
            tenantId: 'tenant-b',
            siteId: 'site-b',
          },
        ],
      }),
    };
    const service = new MobileCameraGroupsService(
      cameras as never,
      new MobilePriorityService(),
    );

    await expect(service.liveGroups({}, 'tenant-a')).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      service.liveGroups({}, 'tenant-a', {
        ...(user as object),
        tenantId: 'tenant-b',
      } as never),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      service.liveGroups({}, 'tenant-a', user),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('fails closed when the camera registry response is malformed', async () => {
    const cameras = { list: jest.fn().mockResolvedValue({ data: null }) };
    const service = new MobileCameraGroupsService(
      cameras as never,
      new MobilePriorityService(),
    );

    await expect(
      service.liveGroups({}, 'tenant-a', user),
    ).rejects.toMatchObject({ status: 502 });
  });

  it('maps topology agent floors before filtering and keeps health statuses on contract rails', async () => {
    const cameras = {
      list: jest.fn().mockResolvedValue({
        data: [
          {
            id: 'camera-healthy',
            cameraId: 'camera-healthy',
            name: 'North Entry',
            tenantId: 'tenant-a',
            siteId: 'site-a',
            agentId: 'floor-7',
            floorLabel: 'Level 7',
            zoneId: 'zone-a',
            zoneLabel: 'Entry',
            health: { status: 'healthy' },
            pinned: true,
          },
          {
            id: 'camera-offline',
            cameraId: 'camera-offline',
            name: 'South Entry',
            tenantId: 'tenant-a',
            siteId: 'site-a',
            agentId: 'floor-7',
            floorLabel: 'Level 7',
            zoneId: 'zone-a',
            zoneLabel: 'Entry',
            online: false,
            recentlyViewed: true,
          },
        ],
      }),
    };
    const service = new MobileCameraGroupsService(
      cameras as never,
      new MobilePriorityService(),
    );

    const result = await service.liveGroups(
      { floorId: 'floor-7', q: 'level 7', limit: '2' } as never,
      'tenant-a',
      user,
    );

    expect(cameras.list).toHaveBeenCalledWith(
      {
        agentId: 'floor-7',
        q: 'level 7',
        page: 1,
        limit: 2,
      },
      'tenant-a',
      user,
      undefined,
    );
    expect(result.meta.count).toBe(2);
    expect(result.data.sites[0].floors[0].id).toBe('floor-7');
    expect(
      result.data.sites[0].floors[0].zones[0].cameras.map(
        (camera) => camera.cameraId,
      ),
    ).toEqual(['camera-healthy', 'camera-offline']);
    expect(result.data.pinned.map((camera) => camera.cameraId)).toEqual([
      'camera-healthy',
    ]);
    expect(result.data.recentlyActive.map((camera) => camera.cameraId)).toEqual(
      ['camera-offline'],
    );
    expect(result.data.offline.map((camera) => camera.cameraId)).toEqual([
      'camera-offline',
    ]);
    expect(result.data.totals).toEqual({
      cameras: 2,
      online: 1,
      offline: 1,
      degraded: 0,
    });
  });

  it('rejects rows without a stable identity or site scope instead of synthesizing cards', async () => {
    const cameras = {
      list: jest.fn().mockResolvedValue({
        data: [
          { id: 'camera-1', siteId: 'site-a' },
          { name: 'missing identity', siteId: 'site-a' },
        ],
      }),
    };
    const service = new MobileCameraGroupsService(
      cameras as never,
      new MobilePriorityService(),
    );

    await expect(
      service.liveGroups({}, 'tenant-a', user),
    ).rejects.toMatchObject({
      status: 502,
    });
  });

  it('caps every priority rail and uses stable tie-breaking', async () => {
    const cameras = {
      list: jest.fn().mockResolvedValue({
        data: Array.from({ length: 20 }, (_, index) => ({
          id: `cam-${19 - index}`,
          cameraId: `cam-${19 - index}`,
          name: `Camera ${19 - index}`,
          tenantId: 'tenant-a',
          siteId: 'site-a',
          floorId: 'floor-1',
          zoneId: 'zone-1',
          status: 'critical',
          pinned: true,
          recentlyViewed: true,
        })),
        meta: { total: 20 },
      }),
    };
    const service = new MobileCameraGroupsService(
      cameras as never,
      new MobilePriorityService(),
    );

    const result = await service.liveGroups({}, 'tenant-a', user);

    expect(result.data.needsAttention).toHaveLength(12);
    expect(result.data.pinned).toHaveLength(12);
    expect(result.data.recentlyActive).toHaveLength(12);
    expect(result.data.critical).toHaveLength(12);
    expect(result.data.needsAttention.map((row) => row.cameraId)).toEqual(
      Array.from({ length: 12 }, (_, index) => `cam-${index}`),
    );
  });
});
