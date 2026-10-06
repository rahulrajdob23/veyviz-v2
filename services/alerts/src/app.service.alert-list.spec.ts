import { AppService } from './app.service';

it('scopes a Watchlist alert deep link to its exact tenant event', async () => {
  const row = {
    id: 'alert-watchlist-1',
    tenantId: 'tenant-a',
    cameraId: 'cam-a',
    ts: 1_780_000_000_000,
    type: 'watchlist_match',
    category: 'suspicious',
    severity: 'critical',
    payload: {},
  };
  const countDocuments = jest.fn().mockResolvedValue(1);
  const find = jest.fn(() => ({
    sort: () => ({
      skip: () => ({
        limit: () => ({
          lean: async () => [row],
        }),
      }),
    }),
  }));
  const service = Object.create(AppService.prototype) as AppService;
  (service as any).alertModel = { countDocuments, find };
  (service as any).resolveListMediaPath = jest.fn(() => undefined);

  await expect(
    service.list(
      { alertId: row.id, page: 1, limit: 50, view: 'events' },
      'tenant-a',
    ),
  ).resolves.toMatchObject({ data: [{ id: row.id }] });
  expect(countDocuments).toHaveBeenCalledWith({
    tenantId: 'tenant-a',
    $and: [{ $or: [{ id: row.id }] }],
  });
  expect(find).toHaveBeenCalledWith(
    expect.objectContaining({ tenantId: 'tenant-a' }),
  );
});


it.each(['site-O1', 'site-o1', 'foreign-site'])(
  'keeps exact site %s separate for event lists, statistics and grouped Analytics',
  async (siteId) => {
    const service = Object.create(AppService.prototype) as any;
    const countDocuments = jest.fn().mockResolvedValue(0);
    const find = jest.fn(() => ({
      sort: () => ({
        skip: () => ({ limit: () => ({ lean: async () => [] }) }),
      }),
    }));
    const aggregate = jest.fn().mockResolvedValue([{}]);
    service.alertModel = { countDocuments, find, aggregate };
    await service.list(
      { alertId: 'owned', siteId, page: 1, limit: 50, view: 'events' },
      'tenant-a',
    );
    expect(countDocuments).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-a', siteId }),
    );
    const countIncidents = jest.fn(() => ({ exec: async () => 0 }));
    const findIncidents = jest.fn(() => ({
      sort: () => ({
        skip: () => ({
          limit: () => ({ lean: () => ({ exec: async () => [] }) }),
        }),
      }),
    }));
    service.incidentModel = {
      countDocuments: countIncidents,
      find: findIncidents,
    };
    service.closeStaleIncidents = jest.fn();
    await service.listIncidents({ siteId, page: 1, limit: 50 }, 'tenant-a');
    expect(countIncidents).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-a', siteId }),
    );
    await service.stats({ tenantId: 'tenant-a', siteId, from: 0, to: 100 });
    expect(aggregate.mock.calls[0][0][0].$match).toMatchObject({
      tenantId: 'tenant-a',
      siteId,
    });
    await service.incidentAnalytics({
      tenantId: 'tenant-a',
      cameraIds: ['cam-a'],
      siteId,
      from: 0,
      to: 100,
    });
    expect(aggregate.mock.calls[1][0][0].$match).toMatchObject({
      tenantId: 'tenant-a',
      siteId,
      cameraId: { $in: ['cam-a'] },
    });
  },
);

it('keeps missing and out-of-scope Alert detail identical without owner camera metadata', async () => {
  const cameraId = 'private-owner-camera-not-in-request';
  const id = 'guessed-alert';
  const row = { id, tenantId: 'tenant-a', cameraId, payload: {} };
  const findOne = jest.fn(() => ({ lean: () => ({ exec: async (): Promise<typeof row | null> => row }) }));
  const service = Object.create(AppService.prototype) as AppService;
  (service as any).alertModel = { findOne };
  (service as any).resolveListMediaPath = jest.fn(() => undefined);

  const denied = [];
  for (const scope of [[], ['other-site-camera']]) {
    const error = await service.getAlertDetail(id, 'tenant-a', scope).catch((value) => value);
    expect(error.getStatus()).toBe(404);
    expect(error.message).toBe('Alert not found');
    expect(JSON.stringify(error.getResponse())).not.toContain(cameraId);
    expect(JSON.stringify(error.getResponse())).not.toContain(id);
    denied.push(error.getResponse());
  }
  await expect(service.getAlertDetail(id, 'tenant-a', [cameraId])).resolves.toMatchObject({ id, cameraId });
  findOne.mockImplementation(() => ({ lean: () => ({ exec: async () => null }) }));
  const missing = await service.getAlertDetail(id, 'tenant-a', []).catch((value) => value);
  expect(missing.getStatus()).toBe(404);
  expect(denied).toEqual([missing.getResponse(), missing.getResponse()]);
  expect(findOne).toHaveBeenCalledWith({ id, tenantId: 'tenant-a' });
});
