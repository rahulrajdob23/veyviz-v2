import { of } from 'rxjs';
import { EventEmitter } from 'node:events';
import { WebSocket } from 'ws';
import { DashboardStatsAuthorizer } from './dashboard-stats-authorizer';

describe('dashboard stats scope', () => {
  const identity = {
    tenantId: 'tenant-a',
    sub: 'viewer-a',
    principalIds: [],
    expiresAt: Date.now() + 60_000,
  };

  it('denies another site and a missing section grant, and binds cursors to the approved scope', async () => {
    process.env.WS_TICKET_SECRET = 'test-only-dashboard-stats-secret';
    process.env.INTERNAL_SERVICE_TOKEN = 'test-only-internal-token';
    const permissions = {
      hasAnyScopedPermission: jest.fn().mockResolvedValue(true),
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['camera-a']),
    };
    const authorizer = new DashboardStatsAuthorizer(permissions as never);
    const registry = { items: [{ id: 'camera-a', site: 'site-a' }] };
    (authorizer as unknown as { topology: { send: jest.Mock } }).topology = {
      send: jest.fn(() => of(registry)),
    };

    expect(
      await authorizer.authorize(identity, 'site-b', ['areas']),
    ).toBeNull();
    const scope = await authorizer.authorize(identity, 'site-a', ['areas']);
    expect(scope?.camerasBySection.areas).toEqual(['camera-a']);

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
    internals.redis = {};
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
});
