import { MobileReadController } from './mobile-read.controller';

describe('MobileReadController notification envelopes', () => {
  const mobileRead = {
    alerts: jest.fn(),
    alertAggregate: jest.fn(),
    analytics: jest.fn(),
    notifications: jest.fn(),
    markNotificationsRead: jest.fn(),
    markAllNotificationsRead: jest.fn(),
    resolveNotification: jest.fn(),
    lprSearch: jest.fn(),
    lprPlateHistory: jest.fn(),
    lprTriage: jest.fn(),
    preferences: jest.fn(),
    updatePreferences: jest.fn(),
    selectPreferenceSite: jest.fn(),
    me: jest.fn(),
  };

  const request = {
    id: 'request-1',
    ip: '127.0.0.1',
    user: {
      sub: 'user-a',
      tenantId: 'tenant-a',
      principalType: 'user',
      roles: ['viewer'],
      permissions: ['alerts.alerts.read'],
      raw: {},
    },
    get: jest.fn(),
  } as never;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('passes the /me display name through the envelope unaltered', async () => {
    const projection = {
      id: 'user-a',
      email: 'user@example.com',
      roles: ['viewer'],
      displayName: 'Rajan Mehta',
    };
    mobileRead.me.mockResolvedValue(projection);
    const controller = new MobileReadController(
      mobileRead as never,
      {} as never,
    );

    const response = await controller.me(request);

    expect(mobileRead.me).toHaveBeenCalledWith(
      expect.objectContaining({ sub: 'user-a', tenantId: 'tenant-a' }),
      '127.0.0.1',
      'request-1',
    );
    expect(response.data).toBe(projection);
  });

  it('wraps the bounded analytics owner response without adding cacheable state', async () => {
    const analytics = {
      generatedAt: '2026-07-18T00:00:00.000Z',
      scope: {
        tenantId: 'tenant-a',
        siteId: 'site-a',
        cameraIds: ['camera-a'],
        window: '24h',
        from: '2026-07-17T00:00:00.000Z',
        to: '2026-07-18T00:00:00.000Z',
      },
      sections: {},
    };
    mobileRead.analytics.mockResolvedValue(analytics);
    const controller = new MobileReadController(
      mobileRead as never,
      {} as never,
    );

    const response = await controller.analytics(
      'tenant-a',
      { siteId: 'site-a', window: '24h' },
      request,
    );

    expect(mobileRead.analytics).toHaveBeenCalledWith(
      'tenant-a',
      { siteId: 'site-a', window: '24h' },
      expect.objectContaining({ sub: 'user-a', tenantId: 'tenant-a' }),
      '127.0.0.1',
      'request-1',
    );
    expect(response.data).toBe(analytics);
  });

  it('wraps notification list once and preserves owner cursor state', async () => {
    mobileRead.notifications.mockResolvedValue({
      rows: [{ id: 'notification-1', read: false }],
      nextCursor: 'cursor-2',
    });
    const controller = new MobileReadController(
      mobileRead as never,
      {} as never,
    );

    const response = await controller.notifications(
      'tenant-a',
      { cursor: 'cursor-1', limit: 20, unreadOnly: true },
      request,
    );

    expect(mobileRead.notifications).toHaveBeenCalledWith(
      'tenant-a',
      { cursor: 'cursor-1', limit: 20, unreadOnly: true },
      expect.objectContaining({ sub: 'user-a', tenantId: 'tenant-a' }),
      '127.0.0.1',
      'request-1',
    );
    expect(response).toEqual({
      data: {
        rows: [{ id: 'notification-1', read: false }],
        nextCursor: 'cursor-2',
      },
      meta: { requestId: 'request-1', generatedAt: expect.any(String) },
    });
  });

  it('keeps preference reads and mutations inside the authenticated mobile envelope', async () => {
    const preferences = {
      selectedSiteId: 'site-a',
      notificationPrefs: { criticalAlerts: true, lnprHits: false },
      revision: 3,
    };
    mobileRead.preferences.mockResolvedValue(preferences);
    mobileRead.updatePreferences.mockResolvedValue({
      ...preferences,
      revision: 4,
    });
    mobileRead.selectPreferenceSite.mockResolvedValue({
      ...preferences,
      selectedSiteId: 'site-b',
      revision: 5,
    });
    const controller = new MobileReadController(
      mobileRead as never,
      {} as never,
    );
    const update = {
      mutationId: 'settings-mutation-0001',
      expectedRevision: 3,
      notificationPrefs: { lnprHits: true },
    };
    const site = { mutationId: 'site-mutation-000001', siteId: 'site-b' };

    const readResponse = await controller.preferences('tenant-a', request);
    const updateResponse = await controller.updatePreferences(
      'tenant-a',
      update,
      request,
    );
    const siteResponse = await controller.selectPreferenceSite(
      'tenant-a',
      site,
      request,
    );

    expect(readResponse.data).toEqual(preferences);
    expect(updateResponse.data).toEqual({ ...preferences, revision: 4 });
    expect(siteResponse.data).toEqual({
      ...preferences,
      selectedSiteId: 'site-b',
      revision: 5,
    });
    expect(mobileRead.updatePreferences).toHaveBeenCalledWith(
      'tenant-a',
      update,
      expect.objectContaining({ sub: 'user-a', tenantId: 'tenant-a' }),
      '127.0.0.1',
      'request-1',
    );
    expect(mobileRead.selectPreferenceSite).toHaveBeenCalledWith(
      'tenant-a',
      site,
      expect.objectContaining({ sub: 'user-a', tenantId: 'tenant-a' }),
      '127.0.0.1',
      'request-1',
    );
  });

  it('wraps read and resolve results without HTTP tenant or principal overrides', async () => {
    mobileRead.markNotificationsRead.mockResolvedValue({
      notificationIds: ['notification-1'],
      modifiedCount: 1,
      readCount: 1,
    });
    mobileRead.resolveNotification.mockResolvedValue({
      notification: { id: 'notification-1' },
      target: { resourceType: 'alert', resourceId: 'alert-1' },
    });
    const controller = new MobileReadController(
      mobileRead as never,
      {} as never,
    );

    const readResponse = await controller.markNotificationsRead(
      'tenant-a',
      { notificationIds: ['notification-1'] },
      request,
    );
    const resolveResponse = await controller.resolveNotification(
      'tenant-a',
      { notificationId: 'notification-1' },
      request,
    );

    expect(readResponse.data).toEqual({
      notificationIds: ['notification-1'],
      modifiedCount: 1,
      readCount: 1,
    });
    expect(resolveResponse.data).toEqual({
      notification: { id: 'notification-1' },
      target: { resourceType: 'alert', resourceId: 'alert-1' },
    });
    expect(mobileRead.resolveNotification).toHaveBeenCalledWith(
      'tenant-a',
      { notificationId: 'notification-1' },
      expect.objectContaining({ sub: 'user-a', tenantId: 'tenant-a' }),
      '127.0.0.1',
      'request-1',
    );
  });

  it('wraps read-all without returning notification identifiers', async () => {
    mobileRead.markAllNotificationsRead.mockResolvedValue({
      accepted: true,
      cutoff: '2026-07-17T10:00:05.000Z',
    });
    const controller = new MobileReadController(
      mobileRead as never,
      {} as never,
    );

    const response = await controller.markAllNotificationsRead(
      'tenant-a',
      { cutoff: '2026-07-17T10:00:05.000Z' },
      request,
    );

    expect(mobileRead.markAllNotificationsRead).toHaveBeenCalledWith(
      'tenant-a',
      { cutoff: '2026-07-17T10:00:05.000Z' },
      expect.objectContaining({ sub: 'user-a', tenantId: 'tenant-a' }),
      '127.0.0.1',
      'request-1',
    );
    expect(response.data).toEqual({
      accepted: true,
      cutoff: '2026-07-17T10:00:05.000Z',
    });
    expect(response.data).not.toHaveProperty('notificationIds');
  });

  it('preserves authoritative Alerts aggregate metadata and exposes aggregate-only data', async () => {
    const aggregate = {
      total: 101,
      byStatus: [{ status: 'open', count: 101 }],
      bySeverity: [{ severity: 'critical', count: 101 }],
      byCategory: [{ category: 'security', count: 101 }],
      from: 10,
      to: 200,
      generatedAt: '2026-07-17T10:00:00.000Z',
      completeness: 'complete',
    };
    mobileRead.alerts.mockResolvedValue({
      rows: [{ id: 'alert-101' }],
      meta: { page: 3, limit: 50, total: 101, aggregate },
    });
    mobileRead.alertAggregate.mockResolvedValue(aggregate);
    const controller = new MobileReadController(
      mobileRead as never,
      {} as never,
    );
    const query = {
      page: 3,
      limit: 50,
      siteId: 'site-a',
      severity: 'critical',
      order: 'occurredAt_desc' as const,
    };

    const list = await controller.alerts('tenant-a', query, request);
    const aggregateOnly = await controller.alertAggregate(
      'tenant-a',
      query,
      request,
    );

    expect(list.meta).toEqual(
      expect.objectContaining({ page: 3, limit: 50, total: 101, aggregate }),
    );
    expect(aggregateOnly.data).toEqual(aggregate);
    expect(mobileRead.alertAggregate).toHaveBeenCalledWith(
      'tenant-a',
      query,
      expect.objectContaining({ sub: 'user-a' }),
      '127.0.0.1',
      'request-1',
    );
  });

  it('keeps LNPR search/history/triage inside the mobile envelope without authority overrides', async () => {
    mobileRead.lprSearch.mockResolvedValue({
      rows: [{ id: 'visit-1', plateText: '****1234' }],
      meta: {
        page: 1,
        limit: 20,
        total: 1,
        aggregate: {
          total: 1,
          byDisposition: [],
          generatedAt: '2026-07-17T10:00:00.000Z',
          completeness: 'complete',
        },
      },
    });
    mobileRead.lprPlateHistory.mockResolvedValue({
      rows: [{ id: 'visit-1-history', plateText: '****1234' }],
      meta: { page: 1, limit: 20, total: 1 },
    });
    mobileRead.lprTriage.mockResolvedValue({
      visitId: 'visit-1',
      status: 'recorded',
      replayed: false,
      occurredAt: '2026-07-17T10:00:00.000Z',
    });
    const controller = new MobileReadController(
      mobileRead as never,
      {} as never,
    );
    const search = await controller.lprSearch(
      'tenant-a',
      { page: 1, limit: 20, plateText: 'KA01AB1234', order: 'occurredAt_desc' },
      request,
    );
    const history = await controller.lprPlateHistory(
      'tenant-a',
      { page: 1, limit: 20, plateText: 'KA01AB1234', order: 'occurredAt_desc' },
      request,
    );
    const triage = await controller.lprTriage(
      'tenant-a',
      'visit-1',
      { decision: 'escalated', idempotencyKey: 'mobile-lpr-key-0001' },
      request,
    );

    expect(search.meta).toEqual(expect.objectContaining({ total: 1 }));
    expect(history.data).toEqual([
      { id: 'visit-1-history', plateText: '****1234' },
    ]);
    expect(triage.data).toEqual(
      expect.objectContaining({ visitId: 'visit-1', status: 'recorded' }),
    );
    expect(mobileRead.lprTriage).toHaveBeenCalledWith(
      'tenant-a',
      'visit-1',
      { decision: 'escalated', idempotencyKey: 'mobile-lpr-key-0001' },
      expect.objectContaining({ sub: 'user-a' }),
      '127.0.0.1',
      'request-1',
    );
  });
});
