import { of, Subject } from 'rxjs';
import { EventEmitter } from 'node:events';
import { WebSocket } from 'ws';
import { DashboardStatsAuthorizer } from './dashboard-stats-authorizer';
import type { StatsIdentity, StatsScope, StatsSection } from './dashboard-stats-authorizer';

describe('dashboard stats scope', () => {
  const originalEnabled = process.env.DASHBOARD_STATS_STREAM_ENABLED;
  const originalTrial = process.env.DASHBOARD_STATS_TRIAL_SCOPE;
  const originalInternalToken = process.env.INTERNAL_SERVICE_TOKEN;
  const originalSharingDisabledTenants = process.env.DASHBOARD_STATS_SHARING_DISABLED_TENANTS;
  beforeEach(() => {
    process.env.DASHBOARD_STATS_STREAM_ENABLED = '1';
    process.env.INTERNAL_SERVICE_TOKEN = 'test-only-internal-token';
    delete process.env.DASHBOARD_STATS_SHARING_DISABLED_TENANTS;
  });
  afterEach(() => {
    if (originalEnabled === undefined) delete process.env.DASHBOARD_STATS_STREAM_ENABLED;
    else process.env.DASHBOARD_STATS_STREAM_ENABLED = originalEnabled;
    if (originalTrial === undefined) delete process.env.DASHBOARD_STATS_TRIAL_SCOPE;
    else process.env.DASHBOARD_STATS_TRIAL_SCOPE = originalTrial;
    if (originalInternalToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = originalInternalToken;
    if (originalSharingDisabledTenants === undefined) delete process.env.DASHBOARD_STATS_SHARING_DISABLED_TENANTS;
    else process.env.DASHBOARD_STATS_SHARING_DISABLED_TENANTS = originalSharingDisabledTenants;
  });
  const identity = {
    tenantId: 'tenant-a',
    sub: 'viewer-a',
    principalIds: [],
    sid: 'session-a',
    jti: 'session-jti-a',
    expiresAt: Date.now() + 60_000,
  };

  it('authorizes each site through IAM and registry when no trial restriction exists', async () => {
    delete process.env.DASHBOARD_STATS_TRIAL_SCOPE;
    const permissions = {
      hasAnyScopedPermission: jest.fn().mockResolvedValue(true),
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['camera-a']),
    };
    const revocations = { isRevoked: jest.fn().mockResolvedValue(false) };
    const authorizer = new DashboardStatsAuthorizer(permissions as never, revocations as never);
    (authorizer as unknown as { topology: { send: jest.Mock } }).topology = {
      send: jest.fn(() => of({ items: [{ id: 'camera-a', site: 'site-a' }, { id: 'camera-b', site: 'site-b' }] })),
    };
    expect((await authorizer.authorize(identity, 'site-a', ['areas']))?.camerasBySection.areas).toEqual(['camera-a']);
    expect(await authorizer.authorize(identity, 'site-b', ['areas'])).toBeNull();
    permissions.hasAnyScopedPermission.mockResolvedValue(false);
    expect(await authorizer.authorize(identity, 'site-a', ['areas'])).toBeNull();
    permissions.hasAnyScopedPermission.mockResolvedValue(true);
    revocations.isRevoked.mockResolvedValue(true);
    expect(await authorizer.authorize(identity, 'site-a', ['areas'])).toBeNull();
  });

  it('denies another site and a missing section grant, and binds cursors to the approved scope', async () => {
    process.env.WS_TICKET_SECRET = 'test-only-dashboard-stats-secret';
    process.env.INTERNAL_SERVICE_TOKEN = 'test-only-internal-token';
    process.env.DASHBOARD_STATS_TRIAL_SCOPE = 'tenant-a:site-a';
    const permissions = {
      hasAnyScopedPermission: jest.fn().mockResolvedValue(true),
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['camera-a']),
    };
    const revocations = { isRevoked: jest.fn().mockResolvedValue(false) };
    const authorizer = new DashboardStatsAuthorizer(
      permissions as never,
      revocations as never,
    );
    const registry = { items: [{ id: 'camera-a', site: 'site-a' }] };
    (authorizer as unknown as { topology: { send: jest.Mock } }).topology = {
      send: jest.fn(() => of(registry)),
    };

    expect(
      await authorizer.authorize(identity, 'site-b', ['areas']),
    ).toBeNull();
    const scope = await authorizer.authorize(identity, 'site-a', ['areas']);
    expect(scope?.camerasBySection.areas).toEqual(['camera-a']);
    expect(revocations.isRevoked).toHaveBeenCalledWith(
      'tenant-a',
      'session-a',
      'session-jti-a',
    );

    const { sealStatsCursor, openStatsCursor } = await import(
      './dashboard-stats-frames'
    );
    const cursor = sealStatsCursor(scope!, 'epoch-a', '123-0');
    expect(openStatsCursor(scope!, cursor)).toEqual({
      epoch: 'epoch-a',
      streamId: '123-0',
    });
    expect(openStatsCursor({ ...scope!, siteId: 'site-b' }, cursor)).toBeNull();

    permissions.hasAnyScopedPermission.mockResolvedValueOnce(false);
    expect(
      await authorizer.authorize(identity, 'site-a', ['area-history']),
    ).toBeNull();

    revocations.isRevoked.mockResolvedValueOnce(true);
    expect(
      await authorizer.authorize(identity, 'site-a', ['areas']),
    ).toBeNull();
  });

  it('canonicalizes camera/principal sets and refuses a revocation during scope resolution', async () => {
    delete process.env.DASHBOARD_STATS_TRIAL_SCOPE;
    let revoked = false;
    const permissions = {
      hasAnyScopedPermission: jest.fn().mockResolvedValue(true),
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['camera-a', 'camera-b']),
    };
    const authorizer = new DashboardStatsAuthorizer(
      permissions as never,
      { isRevoked: jest.fn(async () => revoked) } as never,
    );
    const registry = new Subject<unknown>();
    (authorizer as unknown as { topology: { send: jest.Mock } }).topology = { send: jest.fn(() => registry) };
    const actor = { ...identity, principalIds: ['z-role', 'viewer-a', 'a-role'], expiresAt: Date.now() + 60_000 };
    const pending = authorizer.authorize(actor, 'site-a', ['areas']);
    await new Promise((resolve) => setImmediate(resolve));
    revoked = true;
    registry.next({ items: [{ id: 'camera-a', site: 'site-a' }] });
    expect(await pending).toBeNull();
    revoked = false;
    (authorizer as unknown as { topology: { send: jest.Mock } }).topology.send.mockReturnValue(of({
      items: [{ id: 'camera-b', site: 'site-a' }, { id: 'camera-a', site: 'site-a' }, { id: 'camera-b', site: 'site-a' }],
    }));
    const scope = await authorizer.authorize(actor, 'site-a', ['areas']);
    expect(scope?.principalIds).toEqual(['a-role', 'viewer-a', 'z-role']);
    expect(scope?.camerasBySection.areas).toEqual(['camera-a', 'camera-b']);
  });

  it('keeps the staging estimate limited to the authenticated tenant and Aluva site', async () => {
    const previous = process.env.DASHBOARD_STATS_TRIAL_SCOPE;
    process.env.DASHBOARD_STATS_TRIAL_SCOPE = 'gated-community:aluva-ekm';
    const scopedIdentity = {
      ...identity,
      tenantId: 'gated-community',
      sub: 'gated-community-admin',
    };
    const permissions = {
      hasAnyScopedPermission: jest.fn().mockResolvedValue(true),
      resolveAllowedCameraIds: jest
        .fn()
        .mockResolvedValue(['aluva-camera-1', 'other-site-camera']),
    };
    const authorizer = new DashboardStatsAuthorizer(
      permissions as never,
      { isRevoked: jest.fn().mockResolvedValue(false) } as never,
    );
    (authorizer as unknown as { topology: { send: jest.Mock } }).topology = {
      send: jest.fn(() =>
        of({
          items: [
            { id: 'aluva-camera-1', site: 'aluva-ekm' },
            { id: 'other-site-camera', site: 'another-site' },
          ],
        }),
      ),
    };

    try {
      const scope = await authorizer.authorize(scopedIdentity, 'aluva-ekm', [
        'site-estimate-history',
      ]);

      expect(scope?.tenantId).toBe('gated-community');
      expect(scope?.siteId).toBe('aluva-ekm');
      expect(scope?.camerasBySection['site-estimate-history']).toEqual([
        'aluva-camera-1',
      ]);
      expect(
        await authorizer.authorize(scopedIdentity, 'another-site', [
          'site-estimate-history',
        ]),
      ).toBeNull();
    } finally {
      if (previous === undefined)
        delete process.env.DASHBOARD_STATS_TRIAL_SCOPE;
      else process.env.DASHBOARD_STATS_TRIAL_SCOPE = previous;
    }
  });

  it('buffers an invalidation until a complete snapshot, then sends a replacement before caught_up', async () => {
    process.env.WS_TICKET_SECRET = 'test-only-dashboard-stats-secret';
    const { DashboardStatsSubscriptions } = await import(
      './dashboard-stats-subscriptions'
    );
    const scope = {
      tenantId: 'tenant-a',
      siteId: 'site-a',
      principalIds: ['viewer-a'],
      camerasBySection: { areas: ['camera-a'], 'area-history': [] },
      sections: ['areas'] as ['areas'],
      expiresAt: identity.expiresAt,
    };
    const service = new DashboardStatsSubscriptions({
      authorize: jest.fn().mockResolvedValue(scope),
    } as never);
    const internals = service as unknown as {
      ready: boolean;
      redis: object;
      epoch: string;
      lastId: string;
      readSection: jest.Mock;
      bySocket: WeakMap<WebSocket, { pending: Set<string>; cursorId: string }>;
    };
    internals.ready = true;
    internals.redis = {
      get: jest.fn().mockResolvedValue('epoch-a'),
      xrevrange: jest.fn().mockResolvedValue([['123-1', []]]),
    };
    internals.epoch = 'epoch-a';
    internals.lastId = '123-0';
    let release!: (value: unknown) => void;
    internals.readSection = jest
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = resolve;
          }),
      )
      .mockResolvedValue({
        areas: [{ metric: 'area_people_count', value: 7 }],
      });
    const socket = Object.assign(new EventEmitter(), {
      readyState: WebSocket.OPEN,
      bufferedAmount: 0,
      send: jest.fn(),
      close: jest.fn(),
    }) as unknown as WebSocket;
    service.attach(socket, identity);
    socket.emit(
      'message',
      Buffer.from(
        JSON.stringify({
          kind: 'dashboard.subscribe.v1',
          subscriptionId: '11111111-1111-4111-8111-111111111111',
          generation: 1,
          siteId: 'site-a',
          sections: ['areas'],
        }),
      ),
    );
    await new Promise((resolve) => setImmediate(resolve));
    const sub = internals.bySocket.get(socket)!;
    sub.pending.add('areas');
    sub.cursorId = '123-1';
    release({ areas: [{ metric: 'area_people_count', value: 7 }] });
    await new Promise((resolve) => setImmediate(resolve));
    expect(
      (socket.send as jest.Mock).mock.calls.map(
        ([json]) => JSON.parse(json).kind,
      ),
    ).not.toContain('caught_up');
    internals.lastId = '123-1';
    await new Promise((resolve) => setTimeout(resolve, 30));
    const frames = (socket.send as jest.Mock).mock.calls.map(([json]) =>
      JSON.parse(json),
    );
    expect(frames.map((frame) => frame.kind)).toEqual([
      'hello',
      'subscribed',
      'snapshot.begin',
      'snapshot.part',
      'snapshot.end',
      'section.replace',
      'caught_up',
    ]);
    expect(frames.map((frame) => frame.deliverySeq)).toEqual([
      0, 1, 2, 3, 4, 5, 6,
    ]);
  });

  it('keeps the new site subscription when the old refresh rejects', async () => {
    process.env.WS_TICKET_SECRET = 'test-only-dashboard-stats-secret';
    const { DashboardStatsSubscriptions } = await import(
      './dashboard-stats-subscriptions'
    );
    const scopeFor = (siteId: string) => ({
      tenantId: 'tenant-a',
      siteId,
      principalIds: ['viewer-a'],
      camerasBySection: { areas: ['camera-a'], 'area-history': [] },
      sections: ['areas'] as ['areas'],
      expiresAt: identity.expiresAt,
    });
    const authorize = jest.fn(async (_identity, siteId: string) =>
      scopeFor(siteId),
    );
    const service = new DashboardStatsSubscriptions({ authorize } as never);
    const state = service as unknown as {
      ready: boolean;
      redis: object;
      epoch: string;
      lastId: string;
      readSection: jest.Mock;
      scheduleDrain: (sub: unknown) => void;
      bySocket: WeakMap<
        WebSocket,
        { active: boolean; pending: Set<string>; chain: Promise<void> }
      >;
    };
    Object.assign(state, {
      ready: true,
      redis: {
        get: jest.fn().mockResolvedValue('epoch-a'),
        xrevrange: jest.fn().mockResolvedValue([['123-0', []]]),
      },
      epoch: 'epoch-a',
      lastId: '123-0',
      readSection: jest.fn().mockResolvedValue({ areas: [] }),
    });
    const socket = Object.assign(new EventEmitter(), {
      readyState: WebSocket.OPEN,
      bufferedAmount: 0,
      send: jest.fn(),
      close: jest.fn(),
    }) as unknown as WebSocket;
    service.attach(socket, identity);
    const subscribe = (siteId: string) =>
      socket.emit(
        'message',
        Buffer.from(
          JSON.stringify({
            kind: 'dashboard.subscribe.v1',
            subscriptionId: '11111111-1111-4111-8111-111111111111',
            generation: siteId === 'site-a' ? 1 : 2,
            siteId,
            sections: ['areas'],
          }),
        ),
      );
    subscribe('site-a');
    await new Promise((resolve) => setImmediate(resolve));
    const old = state.bySocket.get(socket)!;
    let rejectOld!: (error: Error) => void;
    authorize.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectOld = reject;
        }),
    );
    old.pending.add('areas');
    state.scheduleDrain(old);
    const oneDrain = old.chain;
    for (let i = 0; i < 20; i++) {
      old.pending.add('areas');
      state.scheduleDrain(old);
    }
    expect(old.chain).toBe(oneDrain);
    await new Promise((resolve) => setImmediate(resolve));
    subscribe('site-b');
    await new Promise((resolve) => setImmediate(resolve));
    const current = state.bySocket.get(socket)!;
    expect(current).not.toBe(old);
    rejectOld(new Error('old owner failed'));
    await old.chain;
    expect(state.bySocket.get(socket)).toBe(current);
    expect(current.active).toBe(true);
    expect(socket.close).not.toHaveBeenCalled();
    socket.emit('close');
  });

  it('advances a rolling history window and preserves owner truncation', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-only-internal-token';
    const { DashboardStatsSubscriptions } = await import(
      './dashboard-stats-subscriptions'
    );
    const service = new DashboardStatsSubscriptions({} as never);
    const state = service as unknown as {
      owner: { send: jest.Mock };
      readSection: (sub: unknown, section: string) => Promise<unknown>;
    };
    state.owner = {
      send: jest.fn(() =>
        of({ readAt: '2026-09-25T00:00:00.000Z', truncated: true, points: [] }),
      ),
    };
    const sub = {
      scope: {
        tenantId: 'tenant-a',
        siteId: 'site-a',
        camerasBySection: { 'area-history': ['camera-a'] },
      },
      request: {
        history: {
          from: '2026-09-24T23:00:00.000Z',
          to: '2026-09-25T00:00:00.000Z',
          mode: 'rolling',
          maxBuckets: 500,
        },
      },
      historyTruncated: false,
    };
    const now = jest
      .spyOn(Date, 'now')
      .mockReturnValue(Date.parse('2026-09-25T01:00:00.000Z'));
    try {
      expect(await state.readSection(sub, 'area-history')).toEqual({
        points: [],
        readAt: '2026-09-25T00:00:00.000Z',
        truncated: true,
        nextCursor: null,
      });
      expect(state.owner.send.mock.calls[0][1]).toEqual(
        expect.objectContaining({
          from: '2026-09-25T00:00:00.000Z',
          to: '2026-09-25T01:00:00.000Z',
          limit: 500,
        }),
      );
    } finally {
      now.mockRestore();
    }
  });

  it('refuses a subscription when the owner relay lease is absent', async () => {
    const { DashboardStatsSubscriptions } = await import(
      './dashboard-stats-subscriptions'
    );
    const scope = {
      tenantId: 'tenant-a',
      siteId: 'site-a',
      principalIds: ['viewer-a'],
      camerasBySection: { areas: ['camera-a'], 'area-history': [] },
      sections: ['areas'],
      expiresAt: identity.expiresAt,
    };
    const service = new DashboardStatsSubscriptions({
      authorize: jest.fn().mockResolvedValue(scope),
    } as never);
    Object.assign(service, {
      ready: true,
      redis: { get: jest.fn().mockResolvedValue(null) },
      epoch: 'epoch-a',
    });
    const socket = Object.assign(new EventEmitter(), {
      readyState: WebSocket.OPEN,
      bufferedAmount: 0,
      send: jest.fn(),
      close: jest.fn(),
    }) as unknown as WebSocket;
    service.attach(socket, identity);
    socket.emit(
      'message',
      Buffer.from(
        JSON.stringify({
          kind: 'dashboard.subscribe.v1',
          subscriptionId: '11111111-1111-4111-8111-111111111111',
          generation: 1,
          siteId: 'site-a',
          sections: ['areas'],
        }),
      ),
    );
    await new Promise((resolve) => setImmediate(resolve));
    const frames = (socket.send as jest.Mock).mock.calls.map(([raw]) =>
      JSON.parse(raw),
    );
    expect(frames.map((frame) => frame.kind)).toEqual(['error']);
    expect(frames[0].code).toBe('source_unavailable');
    expect(frames[0].retryAllowed).toBe(true);
    expect(socket.close).toHaveBeenCalledWith(1013);
    socket.emit('close');
  });

  it('ignores an old relay-readiness result after selecting a new site', async () => {
    process.env.WS_TICKET_SECRET = 'test-only-dashboard-stats-secret';
    const { DashboardStatsSubscriptions } = await import(
      './dashboard-stats-subscriptions'
    );
    const scopeFor = (siteId: string) => ({
      tenantId: 'tenant-a',
      siteId,
      principalIds: ['viewer-a'],
      camerasBySection: { areas: ['camera-a'], 'area-history': [] },
      sections: ['areas'],
      expiresAt: identity.expiresAt,
    });
    const service = new DashboardStatsSubscriptions({
      authorize: jest.fn(async (_identity, siteId) => scopeFor(siteId)),
    } as never);
    let releaseOld!: (epoch: string | null) => void;
    const get = jest
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            releaseOld = resolve;
          }),
      )
      .mockResolvedValue('epoch-a');
    Object.assign(service, {
      ready: true,
      redis: { get, xrevrange: jest.fn().mockResolvedValue([['123-0', []]]) },
      epoch: 'epoch-a',
      lastId: '123-0',
      readSection: jest.fn().mockResolvedValue({ areas: [] }),
    });
    const state = service as unknown as {
      bySocket: WeakMap<WebSocket, { scope: { siteId: string } }>;
    };
    const socket = Object.assign(new EventEmitter(), {
      readyState: WebSocket.OPEN,
      bufferedAmount: 0,
      send: jest.fn(),
      close: jest.fn(),
    }) as unknown as WebSocket;
    service.attach(socket, identity);
    const subscribe = (siteId: string, generation: number) =>
      socket.emit(
        'message',
        Buffer.from(
          JSON.stringify({
            kind: 'dashboard.subscribe.v1',
            subscriptionId: '11111111-1111-4111-8111-111111111111',
            generation,
            siteId,
            sections: ['areas'],
          }),
        ),
      );
    subscribe('site-a', 1);
    await new Promise((resolve) => setImmediate(resolve));
    subscribe('site-b', 2);
    await new Promise((resolve) => setImmediate(resolve));
    releaseOld(null);
    await new Promise((resolve) => setImmediate(resolve));
    expect(state.bySocket.get(socket)?.scope.siteId).toBe('site-b');
    expect(socket.close).not.toHaveBeenCalled();
    socket.emit('close');
  });

  it('closes an open stats socket when its session is revoked at renewal', async () => {
    process.env.WS_TICKET_SECRET = 'test-only-dashboard-stats-secret';
    process.env.INTERNAL_SERVICE_TOKEN = 'test-only-internal-token';
    process.env.DASHBOARD_STATS_TRIAL_SCOPE = 'tenant-a:site-a';
    const revocations = { isRevoked: jest.fn().mockResolvedValue(false) };
    const permissions = {
      hasAnyScopedPermission: jest.fn().mockResolvedValue(true),
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['camera-a']),
    };
    const authorizer = new DashboardStatsAuthorizer(
      permissions as never,
      revocations as never,
    );
    (authorizer as unknown as { topology: { send: jest.Mock } }).topology = {
      send: jest.fn(() => of({ items: [{ id: 'camera-a', site: 'site-a' }] })),
    };
    const { DashboardStatsSubscriptions } = await import(
      './dashboard-stats-subscriptions'
    );
    const service = new DashboardStatsSubscriptions(authorizer);
    Object.assign(service, {
      ready: true,
      redis: {
        get: jest.fn().mockResolvedValue('epoch-a'),
        xrevrange: jest.fn().mockResolvedValue([['123-0', []]]),
      },
      epoch: 'epoch-a',
      lastId: '123-0',
      readSection: jest.fn().mockResolvedValue({ areas: [] }),
    });
    const state = service as unknown as {
      bySocket: WeakMap<WebSocket, unknown>;
      refresh: (sub: unknown, section: 'areas') => Promise<void>;
    };
    const socket = Object.assign(new EventEmitter(), {
      readyState: WebSocket.OPEN,
      bufferedAmount: 0,
      send: jest.fn(),
      close: jest.fn(),
    }) as unknown as WebSocket;
    service.attach(socket, identity);
    socket.emit(
      'message',
      Buffer.from(
        JSON.stringify({
          kind: 'dashboard.subscribe.v1',
          subscriptionId: '11111111-1111-4111-8111-111111111111',
          generation: 1,
          siteId: 'site-a',
          sections: ['areas'],
        }),
      ),
    );
    await new Promise((resolve) => setImmediate(resolve));
    const sub = state.bySocket.get(socket);
    expect(sub).toBeDefined();
    revocations.isRevoked.mockResolvedValue(true);
    await state.refresh(sub, 'areas');
    expect(socket.close).toHaveBeenCalledWith(4003);
    expect(state.bySocket.get(socket)).toBeUndefined();
    const kinds = (socket.send as jest.Mock).mock.calls.map(
      ([raw]) => JSON.parse(raw).kind,
    );
    expect(kinds.at(-1)).toBe('resync_required');
  });

  it('fails closed when the revocation authority does not answer', async () => {
    process.env.DASHBOARD_STATS_TRIAL_SCOPE = 'tenant-a:site-a';
    jest.useFakeTimers();
    try {
      const authorizer = new DashboardStatsAuthorizer(
        {} as never,
        { isRevoked: () => new Promise<boolean>(() => undefined) } as never,
      );
      const decision = authorizer.authorize(identity, 'site-a', ['areas']);
      const refusal = expect(decision).rejects.toThrow(
        'revocation check timed out',
      );
      await jest.advanceTimersByTimeAsync(3_001);
      await refusal;
    } finally {
      jest.useRealTimers();
    }
  });

  it('rejects disabled streaming or mismatched trial scope before IAM or Topology reads', async () => {
    const previous = process.env.DASHBOARD_STATS_TRIAL_SCOPE;
    const permissions = {
      hasAnyScopedPermission: jest.fn(),
      resolveAllowedCameraIds: jest.fn(),
    };
    const revocations = { isRevoked: jest.fn() };
    const authorizer = new DashboardStatsAuthorizer(
      permissions as never,
      revocations as never,
    );
    const topology = { send: jest.fn() };
    (authorizer as unknown as { topology: typeof topology }).topology =
      topology;
    try {
      delete process.env.DASHBOARD_STATS_TRIAL_SCOPE;
      process.env.DASHBOARD_STATS_STREAM_ENABLED = '0';
      expect(
        await authorizer.authorize(identity, 'site-a', ['areas']),
      ).toBeNull();
      process.env.DASHBOARD_STATS_STREAM_ENABLED = '1';
      process.env.DASHBOARD_STATS_TRIAL_SCOPE = 'tenant-b:site-a';
      expect(
        await authorizer.authorize(identity, 'site-a', ['areas']),
      ).toBeNull();
      process.env.DASHBOARD_STATS_TRIAL_SCOPE = 'tenant-a:site-b';
      expect(
        await authorizer.authorize(identity, 'site-a', ['areas']),
      ).toBeNull();
      expect(revocations.isRevoked).not.toHaveBeenCalled();
      expect(permissions.hasAnyScopedPermission).not.toHaveBeenCalled();
      expect(topology.send).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined)
        delete process.env.DASHBOARD_STATS_TRIAL_SCOPE;
      else process.env.DASHBOARD_STATS_TRIAL_SCOPE = previous;
    }
  });

  it('refuses a stats ticket for a tenant outside the trial before IAM reads', async () => {
    process.env.WS_TICKET_SECRET = 'test-only-dashboard-stats-secret';
    const { WsTicketService } = await import('../api/ws/ws-ticket.service');
    const revocations = { isRevoked: jest.fn() };
    const permissions = { hasAnyScopedPermission: jest.fn() };
    const service = new WsTicketService(
      revocations as never,
      permissions as never,
    );
    const previous = process.env.DASHBOARD_STATS_TRIAL_SCOPE;
    try {
      delete process.env.DASHBOARD_STATS_TRIAL_SCOPE;
      process.env.DASHBOARD_STATS_STREAM_ENABLED = '0';
      await expect(
        service.issue(
          { tenantId: 'tenant-a', sub: 'viewer-a' } as never,
          'dashboard-stats',
        ),
      ).rejects.toThrow('dashboard stats access denied');
      process.env.DASHBOARD_STATS_STREAM_ENABLED = '1';
      process.env.DASHBOARD_STATS_TRIAL_SCOPE = 'tenant-b:site-a';
      await expect(
        service.issue(
          { tenantId: 'tenant-a', sub: 'viewer-a' } as never,
          'dashboard-stats',
        ),
      ).rejects.toThrow('dashboard stats access denied');
      expect(revocations.isRevoked).not.toHaveBeenCalled();
      expect(permissions.hasAnyScopedPermission).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined)
        delete process.env.DASHBOARD_STATS_TRIAL_SCOPE;
      else process.env.DASHBOARD_STATS_TRIAL_SCOPE = previous;
    }
  });

  it('authorizes site estimate history with the history permission and scopes cameras to the site', async () => {
    process.env.DASHBOARD_STATS_TRIAL_SCOPE = 'tenant-a:site-a';
    process.env.INTERNAL_SERVICE_TOKEN = 'test-only-internal-token';
    const permissions = {
      hasAnyScopedPermission: jest.fn().mockResolvedValue(true),
      resolveAllowedCameraIds: jest
        .fn()
        .mockResolvedValue(['camera-a', 'camera-b']),
    };
    const authorizer = new DashboardStatsAuthorizer(
      permissions as never,
      {
        isRevoked: jest.fn().mockResolvedValue(false),
      } as never,
    );
    (authorizer as unknown as { topology: { send: jest.Mock } }).topology = {
      send: jest.fn(() =>
        of({
          items: [
            { id: 'camera-a', site: 'site-a' },
            { id: 'camera-b', site: 'site-b' },
          ],
        }),
      ),
    };
    const scope = await authorizer.authorize(identity, 'site-a', [
      'site-estimate-history',
    ]);
    expect(scope?.camerasBySection['site-estimate-history']).toEqual([
      'camera-a',
    ]);
    expect(permissions.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'tenant-a',
      'user',
      ['viewer-a'],
      'analytics.history.read',
      undefined,
    );
  });

  it('reads only the site estimate owner command and rejects an out-of-scope owner response', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-only-internal-token';
    const { DashboardStatsSubscriptions } = await import(
      './dashboard-stats-subscriptions'
    );
    const service = new DashboardStatsSubscriptions({} as never);
    const state = service as unknown as {
      owner: { send: jest.Mock };
      readSection: (
        sub: unknown,
        section: 'site-estimate-history',
      ) => Promise<unknown>;
    };
    const current = {
      responseVersion: 'operator.fact.v1',
      contractVersion: 2,
      tenantId: 'tenant-a',
      metric: 'mall_occupancy_estimate',
      unit: 'people',
      calculation: 'entry_exit_balance',
      scope: { kind: 'site', id: 'site-a', label: 'Site A' },
      observedAt: '2026-09-25T00:30:00.000Z',
      businessDate: '2026-09-25',
      timezone: 'UTC',
      timePolicyVersion: 1,
      quality: { state: 'good' },
      source: {
        perimeterOrBoundaryIds: ['boundary-a'],
        methodVersion: 'v1',
        exactness: 'exact_post_cutover',
      },
      status: 'available',
      value: 7,
    };
    const response = {
      tenantId: 'tenant-a',
      siteId: 'site-a',
      readAt: '2026-09-25T01:00:00.000Z',
      current,
      points: [
        { observedAt: '2026-09-25T00:15:00.000Z', value: null },
        { observedAt: '2026-09-25T00:30:00.000Z', value: 7 },
      ],
      truncated: false,
    };
    state.owner = { send: jest.fn(() => of(response)) };
    const sub = {
      scope: {
        tenantId: 'tenant-a',
        siteId: 'site-a',
        camerasBySection: { 'site-estimate-history': ['camera-a'] },
      },
      request: {
        history: {
          from: '2026-09-25T00:00:00.000Z',
          to: '2026-09-25T01:00:00.000Z',
          mode: 'fixed',
          maxBuckets: 10,
        },
      },
    };
    expect(await state.readSection(sub, 'site-estimate-history')).toEqual(
      response,
    );
    expect(state.owner.send).toHaveBeenCalledWith(
      { cmd: 'analytics.dashboard.site.history' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        siteId: 'site-a',
        allowedCameraIds: ['camera-a'],
        limit: 10,
      }),
    );
    expect(state.owner.send.mock.calls[0][1]).not.toHaveProperty('after');
    state.owner.send.mockImplementation(() =>
      of({ ...response, siteId: 'site-b' }),
    );
    await expect(
      state.readSection(sub, 'site-estimate-history'),
    ).rejects.toThrow('owner site history scope mismatch');
    state.owner.send.mockImplementation(() =>
      of({
        ...response,
        points: [{ observedAt: '2026-09-25T02:00:00.000Z', value: 9 }],
      }),
    );
    await expect(
      state.readSection(sub, 'site-estimate-history'),
    ).rejects.toThrow('owner site history scope mismatch');
  });

  it('refreshes site estimate history once at freshness expiry and cancels old timers', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-09-25T00:00:00.000Z'));
    process.env.INTERNAL_SERVICE_TOKEN = 'test-only-internal-token';
    try {
      const { DashboardStatsSubscriptions } = await import(
        './dashboard-stats-subscriptions'
      );
      const service = new DashboardStatsSubscriptions({} as never);
      const state = service as unknown as {
        owner: { send: jest.Mock };
        bySocket: WeakMap<WebSocket, unknown>;
        readSection: (
          sub: unknown,
          section: 'site-estimate-history',
        ) => Promise<unknown>;
        remove: (socket: WebSocket) => void;
        scheduleDrain: jest.Mock;
        applySection: (sub: unknown, section: StatsSection, payload: unknown) => void;
      };
      const current = {
        responseVersion: 'operator.fact.v1',
        contractVersion: 2,
        tenantId: 'tenant-a',
        metric: 'mall_occupancy_estimate',
        unit: 'people',
        calculation: 'entry_exit_balance',
        scope: { kind: 'site', id: 'site-a', label: 'Site A' },
        observedAt: '2026-09-25T00:00:00.000Z',
        businessDate: '2026-09-25',
        timezone: 'UTC',
        timePolicyVersion: 1,
        quality: { state: 'good' },
        source: {
          perimeterOrBoundaryIds: ['boundary-a'],
          methodVersion: 'v1',
          exactness: 'exact_post_cutover',
        },
        status: 'available',
        value: 7,
      };
      let observedAt = current.observedAt;
      state.owner = {
        send: jest.fn(() =>
          of({
            tenantId: 'tenant-a',
            siteId: 'site-a',
            readAt: '2026-09-25T00:10:00.000Z',
            current: { ...current, observedAt },
            points: [],
            truncated: false,
          }),
        ),
      };
      state.scheduleDrain = jest.fn();
      const socket = {} as WebSocket;
      const sub = {
        socket,
        active: true,
        bootstrapping: false,
        pending: new Set<string>(),
        scope: {
          tenantId: 'tenant-a',
          siteId: 'site-a',
          camerasBySection: { 'site-estimate-history': ['camera-a'] },
        },
        request: {
          history: {
            from: '2026-09-24T23:00:00.000Z',
            to: '2026-09-25T01:00:00.000Z',
            mode: 'fixed',
            maxBuckets: 10,
          },
        },
      };
      state.bySocket.set(socket, sub);
      state.applySection(sub, 'site-estimate-history', await state.readSection(sub, 'site-estimate-history'));
      observedAt = '2026-09-25T00:01:00.000Z';
      state.applySection(sub, 'site-estimate-history', await state.readSection(sub, 'site-estimate-history'));
      await jest.advanceTimersByTimeAsync(5 * 60_000 + 1);
      expect(state.scheduleDrain).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(60_000);
      expect([...sub.pending]).toEqual(['site-estimate-history']);
      expect(state.scheduleDrain).toHaveBeenCalledTimes(1);
      sub.pending.clear();
      observedAt = '2026-09-25T00:06:00.000Z';
      state.applySection(sub, 'site-estimate-history', await state.readSection(sub, 'site-estimate-history'));
      state.remove(socket);
      await jest.advanceTimersByTimeAsync(5 * 60_000 + 1);
      expect(state.scheduleDrain).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('routes a site estimate invalidation only to an authorized site history section', async () => {
    const { DashboardStatsSubscriptions } = await import(
      './dashboard-stats-subscriptions'
    );
    const service = new DashboardStatsSubscriptions({} as never);
    const state = service as unknown as {
      running: boolean;
      ready: boolean;
      epoch: string;
      lastId: string;
      redis: object;
      subscriptions: Set<unknown>;
      readLoop: () => Promise<void>;
      scheduleDrain: jest.Mock;
    };
    const allowed = {
      scope: {
        tenantId: 'tenant-a',
        siteId: 'site-a',
        camerasBySection: {
          areas: ['camera-a'],
          'site-estimate-history': ['camera-a'],
        },
        sections: ['areas', 'site-estimate-history'],
      },
      pending: new Set<string>(),
      bootstrapping: true,
      cursorId: '123-0',
    };
    const denied = {
      scope: {
        tenantId: 'tenant-a',
        siteId: 'site-a',
        camerasBySection: {
          'site-estimate-history': ['camera-b'],
        },
        sections: ['site-estimate-history'],
      },
      pending: new Set<string>(),
      bootstrapping: true,
      cursorId: '123-0',
    };
    const foreign = {
      scope: {
        tenantId: 'tenant-b',
        siteId: 'site-a',
        camerasBySection: {
          'site-estimate-history': ['camera-a'],
        },
        sections: ['site-estimate-history'],
      },
      pending: new Set<string>(),
      bootstrapping: true,
      cursorId: '123-0',
    };
    Object.assign(state, {
      running: true,
      ready: true,
      epoch: 'epoch-a',
      lastId: '123-0',
      subscriptions: new Set([allowed, denied, foreign]),
      scheduleDrain: jest.fn(),
      redis: {
        status: 'ready',
        get: jest.fn().mockResolvedValue('epoch-a'),
        xrange: jest.fn().mockResolvedValue([]),
        xread: jest.fn(async () => {
          state.running = false;
          return [
            [
              'stream',
              [
                [
                  '123-1',
                  [
                    'epoch',
                    'epoch-a',
                    'tenantId',
                    'tenant-a',
                    'siteId',
                    'site-a',
                    'cameraId',
                    'camera-a',
                    'section',
                    'site-estimate-history',
                    'changeId',
                    'change-a',
                  ],
                ],
                [
                  '123-2',
                  [
                    'epoch',
                    'epoch-a',
                    'tenantId',
                    'tenant-a',
                    'siteId',
                    'site-a',
                    'cameraId',
                    '*',
                    'section',
                    'site-estimate-history',
                    'changeId',
                    'correction-b',
                  ],
                ],
              ],
            ],
          ];
        }),
      },
    });
    await state.readLoop();
    expect([...allowed.pending]).toEqual(['site-estimate-history']);
    expect([...denied.pending]).toEqual(['site-estimate-history']);
    expect([...foreign.pending]).toEqual([]);
    expect(allowed.cursorId).toBe('123-2');
    expect(denied.cursorId).toBe('123-2');
  });

  describe('concurrent authorized owner reads', () => {
    const tick = () => new Promise((resolve) => setImmediate(resolve));
    const snapshot = (tenantId = 'tenant-a', siteId = 'site-a') => ({
      responseVersion: 'operator.site-facts.v1', tenantId, siteId,
      siteLabel: 'Site A', areas: [], boundaries: [],
      reportingTime: {
        status: 'unavailable', ianaTimezone: null, businessDayStartsAt: null,
        window: null, reason: 'not_configured',
      },
    });
    const historyResult = { readAt: '2026-09-25T01:00:00.000Z', points: [], truncated: true };

    async function fixture() {
      const { DashboardStatsSubscriptions } = await import('./dashboard-stats-subscriptions');
      type Sub = ReturnType<typeof makeSub>;
      const authorize = jest.fn(async (actor: StatsIdentity, siteId: string) =>
        [...state.subscriptions].find((sub) => sub.identity === actor && sub.scope.siteId === siteId)?.scope ?? null,
      );
      const service = new DashboardStatsSubscriptions({ authorize } as never);
      const state = service as unknown as {
        owner: { send: jest.Mock };
        inflight: Map<string, Map<string, unknown>>;
        ownerReads: number; historyReads: number;
        subscriptions: Set<Sub>; bySocket: WeakMap<WebSocket, Sub>;
        readSection: (sub: Sub, section: StatsSection) => Promise<unknown>;
        refresh: (sub: Sub, section: StatsSection) => Promise<void>;
        bootstrap: (sub: Sub) => Promise<void>;
        scheduleDrain: (sub: Sub) => void;
        remove: (socket: WebSocket) => void;
      };
      const replies: Subject<unknown>[] = [];
      const send = jest.fn(() => {
        const reply = new Subject<unknown>();
        replies.push(reply);
        return reply;
      });
      Object.assign(service, {
        ready: true, epoch: 'epoch-a', lastId: '123-0', owner: { send },
        redis: {
          get: jest.fn().mockResolvedValue('epoch-a'),
          xrevrange: jest.fn().mockResolvedValue([['123-0', []]]),
          disconnect: jest.fn(),
        },
      });
      function makeSub(section: StatsSection = 'areas', scopeChange: Partial<StatsScope> = {}, actorChange: Partial<StatsIdentity> = {}) {
        const actor = { ...identity, expiresAt: Date.now() + 60_000, ...actorChange };
        const scope: StatsScope = {
          tenantId: actor.tenantId, siteId: 'site-a', principalIds: [actor.sub],
          sections: [section], expiresAt: actor.expiresAt,
          camerasBySection: { areas: ['camera-a'], 'area-history': ['camera-a'], 'site-estimate-history': ['camera-a'] },
          ...scopeChange,
        };
        const socket = Object.assign(new EventEmitter(), {
          readyState: WebSocket.OPEN, bufferedAmount: 0,
          send: jest.fn(), close: jest.fn(),
        }) as unknown as WebSocket;
        const sub = {
          socket, identity: actor, scope,
          request: {
            kind: 'dashboard.subscribe.v1', subscriptionId: '11111111-1111-4111-8111-111111111111',
            generation: 1, siteId: scope.siteId, sections: scope.sections,
            history: {
              from: '2026-09-25T00:00:00.000Z', to: '2026-09-25T01:00:00.000Z',
              mode: 'fixed', maxBuckets: 10, after: undefined as string | undefined,
            },
          },
          seq: 0, active: true, bootstrapping: false, pending: new Set<StatsSection>(),
          chain: Promise.resolve(), draining: false, cursorId: '123-0',
          leaseUntil: Date.now() + 30_000, historyTruncated: false, siteHistoryTruncated: false,
        };
        state.subscriptions.add(sub);
        state.bySocket.set(socket, sub);
        return sub;
      }
      const frames = (sub: Sub) => (sub.socket.send as jest.Mock).mock.calls.map(([raw]) => JSON.parse(raw));
      return { service, state, authorize, replies, send, makeSub, frames };
    }

    it('routes Redis area history notices only to authorized history reads and keeps legacy area invalidation', async () => {
      process.env.WS_TICKET_SECRET = 'test-only-dashboard-stats-secret';
      const f = await fixture();
      const state = f.state as typeof f.state & { running: boolean; readLoop: () => Promise<void>; redis: object };
      const allowed = f.makeSub('areas', { sections: ['areas', 'area-history'] });
      const cameraDenied = f.makeSub('area-history', { camerasBySection: { areas: [], 'area-history': ['camera-b'], 'site-estimate-history': [] } });
      const siteDenied = f.makeSub('area-history', { siteId: 'site-b' });
      const tenantDenied = f.makeSub('area-history', {}, { tenantId: 'tenant-b' });
      const noHistory = f.makeSub('areas');
      const record = (id: string, section: string, cameraId = 'camera-a'): [string, string[]] => [id, [
        'epoch', 'epoch-a', 'tenantId', 'tenant-a', 'siteId', 'site-a',
        'cameraId', cameraId, 'section', section, 'changeId', id,
      ]];
      const runBatch = async (entries: [string, string[]][]) => {
        Object.assign(state, {
          running: true, ready: true,
          redis: {
            status: 'ready', get: jest.fn().mockResolvedValue('epoch-a'),
            xrange: jest.fn().mockResolvedValue([]), disconnect: jest.fn(),
            xread: jest.fn(async () => { state.running = false; return [['stream', entries]]; }),
          },
        });
        await state.readLoop();
      };
      try {
        await runBatch([record('123-1', 'area-history'), record('123-2', 'area-history', '*')]);
        await tick();
        expect(f.send).toHaveBeenCalledTimes(1);
        expect(f.send).toHaveBeenCalledWith({ cmd: 'analytics.dashboard.areas.history' }, expect.anything());
        f.replies[0].next(historyResult);
        await allowed.chain;
        expect(f.frames(allowed).filter((frame) => frame.kind === 'section.replace').map((frame) => frame.section)).toEqual(['area-history']);
        for (const denied of [cameraDenied, siteDenied, tenantDenied, noHistory]) {
          expect(denied.pending.size).toBe(0);
          expect(f.frames(denied)).toEqual([]);
        }

        // Bootstrap holds the legacy invalidations in pending without issuing owner reads.
        for (const sub of f.state.subscriptions) sub.bootstrapping = true;
        await runBatch([record('123-3', 'areas')]);
        expect([...allowed.pending]).toEqual(['areas', 'area-history']);
      } finally { await f.service.onModuleDestroy(); }
    });

    it('shares twenty identical session reads, isolates two scopes, and retains no settled result', async () => {
      process.env.WS_TICKET_SECRET = 'test-only-dashboard-stats-secret';
      const f = await fixture();
      try {
        const expiry = Date.now() + 60_000;
        const readers = Array.from({ length: 20 }, () => f.makeSub('areas', {}, { expiresAt: expiry }));
        const otherCamera = f.makeSub('areas', { camerasBySection: { areas: ['camera-b'], 'area-history': [], 'site-estimate-history': [] } }, { expiresAt: expiry });
        const otherSite = f.makeSub('areas', { siteId: 'site-b' }, { expiresAt: expiry });
        const refreshes = [...readers, otherCamera, otherSite].map((sub) => f.state.refresh(sub, 'areas'));
        await tick();
        expect(f.send).toHaveBeenCalledTimes(3);
        expect(f.state.ownerReads).toBe(3);
        f.replies[0].next(snapshot());
        f.replies[1].next(snapshot());
        f.replies[2].next(snapshot('tenant-a', 'site-b'));
        await Promise.all(refreshes);
        expect(f.authorize).toHaveBeenCalledTimes(44);
        for (const sub of [...readers, otherCamera, otherSite])
          expect(f.frames(sub).filter((frame) => frame.kind === 'section.replace')).toHaveLength(1);
        expect(f.state.inflight.size).toBe(0);
        expect(f.state.ownerReads).toBe(0);
        const next = f.state.readSection(readers[0], 'areas');
        expect(f.send).toHaveBeenCalledTimes(4);
        f.replies[3].next(snapshot());
        await next;
      } finally { await f.service.onModuleDestroy(); }
    });

    it('disables sharing for one configured tenant while twenty equivalent readers of another tenant still share', async () => {
      process.env.WS_TICKET_SECRET = 'test-only-dashboard-stats-secret';
      process.env.DASHBOARD_STATS_SHARING_DISABLED_TENANTS = 'tenant-a,tenant-c';
      const f = await fixture();
      try {
        const expiresAt = Date.now() + 60_000;
        const disabled = Array.from({ length: 20 }, () => f.makeSub('areas', {}, { expiresAt }));
        const enabled = Array.from({ length: 20 }, () => f.makeSub('areas', {}, { tenantId: 'tenant-b', expiresAt }));
        const refreshes = [...disabled, ...enabled].map((sub) => f.state.refresh(sub, 'areas'));
        await tick();
        expect(f.send).toHaveBeenCalledTimes(21);
        expect(f.send.mock.calls.filter((call: unknown[]) => (call[1] as { tenantId: string }).tenantId === 'tenant-a')).toHaveLength(20);
        expect(f.send.mock.calls.filter((call: unknown[]) => (call[1] as { tenantId: string }).tenantId === 'tenant-b')).toHaveLength(1);
        f.replies.forEach((reply, index) => reply.next(snapshot(index < 20 ? 'tenant-a' : 'tenant-b')));
        await Promise.all(refreshes);
        for (const sub of [...disabled, ...enabled])
          expect(f.frames(sub).filter((frame) => frame.kind === 'section.replace')).toHaveLength(1);
        expect(f.authorize).toHaveBeenCalledTimes(80);
        expect(f.state.inflight.size).toBe(0);
        expect(f.state.ownerReads).toBe(0);
      } finally { await f.service.onModuleDestroy(); }
    });

    it.each([
      ' tenant-a', 'tenant-a,', 'tenant-a:site-a', 'tenant-a\ntenant-b',
      'x'.repeat(129), Array.from({ length: 33 }, (_, index) => `tenant-${index}`).join(','),
      'x'.repeat(32 * 129 + 1),
    ])('disables all sharing for invalid configuration case %# while preserving owner reads', async (config) => {
      process.env.DASHBOARD_STATS_SHARING_DISABLED_TENANTS = config;
      const f = await fixture();
      try {
        const first = f.makeSub();
        const second = f.makeSub('areas', {}, { expiresAt: first.identity.expiresAt });
        const reads = [first, second].map((sub) => f.state.readSection(sub, 'areas'));
        expect(f.send).toHaveBeenCalledTimes(2);
        for (const reply of f.replies) reply.next(snapshot());
        await Promise.all(reads);
        expect(f.state.inflight.size).toBe(0);
      } finally { await f.service.onModuleDestroy(); }
    });

    it.each(['sub', 'sid', 'jti', 'sourceIp', 'principalIds', 'expiresAt'] as const)('does not infer authorization equivalence when %s differs', async (field) => {
      const f = await fixture();
      try {
        const first = f.makeSub();
        const actorChange = {
          sub: 'another-user', sid: 'another-session', jti: 'another-token',
          sourceIp: '192.0.2.1', principalIds: ['another-role'], expiresAt: first.identity.expiresAt + 1,
        };
        const second = f.makeSub('areas', {}, { expiresAt: first.identity.expiresAt, [field]: actorChange[field] });
        const reads = [first, second].map((sub) => f.state.readSection(sub, 'areas'));
        expect(f.send).toHaveBeenCalledTimes(2);
        for (const reply of f.replies) reply.next(snapshot());
        await Promise.all(reads);
      } finally { await f.service.onModuleDestroy(); }
    });

    it.each(['cursor', 'generation', 'window', 'after', 'tenant'] as const)('separates an in-flight %s boundary', async (boundary) => {
      const f = await fixture();
      try {
        const first = f.makeSub('area-history');
        const second = f.makeSub('area-history', {}, { expiresAt: first.identity.expiresAt });
        if (boundary === 'cursor') second.cursorId = '123-1';
        if (boundary === 'generation') second.request.generation++;
        if (boundary === 'window') second.request.history.from = '2026-09-25T00:15:00.000Z';
        if (boundary === 'after') second.request.history.after = 'another-page';
        if (boundary === 'tenant') {
          second.identity.tenantId = 'tenant-b';
          second.scope.tenantId = 'tenant-b';
        }
        const reads = [first, second].map((sub) => f.state.readSection(sub, 'area-history'));
        expect(f.send).toHaveBeenCalledTimes(2);
        for (const reply of f.replies) reply.next(historyResult);
        await Promise.all(reads);
        expect(first.historyTruncated).toBe(false);
        expect(second.historyTruncated).toBe(false);
        expect(f.state.inflight.size).toBe(0);
      } finally { await f.service.onModuleDestroy(); }
    });

    it('refuses a revoked reader before any owner read and a revocation during an unresolved read before delivery', async () => {
      const f = await fixture();
      try {
        const denied = f.makeSub('area-history');
        f.authorize.mockResolvedValueOnce(null);
        await f.state.refresh(denied, 'area-history');
        expect(f.send).not.toHaveBeenCalled();
        const revoked = f.makeSub('area-history');
        const refresh = f.state.refresh(revoked, 'area-history');
        await tick();
        f.authorize.mockResolvedValueOnce(null);
        f.replies[0].next(historyResult);
        await refresh;
        expect(revoked.historyTruncated).toBe(false);
        expect(f.frames(revoked).map((frame) => frame.kind)).toEqual(['resync_required']);
        expect(f.state.inflight.size).toBe(0);
      } finally { await f.service.onModuleDestroy(); }
    });

    it('checks each shared result separately before flags or snapshot parts reach a socket', async () => {
      process.env.WS_TICKET_SECRET = 'test-only-dashboard-stats-secret';
      const f = await fixture();
      try {
        const allowed = f.makeSub('area-history');
        const revoked = f.makeSub('area-history', {}, { expiresAt: allowed.identity.expiresAt });
        allowed.bootstrapping = revoked.bootstrapping = true;
        const loads = [f.state.bootstrap(allowed), f.state.bootstrap(revoked)];
        expect(f.send).toHaveBeenCalledTimes(1);
        f.authorize.mockImplementation(async (actor) => actor === allowed.identity ? allowed.scope : null);
        f.replies[0].next(historyResult);
        await Promise.all(loads);
        expect(allowed.historyTruncated).toBe(true);
        expect(revoked.historyTruncated).toBe(false);
        expect(f.frames(allowed).map((frame) => frame.kind)).toContain('snapshot.end');
        expect(f.frames(revoked).map((frame) => frame.kind)).toEqual(['resync_required']);
      } finally { await f.service.onModuleDestroy(); }
    });

    it.each(['site', 'tenant'] as const)('cannot deliver an old owner response after a %s switch', async (boundary) => {
      process.env.WS_TICKET_SECRET = 'test-only-dashboard-stats-secret';
      const f = await fixture();
      try {
        const old = f.makeSub();
        const refresh = f.state.refresh(old, 'areas');
        await tick();
        f.state.remove(old.socket);
        const current = boundary === 'site'
          ? f.makeSub('areas', { siteId: 'site-b' })
          : f.makeSub('areas', {}, { tenantId: 'tenant-b' });
        const currentRefresh = f.state.refresh(current, 'areas');
        await tick();
        f.replies[0].next(snapshot());
        f.replies[1].next(snapshot(current.scope.tenantId, current.scope.siteId));
        await Promise.all([refresh, currentRefresh]);
        expect(f.frames(old)).toEqual([]);
        expect(f.frames(current).filter((frame) => frame.kind === 'section.replace')).toHaveLength(1);
        expect(current.socket.close).not.toHaveBeenCalled();
      } finally { await f.service.onModuleDestroy(); }
    });

    it('keeps a separate current snapshot usable while history is delayed or offline, and keeps legacy snapshots atomic', async () => {
      process.env.WS_TICKET_SECRET = 'test-only-dashboard-stats-secret';
      const f = await fixture();
      try {
        const current = f.makeSub();
        const history = f.makeSub('area-history');
        const legacy = f.makeSub('areas', { sections: ['areas', 'area-history'] });
        for (const sub of [current, history, legacy]) sub.bootstrapping = true;
        const currentLoad = f.state.bootstrap(current);
        const historyLoad = f.state.bootstrap(history);
        const legacyLoad = f.state.bootstrap(legacy);
        f.replies[0].next(snapshot());
        f.replies[2].next(snapshot());
        await tick();
        expect(f.frames(current).map((frame) => frame.kind)).toContain('caught_up');
        expect(f.frames(history)).toEqual([]);
        expect(f.frames(legacy)).toEqual([]);
        f.replies[1].error(new Error('history offline'));
        f.replies[3].error(new Error('history offline'));
        await Promise.all([currentLoad, historyLoad, legacyLoad]);
        expect(f.frames(legacy).map((frame) => frame.kind)).toEqual(['error']);
        expect(current.socket.close).not.toHaveBeenCalled();
        expect(f.state.inflight.size).toBe(0);
      } finally { await f.service.onModuleDestroy(); }
    });

    it('bounds noisy history work while admitting current and another tenant, and releases failures', async () => {
      const f = await fixture();
      try {
        const readers = Array.from({ length: 8 }, (_, index) => {
          const sub = f.makeSub('area-history'); sub.cursorId = `${index + 1}-0`; return sub;
        });
        const reads = readers.map((sub) => f.state.readSection(sub, 'area-history').catch(() => null));
        await expect(f.state.readSection(f.makeSub('area-history'), 'area-history')).rejects.toThrow('capacity exceeded');
        const current = f.state.readSection(f.makeSub(), 'areas');
        const otherTenant = f.state.readSection(f.makeSub('areas', {}, { tenantId: 'tenant-b' }), 'areas');
        expect(f.send).toHaveBeenCalledTimes(10);
        expect(f.state.ownerReads).toBe(10);
        for (const reply of f.replies.slice(0, 8)) reply.error(new Error('offline'));
        f.replies[8].next(snapshot());
        f.replies[9].next(snapshot('tenant-b'));
        await Promise.all([...reads, current, otherTenant]);
        expect(f.state.inflight.size).toBe(0);
        expect(f.state.ownerReads).toBe(0);
        expect(f.state.historyReads).toBe(0);
      } finally { await f.service.onModuleDestroy(); }
    });

    it.each(['missed', 'trimmed', 'old-epoch'] as const)('reconnects a %s cursor through a fresh authorized snapshot', async (boundary) => {
      process.env.WS_TICKET_SECRET = 'test-only-dashboard-stats-secret';
      const { sealStatsCursor } = await import('./dashboard-stats-frames');
      const f = await fixture();
      try {
        const previous = f.makeSub();
        f.authorize.mockResolvedValue(previous.scope);
        f.service.attach(previous.socket, previous.identity);
        const resumeCursor = sealStatsCursor(
          previous.scope, boundary === 'old-epoch' ? 'epoch-old' : 'epoch-a',
          boundary === 'trimmed' ? '1-0' : '122-0',
        );
        previous.socket.emit('message', Buffer.from(JSON.stringify({ ...previous.request, resumeCursor })));
        await tick();
        f.replies[0].next(snapshot());
        await tick();
        const kinds = f.frames(previous).map((frame) => frame.kind);
        expect(kinds).toContain('snapshot.begin');
        expect(kinds).toContain('snapshot.end');
        expect(kinds).toContain('caught_up');
        if (boundary === 'old-epoch') expect(kinds).toContain('resync_required');
        expect(previous.socket.close).not.toHaveBeenCalled();
      } finally { await f.service.onModuleDestroy(); }
    });

    it('removes timed-out owner work and rejects oversized owner sections without retaining them', async () => {
      jest.useFakeTimers();
      const f = await fixture();
      try {
        const sub = f.makeSub();
        const timeout = expect(f.state.readSection(sub, 'areas')).rejects.toThrow();
        await jest.advanceTimersByTimeAsync(5_001);
        await timeout;
        expect(f.state.inflight.size).toBe(0);
        expect(f.state.ownerReads).toBe(0);
        const oversized = expect(f.state.readSection(sub, 'areas')).rejects.toThrow('owner section too large');
        f.replies[1].next({ text: 'x'.repeat(2 * 1024 * 1024) });
        await oversized;
        expect(f.state.inflight.size).toBe(0);
      } finally {
        await f.service.onModuleDestroy();
        jest.useRealTimers();
      }
    });

    it('bounds global owner work and tenant keys without retaining settled entries', async () => {
      const f = await fixture();
      try {
        const readers = Array.from({ length: 64 }, (_, index) => {
          const sub = f.makeSub('areas', {}, { tenantId: `tenant-${index % 32}` });
          sub.cursorId = `${index + 1}-0`;
          return sub;
        });
        const reads = readers.map((sub) => f.state.readSection(sub, 'areas'));
        expect(f.state.inflight.size).toBe(32);
        expect(f.state.ownerReads).toBe(64);
        await expect(f.state.readSection(f.makeSub('areas', {}, { tenantId: 'tenant-33' }), 'areas')).rejects.toThrow('capacity exceeded');
        f.replies.forEach((reply, index) => reply.next(snapshot(readers[index].scope.tenantId)));
        await Promise.all(reads);
        expect(f.state.inflight.size).toBe(0);
        expect(f.state.ownerReads).toBe(0);
      } finally { await f.service.onModuleDestroy(); }
    });

    it('coalesces a burst to one trailing read and closes a slow socket without committing output', async () => {
      process.env.WS_TICKET_SECRET = 'test-only-dashboard-stats-secret';
      const f = await fixture();
      try {
        const sub = f.makeSub();
        sub.pending.add('areas');
        f.state.scheduleDrain(sub);
        await tick();
        for (let index = 0; index < 1000; index++) {
          sub.cursorId = `${124 + index}-0`;
          sub.pending.add('areas');
          f.state.scheduleDrain(sub);
        }
        expect(sub.pending.size).toBe(1);
        f.replies[0].next(snapshot());
        await tick();
        expect(f.send).toHaveBeenCalledTimes(2);
        Object.defineProperty(sub.socket, 'bufferedAmount', { value: 512 * 1024 + 1 });
        f.replies[1].next(snapshot());
        await sub.chain;
        expect(f.frames(sub).filter((frame) => frame.kind === 'section.replace')).toHaveLength(1);
        expect(sub.socket.close).toHaveBeenCalledWith(1013);
        expect(f.state.inflight.size).toBe(0);
      } finally { await f.service.onModuleDestroy(); }
    });
  });
});
