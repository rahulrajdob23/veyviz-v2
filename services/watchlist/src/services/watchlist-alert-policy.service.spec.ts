import { of, throwError } from 'rxjs';
import { WatchlistAlertPolicyService } from './watchlist-alert-policy.service';

type AlertsClientHost = { createAlertsClient: () => unknown };

describe('WatchlistAlertPolicyService', () => {
  const originalToken = process.env.INTERNAL_SERVICE_TOKEN;

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
  });

  afterAll(() => {
    process.env.INTERNAL_SERVICE_TOKEN = originalToken;
  });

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

  it('does not claim applied or failed when the tenant has no mongo policy row', async () => {
    const { service, store } = policyWithDeadProjection(new Date());
    store.getPolicyProjectionState.mockResolvedValue(undefined);

    const result = await service.get('tenant-a');

    expect(result.projection).toEqual({ status: 'applied', reason: 'no-mongo-authority' });
  });
});
