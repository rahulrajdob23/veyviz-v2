import { WebSocket } from 'ws';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { RealtimeWsService, type TenantWebSocket } from './realtime-ws.service';

describe('RealtimeWsService', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      ENABLE_GATEWAY_ALERTS_WS: 'true',
      REDIS_URL: '',
      REDIS_URL_FILE: '',
      WATCHLIST_REDIS_URL: '',
      WATCHLIST_REDIS_URL_FILE: '',
    };
    jest.clearAllMocks();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('filters broadcasts by scope and session target', () => {
    const service = new RealtimeWsService();
    const matching = createClient({
      tenantId: 'tenant-a',
      ticketScope: 'forensics',
      sessionSid: 'sid-1',
      principalSub: 'user-1',
    });
    const wrongScope = createClient({
      tenantId: 'tenant-a',
      ticketScope: 'alerts',
      sessionSid: 'sid-1',
      principalSub: 'user-1',
    });
    const wrongSession = createClient({
      tenantId: 'tenant-a',
      ticketScope: 'forensics',
      sessionSid: 'sid-2',
      principalSub: 'user-1',
    });
    const missingTenant = createClient({
      ticketScope: 'forensics',
      sessionSid: 'sid-1',
      principalSub: 'user-1',
    });

    service.setServer({
      clients: new Set([matching, wrongScope, wrongSession, missingTenant]),
    } as never);

    service.broadcast(
      { kind: 'forensics.search', search: { id: 'search-1' } },
      {
        tenantId: 'tenant-a',
        scopes: ['forensics'],
        sessionSid: 'sid-1',
        principalSub: 'user-1',
      },
    );

    expect(matching.send).toHaveBeenCalledTimes(1);
    expect(wrongScope.send).not.toHaveBeenCalled();
    expect(wrongSession.send).not.toHaveBeenCalled();
    expect(missingTenant.send).not.toHaveBeenCalled();
  });

  it('does not broadcast when the target tenant is missing', () => {
    const service = new RealtimeWsService();
    const tenantClient = createClient({
      tenantId: 'tenant-a',
      ticketScope: 'alerts',
    });
    const otherTenantClient = createClient({
      tenantId: 'tenant-b',
      ticketScope: 'alerts',
    });

    service.setServer({
      clients: new Set([tenantClient, otherTenantClient]),
    } as never);

    service.broadcast({ kind: 'alert', id: 'alert-1' }, { scopes: ['alerts'] });

    expect(tenantClient.send).not.toHaveBeenCalled();
    expect(otherTenantClient.send).not.toHaveBeenCalled();
  });

  it('falls back to direct broadcast when redis fanout is unavailable', async () => {
    const service = new RealtimeWsService();
    const matching = createClient({
      tenantId: 'tenant-a',
      ticketScope: 'forensics',
      sessionSid: 'sid-1',
      principalSub: 'user-1',
    });
    const otherUser = createClient({
      tenantId: 'tenant-a',
      ticketScope: 'forensics',
      sessionSid: 'sid-2',
      principalSub: 'user-2',
    });

    service.setServer({
      clients: new Set([matching, otherUser]),
    } as never);

    await service.publishForensicsSearch(
      {
        id: 'search-1',
        status: 'running',
      },
      {
        tenantId: 'tenant-a',
        sessionSid: 'sid-1',
        principalSub: 'user-1',
      },
    );

    expect(matching.send).toHaveBeenCalledTimes(1);
    expect(otherUser.send).not.toHaveBeenCalled();
  });

  it('routes lnpr realtime events only to lnpr websocket clients', async () => {
    const service = new RealtimeWsService();
    const matching = createClient({
      tenantId: 'tenant-a',
      ticketScope: 'lnpr',
    });
    const dashboardOnly = createClient({
      tenantId: 'tenant-a',
      ticketScope: 'dashboard',
    });

    service.setServer({
      clients: new Set([matching, dashboardOnly]),
    } as never);

    await (service as any).handleAlertEvent(
      JSON.stringify({
        kind: 'lnpr_update',
        tenantId: 'tenant-a',
        payload: {
          kind: 'lnpr_update',
          cameraId: 'gate-cam-01',
          agentId: 'agent-1',
          ts: '2026-04-13T10:30:00.000Z',
          detections: [],
        },
      }),
    );

    expect(matching.send).toHaveBeenCalledTimes(1);
    expect(dashboardOnly.send).not.toHaveBeenCalled();
  });

  it('drops alert realtime events when Redis envelope has no tenant', async () => {
    const service = new RealtimeWsService();
    const tenantClient = createClient({
      tenantId: 'tenant-a',
      ticketScope: 'alerts',
    });
    const otherTenantClient = createClient({
      tenantId: 'tenant-b',
      ticketScope: 'alerts',
    });

    service.setServer({
      clients: new Set([tenantClient, otherTenantClient]),
    } as never);

    await (service as any).handleAlertEvent(
      JSON.stringify({
        kind: 'alert',
        payload: {
          kind: 'alert',
          id: 'alert-1',
        },
      }),
    );

    expect(tenantClient.send).not.toHaveBeenCalled();
    expect(otherTenantClient.send).not.toHaveBeenCalled();
  });

  it('reads redis fanout URL from the GKE CSI file-backed env', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'veyviz-api-gateway-ws-'));
    try {
      const redisFile = join(tmp, 'REDIS_URL');
      writeFileSync(redisFile, 'redis://runtime-redis:6379/0\n', 'utf8');
      process.env.REDIS_URL = '';
      process.env.REDIS_URL_FILE = redisFile;

      const service = new RealtimeWsService();

      expect((service as unknown as { redisUrl: string }).redisUrl).toBe(
        'redis://runtime-redis:6379/0',
      );
    } finally {
      rmSync(tmp, { force: true, recursive: true });
    }
  });
});

function createClient(
  overrides: Partial<TenantWebSocket> = {},
): TenantWebSocket & { send: ReturnType<typeof jest.fn> } {
  return {
    readyState: WebSocket.OPEN,
    send: jest.fn(),
    ...overrides,
  } as unknown as TenantWebSocket & { send: ReturnType<typeof jest.fn> };
}
