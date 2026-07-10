import { of } from 'rxjs';
import { AppService } from './app.service';

describe('AppService mobile notification producer', () => {
  const originalInternalToken = process.env.INTERNAL_SERVICE_TOKEN;
  const originalPushEnabled = process.env.MOBILE_PUSH_ENABLED;
  const originalRedisUrl = process.env.WATCHLIST_REDIS_URL;

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    process.env.MOBILE_PUSH_ENABLED = 'true';
    process.env.WATCHLIST_REDIS_URL = '';
  });

  afterEach(() => {
    restoreEnv('INTERNAL_SERVICE_TOKEN', originalInternalToken);
    restoreEnv('MOBILE_PUSH_ENABLED', originalPushEnabled);
    restoreEnv('WATCHLIST_REDIS_URL', originalRedisUrl);
    jest.restoreAllMocks();
  });

  function createService() {
    const notifier = { notify: jest.fn().mockResolvedValue(undefined) };
    const topologySend = jest
      .fn()
      .mockImplementation((pattern: { cmd?: string }, payload: any) => {
        if (pattern.cmd === 'mobile.notification.upsert') {
          return of({
            data: {
              notificationId: `notification-${payload.body.principalSub}`,
            },
          });
        }
        return of({ data: { jobId: `job-${payload.id}` } });
      });
    const service = new AppService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      notifier as any,
      {} as any,
    );
    (service as any).topologyClient = { send: topologySend };
    return { service, notifier, topologySend };
  }

  function alertEvent(mobile: unknown[]) {
    return {
      tenantId: 'tenant-a',
      id: 'alert-1',
      deviceId: 'camera-1',
      type: 'intrusion',
      category: 'suspicious',
      severity: 'high',
      level: 'critical',
      message: 'Plate number: ABC123 at https://media.example/snapshot.jpg',
      snapshotUrl: 'https://media.example/snapshot.jpg',
      notifications: { mobile },
      payload: {
        plateText: 'ABC123',
        pushToken: 'raw-push-token',
        snapshotUrl: 'https://media.example/snapshot.jpg',
      },
      createdAt: '2026-07-10T10:00:00.000Z',
    };
  }

  it('collapses duplicate recipients and excludes recipients from another tenant', async () => {
    const { service, notifier, topologySend } = createService();

    await service.handleAlert(
      alertEvent([
        'operator-1',
        'operator-1',
        { tenantId: 'tenant-a', principalSub: 'operator-1' },
        { tenantId: 'tenant-b', principalSub: 'foreign-operator' },
        { tenantId: 'tenant-a', principalSub: 'operator-2' },
      ]) as any,
    );

    expect(notifier.notify).toHaveBeenCalledTimes(1);
    const upsertCalls = topologySend.mock.calls.filter(
      ([pattern]) => pattern.cmd === 'mobile.notification.upsert',
    );
    const pushCalls = topologySend.mock.calls.filter(
      ([pattern]) => pattern.cmd === 'mobile.push.delivery.request',
    );
    expect(upsertCalls).toHaveLength(2);
    expect(pushCalls).toHaveLength(2);
    expect(
      upsertCalls.map(([, payload]) => payload.body.principalSub).sort(),
    ).toEqual(['operator-1', 'operator-2']);
    expect(JSON.stringify(upsertCalls)).not.toContain('foreign-operator');
    expect(upsertCalls[0][1]).toEqual(
      expect.objectContaining({
        internalToken: 'test-internal-token',
        tenantId: 'tenant-a',
        body: expect.objectContaining({
          recipientTenantId: 'tenant-a',
          dedupeKey: 'alert:alert-1',
          type: 'alert',
          title: 'Veyviz alert',
          body: 'A high alert is ready for review.',
          resourceType: 'alert',
          resourceId: 'alert-1',
        }),
      }),
    );
    const serializedCalls = JSON.stringify(topologySend.mock.calls);
    expect(serializedCalls).not.toContain('ABC123');
    expect(serializedCalls).not.toContain('raw-push-token');
    expect(serializedCalls).not.toContain('media.example');
  });

  it('fails closed when the mobile recipient bound is exceeded while preserving web delivery', async () => {
    const { service, notifier, topologySend } = createService();
    const recipients = Array.from({ length: 26 }, (_, index) => ({
      tenantId: 'tenant-a',
      principalSub: `operator-${index}`,
    }));

    await service.handleAlert(alertEvent(recipients) as any);

    expect(notifier.notify).toHaveBeenCalledTimes(1);
    expect(topologySend).not.toHaveBeenCalled();
  });
});

function restoreEnv(name: string, value: string | undefined) {
  if (value === undefined) {
    delete process.env[name];
    return;
  }
  process.env[name] = value;
}
