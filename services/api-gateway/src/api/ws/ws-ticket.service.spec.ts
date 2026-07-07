describe('WsTicketService LNPR scope', () => {
  const originalWsTicketSecret = process.env.WS_TICKET_SECRET;
  const originalInternalToken = process.env.INTERNAL_SERVICE_TOKEN;
  const originalMqttBridgeInternalBase = process.env.MQTT_BRIDGE_INTERNAL_BASE;
  const originalFetch = global.fetch;

  beforeEach(() => {
    process.env.WS_TICKET_SECRET = 'test-ws-ticket-secret';
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    jest.resetModules();
    jest.clearAllMocks();
  });

  afterEach(() => {
    if (originalWsTicketSecret === undefined) {
      delete process.env.WS_TICKET_SECRET;
    } else {
      process.env.WS_TICKET_SECRET = originalWsTicketSecret;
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
