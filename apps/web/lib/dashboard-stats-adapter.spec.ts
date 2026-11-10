/* eslint-disable @typescript-eslint/no-require-imports */
export {};
import { clearOperatorReadingSnapshots } from './operator-reading-cache';
let mockState: unknown;
let mockRefs: { current: unknown }[] = [];
let mockRefIndex = 0;
let mockScope: string | null = 'tenant:actor:session-a';
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => mockScope }));
let mockEffect: (() => void | (() => void)) | undefined;
let mockCleanup: (() => void) | undefined;

jest.mock('react', () => ({
  useCallback: (callback: unknown) => callback,
  useState: (initial: unknown) => {
    if (mockState === undefined) mockState = initial;
    return [
      mockState,
      (next: unknown) => {
        mockState =
          typeof next === 'function' ? (next as (current: unknown) => unknown)(mockState) : next;
      },
    ];
  },
  useRef: (initial: unknown) => {
    const index = mockRefIndex++ % 3;
    return mockRefs[index] ??= { current: initial };
  },
  useEffect: (effect: () => void | (() => void)) => {
    mockEffect = effect;
  },
}));

const {
  parseDashboardStatsFrame,
  parseDashboardStatsPayload,
} = require('./dashboard-stats-adapter');
const { useDashboardStatsStream } = require('../hooks/use-dashboard-stats-stream');

type Frame = Record<string, unknown> & {
  kind: string;
  subscriptionId: string;
  generation: number;
  streamEpoch: string;
  deliverySeq: number;
};

class SocketMock {
  static instances: SocketMock[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  sent: string[] = [];
  closed = false;

  constructor() {
    SocketMock.instances.push(this);
  }
  send(value: string) {
    this.sent.push(value);
  }
  close() {
    this.closed = true;
  }
  open() {
    this.onopen?.();
  }
  emit(frame: Frame) {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
}

const area = {
  responseVersion: 'operator.fact.v1',
  contractVersion: 2,
  tenantId: 'demo',
  metric: 'area_people_count',
  unit: 'people',
  calculation: 'direct_reading',
  scope: { kind: 'named_area', id: 'mock-count-area', label: 'Mock Count Area' },
  status: 'available',
  value: 0,
  observedAt: '2026-09-25T00:00:00.000Z',
  businessDate: '2026-09-25',
  timezone: 'Asia/Kolkata',
  timePolicyVersion: 1,
  quality: { state: 'good' },
  source: {
    perimeterOrBoundaryIds: ['mock-count-area'],
    methodVersion: 'mock-v1',
    exactness: 'direct_observation',
  },
};

const point = {
  changeId: 'change-1',
  perimeterId: 'mock-count-area',
  cameraId: 'camera-demo-lobby',
  siteId: 'demo-lobby',
  observedAt: '2026-09-25T00:00:00.000Z',
  count: 0,
  observationConflict: false,
};
const currentEstimate = {
  ...area,
  metric: 'mall_occupancy_estimate',
  calculation: 'entry_exit_balance',
  scope: { kind: 'site', id: 'demo-lobby', label: 'Demo Lobby' },
  businessDate: '2026-09-25',
  timezone: 'Asia/Kolkata',
  timePolicyVersion: 1,
  source: {
    perimeterOrBoundaryIds: ['front-door'],
    methodVersion: 'exact-v2',
    exactness: 'exact_post_cutover',
  },
};
const estimatePayload = {
  readAt: '2026-09-25T00:01:00.000Z',
  current: { ...currentEstimate, value: 2 },
  points: [{ observedAt: '2026-09-25T00:00:30.000Z', value: 2 }],
  truncated: false,
};

function streamFrame(
  socket: SocketMock,
  kind: string,
  deliverySeq: number,
  extra: Record<string, unknown> = {},
): Frame {
  const subscription = JSON.parse(socket.sent[0]) as { subscriptionId: string; generation: number };
  return {
    protocolVersion: 1,
    emittedAt: '2026-09-25T00:00:01.000Z',
    subscriptionId: subscription.subscriptionId,
    generation: subscription.generation,
    streamEpoch: 'epoch-a',
    deliverySeq,
    kind,
    ...extra,
  };
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

async function mount(siteId: string, section: 'areas' | 'areas-current' | 'site-estimate-history' = 'areas', expectedTenantId = 'demo') {
  mockState = undefined;
  mockRefs = [];
  mockRefIndex = 0;
  mockEffect = undefined;
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const state = useDashboardStatsStream(
    siteId,
    { mode: 'rolling', durationMs: 60 * 60 * 1000 },
    section,
    '', expectedTenantId,
  );
  const cleanup = (mockEffect as unknown as () => void | (() => void))();
  mockCleanup = typeof cleanup === 'function' ? cleanup : undefined;
  await flush();
  const socket = SocketMock.instances.at(-1)!;
  socket.open();
  return { state, socket, cleanup };
}

describe('dashboard stats adapter and stream', () => {
  const originalFetch = global.fetch;
  const originalWebSocket = global.WebSocket;

  beforeEach(() => {
    clearOperatorReadingSnapshots();
    jest.useFakeTimers();
    SocketMock.instances = [];
    mockScope = 'tenant:actor:session-a';
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ticket: 'test-ticket' }),
    }) as unknown as typeof fetch;
    global.WebSocket = SocketMock as unknown as typeof WebSocket;
  });

  afterEach(() => {
    mockCleanup?.();
    mockCleanup = undefined;
    jest.clearAllTimers();
    jest.useRealTimers();
    global.fetch = originalFetch;
    global.WebSocket = originalWebSocket;
  });

  it('rejects malformed envelopes and payloads while preserving valid direct-area and history data', () => {
    const valid = streamFrame(
      { sent: [JSON.stringify({ subscriptionId: 's', generation: 1 })] } as SocketMock,
      'status',
      0,
    );
    expect(parseDashboardStatsFrame(valid)).toEqual(valid);
    expect(parseDashboardStatsFrame({ ...valid, generation: 0 })).toBeNull();
    expect(
      parseDashboardStatsFrame({ ...valid, deliverySeq: Number.MAX_SAFE_INTEGER + 1 }),
    ).toBeNull();
    expect(parseDashboardStatsFrame({ ...valid, emittedAt: 'yesterday' })).toBeNull();
    expect(parseDashboardStatsFrame([])).toBeNull();
    expect(parseDashboardStatsPayload('areas', { areas: [area] }, 'demo-lobby')).toEqual({
      areas: [area],
    });
    expect(
      parseDashboardStatsPayload('areas', { areas: [{ ...area, value: -1 }] }, 'demo-lobby'),
    ).toBeNull();
    expect(
      parseDashboardStatsPayload('areas', { areas: [area], extra: true }, 'demo-lobby'),
    ).toEqual({ areas: [area] });
    expect(parseDashboardStatsPayload('area-history', { points: [point] }, 'demo-lobby')).toEqual({
      points: [point],
    });
    expect(
      parseDashboardStatsPayload(
        'area-history',
        { points: [{ ...point, siteId: 'site-b' }] },
        'demo-lobby',
      ),
    ).toBeNull();
    expect(
      parseDashboardStatsPayload(
        'area-history',
        { points: [{ ...point, count: -1 }] },
        'demo-lobby',
      ),
    ).toBeNull();
    expect(
      parseDashboardStatsPayload('site-estimate-history', estimatePayload, 'demo-lobby'),
    ).toMatchObject({
      siteEstimateHistory: { current: { value: 2 }, points: [{ value: 2 }] },
    });
    expect(
      parseDashboardStatsPayload(
        'site-estimate-history',
        {
          ...estimatePayload,
          current: { ...currentEstimate, scope: { kind: 'site', id: 'other', label: 'Other' } },
        },
        'demo-lobby',
      ),
    ).toBeNull();
    expect(
      parseDashboardStatsPayload(
        'site-estimate-history',
        { ...estimatePayload, points: [{ ...estimatePayload.points[0], value: -1 }] },
        'demo-lobby',
      ),
    ).toBeNull();
  });

  it('signals only validated current-area replacements for the selected subscription', async () => {
    const { socket } = await mount('demo-lobby', 'areas-current');
    expect(JSON.parse(socket.sent[0]).sections).toEqual(['areas']);
    socket.emit(streamFrame(socket, 'snapshot.begin', 0, { snapshotId: 'current', parts: 1 }));
    socket.emit(streamFrame(socket, 'snapshot.part', 1, { snapshotId: 'current', parts: 1, index: 0,
      siteId: 'demo-lobby', section: 'areas', sectionVersion: 1, payload: { areas: [area] } }));
    socket.emit(streamFrame(socket, 'snapshot.end', 2, { snapshotId: 'current', parts: 1 }));
    socket.emit(streamFrame(socket, 'caught_up', 3));
    socket.emit(streamFrame(socket, 'status', 4, { siteId: 'demo-lobby', section: 'areas', freshness: 'available' }));
    expect(mockState).toMatchObject({ changeGeneration: 0 });
    const replacement = streamFrame(socket, 'section.replace', 5, { siteId: 'demo-lobby', section: 'areas', payload: { areas: [{ ...area, value: 1 }] } });
    socket.emit(replacement);
    socket.emit(replacement);
    expect(mockState).toMatchObject({ changeGeneration: 1, data: { areas: [{ value: 1 }] } });
    socket.emit(streamFrame(socket, 'section.replace', 6, { siteId: 'other-site', section: 'areas', payload: { areas: [area] } }));
    expect(mockState).toMatchObject({ changeGeneration: 1, status: 'reconnecting' });
    expect(socket.closed).toBe(true);
  });

  it.each(['wrong tenant', 'wrong section'])('does not signal an invalid current-area replacement: %s', async (invalid) => {
    const { socket } = await mount('demo-lobby', 'areas-current', 'demo');
    socket.emit(streamFrame(socket, 'snapshot.begin', 0, { snapshotId: 'current', parts: 1 }));
    socket.emit(streamFrame(socket, 'snapshot.part', 1, { snapshotId: 'current', parts: 1, index: 0,
      siteId: 'demo-lobby', section: 'areas', sectionVersion: 1, payload: { areas: [area] } }));
    socket.emit(streamFrame(socket, 'snapshot.end', 2, { snapshotId: 'current', parts: 1 }));
    socket.emit(streamFrame(socket, 'caught_up', 3));
    socket.emit(streamFrame(socket, 'section.replace', 4, { siteId: 'demo-lobby',
      section: invalid === 'wrong section' ? 'area-history' : 'areas',
      payload: invalid === 'wrong section' ? { points: [point] } : { areas: [{ ...area, tenantId: 'other' }] },
    }));
    expect(mockState).toMatchObject({ changeGeneration: 0, status: 'reconnecting' });
    expect(socket.closed).toBe(true);
  });

  it('receives the qualified site estimate snapshot and a newer live replacement without polling', async () => {
    const { socket } = await mount('demo-lobby', 'site-estimate-history');
    expect(JSON.parse(socket.sent[0]).sections).toEqual(['site-estimate-history']);
    socket.emit(streamFrame(socket, 'snapshot.begin', 0, { snapshotId: 'site-snap', parts: 1 }));
    socket.emit(
      streamFrame(socket, 'snapshot.part', 1, {
        snapshotId: 'site-snap',
        parts: 1,
        index: 0,
        siteId: 'demo-lobby',
        section: 'site-estimate-history',
        sectionVersion: 1,
        payload: estimatePayload,
      }),
    );
    socket.emit(streamFrame(socket, 'snapshot.end', 2, { snapshotId: 'site-snap', parts: 1 }));
    socket.emit(streamFrame(socket, 'caught_up', 3));
    expect(mockState).toMatchObject({
      status: 'live',
      data: { siteEstimateHistory: { current: { value: 2 } } },
    });
    socket.emit(
      streamFrame(socket, 'section.replace', 4, {
        siteId: 'demo-lobby',
        section: 'site-estimate-history',
        payload: {
          ...estimatePayload,
          readAt: '2026-09-25T00:02:00.000Z',
          current: { ...currentEstimate, value: 3 },
          points: [...estimatePayload.points, { observedAt: '2026-09-25T00:01:30.000Z', value: 3 }],
        },
      }),
    );
    expect(mockState).toMatchObject({
      data: {
        siteEstimateHistory: { current: { value: 3 }, points: [{ value: 2 }, { value: 3 }] },
      },
    });
    socket.emit(
      streamFrame(socket, 'section.replace', 5, {
        siteId: 'demo-lobby',
        section: 'site-estimate-history',
        payload: estimatePayload,
      }),
    );
    expect(mockState).toMatchObject({ data: { siteEstimateHistory: { current: { value: 3 } } } });
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('retains recorded graph points during resync unless authorization changed=%s', async (authorizationChanged) => {
    const { socket } = await mount('demo-lobby', 'site-estimate-history');
    socket.emit(streamFrame(socket, 'snapshot.begin', 0, { snapshotId: 'site-snap', parts: 1 }));
    socket.emit(streamFrame(socket, 'snapshot.part', 1, {
      snapshotId: 'site-snap', parts: 1, index: 0, siteId: 'demo-lobby',
      section: 'site-estimate-history', sectionVersion: 1, payload: estimatePayload,
    }));
    socket.emit(streamFrame(socket, 'snapshot.end', 2, { snapshotId: 'site-snap', parts: 1 }));
    socket.emit(streamFrame(socket, 'caught_up', 3));
    const recorded = (mockState as { data: unknown }).data;
    socket.emit(streamFrame(socket, 'resync_required', 4, {
      reason: authorizationChanged ? 'authorization_changed' : 'stream_gap',
    }));
    expect(mockState).toMatchObject({ status: 'reconnecting',
      data: authorizationChanged ? null : recorded,
      hideFallback: authorizationChanged });
    expect(socket.closed).toBe(true);
    if (!authorizationChanged) {
      jest.advanceTimersByTime(3000);
      await flush();
      const replacement = SocketMock.instances.at(-1)!;
      replacement.open();
      replacement.emit(streamFrame(replacement, 'error', 0, { code: 'denied' }));
      expect(mockState).toMatchObject({ status: 'denied', data: null, hideFallback: true });
    }
  });

  it('expires a silent live estimate and restores it when a fresh WebSocket update arrives', async () => {
    jest.setSystemTime(new Date('2026-09-25T00:01:00.000Z'));
    const { socket } = await mount('demo-lobby', 'site-estimate-history');
    socket.emit(streamFrame(socket, 'snapshot.begin', 0, { snapshotId: 'site-snap', parts: 1 }));
    socket.emit(
      streamFrame(socket, 'snapshot.part', 1, {
        snapshotId: 'site-snap',
        parts: 1,
        index: 0,
        siteId: 'demo-lobby',
        section: 'site-estimate-history',
        sectionVersion: 1,
        payload: estimatePayload,
      }),
    );
    socket.emit(streamFrame(socket, 'snapshot.end', 2, { snapshotId: 'site-snap', parts: 1 }));
    socket.emit(streamFrame(socket, 'caught_up', 3));
    expect(mockState).toMatchObject({ status: 'live', estimateExpired: false });
    jest.advanceTimersByTime(4 * 60 * 1000);
    expect(mockState).toMatchObject({ status: 'live', estimateExpired: true });
    expect(socket.closed).toBe(false);
    socket.emit(
      streamFrame(socket, 'section.replace', 4, {
        siteId: 'demo-lobby',
        section: 'site-estimate-history',
        payload: {
          ...estimatePayload,
          readAt: '2026-09-25T00:05:02.000Z',
          current: { ...currentEstimate, observedAt: '2026-09-25T00:05:01.000Z', value: 3 },
          points: [{ observedAt: '2026-09-25T00:05:01.000Z', value: 3 }],
        },
      }),
    );
    expect(mockState).toMatchObject({ status: 'live', estimateExpired: false });
  });

  it('applies multipart snapshots, ignores an exact duplicate, and marks incomplete history', async () => {
    const { socket, cleanup } = await mount('demo-lobby');
    const begin = streamFrame(socket, 'snapshot.begin', 0, { snapshotId: 'snap-1', parts: 2 });
    const areaPart = streamFrame(socket, 'snapshot.part', 1, {
      snapshotId: 'snap-1',
      parts: 2,
      index: 0,
      siteId: 'demo-lobby',
      section: 'areas',
      sectionVersion: 1,
      payload: { areas: [area] },
    });
    socket.emit(begin);
    socket.emit(areaPart);
    socket.emit(areaPart);
    socket.emit(
      streamFrame(socket, 'snapshot.part', 2, {
        snapshotId: 'snap-1',
        parts: 2,
        index: 1,
        siteId: 'demo-lobby',
        section: 'area-history',
        sectionVersion: 1,
        payload: { points: [point] },
      }),
    );
    socket.emit(streamFrame(socket, 'snapshot.end', 3, { snapshotId: 'snap-1', parts: 2 }));
    expect(mockState).toMatchObject({
      status: 'syncing',
      data: { areas: [{ value: 0 }], points: [{ siteId: 'demo-lobby' }] },
    });
    socket.emit(streamFrame(socket, 'caught_up', 4));
    socket.emit(
      streamFrame(socket, 'status', 5, {
        siteId: 'demo-lobby',
        section: 'area-history',
        freshness: 'incomplete',
      }),
    );
    expect(mockState).toMatchObject({ status: 'live', historyIncomplete: true });
    if (typeof cleanup === 'function') cleanup();
  });

  it.each([
    [
      'delivery sequence gap',
      (socket: SocketMock) =>
        socket.emit(
          streamFrame(socket, 'snapshot.part', 2, {
            snapshotId: 'snap-1',
            parts: 1,
            index: 0,
            siteId: 'demo-lobby',
            section: 'areas',
            sectionVersion: 1,
            payload: { areas: [area] },
          }),
        ),
    ],
    [
      'stream epoch change',
      (socket: SocketMock) =>
        socket.emit(
          streamFrame(socket, 'snapshot.part', 1, {
            streamEpoch: 'epoch-b',
            snapshotId: 'snap-1',
            parts: 1,
            index: 0,
            siteId: 'demo-lobby',
            section: 'areas',
            sectionVersion: 1,
            payload: { areas: [area] },
          }),
        ),
    ],
  ])('resyncs on %s', async (_label, sendBadFrame) => {
    const { socket, cleanup } = await mount('demo-lobby');
    socket.emit(streamFrame(socket, 'snapshot.begin', 0, { snapshotId: 'snap-1', parts: 1 }));
    sendBadFrame(socket);
    expect(mockState).toMatchObject({ status: 'reconnecting', data: null });
    expect(socket.closed).toBe(true);
    if (typeof cleanup === 'function') cleanup();
  });

  it('resyncs when a multipart index is repeated with different data', async () => {
    const { socket, cleanup } = await mount('demo-lobby');
    socket.emit(streamFrame(socket, 'snapshot.begin', 0, { snapshotId: 'snap-1', parts: 1 }));
    const part = (value: number, seq: number) =>
      streamFrame(socket, 'snapshot.part', seq, {
        snapshotId: 'snap-1',
        parts: 1,
        index: 0,
        siteId: 'demo-lobby',
        section: 'areas',
        sectionVersion: 1,
        payload: { areas: [{ ...area, value }] },
      });
    socket.emit(part(0, 1));
    socket.emit(part(2, 2));
    expect(mockState).toMatchObject({ status: 'reconnecting', data: null });
    if (typeof cleanup === 'function') cleanup();
  });

  it('does not apply a delayed site A frame after switching to site B', async () => {
    const a = await mount('site-a');
    const stateB = useDashboardStatsStream('site-b', undefined, 'areas', '', 'demo');
    const effectB = mockEffect as unknown as () => void | (() => void);
    if (typeof a.cleanup === 'function') a.cleanup();
    const cleanupB = effectB();
    await flush();
    a.socket.emit(streamFrame(a.socket, 'error', 0, { code: 'denied' }));
    expect(stateB).toMatchObject({ siteId: 'site-b', data: null });
    expect(mockState).toMatchObject({ siteId: 'site-b', data: null });
    if (typeof cleanupB === 'function') cleanupB();
  });

  it.each(['tenant-b:actor:session-a', 'tenant:other-actor:session-a', 'tenant:actor:session-b', null])(
    'hides old data synchronously and rejects pre-cleanup frames after identity changes to %s', async (nextScope) => {
      const a = await mount('demo-lobby');
      mockState = { scope: mockScope, siteId: 'demo-lobby', status: 'live', data: { areas: [area], points: [] } };
      mockScope = nextScope;
      const next = useDashboardStatsStream('demo-lobby', undefined, 'areas', '', 'demo');
      expect(next).toMatchObject({ data: null, scope: nextScope });
      const beforeFrame = mockState;
      a.socket.emit(streamFrame(a.socket, 'error', 0, { code: 'denied' }));
      expect(mockState).toBe(beforeFrame);
      if (typeof a.cleanup === 'function') a.cleanup();
      const cleanup = (mockEffect as unknown as () => void | (() => void))();
      await flush();
      expect(mockState).toMatchObject({ data: null, scope: nextScope });
      if (nextScope === null) expect(SocketMock.instances).toHaveLength(1);
      if (typeof cleanup === 'function') cleanup();
    },
  );

  it('rejects a delayed ticket before opening a socket after an identity switch', async () => {
    let resolveTicket!: (value: unknown) => void;
    global.fetch = jest.fn(() => new Promise((resolve) => { resolveTicket = resolve; })) as unknown as typeof fetch;
    mockState = undefined;
    mockRefs = [];
    mockRefIndex = 0;
    useDashboardStatsStream('demo-lobby', undefined, 'areas', '', 'demo');
    const cleanup = (mockEffect as unknown as () => void | (() => void))();
    mockScope = 'tenant:actor:session-b';
    useDashboardStatsStream('demo-lobby', undefined, 'areas', '', 'demo');
    resolveTicket({ ok: true, status: 200, json: async () => ({ ticket: 'old-ticket' }) });
    await flush();
    expect(SocketMock.instances).toHaveLength(0);
    if (typeof cleanup === 'function') cleanup();
  });
  it('does not request a ticket or expose retained data when the current tenant is absent', async () => {
    mockState = undefined; mockRefs = []; mockRefIndex = 0;
    const current = useDashboardStatsStream('demo-lobby');
    const cleanup = (mockEffect as unknown as () => void | (() => void))();
    await flush();
    expect(current.data).toBeNull(); expect(global.fetch).not.toHaveBeenCalled(); expect(SocketMock.instances).toHaveLength(0);
    if (typeof cleanup === 'function') cleanup();
  });
  it('rejects a late ticket when the current tenant changes for the same site', async () => {
    let resolveTicket!: (value: unknown) => void;
    global.fetch = jest.fn(() => new Promise(resolve => { resolveTicket = resolve; })) as unknown as typeof fetch;
    mockState = undefined; mockRefs = []; mockRefIndex = 0;
    useDashboardStatsStream('demo-lobby', undefined, 'areas', '', 'demo');
    const cleanup = (mockEffect as unknown as () => void | (() => void))();
    useDashboardStatsStream('demo-lobby', undefined, 'areas', '', 'other');
    resolveTicket({ ok: true, status: 200, json: async () => ({ ticket: 'stale-ticket' }) });
    await flush(); expect(SocketMock.instances).toHaveLength(0);
    if (typeof cleanup === 'function') cleanup();
  });

  it('sends the captured scope and stops if the cookie session no longer matches it', async () => {
    global.fetch = jest.fn(async (_input: unknown, init?: RequestInit) => {
      expect(new Headers(init?.headers).get('x-veyviz-auth-scope')).toBe(mockScope);
      return { ok: false, status: 401 };
    }) as unknown as typeof fetch;
    mockState = undefined;
    mockRefs = [];
    mockRefIndex = 0;
    useDashboardStatsStream('demo-lobby', undefined, 'areas', '', 'demo');
    const cleanup = (mockEffect as unknown as () => void | (() => void))();
    await flush();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(SocketMock.instances).toHaveLength(0);
    expect(mockState).toMatchObject({ status: 'unavailable', data: null, scope: mockScope });
    if (typeof cleanup === 'function') cleanup();
  });

  it('refreshes the selected history stream without clearing saved readings', async () => {
    const { socket, state } = await mount('demo-lobby', 'site-estimate-history');
    socket.emit(streamFrame(socket, 'snapshot.begin', 0, { snapshotId: 'saved', parts: 1 }));
    socket.emit(streamFrame(socket, 'snapshot.part', 1, {
      snapshotId: 'saved', parts: 1, index: 0, siteId: 'demo-lobby',
      section: 'site-estimate-history', sectionVersion: 1, payload: estimatePayload,
    }));
    socket.emit(streamFrame(socket, 'snapshot.end', 2, { snapshotId: 'saved', parts: 1 }));
    socket.emit(streamFrame(socket, 'caught_up', 3));
    const saved = (mockState as { data: unknown }).data;
    state.refetch();
    expect(socket.closed).toBe(true);
    expect(mockState).toMatchObject({ status: 'reconnecting', data: saved });
    jest.advanceTimersByTime(3000);
    await flush();
    const replacement = SocketMock.instances.at(-1)!;
    expect(replacement).not.toBe(socket);
    replacement.open();
    expect(JSON.parse(replacement.sent[0])).toMatchObject({
      siteId: 'demo-lobby', sections: ['site-estimate-history'],
    });
    expect((mockState as { data: unknown }).data).toBe(saved);
  });

  it('restores the same authorized rolling history on route remount as last recorded, preserving zero and owner time', async () => {
    const first = await mount('demo-lobby', 'site-estimate-history');
    const saved = { ...estimatePayload, current: { ...currentEstimate, value: 0 },
      points: [{ observedAt: currentEstimate.observedAt, value: 0 }] };
    first.socket.emit(streamFrame(first.socket, 'snapshot.begin', 0, { snapshotId: 'saved', parts: 1 }));
    first.socket.emit(streamFrame(first.socket, 'snapshot.part', 1, {
      snapshotId: 'saved', parts: 1, index: 0, siteId: 'demo-lobby',
      section: 'site-estimate-history', sectionVersion: 1, payload: saved,
    }));
    first.socket.emit(streamFrame(first.socket, 'snapshot.end', 2, { snapshotId: 'saved', parts: 1 }));
    first.socket.emit(streamFrame(first.socket, 'caught_up', 3));
    if (typeof first.cleanup === 'function') first.cleanup();
    for (let cycle = 0; cycle < 20; cycle++) {
      const returned = await mount('demo-lobby', 'site-estimate-history');
      expect(mockState).toMatchObject({ status: 'reconnecting', estimateExpired: true,
        data: { siteEstimateHistory: { readAt: saved.readAt, current: { value: 0, observedAt: currentEstimate.observedAt }, points: saved.points } } });
      if (typeof returned.cleanup === 'function') returned.cleanup();
    }
  });

  it('evicts denied history so remount cannot restore an earlier authorized snapshot', async () => {
    const first = await mount('demo-lobby', 'site-estimate-history');
    first.socket.emit(streamFrame(first.socket, 'snapshot.begin', 0, { snapshotId: 'saved', parts: 1 }));
    first.socket.emit(streamFrame(first.socket, 'snapshot.part', 1, {
      snapshotId: 'saved', parts: 1, index: 0, siteId: 'demo-lobby', section: 'site-estimate-history', sectionVersion: 1, payload: estimatePayload,
    }));
    first.socket.emit(streamFrame(first.socket, 'snapshot.end', 2, { snapshotId: 'saved', parts: 1 }));
    first.socket.emit(streamFrame(first.socket, 'error', 3, { code: 'denied' }));
    if (typeof first.cleanup === 'function') first.cleanup();
    await mount('demo-lobby', 'site-estimate-history');
    expect(mockState).toMatchObject({ data: null, status: 'connecting' });
  });

  it('ignores a superseded ticket and coalesces rapid manual refreshes', async () => {
    let resolveOldTicket!: (response: unknown) => void;
    let oldSignal: AbortSignal | null | undefined;
    global.fetch = jest.fn()
      .mockImplementationOnce((_input: unknown, init?: RequestInit) => {
        oldSignal = init?.signal;
        return new Promise((resolve) => { resolveOldTicket = resolve; });
      })
      .mockResolvedValue({ ok: true, status: 200, json: async () => ({ ticket: 'replacement' }) });
    mockState = undefined;
    mockRefs = [];
    mockRefIndex = 0;
    const state = useDashboardStatsStream('demo-lobby', undefined, 'areas', '', 'demo');
    mockCleanup = (mockEffect as () => () => void)();
    await flush();
    state.refetch();
    await flush();
    expect(oldSignal?.aborted).toBe(true);
    expect(SocketMock.instances).toHaveLength(1);
    resolveOldTicket({ ok: true, status: 200, json: async () => ({ ticket: 'superseded' }) });
    await flush();
    expect(SocketMock.instances).toHaveLength(1);
    state.refetch();
    state.refetch();
    await flush();
    expect(SocketMock.instances).toHaveLength(2);
    expect(SocketMock.instances[0].closed).toBe(true);
    const replacement = SocketMock.instances.at(-1)!;
    replacement.open();
    expect(JSON.parse(replacement.sent[0])).toMatchObject({ siteId: 'demo-lobby' });
  });

  it('does not revive a denied stream or an old identity through refresh', async () => {
    const { socket, state } = await mount('demo-lobby');
    socket.emit(streamFrame(socket, 'error', 0, { code: 'denied' }));
    state.refetch();
    jest.advanceTimersByTime(3000);
    await flush();
    expect(SocketMock.instances).toHaveLength(1);
    expect(mockState).toMatchObject({ status: 'denied', data: null, hideFallback: true });
    mockScope = 'tenant:actor:session-b';
    state.refetch();
    expect(SocketMock.instances).toHaveLength(1);
  });

  it('stops on a denied subscription and marks websocket loss as reconnecting', async () => {
    const denied = await mount('demo-lobby');
    denied.socket.emit(streamFrame(denied.socket, 'error', 0, { code: 'denied' }));
    expect(mockState).toMatchObject({ status: 'denied', hideFallback: true, data: null });
    if (typeof denied.cleanup === 'function') denied.cleanup();

    const reconnecting = await mount('demo-lobby');
    reconnecting.socket.onclose?.();
    expect(mockState).toMatchObject({ status: 'reconnecting' });
    if (typeof reconnecting.cleanup === 'function') reconnecting.cleanup();
  });
});
