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
