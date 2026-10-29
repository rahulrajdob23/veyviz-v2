import { of } from 'rxjs';
import { EventEmitter } from 'node:events';
import { WebSocket } from 'ws';
import { DashboardStatsAuthorizer } from './dashboard-stats-authorizer';

describe('dashboard stats scope', () => {
  const originalEnabled = process.env.DASHBOARD_STATS_STREAM_ENABLED;
  const originalTrial = process.env.DASHBOARD_STATS_TRIAL_SCOPE;
  const originalInternalToken = process.env.INTERNAL_SERVICE_TOKEN;
  beforeEach(() => {
    process.env.DASHBOARD_STATS_STREAM_ENABLED = '1';
    process.env.INTERNAL_SERVICE_TOKEN = 'test-only-internal-token';
  });
  afterEach(() => {
    if (originalEnabled === undefined) delete process.env.DASHBOARD_STATS_STREAM_ENABLED;
    else process.env.DASHBOARD_STATS_STREAM_ENABLED = originalEnabled;
    if (originalTrial === undefined) delete process.env.DASHBOARD_STATS_TRIAL_SCOPE;
    else process.env.DASHBOARD_STATS_TRIAL_SCOPE = originalTrial;
    if (originalInternalToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = originalInternalToken;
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
      await state.readSection(sub, 'site-estimate-history');
      observedAt = '2026-09-25T00:01:00.000Z';
      await state.readSection(sub, 'site-estimate-history');
      await jest.advanceTimersByTimeAsync(5 * 60_000 + 1);
      expect(state.scheduleDrain).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(60_000);
      expect([...sub.pending]).toEqual(['site-estimate-history']);
      expect(state.scheduleDrain).toHaveBeenCalledTimes(1);
      sub.pending.clear();
      observedAt = '2026-09-25T00:06:00.000Z';
      await state.readSection(sub, 'site-estimate-history');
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
});
