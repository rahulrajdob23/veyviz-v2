import { CAPABILITY_PACK_CATALOG } from '@veyviz/shared/dist/domain/capability-pack-catalog';
import { tenantCapabilityAccess } from '../auth/tenant-capability-access';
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

  it('filters broadcasts by scope and session target', async () => {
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

    await service.broadcast(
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

  it('does not broadcast when the target tenant is missing', async () => {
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

    await service.broadcast({ kind: 'alert', id: 'alert-1' }, { scopes: ['alerts'] });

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
      ...{
        isAuthenticated: true,
        principalSub: 'user-1',
        permissionCameraIds: {
          'analytics.lnpr.read': new Set(['gate-cam-01']),
        },
      },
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

  it.each([
    ['alert', 'alerts', 'alerts.alerts.read'],
    ['alert', 'dashboard', 'alerts.alerts.read'],
    ['occupancy', 'dashboard', 'dashboard.events.read'],
    ['lnpr_update', 'lnpr', 'analytics.lnpr.read'],
  ] as const)(
    'scopes %s frames on %s to their exact permission cameras',
    async (kind, scope, permission) => {
      const service = new RealtimeWsService();
      const scoped = (cameras: string[], tenantId = 'tenant-a') =>
        Object.assign(
          createClient({
            tenantId,
            ticketScope: scope,
            principalSub: 'user-1',
            isAuthenticated: true,
          }),
          { permissionCameraIds: { [permission]: new Set(cameras) } },
        );
      const allowed = scoped(['registry-camera-a', 'canonical-camera-a']);
      const denied = scoped(['camera-b']);
      const empty = scoped([]);
      const foreign = scoped(
        ['registry-camera-a', 'canonical-camera-a'],
        'tenant-b',
      );
      const missingSets = createClient({
        tenantId: 'tenant-a',
        ticketScope: scope,
        principalSub: 'user-1',
        isAuthenticated: true,
      });
      const missingPrincipal = scoped([
        'registry-camera-a',
        'canonical-camera-a',
      ]);
      delete missingPrincipal.principalSub;
      const unauthenticated = scoped([
        'registry-camera-a',
        'canonical-camera-a',
      ]);
      unauthenticated.isAuthenticated = false;
      service.setServer({
        clients: new Set([
          allowed,
          denied,
          empty,
          foreign,
          missingSets,
          missingPrincipal,
          unauthenticated,
        ]),
      } as never);
      for (const cameraId of ['registry-camera-a', 'canonical-camera-a']) {
        await (service as any).handleAlertEvent(
          JSON.stringify({
            kind,
            tenantId: 'tenant-a',
            payload: { cameraId, private: 'camera-a' },
          }),
        );
      }
      expect(allowed.send).toHaveBeenCalledTimes(2);
      expect(JSON.parse(allowed.send.mock.calls[0][0])).toEqual({
        kind,
        cameraId: 'registry-camera-a',
        private: 'camera-a',
      });
      for (const client of [
        denied,
        empty,
        foreign,
        missingSets,
        missingPrincipal,
        unauthenticated,
      ]) {
        expect(client.send).not.toHaveBeenCalled();
      }
    },
  );

  it('keeps dashboard alert and occupancy camera permissions independent', async () => {
    const service = new RealtimeWsService();
    const client = Object.assign(
      createClient({
        tenantId: 'tenant-a',
        ticketScope: 'dashboard',
        principalSub: 'user-1',
        isAuthenticated: true,
      }),
      {
        permissionCameraIds: {
          'alerts.alerts.read': new Set(['camera-a']),
          'dashboard.events.read': new Set(['camera-b']),
        },
      },
    );
    service.setServer({ clients: new Set([client]) } as never);
    for (const kind of ['alert', 'occupancy']) {
      for (const cameraId of ['camera-a', 'camera-b']) {
        await (service as any).handleAlertEvent(
          JSON.stringify({
            kind,
            tenantId: 'tenant-a',
            payload: { kind, cameraId },
          }),
        );
      }
    }
    expect(client.send.mock.calls.map(([frame]) => JSON.parse(frame))).toEqual([
      { kind: 'alert', cameraId: 'camera-a' },
      { kind: 'occupancy', cameraId: 'camera-b' },
    ]);
  });

  it('silences queued Alerts frames when the Alerts module is disabled and keeps authorized Dashboard events', async () => {
    const service = new RealtimeWsService();
    const ticket = {
      tenantId: 'tenant-a',
      ticketScope: 'dashboard',
      principalSub: 'reader',
      isAuthenticated: true,
    } as const;
    const reader = createClient({
      ...ticket,
      permissionCameraIds: {
        'alerts.alerts.read': new Set(['camera-a']),
        'dashboard.events.read': new Set(['camera-a']),
      },
    });
    const otherCamera = createClient({
      ...ticket,
      permissionCameraIds: {
        'alerts.alerts.read': new Set(['camera-b']),
        'dashboard.events.read': new Set(['camera-b']),
      },
    });
    service.setServer({ clients: new Set([reader, otherCamera]) } as never);
    const event = (kind: 'alert' | 'occupancy') => (service as any).handleAlertEvent(
      JSON.stringify({ kind, tenantId: 'tenant-a', payload: { cameraId: 'camera-a' } }),
    );
    await event('alert');
    expect(reader.send).toHaveBeenCalledTimes(1);
    expect(otherCamera.send).not.toHaveBeenCalled();

    jest.mocked(tenantCapabilityAccess.current).mockResolvedValue({
      realm: 'tenant-a', moduleRevision: 2, capabilities: ['dashboard'],
    });
    await event('alert');
    await event('occupancy');
    expect(reader.close).not.toHaveBeenCalled();
    expect(reader.send.mock.calls.map(([data]) => JSON.parse(data))).toEqual([
      { kind: 'alert', cameraId: 'camera-a' },
      { kind: 'occupancy', cameraId: 'camera-a' },
    ]);
    expect(otherCamera.send).not.toHaveBeenCalled();
  });

  it('skips an in-flight event after invalidation while waiting for plan authority', async () => {
    const service = new RealtimeWsService();
    const reader = createClient({ tenantId: 'tenant-a', ticketScope: 'forensics', principalSub: 'reader' });
    const sibling = createClient({ tenantId: 'tenant-a', ticketScope: 'forensics', principalSub: 'sibling' });
    reader.close.mockImplementation(() => Object.defineProperty(reader, 'readyState', { value: WebSocket.CLOSING }));
    service.setServer({ clients: new Set([reader, sibling]) } as never);
    let resume!: (value: Awaited<ReturnType<typeof tenantCapabilityAccess.current>>) => void;
    jest.mocked(tenantCapabilityAccess.current).mockReturnValueOnce(
      new Promise(resolve => { resume = resolve; }),
    );
    const delivery = service.broadcast({ kind: 'forensics.search' }, {
      tenantId: 'tenant-a', scopes: ['forensics'], principalSub: 'reader',
    });
    await (service as any).handleRevocationEvent(JSON.stringify({
      type: 'iam.live-reader.principal-authorization-invalidated.v1',
      tenantId: 'tenant-a',
      principalIdHash: sha256('reader'),
      authorizationChange: 'reduction',
    }));
    resume({ realm: 'tenant-a', moduleRevision: 2, capabilities: ['forensics'] });
    await delivery;
    expect(reader.close).toHaveBeenCalledWith(4003, 'session revoked');
    expect(reader.send).not.toHaveBeenCalled();
    expect(sibling.close).not.toHaveBeenCalled();
    expect(sibling.send).not.toHaveBeenCalled();
  });

  it('delivers only Analytics refresh notices for authorized tenant and site cameras, never measurements or unrelated events', async () => {
    const service = new RealtimeWsService();
    const client = (tenantId: string, scope: TenantWebSocket['ticketScope'], cameras: string[]) =>
      Object.assign(createClient({ tenantId, ticketScope: scope, principalSub: 'reader', isAuthenticated: true }), {
        permissionCameraIds: { 'analytics.perimeters.read': new Set(cameras) },
      });
    const reader = client('tenant-a', 'analytics', ['site-a-camera']);
    const otherSite = client('tenant-a', 'analytics', ['site-b-camera']);
    const foreign = client('tenant-b', 'analytics', ['site-a-camera']);
    const denied = client('tenant-a', 'analytics', []);
    const dashboard = client('tenant-a', 'dashboard', ['site-a-camera']);
    const unauthenticated = Object.assign(client('tenant-a', 'analytics', ['site-a-camera']), { isAuthenticated: false });
    const missingPrincipal = Object.assign(client('tenant-a', 'analytics', ['site-a-camera']), { principalSub: undefined });
    const missingPermissions = Object.assign(client('tenant-a', 'analytics', ['site-a-camera']), { permissionCameraIds: undefined });
    service.setServer({ clients: new Set([reader, otherSite, foreign, denied, dashboard, unauthenticated, missingPrincipal, missingPermissions]) } as never);
    await (service as any).handleAlertEvent(JSON.stringify({
      kind: 'analytics_update', tenantId: 'tenant-a', payload: {
        items: [
          { cameraId: 'site-a-camera', count: 3, siteId: 'site-a' },
          { cameraId: 'site-a-camera', count: 4 },
          { cameraId: 'hidden-camera', count: 99 },
          { cameraId: '', count: 200 }, { cameraId: 7 }, { nested: { cameraId: 'site-a-camera' } }, null,
        ],
      },
    }));
    expect(reader.send.mock.calls.map(([frame]) => JSON.parse(frame))).toEqual([
      { kind: 'analytics_update', cameraId: 'site-a-camera' },
    ]);
    for (const excluded of [otherSite, foreign, denied, dashboard, unauthenticated, missingPrincipal, missingPermissions]) {
      expect(excluded.send).not.toHaveBeenCalled();
    }
    for (const kind of ['alert', 'occupancy', 'lnpr_update']) {
      await (service as any).handleAlertEvent(JSON.stringify({
        kind, tenantId: 'tenant-a', payload: { cameraId: 'site-a-camera', count: 100 },
      }));
    }
    expect(reader.send).toHaveBeenCalledTimes(1);
  });

  it.each(['alert', 'occupancy', 'lnpr_update'])(
    'drops %s with missing or invalid camera identity, including nested aggregates',
    async (kind) => {
      const service = new RealtimeWsService();
      const scope = kind === 'lnpr_update' ? 'lnpr' : 'dashboard';
      const client = Object.assign(
        createClient({
          tenantId: 'tenant-a',
          ticketScope: scope,
          principalSub: 'user-1',
          isAuthenticated: true,
        }),
        {
          permissionCameraIds: {
            'alerts.alerts.read': new Set(['camera-a']),
            'dashboard.events.read': new Set(['camera-a']),
            'analytics.lnpr.read': new Set(['camera-a']),
          },
        },
      );
      service.setServer({ clients: new Set([client]) } as never);
      for (const payload of [
        { kind },
        { kind, cameraId: ' ' },
        { kind, cameraId: 7 },
        {
          kind,
          snapshot: { cameraId: 'camera-a', privateOtherCamera: 'camera-b' },
        },
      ]) {
        await (service as any).handleAlertEvent(
          JSON.stringify({ kind, tenantId: 'tenant-a', payload }),
        );
      }
      expect(client.send).not.toHaveBeenCalled();
    },
  );

  it.each(['direct', 'redis-failure', 'redis-relay'])(
    'preserves every forensics session target through %s',
    async (path) => {
      const service = new RealtimeWsService();
      const identity = {
        tenantId: 'tenant-a',
        ticketScope: 'forensics' as const,
        sessionSid: 'sid-1',
        sessionJti: 'jti-1',
        principalSub: 'user-1',
      };
      const matching = createClient(identity);
      const denied = [
        createClient({ ...identity, tenantId: 'tenant-b' }),
        createClient({ ...identity, ticketScope: 'dashboard' }),
        createClient({ ...identity, sessionSid: 'sid-2' }),
        createClient({ ...identity, sessionJti: 'jti-2' }),
        createClient({ ...identity, principalSub: 'user-2' }),
      ];
      service.setServer({ clients: new Set([matching, ...denied]) } as never);
      const payload = { id: 'search-1' };
      if (path === 'redis-relay') {
        await (service as any).handleForensicsEvent(
          JSON.stringify({
            kind: 'forensics.search',
            tenantId: 'tenant-a',
            sid: 'sid-1',
            jti: 'jti-1',
            sub: 'user-1',
            payload,
          }),
        );
      } else {
        if (path === 'redis-failure') {
          (service as any).publisher = {
            publish: jest.fn().mockRejectedValue(new Error('unavailable')),
          };
        }
        await service.publishForensicsSearch(payload, identity);
      }
      expect(matching.send).toHaveBeenCalledWith(
        JSON.stringify({ kind: 'forensics.search', search: payload }),
      );
      for (const client of denied) expect(client.send).not.toHaveBeenCalled();
    },
  );

  it.each(['direct', 'redis', 'redis-relay'])(
    'rejects absent, blank and malformed Forensics targets through %s', async (path) => {
      const service = new RealtimeWsService();
      const client = createClient({ tenantId: 'tenant-a', ticketScope: 'forensics' });
      service.setServer({ clients: new Set([client]) } as never);
      const publish = jest.fn().mockResolvedValue(1);
      if (path === 'redis') (service as any).publisher = { publish };
      for (const target of [
        {}, { principalSub: ' ' }, { sessionSid: '' }, { sessionJti: 42 },
        { principalSub: 'user-1', sessionSid: ' ' },
        { sessionSid: 'sid-1', principalSub: {} },
      ]) {
        if (path === 'redis-relay') {
          await (service as any).handleForensicsEvent(JSON.stringify({
            kind: 'forensics.search', tenantId: 'tenant-a', payload: { id: 'private-search' },
            sub: target.principalSub, sid: target.sessionSid, jti: target.sessionJti,
          }));
        } else {
          await service.publishForensicsSearch({ id: 'private-search' }, { tenantId: 'tenant-a', ...target } as never);
        }
      }
      expect(client.send).not.toHaveBeenCalled();
      expect(publish).not.toHaveBeenCalled();
    },
  );

  it.each(['sessionSid', 'sessionJti', 'principalSub'] as const)(
    'preserves genuinely targeted legacy Forensics %s events across both paths', async (targetKey) => {
      const service = new RealtimeWsService();
      const identity = { tenantId: 'tenant-a', ticketScope: 'forensics' as const,
        sessionSid: 'sid-1', sessionJti: 'jti-1', principalSub: 'user-1' };
      const matching = createClient(identity);
      const denied = [
        createClient({ ...identity, [targetKey]: 'other' }),
        createClient({ ...identity, tenantId: 'tenant-b' }),
        createClient({ ...identity, ticketScope: 'alerts' }),
      ];
      service.setServer({ clients: new Set([matching, ...denied]) } as never);
      const payload = { id: 'search-legacy' };
      await service.publishForensicsSearch(payload, { tenantId: 'tenant-a', [targetKey]: identity[targetKey] });
      const field = { sessionSid: 'sid', sessionJti: 'jti', principalSub: 'sub' }[targetKey];
      await (service as any).handleForensicsEvent(JSON.stringify({
        kind: 'forensics.search', tenantId: 'tenant-a', payload, [field]: identity[targetKey],
      }));
      expect(matching.send).toHaveBeenCalledTimes(2);
      for (const client of denied) expect(client.send).not.toHaveBeenCalled();
    },
  );

  it('closes every retained group principal on native invalidation while leaving expansions and other tenants open', async () => {
    const {
      buildLiveReaderSecurityEvent,
      opaqueSecurityHash,
    } = require('../../../iam/dist/domain/live-reader-security-event');
    const service = new RealtimeWsService();
    const member = Object.assign(
      createClient({ tenantId: 'tenant-a', principalSub: 'user-1', ticketScope: 'forensics' }),
      { principalIds: new Set(['user-1', ' group-a ']) },
    );
    const unrelated = Object.assign(
      createClient({ tenantId: 'tenant-a', principalSub: 'user-2' }),
      { principalIds: new Set(['user-2', 'group-b']) },
    );
    const foreign = Object.assign(
      createClient({ tenantId: 'tenant-b', principalSub: 'user-3' }),
      { principalIds: new Set(['group-a']) },
    );
    service.setServer({
      clients: new Set([member, unrelated, foreign]),
    } as never);
    const input = {
      type: 'iam.live-reader.principal-authorization-invalidated.v1',
      tenantId: 'tenant-a',
      reason: 'scope.changed',
      principalType: 'user',
      principalIdHash: opaqueSecurityHash(' group-a '),
    };
    await (service as any).handleRevocationEvent(
      JSON.stringify(
        buildLiveReaderSecurityEvent({
          ...input,
          authorizationChange: 'expansion',
        }),
      ),
    );
    expect(member.close).not.toHaveBeenCalled();
    await (service as any).handleRevocationEvent(
      JSON.stringify(buildLiveReaderSecurityEvent(input)),
    );
    expect(member.close).toHaveBeenCalledWith(4003, 'session revoked');
    expect(unrelated.close).not.toHaveBeenCalled();
    expect(foreign.close).not.toHaveBeenCalled();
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

beforeEach(() => {
  jest.spyOn(tenantCapabilityAccess, 'current').mockImplementation(async (realm) => ({
    realm,
    moduleRevision: 1,
    capabilities: CAPABILITY_PACK_CATALOG.map((pack) => pack.id),
  }));
});
afterEach(() => {
  jest.restoreAllMocks();
});
