import { DashboardChangeRelay, DASHBOARD_ANALYTICS_STREAM } from './dashboard-change-relay';

describe('dashboard committed change relay', () => {
  it('opens the source cursor before publishing a new epoch', async () => {
    const watch = {
      tryNext: jest.fn().mockResolvedValue(null),
      next: jest.fn().mockResolvedValue(null),
    };
    const collection = { watch: jest.fn().mockReturnValue(watch) };
    const redis = { get: jest.fn().mockResolvedValue(null), eval: jest.fn().mockResolvedValue(1) };
    const relay = Object.assign(Object.create(DashboardChangeRelay.prototype), {
      connection: { db: { collection: () => collection } },
      redis,
      stopped: false,
    }) as DashboardChangeRelay;
    await (relay as unknown as { relay(owner: string): Promise<void> }).relay('lease-a');
    expect(watch.tryNext).toHaveBeenCalledTimes(1);
    expect(watch.tryNext.mock.invocationCallOrder[0]).toBeLessThan(
      redis.eval.mock.invocationCallOrder[0],
    );
    expect(watch.next).toHaveBeenCalledTimes(1);
  });
  it('checkpoints a committed insert with stable identity and scoped metadata', async () => {
    const watch = {
      next: jest.fn().mockResolvedValue({
        operationType: 'insert',
        _id: { _data: 'resume-next' },
        fullDocument: {
          _id: { toString: () => 'history-1' },
          tenantId: 'tenant-a',
          siteId: 'site-a',
          cameraId: 'camera-a',
          perimeterId: 'area-a',
          sourceEventId: 'source-a',
          ts: 1000,
        },
      }),
      close: jest.fn(),
    };
    const collection = { watch: jest.fn().mockReturnValue(watch) };
    const redis = {
      get: jest
        .fn()
        .mockResolvedValueOnce('epoch-a')
        .mockResolvedValueOnce('{"_data":"resume-before"}'),
      eval: jest.fn(),
    };
    const relay = Object.assign(Object.create(DashboardChangeRelay.prototype), {
      connection: { db: { collection: () => collection } },
      redis,
      stopped: false,
      watch,
    }) as DashboardChangeRelay;
    redis.eval.mockImplementation(async () => {
      (relay as unknown as { stopped: boolean }).stopped = true;
      return 1;
    });
    await (relay as unknown as { relay(owner: string): Promise<void> }).relay('lease-a');
    expect(collection.watch).toHaveBeenCalledWith(
      [{ $match: { operationType: 'insert', 'fullDocument.aiRuleIntent': 'count_zone' } }],
      expect.objectContaining({ resumeAfter: { _data: 'resume-before' } }),
    );
    const args = redis.eval.mock.calls[0];
    expect(args[3]).toBe(DASHBOARD_ANALYTICS_STREAM);
    expect(args.slice(5)).toEqual([
      'lease-a',
      'epoch-a',
      'history-1',
      'tenant-a',
      'site-a',
      'camera-a',
      'area-a',
      'source-a',
      '1970-01-01T00:00:01.000Z',
      '{"_data":"resume-next"}',
    ]);
  });
});
