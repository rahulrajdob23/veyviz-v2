import { MobilePushDeliveryWorkerService } from './mobile-push-delivery-worker.service';
import { Logger } from '@nestjs/common';

describe('MobilePushDeliveryWorkerService', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it('does not start a worker timer by default', () => {
    jest.useFakeTimers();
    delete process.env.MOBILE_PUSH_DELIVERY_WORKER_ENABLED;
    const fanout = { processNextDelivery: jest.fn() };
    const worker = new MobilePushDeliveryWorkerService(fanout as never);

    worker.onModuleInit();
    jest.advanceTimersByTime(60_000);

    expect(fanout.processNextDelivery).not.toHaveBeenCalled();
    worker.onModuleDestroy();
  });

  it('starts a bounded interval only when explicitly enabled', () => {
    jest.useFakeTimers();
    process.env.MOBILE_PUSH_DELIVERY_WORKER_ENABLED = 'true';
    process.env.MOBILE_PUSH_DELIVERY_WORKER_INTERVAL_MS = '1';
    process.env.MOBILE_PUSH_DELIVERY_WORKER_ID = 'push-worker-test';
    const fanout = {
      processNextDelivery: jest.fn().mockResolvedValue({ data: null, meta: {} }),
    };
    const worker = new MobilePushDeliveryWorkerService(fanout as never);

    worker.onModuleInit();
    jest.advanceTimersByTime(999);
    expect(fanout.processNextDelivery).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);

    expect(fanout.processNextDelivery).toHaveBeenCalledWith(
      'push-worker-test',
      { userAgent: 'veyviz-mobile-push-delivery-worker' },
    );
    worker.onModuleDestroy();
  });

  it('prevents overlapping delivery ticks', async () => {
    process.env.MOBILE_PUSH_DELIVERY_WORKER_ID = 'push-worker-test';
    let resolveFirst: (value: unknown) => void = () => undefined;
    const first = new Promise((resolve) => {
      resolveFirst = resolve;
    });
    const fanout = {
      processNextDelivery: jest.fn().mockReturnValue(first),
    };
    const worker = new MobilePushDeliveryWorkerService(fanout as never);

    const firstRun = worker.runOnceForTests();
    const secondRun = await worker.runOnceForTests();
    resolveFirst({ data: null, meta: { action: 'done' } });
    await firstRun;

    expect(secondRun).toEqual({
      data: null,
      meta: { action: 'mobile_push_delivery_worker_busy' },
    });
    expect(fanout.processNextDelivery).toHaveBeenCalledTimes(1);
  });

  it('returns a redacted retryable failure when a tick throws', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const fanout = {
      processNextDelivery: jest
        .fn()
        .mockRejectedValue(new Error('provider failed token=raw-token')),
    };
    const worker = new MobilePushDeliveryWorkerService(fanout as never);

    const result = await worker.runOnceForTests();

    expect(result).toEqual({
      data: null,
      error: {
        code: 'MOBILE_UPSTREAM_UNAVAILABLE',
        message: 'Mobile push delivery worker failed.',
        retryable: true,
      },
      meta: { action: 'mobile_push_delivery_worker_failed' },
    });
    expect(JSON.stringify(result)).not.toContain('raw-token');
    expect(warn).toHaveBeenCalledWith(
      'Mobile push delivery worker tick failed: provider failed [redacted]',
    );
  });
});
