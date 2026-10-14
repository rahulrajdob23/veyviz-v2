import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import fs from 'node:fs';
import { NEVER, of, throwError } from 'rxjs';
import { WatchlistAlertPolicyService } from './watchlist-alert-policy.service';

type AlertsClientHost = { createAlertsClient: () => unknown };

describe('WatchlistAlertPolicyService', () => {
  const originalToken = process.env.INTERNAL_SERVICE_TOKEN;

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  afterAll(() => {
    process.env.INTERNAL_SERVICE_TOKEN = originalToken;
  });

  it.each(['success', 'error', 'timeout'])(
    'authenticates over verified TLS and closes the policy client after %s',
    async (outcome) => {
      jest.useFakeTimers();
      jest.replaceProperty(process, 'env', {
        ...process.env,
        ALERTS_SERVICE_HOST: 'alerts-service',
        ALERTS_SERVICE_PORT: '7001',
        ALERTS_SERVICE_TLS_ENABLED: 'true',
        WATCHLIST_ALERTS_RPC_TIMEOUT_MS: '50',
      });
      const ca = Buffer.from('test-ca');
      jest.spyOn(fs, 'existsSync').mockReturnValue(true);
      jest.spyOn(fs, 'readFileSync').mockReturnValue(ca);
      const client = {
        send: jest
          .fn()
          .mockReturnValue(
            outcome === 'success'
              ? of({ recipients: [] })
              : outcome === 'error'
                ? throwError(() => new Error('alerts unavailable'))
                : NEVER,
          ),
        close: jest.fn(),
      };
      const factory = jest.spyOn(ClientProxyFactory, 'create').mockReturnValue(client as never);
      const service = new WatchlistAlertPolicyService({} as never);
      const sender = service as unknown as {
        sendAlerts: (cmd: string, payload: Record<string, unknown>) => Promise<unknown>;
      };

      const result = sender.sendAlerts('notification-routing.get', { tenantId: 'tenant-a' });
      const assertion =
        outcome === 'success'
          ? expect(result).resolves.toEqual({ recipients: [] })
          : expect(result).rejects.toThrow(outcome === 'error' ? 'alerts unavailable' : 'Timeout');
      await jest.advanceTimersByTimeAsync(50);
      await assertion;

      expect(factory).toHaveBeenCalledWith({
        transport: Transport.TCP,
        options: {
          host: 'alerts-service',
          port: 7001,
          tlsOptions: {
            ca: [ca],
            minVersion: 'TLSv1.2',
            rejectUnauthorized: true,
            servername: 'alerts-service',
          },
        },
      });
      expect(client.send).toHaveBeenCalledWith(
        { cmd: 'notification-routing.get' },
        { tenantId: 'tenant-a', internalToken: 'test-internal-token' },
      );
      expect(client.close).toHaveBeenCalledTimes(1);
    },
  );

  it('composes the initial policy inside Watchlist and persists the complete authority', async () => {
    const subscribers = [
      {
        id: 'wa-1',
        phoneNumber: 'whatsapp:+15550001111',
        active: true,
        createdAt: '2026-07-11T00:00:00.000Z',
      },
    ];
    const store = {
      listSubscribers: jest.fn().mockResolvedValue(subscribers),
      getPolicy: jest.fn().mockResolvedValue(undefined),
      upsertPolicy: jest.fn().mockResolvedValue({ entityVersion: 1 }),
      claimPolicyProjection: jest.fn().mockResolvedValue(null),
      getPolicyProjectionState: jest.fn().mockResolvedValue(undefined),
    };
    const service = new WatchlistAlertPolicyService(store as never);
    jest.spyOn(service as unknown as AlertsClientHost, 'createAlertsClient').mockReturnValue({
      send: jest.fn().mockReturnValue(
        of([
          {
            key: 'watchlist_match',
            label: 'Watchlist match',
            category: 'suspicious',
            enabled: true,
            defaultSeverity: 'high',
            notifications: {
              whatsapp: ['whatsapp:+15550009999'],
              email: ['soc@example.com'],
            },
          },
        ]),
      ),
      close: jest.fn(),
    });

    const result = await service.get('tenant-a');

    expect(result.data.notifications?.whatsapp).toEqual([
      'whatsapp:+15550009999',
      'whatsapp:+15550001111',
    ]);
    expect(store.upsertPolicy).toHaveBeenCalledWith(
      'tenant-a',
      expect.objectContaining({
        notifications: {
          whatsapp: ['whatsapp:+15550009999', 'whatsapp:+15550001111'],
          email: ['soc@example.com'],
        },
      }),
    );
  });

  it('keeps an owner update committed and marks its projection for retry', async () => {
    const current = {
      key: 'watchlist_match',
      label: 'Watchlist match',
      category: 'suspicious',
      enabled: true,
      defaultSeverity: 'high',
      notifications: { whatsapp: [], email: [] },
    };
    const projection = {
      tenantId: 'tenant-a',
      revision: 7,
      policy: { ...current, enabled: false, defaultSeverity: 'critical' },
    };
    const store = {
      listSubscribers: jest.fn().mockResolvedValue([]),
      getPolicy: jest.fn().mockResolvedValueOnce(current).mockResolvedValueOnce(projection.policy),
      upsertPolicy: jest.fn().mockResolvedValue({ entityVersion: 7 }),
      claimPolicyProjection: jest.fn().mockResolvedValue(projection),
      markPolicyProjectionSucceeded: jest.fn(),
      markPolicyProjectionRetry: jest.fn(),
      getPolicyProjectionState: jest.fn().mockResolvedValue(undefined),
    };
    const service = new WatchlistAlertPolicyService(store as never);
    jest.spyOn(service as unknown as AlertsClientHost, 'createAlertsClient').mockReturnValue({
      send: jest.fn().mockReturnValue(throwError(() => new Error('alerts unavailable'))),
      close: jest.fn(),
    });

    const result = await service.update('tenant-a', {
      enabled: false,
      defaultSeverity: 'critical',
    });

    expect(result.data.enabled).toBe(false);
    expect(store.upsertPolicy.mock.invocationCallOrder[0]).toBeLessThan(
      store.claimPolicyProjection.mock.invocationCallOrder[0],
    );
    expect(store.markPolicyProjectionRetry).toHaveBeenCalledWith('tenant-a', 7, expect.any(Error));
    expect(store.markPolicyProjectionSucceeded).not.toHaveBeenCalled();
  });

  const policyWithDeadProjection = (projectionRequestedAt: Date) => {
    const current = {
      key: 'watchlist_match',
      label: 'Watchlist match',
      category: 'suspicious',
      enabled: true,
      defaultSeverity: 'high',
      notifications: { whatsapp: [], email: [] },
    };
    const store = {
      listSubscribers: jest.fn().mockResolvedValue([]),
      getPolicy: jest.fn().mockResolvedValue(current),
      upsertPolicy: jest.fn().mockResolvedValue({ entityVersion: 8 }),
      claimPolicyProjection: jest
        .fn()
        .mockResolvedValue({ tenantId: 'tenant-a', revision: 8, policy: current }),
      markPolicyProjectionSucceeded: jest.fn(),
      markPolicyProjectionRetry: jest.fn(),
      getPolicyProjectionState: jest.fn().mockResolvedValue({
        revision: 8,
        projectedRevision: 7,
        projectionStatus: 'pending',
        projectionAttemptCount: 3,
        projectionRequestedAt,
        projectionLastError: 'alerts unavailable',
      }),
    };
    const service = new WatchlistAlertPolicyService(store as never);
    jest.spyOn(service as unknown as AlertsClientHost, 'createAlertsClient').mockReturnValue({
      send: jest.fn().mockReturnValue(throwError(() => new Error('alerts unavailable'))),
      close: jest.fn(),
    });
    return { service, store };
  };

  it('reports the recipient edit as pending, not applied, while the projection is stuck', async () => {
    const { service } = policyWithDeadProjection(new Date());

    const result = await service.update('tenant-a', {
      notifications: { whatsapp: ['whatsapp:+15550002222'], email: [] },
    });

    expect(result.projection).toMatchObject({
      status: 'pending',
      revision: 8,
      appliedRevision: 7,
      attemptCount: 3,
      lastError: 'alerts unavailable',
    });
  });

  it('derives failed once the projection has been pending past the threshold', async () => {
    const { service } = policyWithDeadProjection(new Date(Date.now() - 61_000));

    const result = await service.get('tenant-a');

    expect(result.projection.status).toBe('failed');
  });

  it('reports applied once the alerts sender is on the requested revision', async () => {
    const { service, store } = policyWithDeadProjection(new Date());
    store.getPolicyProjectionState.mockResolvedValue({
      revision: 8,
      projectedRevision: 8,
      projectionStatus: 'projected',
      projectionAttemptCount: 1,
      projectionRequestedAt: new Date(Date.now() - 120_000),
    });

    const result = await service.get('tenant-a');

    expect(result.projection).toMatchObject({
      status: 'applied',
      revision: 8,
      appliedRevision: 8,
    });
    expect(result.projection.reason).toBeUndefined();
  });

  it('holds the 5s cadence while claiming and backs off to a 15s ceiling when idle', async () => {
    jest.useFakeTimers();
    jest.spyOn(Math, 'random').mockReturnValue(0);
    const policy = {
      key: 'watchlist_match',
      label: 'Watchlist match',
      category: 'suspicious',
      enabled: true,
      defaultSeverity: 'high',
      notifications: { whatsapp: [], email: [] },
    };
    const store = {
      claimPolicyProjection: jest
        .fn()
        .mockResolvedValueOnce({ tenantId: 'tenant-a', revision: 9, policy })
        .mockResolvedValue(null),
      markPolicyProjectionSucceeded: jest.fn(),
      markPolicyProjectionRetry: jest.fn(),
    };
    const service = new WatchlistAlertPolicyService(store as never);
    jest.spyOn(service as unknown as AlertsClientHost, 'createAlertsClient').mockReturnValue({
      send: jest.fn().mockReturnValue(of({})),
      close: jest.fn(),
    });

    service.onModuleInit();

    // Jitter is 0 here, so the first pass runs immediately: one claim with work, one empty.
    await jest.advanceTimersByTimeAsync(0);
    expect(store.claimPolicyProjection).toHaveBeenCalledTimes(2);

    // Work was found, so the next pass is one active interval away, not sooner.
    await jest.advanceTimersByTimeAsync(4_999);
    expect(store.claimPolicyProjection).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(1);
    expect(store.claimPolicyProjection).toHaveBeenCalledTimes(3);

    // That pass was idle, so the gap doubles to 10s.
    await jest.advanceTimersByTimeAsync(9_999);
    expect(store.claimPolicyProjection).toHaveBeenCalledTimes(3);
    await jest.advanceTimersByTimeAsync(1);
    expect(store.claimPolicyProjection).toHaveBeenCalledTimes(4);

    // And then caps at the 15s ceiling rather than doubling to 20s.
    await jest.advanceTimersByTimeAsync(14_999);
    expect(store.claimPolicyProjection).toHaveBeenCalledTimes(4);
    await jest.advanceTimersByTimeAsync(1);
    expect(store.claimPolicyProjection).toHaveBeenCalledTimes(5);

    service.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(60_000);
    expect(store.claimPolicyProjection).toHaveBeenCalledTimes(5);
  });

  const basePolicy = (notifications: { whatsapp: string[]; email: string[] }) => ({
    key: 'watchlist_match',
    label: 'Watchlist match',
    category: 'suspicious',
    enabled: true,
    defaultSeverity: 'high',
    notifications,
  });

  const clientWithBook = (
    service: WatchlistAlertPolicyService,
    recipients: Array<{ id: string; label: string; contact: string; channel: string }>,
  ) => {
    jest.spyOn(service as unknown as AlertsClientHost, 'createAlertsClient').mockReturnValue({
      send: jest
        .fn()
        .mockImplementation((pattern: { cmd: string }) =>
          pattern.cmd === 'notification-routing.get' ? of({ recipients }) : of({}),
        ),
      close: jest.fn(),
    });
  };

  it.each([false, true])('toggles enabled to %s with legacy null optional fields', async (enabled) => {
    let policy = {
      ...basePolicy({ whatsapp: [], email: ['soc@example.com'] }),
      enabled: !enabled,
      description: null,
      thresholds: null,
      scope: null,
      schedule: null,
      alertTags: null,
    } as Record<string, unknown>;
    const store = {
      listSubscribers: jest.fn().mockResolvedValue([]),
      getPolicy: jest.fn().mockImplementation(async () => policy),
      upsertPolicy: jest.fn().mockImplementation(async (_tenant, next) => { policy = next; }),
      claimPolicyProjection: jest.fn().mockResolvedValue(null),
      getPolicyProjectionState: jest.fn().mockResolvedValue(undefined),
    };
    const service = new WatchlistAlertPolicyService(store as never);
    clientWithBook(service, []);

    const result = await service.update('tenant-a', { enabled });

    expect(result.data.enabled).toBe(enabled);
    expect(result.data.notifications).toEqual({ whatsapp: [], email: ['soc@example.com'] });
    for (const field of ['description', 'thresholds', 'scope', 'schedule', 'alertTags']) {
      expect(policy[field]).toBeUndefined();
    }
    expect(store.upsertPolicy).toHaveBeenCalledTimes(1);
  });

  it('preserves valid settings on toggle and refuses malformed new optional fields', async () => {
    const current = {
      ...basePolicy({ whatsapp: [], email: ['soc@example.com'] }),
      description: 'Keep this policy',
      thresholds: { low: 0, medium: 50, high: 80 },
      scope: { cameraIds: ['canonical-camera'] },
      schedule: { timezone: 'UTC', windows: [{ start: '09:00', end: '17:00' }] },
      alertTags: ['restricted'],
    };
    const store = {
      listSubscribers: jest.fn().mockResolvedValue([]),
      getPolicy: jest.fn().mockResolvedValue(current),
      upsertPolicy: jest.fn(),
      claimPolicyProjection: jest.fn().mockResolvedValue(null),
      getPolicyProjectionState: jest.fn().mockResolvedValue(undefined),
    };
    const service = new WatchlistAlertPolicyService(store as never);
    clientWithBook(service, []);

    await service.update('tenant-a', { enabled: false });
    expect(store.upsertPolicy).toHaveBeenCalledWith('tenant-a', expect.objectContaining({
      ...current, enabled: false,
    }));
    store.upsertPolicy.mockClear();
    for (const field of ['description', 'thresholds', 'scope', 'schedule', 'alertTags']) {
      await expect(service.update('tenant-a', { [field]: null } as never)).rejects.toThrow();
    }
    expect(store.upsertPolicy).not.toHaveBeenCalled();
  });

  it('rejects a recipient that is not in the Settings address book at write time', async () => {
    const store = {
      listSubscribers: jest.fn().mockResolvedValue([]),
      getPolicy: jest.fn().mockResolvedValue(basePolicy({ whatsapp: [], email: [] })),
      upsertPolicy: jest.fn(),
      claimPolicyProjection: jest.fn().mockResolvedValue(null),
      getPolicyProjectionState: jest.fn().mockResolvedValue(undefined),
    };
    const service = new WatchlistAlertPolicyService(store as never);
    clientWithBook(service, []);

    await expect(
      service.update('tenant-a', {
        notifications: { whatsapp: ['+15559998888'], email: [] },
      }),
    ).rejects.toThrow('WhatsApp recipients must be selected');
    expect(store.upsertPolicy).not.toHaveBeenCalled();
  });

  it('surfaces a recipient deleted from Settings as a broken reference instead of dropping it', async () => {
    const store = {
      listSubscribers: jest.fn().mockResolvedValue([]),
      getPolicy: jest
        .fn()
        .mockResolvedValue(
          basePolicy({ whatsapp: ['whatsapp:+15550002222'], email: ['soc@example.com'] }),
        ),
      upsertPolicy: jest.fn(),
      claimPolicyProjection: jest.fn().mockResolvedValue(null),
      getPolicyProjectionState: jest.fn().mockResolvedValue(undefined),
    };
    const service = new WatchlistAlertPolicyService(store as never);
    clientWithBook(service, [
      { id: 'em', label: 'SOC', contact: 'SOC@Example.com', channel: 'email' },
    ]);

    const result = await service.get('tenant-a');

    expect(result.recipientReferences).toEqual({
      missing: [{ channel: 'whatsapp', contact: 'whatsapp:+15550002222' }],
    });
  });

  it('applies cleanly end to end: a valid selection projects and reports applied', async () => {
    const policy = basePolicy({ whatsapp: [], email: [] });
    let state = {
      revision: 8,
      projectedRevision: 7,
      projectionStatus: 'pending',
      projectionAttemptCount: 0,
      projectionRequestedAt: new Date(),
    };
    const store = {
      listSubscribers: jest.fn().mockResolvedValue([]),
      getPolicy: jest.fn().mockResolvedValue(policy),
      upsertPolicy: jest.fn().mockResolvedValue({ entityVersion: 8 }),
      claimPolicyProjection: jest
        .fn()
        .mockResolvedValueOnce({ tenantId: 'tenant-a', revision: 8, policy })
        .mockResolvedValue(null),
      markPolicyProjectionSucceeded: jest.fn().mockImplementation(() => {
        state = {
          ...state,
          projectedRevision: 8,
          projectionStatus: 'projected',
          projectionAttemptCount: 1,
        };
        return Promise.resolve();
      }),
      markPolicyProjectionRetry: jest.fn(),
      getPolicyProjectionState: jest.fn().mockImplementation(() => Promise.resolve(state)),
    };
    const service = new WatchlistAlertPolicyService(store as never);
    // The book stores the bare number; the policy edit uses the whatsapp: prefix.
    clientWithBook(service, [
      { id: 'wa', label: 'SOC', contact: '+15550002222', channel: 'whatsapp' },
    ]);

    const result = await service.update('tenant-a', {
      notifications: { whatsapp: ['whatsapp:+15550002222'], email: [] },
    });

    expect(store.markPolicyProjectionSucceeded).toHaveBeenCalledWith('tenant-a', 8);
    expect(store.markPolicyProjectionRetry).not.toHaveBeenCalled();
    expect(result.projection).toMatchObject({
      status: 'applied',
      revision: 8,
      appliedRevision: 8,
    });
    expect(result.recipientReferences).toEqual({ missing: [] });
  });

  it('does not claim applied or failed when the tenant has no mongo policy row', async () => {
    const { service, store } = policyWithDeadProjection(new Date());
    store.getPolicyProjectionState.mockResolvedValue(undefined);

    const result = await service.get('tenant-a');

    expect(result.projection).toEqual({ status: 'applied', reason: 'no-mongo-authority' });
  });
});
