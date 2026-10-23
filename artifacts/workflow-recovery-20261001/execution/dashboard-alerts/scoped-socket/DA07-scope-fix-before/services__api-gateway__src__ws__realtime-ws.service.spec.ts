import { WebSocket } from 'ws';
import { createHash } from 'node:crypto';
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

  // This is the envelope the IAM authority really publishes on the revocation
  // channel - keyed by `type`, session id carried only as a sha256 hash. The
  // handler used to demand `kind: 'revocation'` with a raw sid, which nothing
  // has ever published, so every revocation was dropped in silence and the
  // revoked operator's websocket stayed open.
  it('closes the revoked session websocket from a hashed IAM revocation event', async () => {
    const service = new RealtimeWsService();
    const revoked = createClient({ tenantId: 'tenant-a', sessionSid: 'sid-1' });
    const otherSession = createClient({
      tenantId: 'tenant-a',
      sessionSid: 'sid-2',
    });
    const otherTenant = createClient({
      tenantId: 'tenant-b',
      sessionSid: 'sid-1',
    });

    service.setServer({
      clients: new Set([revoked, otherSession, otherTenant]),
    } as never);

    await (service as any).handleRevocationEvent(
      JSON.stringify({
        type: 'iam.live-reader.session-revoked.v1',
        tenantId: 'tenant-a',
        sidHash: sha256('sid-1'),
      }),
    );

    expect(revoked.close).toHaveBeenCalledWith(4003, 'session revoked');
    expect(otherSession.close).not.toHaveBeenCalled();
    expect(otherTenant.close).not.toHaveBeenCalled();
  });

  it('closes every websocket in the tenant when all its sessions are revoked', async () => {
    const service = new RealtimeWsService();
    const first = createClient({ tenantId: 'tenant-a', sessionSid: 'sid-1' });
    const second = createClient({ tenantId: 'tenant-a', sessionSid: 'sid-2' });
    const otherTenant = createClient({ tenantId: 'tenant-b' });

    service.setServer({
      clients: new Set([first, second, otherTenant]),
    } as never);

    await (service as any).handleRevocationEvent(
      JSON.stringify({
        type: 'iam.live-reader.tenant-sessions-revoked.v1',
        tenantId: 'tenant-a',
      }),
    );

    expect(first.close).toHaveBeenCalledWith(4003, 'session revoked');
    expect(second.close).toHaveBeenCalledWith(4003, 'session revoked');
    expect(otherTenant.close).not.toHaveBeenCalled();
  });

  it('warns rather than silently dropping a revocation it cannot act on', async () => {
    const service = new RealtimeWsService();
    const warn = jest
      .spyOn((service as any).logger, 'warn')
      .mockImplementation(() => undefined);
    const client = createClient({ tenantId: 'tenant-a', sessionSid: 'sid-1' });
    service.setServer({ clients: new Set([client]) } as never);

    await (service as any).handleRevocationEvent(
      JSON.stringify({ type: 'iam.live-reader.unheard-of.v9', tenantId: 'a' }),
    );
    await (service as any).handleRevocationEvent(
      JSON.stringify({
        type: 'iam.live-reader.session-revoked.v1',
        sidHash: sha256('sid-1'),
      }),
    );
    await (service as any).handleRevocationEvent(
      JSON.stringify({
        type: 'iam.live-reader.session-revoked.v1',
        tenantId: 'tenant-a',
      }),
    );

    expect(warn).toHaveBeenCalledTimes(3);
    expect(client.close).not.toHaveBeenCalled();
  });

  // A websocket makes no requests once it is open, so nothing re-resolves this
  // principal's authorization while it is open. Leaving it open served the
  // reduced-away cameras for the rest of the ticket lifetime.
  it('closes the invalidated principal websockets on an authorization reduction', async () => {
    const service = new RealtimeWsService();
    const reduced = createClient({
      tenantId: 'tenant-a',
      sessionSid: 'sid-1',
      principalSub: 'user-1',
    });
    const otherPrincipal = createClient({
      tenantId: 'tenant-a',
      sessionSid: 'sid-2',
      principalSub: 'user-2',
    });
    const otherTenant = createClient({
      tenantId: 'tenant-b',
      principalSub: 'user-1',
    });
    service.setServer({
      clients: new Set([reduced, otherPrincipal, otherTenant]),
    } as never);

    await (service as any).handleRevocationEvent(
      JSON.stringify({
        type: 'iam.live-reader.principal-authorization-invalidated.v1',
        tenantId: 'tenant-a',
        principalType: 'user',
        principalIdHash: sha256('user-1'),
        authorizationChange: 'reduction',
      }),
    );

    expect(reduced.close).toHaveBeenCalledWith(4003, 'session revoked');
    expect(otherPrincipal.close).not.toHaveBeenCalled();
    expect(otherTenant.close).not.toHaveBeenCalled();
  });

  // An expansion takes nothing away, so there is nothing to stop serving.
  it('leaves websockets open and silent for an authorization expansion', async () => {
    const service = new RealtimeWsService();
    const warn = jest
      .spyOn((service as any).logger, 'warn')
      .mockImplementation(() => undefined);
    const client = createClient({
      tenantId: 'tenant-a',
      principalSub: 'user-1',
    });
    service.setServer({ clients: new Set([client]) } as never);

    await (service as any).handleRevocationEvent(
      JSON.stringify({
        type: 'iam.live-reader.principal-authorization-invalidated.v1',
        tenantId: 'tenant-a',
        principalType: 'user',
        principalIdHash: sha256('user-1'),
        authorizationChange: 'expansion',
      }),
    );

    expect(client.close).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  // IAM's contract for these fields is ^sha256:[a-f0-9]{64}$. A well-typed but
  // malformed hash is a non-empty string, so it passed the "carries a session
  // identifier" check, then hashed against nothing, closed nothing, and said
  // nothing - the revoked operator's socket stayed open.
  it.each([
    ['not-a-hash', 'a hash of the wrong shape'],
    [`sha256:${'A'.repeat(64)}`, 'uppercase hex'],
    [`sha256:${'a'.repeat(63)}`, 'a hash of the wrong length'],
  ])('warns and closes nothing for %s as sidHash', async (sidHash) => {
    const service = new RealtimeWsService();
    const warn = jest
      .spyOn((service as any).logger, 'warn')
      .mockImplementation(() => undefined);
    const client = createClient({ tenantId: 'tenant-a', sessionSid: 'sid-1' });
    service.setServer({ clients: new Set([client]) } as never);

    await (service as any).handleRevocationEvent(
      JSON.stringify({
        type: 'iam.live-reader.session-revoked.v1',
        tenantId: 'tenant-a',
        sidHash,
      }),
    );

    expect(client.close).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('malformed sidHash'),
    );
  });

  it('warns and closes nothing when principalIdHash is malformed', async () => {
    const service = new RealtimeWsService();
    const warn = jest
      .spyOn((service as any).logger, 'warn')
      .mockImplementation(() => undefined);
    const client = createClient({
      tenantId: 'tenant-a',
      principalSub: 'user-1',
    });
    service.setServer({ clients: new Set([client]) } as never);

    await (service as any).handleRevocationEvent(
      JSON.stringify({
        type: 'iam.live-reader.principal-authorization-invalidated.v1',
        tenantId: 'tenant-a',
        principalIdHash: 'user-1',
      }),
    );

    expect(client.close).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('malformed principalIdHash'),
    );
  });

  // `JSON.parse(value) as T` is a cast, not a check. Redis can hand this handler
  // a number, a string or an array and every field read below would quietly be
  // undefined while the type said otherwise.
  it('discards a realtime envelope that is not a JSON object', async () => {
    const service = new RealtimeWsService();
    const warn = jest
      .spyOn((service as any).logger, 'warn')
      .mockImplementation(() => undefined);
    const client = createClient({
      tenantId: 'tenant-a',
      ticketScope: 'alerts',
    });
    service.setServer({ clients: new Set([client]) } as never);

    await (service as any).handleAlertEvent('"an alert, honestly"');
    await (service as any).handleRevocationEvent('[{"type":"revocation"}]');

    expect(client.send).not.toHaveBeenCalled();
    expect(client.close).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('is not a JSON object'),
    );
  });

  // A non-string tenantId used to reach `target.tenantId.trim()` and throw out of
  // the handler, taking the whole message with it.
  it('drops an alert envelope whose tenantId is not a string', async () => {
    const service = new RealtimeWsService();
    const client = createClient({
      tenantId: 'tenant-a',
      ticketScope: 'alerts',
    });
    service.setServer({ clients: new Set([client]) } as never);

    await expect(
      (service as any).handleAlertEvent(
        JSON.stringify({
          kind: 'alert',
          tenantId: 123,
          payload: { kind: 'alert', id: 'alert-1' },
        }),
      ),
    ).resolves.toBeUndefined();

    expect(client.send).not.toHaveBeenCalled();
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
): TenantWebSocket & {
  send: ReturnType<typeof jest.fn>;
  close: ReturnType<typeof jest.fn>;
} {
  return {
    readyState: WebSocket.OPEN,
    send: jest.fn(),
    close: jest.fn(),
    ...overrides,
  } as unknown as TenantWebSocket & {
    send: ReturnType<typeof jest.fn>;
    close: ReturnType<typeof jest.fn>;
  };
}

function sha256(value: string) {
  return `sha256:${createHash('sha256').update(value, 'utf8').digest('hex')}`;
}
