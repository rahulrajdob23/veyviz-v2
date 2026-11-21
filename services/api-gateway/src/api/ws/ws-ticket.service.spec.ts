describe('WsTicketService scoped tickets', () => {
  const originalWsTicketSecret = process.env.WS_TICKET_SECRET;
  const originalDashboardStatsTrialScope =
    process.env.DASHBOARD_STATS_TRIAL_SCOPE;
  const originalDashboardStatsEnabled = process.env.DASHBOARD_STATS_STREAM_ENABLED;
  const originalInternalToken = process.env.INTERNAL_SERVICE_TOKEN;
  const originalMqttBridgeInternalBase = process.env.MQTT_BRIDGE_INTERNAL_BASE;
  const originalFetch = global.fetch;

  beforeEach(() => {
    process.env.DASHBOARD_STATS_STREAM_ENABLED = '1';
    process.env.WS_TICKET_SECRET = 'test-ws-ticket-secret';
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    jest.resetModules();
    jest.clearAllMocks();
  });

  afterEach(() => {
    if (originalDashboardStatsEnabled === undefined) delete process.env.DASHBOARD_STATS_STREAM_ENABLED;
    else process.env.DASHBOARD_STATS_STREAM_ENABLED = originalDashboardStatsEnabled;
    if (originalWsTicketSecret === undefined) {
      delete process.env.WS_TICKET_SECRET;
    } else {
      process.env.WS_TICKET_SECRET = originalWsTicketSecret;
    }
    if (originalDashboardStatsTrialScope === undefined) {
      delete process.env.DASHBOARD_STATS_TRIAL_SCOPE;
    } else {
      process.env.DASHBOARD_STATS_TRIAL_SCOPE =
        originalDashboardStatsTrialScope;
    }
    if (originalInternalToken === undefined) {
      delete process.env.INTERNAL_SERVICE_TOKEN;
    } else {
      process.env.INTERNAL_SERVICE_TOKEN = originalInternalToken;
    }
    if (originalMqttBridgeInternalBase === undefined) {
      delete process.env.MQTT_BRIDGE_INTERNAL_BASE;
    } else {
      process.env.MQTT_BRIDGE_INTERNAL_BASE = originalMqttBridgeInternalBase;
    }
    global.fetch = originalFetch;
    jest.resetModules();
  });

  function makeUser() {
    return {
      sub: 'user-1',
      principalIds: ['user-1'],
      principalType: 'user',
      tenantId: 'tenant-a',
      roles: ['viewer'],
      permissions: ['ws.tickets.execute'],
      raw: {},
    };
  }

  async function createService(hasPermission: boolean, liveService?: unknown) {
    const { WsTicketService } = await import('./ws-ticket.service');
    const { tenantCapabilityAccess } = await import('../../auth/tenant-capability-access');
    jest.spyOn(tenantCapabilityAccess, 'scopeAllowed').mockResolvedValue(true);
    const revocations = {
      isRevoked: jest.fn().mockResolvedValue(false),
    };
    const permissionsResolver = {
      hasAnyScopedPermission: jest.fn().mockResolvedValue(hasPermission),
    };
    return {
      service: new WsTicketService(
        revocations as never,
        permissionsResolver as never,
        liveService as never,
      ),
      revocations,
      permissionsResolver,
    };
  }

  it('denies a disabled LNPR feature before an otherwise allowed scoped grant', async () => {
    const { service, permissionsResolver } = await createService(true);
    const { tenantCapabilityAccess } = await import('../../auth/tenant-capability-access');
    jest.mocked(tenantCapabilityAccess.scopeAllowed).mockResolvedValueOnce(false);
    await expect(service.issue(makeUser() as never, 'lnpr')).rejects.toMatchObject({
      message: 'Workspace feature is not enabled',
    });
    expect(tenantCapabilityAccess.scopeAllowed).toHaveBeenCalledWith('tenant-a', 'lnpr');
    expect(permissionsResolver.hasAnyScopedPermission).not.toHaveBeenCalled();
  });

  it('rejects lnpr scope when analytics permission is absent', async () => {
    const { service, permissionsResolver } = await createService(false);

    await expect(
      service.issue(makeUser() as never, 'lnpr', 10_000, '10.0.0.8'),
    ).rejects.toMatchObject({
      message: 'lnpr websocket access denied',
    });
    expect(permissionsResolver.hasAnyScopedPermission).toHaveBeenCalledWith(
      'tenant-a',
      'user',
      'user-1',
      ['analytics.lnpr.read'],
      '10.0.0.8',
    );
  });

  it.each([false, true])('requires exact scoped Forensics read at the issuance IP (allowed=%s)', async (allowed) => {
    const { service, permissionsResolver } = await createService(allowed);
    const issued = service.issue(makeUser() as never, 'forensics', 10_000, ' 10.0.0.8 ');
    if (allowed) {
      await expect(issued).resolves.toMatchObject({ ticket: expect.any(String), expiresInMs: 10_000 });
    } else {
      await expect(issued).rejects.toMatchObject({ message: 'forensics websocket access denied' });
    }
    expect(permissionsResolver.hasAnyScopedPermission).toHaveBeenCalledWith(
      'tenant-a', 'user', 'user-1', ['forensics.searches.read'], '10.0.0.8',
    );
  });

  it('rejects a revoked Forensics session before permission checks or issuance', async () => {
    const { service, revocations, permissionsResolver } = await createService(true);
    revocations.isRevoked.mockResolvedValue(true);
    await expect(service.issue({ ...makeUser(), sid: 'sid-1', jti: 'jti-1' } as never, 'forensics'))
      .rejects.toMatchObject({ message: 'session revoked' });
    expect(revocations.isRevoked).toHaveBeenCalledWith('tenant-a', 'sid-1', 'jti-1');
    expect(permissionsResolver.hasAnyScopedPermission).not.toHaveBeenCalled();
  });

  it('never borrows another tenant or principal Forensics read grant', async () => {
    const { service, permissionsResolver } = await createService(false);
    permissionsResolver.hasAnyScopedPermission.mockImplementation(async (tenant, _type, principal, keys) =>
      tenant === 'tenant-a' && principal === 'user-1' && keys.includes('forensics.searches.read'));
    for (const denied of [
      { ...makeUser(), tenantId: 'tenant-b' },
      { ...makeUser(), sub: 'user-2', principalIds: ['user-2'] },
    ]) {
      await expect(service.issue(denied as never, 'forensics', 10_000, '10.0.0.8'))
        .rejects.toMatchObject({ message: 'forensics websocket access denied' });
    }
  });

  it('issues lnpr scope tickets when analytics permission is present', async () => {
    const { service, permissionsResolver } = await createService(true);

    const result = await service.issue(
      makeUser() as never,
      'lnpr',
      10_000,
      '10.0.0.8',
    );

    expect(typeof result.ticket).toBe('string');
    expect(result.expiresInMs).toBe(10_000);
    expect(permissionsResolver.hasAnyScopedPermission).toHaveBeenCalledWith(
      'tenant-a',
      'user',
      'user-1',
      ['analytics.lnpr.read'],
      '10.0.0.8',
    );
  });

  it('rejects dashboard tickets without dashboard event permission', async () => {
    const { service, permissionsResolver } = await createService(false);

    await expect(
      service.issue(makeUser() as never, 'dashboard', 10_000, '10.0.0.8'),
    ).rejects.toMatchObject({ message: 'dashboard websocket access denied' });
    expect(permissionsResolver.hasAnyScopedPermission).toHaveBeenCalledWith(
      'tenant-a',
      'user',
      'user-1',
      ['dashboard.events.read'],
      '10.0.0.8',
    );
  });

  it.each([false, true])('requires scoped Analytics measurement read for analytics tickets (allowed=%s)', async (allowed) => {
    const { service, permissionsResolver } = await createService(allowed);
    const issued = service.issue(makeUser() as never, 'analytics', 10_000, '10.0.0.8');
    if (allowed) {
      await expect(issued).resolves.toMatchObject({ ticket: expect.any(String), expiresInMs: 10_000 });
    } else {
      await expect(issued).rejects.toMatchObject({ message: 'analytics websocket access denied' });
    }
    expect(permissionsResolver.hasAnyScopedPermission).toHaveBeenCalledWith(
      'tenant-a', 'user', 'user-1', ['analytics.perimeters.read'], '10.0.0.8',
    );
  });

  it('issues dashboard tickets only for principals with dashboard event permission', async () => {
    const { service, permissionsResolver } = await createService(true);

    const result = await service.issue(
      makeUser() as never,
      'dashboard',
      10_000,
      '10.0.0.8',
    );

    expect(typeof result.ticket).toBe('string');
    expect(result.expiresInMs).toBe(10_000);
    expect(permissionsResolver.hasAnyScopedPermission).toHaveBeenCalledWith(
      'tenant-a',
      'user',
      'user-1',
      ['dashboard.events.read'],
      '10.0.0.8',
    );
  });

  it('issues dashboard stats without trial scope only after normal permission checks', async () => {
    delete process.env.DASHBOARD_STATS_TRIAL_SCOPE;
    const { service, permissionsResolver } = await createService(true);

    const result = await service.issue(makeUser() as never, 'dashboard-stats', 10_000, '10.0.0.8');
    expect(typeof result.ticket).toBe('string');
    expect(permissionsResolver.hasAnyScopedPermission).toHaveBeenCalled();
    const denied = await createService(false);
    await expect(denied.service.issue(makeUser() as never, 'dashboard-stats')).rejects.toThrow('dashboard stats access denied');
    process.env.DASHBOARD_STATS_STREAM_ENABLED = '0';
    permissionsResolver.hasAnyScopedPermission.mockClear();
    await expect(service.issue(makeUser() as never, 'dashboard-stats')).rejects.toThrow('dashboard stats access denied');
    expect(permissionsResolver.hasAnyScopedPermission).not.toHaveBeenCalled();
  });

  it('refuses malformed dashboard stats tenant/site scopes before IAM', async () => {
    const { service, permissionsResolver } = await createService(true);

    for (const scope of [
      'tenant-a:',
      'tenant-a:site-1:extra',
      ' tenant-a:site-1',
    ]) {
      process.env.DASHBOARD_STATS_TRIAL_SCOPE = scope;
      await expect(
        service.issue(
          makeUser() as never,
          'dashboard-stats',
          10_000,
          '10.0.0.8',
        ),
      ).rejects.toMatchObject({ message: 'dashboard stats access denied' });
    }

    expect(permissionsResolver.hasAnyScopedPermission).not.toHaveBeenCalled();
  });

  it('does not issue human Dashboard tickets to a service-client identity', async () => {
    delete process.env.DASHBOARD_STATS_TRIAL_SCOPE;
    const { service, permissionsResolver } = await createService(true);
    await expect(service.issue({ ...makeUser(), principalType: 'client' } as never, 'dashboard-stats'))
      .rejects.toThrow('dashboard stats access denied');
    expect(permissionsResolver.hasAnyScopedPermission).not.toHaveBeenCalled();
  });

  it('issues dashboard stats tickets only for the configured tenant with global KPI permission', async () => {
    process.env.DASHBOARD_STATS_TRIAL_SCOPE = 'tenant-a:site-1';
    const { service, permissionsResolver } = await createService(true);

    const result = await service.issue(
      makeUser() as never,
      'dashboard-stats',
      10_000,
      '10.0.0.8',
    );

    expect(typeof result.ticket).toBe('string');
    expect(result.expiresInMs).toBe(10_000);
    expect(permissionsResolver.hasAnyScopedPermission).toHaveBeenCalledWith(
      'tenant-a',
      'user',
      'user-1',
      ['analytics.global_kpis.read', 'analytics.history.read'],
      '10.0.0.8',
    );
  });

  it('refuses dashboard stats when the principal lacks global KPI permission', async () => {
    process.env.DASHBOARD_STATS_TRIAL_SCOPE = 'tenant-a:site-1';
    const { service, permissionsResolver } = await createService(false);

    await expect(
      service.issue(makeUser() as never, 'dashboard-stats', 10_000, '10.0.0.8'),
    ).rejects.toMatchObject({ message: 'dashboard stats access denied' });
    expect(permissionsResolver.hasAnyScopedPermission).toHaveBeenCalledWith(
      'tenant-a',
      'user',
      'user-1',
      ['analytics.global_kpis.read', 'analytics.history.read'],
      '10.0.0.8',
    );
  });

  it('authorizes and forwards camera scope for sd tickets', async () => {
    const liveService = {
      authorizeStreamAccess: jest.fn().mockResolvedValue({}),
    };
    const { service } = await createService(true, liveService);
    const fetchMock = jest.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ ticket: 'sd-ticket', expiresInMs: 10_000 }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      ),
    );
    global.fetch = fetchMock as never;
    const user = makeUser();

    const result = await service.issue(
      user as never,
      'sd',
      10_000,
      '10.0.0.8',
      {
        agentId: 'agent-1',
        cameraId: 'camera-1',
      },
    );

    expect(result).toEqual({ ticket: 'sd-ticket', expiresInMs: 10_000 });
    expect(liveService.authorizeStreamAccess).toHaveBeenCalledWith(
      'tenant-a',
      user,
      '10.0.0.8',
      { agentId: 'agent-1', cameraId: 'camera-1' },
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      scope: 'sd',
      tenantId: 'tenant-a',
      sub: 'user-1',
      agentId: 'agent-1',
      cameraId: 'camera-1',
    });
  });

  it('allows the mqtt bridge TLS sidecar base for sd tickets', async () => {
    process.env.MQTT_BRIDGE_INTERNAL_BASE = 'https://mqtt-bridge-tls:4443';
    const liveService = {
      authorizeStreamAccess: jest.fn().mockResolvedValue({}),
    };
    const { service } = await createService(true, liveService);
    const fetchMock = jest.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ ticket: 'sd-ticket', expiresInMs: 10_000 }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      ),
    );
    global.fetch = fetchMock as never;

    await service.issue(makeUser() as never, 'sd', 10_000, '10.0.0.8', {
      agentId: 'agent-1',
      cameraId: 'camera-1',
    });

    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://mqtt-bridge-tls:4443/api/ws/ticket',
    );
  });

  it('rejects sd tickets without a camera scope before calling the bridge', async () => {
    const liveService = {
      authorizeStreamAccess: jest.fn(),
    };
    const { service } = await createService(true, liveService);
    const fetchMock = jest.fn();
    global.fetch = fetchMock as never;

    await expect(
      service.issue(makeUser() as never, 'sd', 10_000, '10.0.0.8'),
    ).rejects.toMatchObject({
      message: 'agentId and cameraId are required for sd tickets',
    });
    expect(liveService.authorizeStreamAccess).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
