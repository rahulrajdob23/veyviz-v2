import React from 'react';
import { NativeModules, Pressable, Text } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';

import { NativeLiveGridPlaybackPool } from '../../../src/native/media/nativeLiveGridPlaybackPool';
import { useLiveVideoSession } from '../../../src/redesign-v2/live/useLiveVideoSession';
import type { LiveCamera } from '../../../src/redesign-v2/live/liveProjection';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

// Keep the hook and pool real; only native negotiation is delayed by the test.
const mockRuntimeFactory = jest.fn();
jest.mock('../../../src/services/mobileWhepSessionRuntime', () => ({
  createNativeWhepSessionRuntimeFromEnv: (options: unknown) => mockRuntimeFactory(options),
}));
jest.mock('../../../src/services/mobileReactNativeWebRtcAdapter', () => ({
  createReactNativeWebRtcVideoAdapter: (options: unknown) => options,
}));
jest.mock('../../../src/services/mobileServerEndpoints', () => ({
  resolveMobileApiBaseUrl: () => 'https://staging.veyviz.com',
}));

const camera: LiveCamera = {
  id: 'camera-1',
  cameraId: 'camera-1',
  resourceId: 'resource-1',
  agentId: 'agent-1',
  streamable: true,
  name: 'Loading dock',
  location: 'Warehouse',
  site: 'Warehouse',
  floor: null,
  zone: null,
  health: 'online',
};

const connected = { ok: true as const, data: {}, meta: {} };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function runtime() {
  const startup = deferred<typeof connected>();
  return {
    startup,
    startGridSession: jest.fn(() => startup.promise),
    dispose: jest.fn().mockResolvedValue(undefined),
    releaseUnusedCompatibilityLease: jest.fn().mockResolvedValue(undefined),
  };
}

function makePool() {
  const requestStreamToken = jest.fn().mockResolvedValue({
    ok: true,
    data: {
      cameraId: camera.cameraId,
      transport: 'whep',
      variant: 'sd',
      whepEndpoint: '/api/mobile/v1/live/whep/test',
      streamToken: 'test-stream-token',
    },
    meta: {},
  });
  return {
    pool: new NativeLiveGridPlaybackPool({
      api: { requestStreamToken } as never,
      session: () => ({ tenantId: 'tenant-1', accessToken: 'test-access-token' } as never),
    }),
    requestStreamToken,
  };
}

function Probe({ active = true, attempt = 0 }: { active?: boolean; attempt?: number }) {
  const session = useLiveVideoSession({ camera, active, attempt });
  return <><Text testID="session">{session.status}:{session.streamUrl ?? ''}</Text>
    <Pressable testID="presentation-failed" onPress={() => session.onPresentationState?.(session.streamUrl ?? '', false)} />
    <Pressable testID="presentation-ready" onPress={() => session.onPresentationState?.(session.streamUrl ?? '', true)} /></>;
}

function Tile({ pool, active = true, attempt = 0 }: {
  pool: NativeLiveGridPlaybackPool;
  active?: boolean;
  attempt?: number;
}) {
  return (
    <ServicesProvider value={{ livePool: pool } as never}>
      <Probe active={active} attempt={attempt} />
    </ServicesProvider>
  );
}

async function settle() {
  await act(async () => { await Promise.resolve(); });
}

beforeEach(() => {
  mockRuntimeFactory.mockReset();
});

describe('Live session attempt ownership', () => {
  it('revalidates transport denials and clears frames only for confirmed current camera denial', async () => {
    const original = NativeModules.VeyvizPreviewCache;
    const cache = { evict: jest.fn(), authorize: jest.fn(), setOwner: jest.fn(), clearOwner: jest.fn() };
    NativeModules.VeyvizPreviewCache = cache;
    try {
      const media = runtime();
      mockRuntimeFactory.mockReturnValue(media);
      const { pool, requestStreamToken } = makePool();
      const denied = jest.fn();
      const started = pool.start(camera, () => undefined, undefined, undefined, undefined, denied);
      await settle();
      media.startup.resolve(connected);
      await started;
      const options = mockRuntimeFactory.mock.calls[0][0];
      options.onAccessDenied();
      await settle();
      expect(requestStreamToken).toHaveBeenCalledTimes(1);
      expect(pool.size()).toBe(1);
      expect(cache.evict).not.toHaveBeenCalled();
      expect(denied).not.toHaveBeenCalled();

      requestStreamToken.mockResolvedValue({ ok: false, error: { status: 403, retryable: false }, meta: {} });
      options.onAccessDenied();
      await settle();
      expect(cache.evict).toHaveBeenCalledWith(expect.any(String), JSON.stringify(['agent-1', 'resource-1', 'camera-1']));
      expect(denied).toHaveBeenCalledTimes(1);
      expect(media.dispose).toHaveBeenCalledTimes(1);
      expect(pool.size()).toBe(0);
    } finally { NativeModules.VeyvizPreviewCache = original; }
  });

  it('waits for a current camera grant before restoring a frame and ignores retired grants', async () => {
    const original = NativeModules.VeyvizPreviewCache;
    const cache = { evict: jest.fn(), authorize: jest.fn(), setOwner: jest.fn(), clearOwner: jest.fn() };
    NativeModules.VeyvizPreviewCache = cache;
    try {
      const media = runtime();
      mockRuntimeFactory.mockReturnValue(media);
      const { pool, requestStreamToken } = makePool();
      const starting = pool.start(camera, () => undefined);
      await settle();
      const options = mockRuntimeFactory.mock.calls[0][0];
      expect(requestStreamToken).not.toHaveBeenCalled();
      expect(cache.authorize).not.toHaveBeenCalled();
      options.onViewerDemandAuthorized();
      expect(cache.authorize).toHaveBeenCalledTimes(1);
      await pool.stop(camera);
      options.onViewerDemandAuthorized();
      expect(cache.authorize).toHaveBeenCalledTimes(1);
      media.startup.resolve(connected);
      await starting;
      expect(cache.evict).not.toHaveBeenCalled();
    } finally { NativeModules.VeyvizPreviewCache = original; }
  });

  it('keeps retry B playing when superseded startup A completes', async () => {
    const a = runtime();
    const b = runtime();
    mockRuntimeFactory.mockReturnValueOnce(a).mockReturnValueOnce(b);
    const { pool } = makePool();
    const view = render(<Tile pool={pool} />);
    await settle();
    expect(a.startGridSession).toHaveBeenCalledTimes(1);

    view.rerender(<Tile pool={pool} attempt={1} />);
    await settle();
    expect(a.dispose).toHaveBeenCalledTimes(1);
    expect(b.startGridSession).toHaveBeenCalledTimes(1);
    await act(async () => {
      mockRuntimeFactory.mock.calls[1][0].mediaAdapter.onRemoteStreamUrl('stream-b');
      b.startup.resolve(connected);
    });
    expect(view.getByText('live:stream-b')).toBeTruthy();

    await act(async () => { a.startup.resolve(connected); });
    expect(pool.size()).toBe(1);
    expect(b.dispose).not.toHaveBeenCalled();
    expect(view.getByText('live:stream-b')).toBeTruthy();

    view.unmount();
    expect(pool.size()).toBe(0);
    expect(b.dispose).toHaveBeenCalledTimes(1);
  });

  it('does not reserve a late slot after immediate tile cleanup', async () => {
    const { pool, requestStreamToken } = makePool();
    const view = render(<Tile pool={pool} />);
    view.unmount();
    await settle();

    expect(pool.size()).toBe(0);
    expect(requestStreamToken).not.toHaveBeenCalled();
    expect(mockRuntimeFactory).not.toHaveBeenCalled();
  });

  it('waits for an expired lease to close before starting the camera on scroll return', async () => {
    const previous = runtime();
    const fresh = runtime();
    mockRuntimeFactory.mockReturnValueOnce(previous).mockReturnValueOnce(fresh);
    const { pool } = makePool();
    const timeUp = jest.fn();
    const start = pool.start(camera, () => undefined, timeUp);
    await settle();
    previous.startup.resolve(connected);
    await start;

    const disposal = deferred<void>();
    previous.dispose.mockReturnValueOnce(disposal.promise);
    mockRuntimeFactory.mock.calls[0][0].onViewerLeaseExpired();
    expect(timeUp).toHaveBeenCalledTimes(1);
    const reopen = pool.start(camera, () => undefined);
    await settle();
    expect(fresh.startGridSession).not.toHaveBeenCalled();
    disposal.resolve();
    await settle();
    expect(fresh.startGridSession).toHaveBeenCalledTimes(1);
    fresh.startup.resolve(connected);
    expect((await reopen).ok).toBe(true);
    await pool.stopAll();
  });

  it('does not recreate a disposed attempt after waiting for an older peer to close', async () => {
    const previous = runtime();
    const b = runtime();
    mockRuntimeFactory.mockReturnValueOnce(previous).mockReturnValueOnce(b);
    const { pool, requestStreamToken } = makePool();
    const previousStart = pool.start(camera, () => undefined);
    await settle();
    previous.startup.resolve(connected);
    await previousStart;
    const disposal = deferred<void>();
    previous.dispose.mockReturnValueOnce(disposal.promise);

    const view = render(<Tile pool={pool} />);
    view.rerender(<Tile pool={pool} attempt={1} />);
    await settle();
    expect(mockRuntimeFactory).toHaveBeenCalledTimes(1);
    await act(async () => { disposal.resolve(); });
    await settle();
    await act(async () => {
      mockRuntimeFactory.mock.calls[1][0].mediaAdapter.onRemoteStreamUrl('stream-b');
      b.startup.resolve(connected);
    });

    expect(requestStreamToken).not.toHaveBeenCalled();
    expect(mockRuntimeFactory).toHaveBeenCalledTimes(2);
    expect(pool.size()).toBe(1);
    expect(b.dispose).not.toHaveBeenCalled();
    expect(view.getByText('live:stream-b')).toBeTruthy();

    const cancelled = new AbortController();
    cancelled.abort();
    const lateStart = await pool.start(camera, () => undefined, undefined, undefined, cancelled.signal);
    expect(lateStart.ok).toBe(false);
    expect(pool.size()).toBe(1);
    expect(b.dispose).not.toHaveBeenCalled();
    view.unmount();
    expect(pool.size()).toBe(0);
    expect(b.dispose).toHaveBeenCalledTimes(1);
  });
});

describe('Bounded transient startup recovery', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });

  it('reconnects a dropped established picture once without looping after another drop', async () => {
    const frames: Array<(url?: string) => void> = [];
    const pool = {
      start: jest.fn().mockImplementation((_camera, onFrame) => {
        frames.push(onFrame);
        onFrame(`picture-${frames.length}`);
        return Promise.resolve(connected);
      }),
      stop: jest.fn().mockResolvedValue(undefined),
    };
    const view = render(<Tile pool={pool as never} />);
    await settle();
    await act(async () => { frames[0](undefined); });
    expect(view.getByText('stale:')).toBeTruthy();
    await act(async () => { jest.advanceTimersByTime(1000); });
    await act(async () => { jest.advanceTimersByTime(1000); });
    await settle();
    expect(view.getByText('live:picture-2')).toBeTruthy();
    await act(async () => { frames[1](undefined); jest.advanceTimersByTime(1000); });
    await act(async () => { jest.advanceTimersByTime(60_000); });
    expect(pool.start).toHaveBeenCalledTimes(2);
    expect(view.getByText('unavailable:')).toBeTruthy();
    view.unmount();
  });

  it('keeps a deliberate route handoff and recovers a later actual loss', async () => {
    let frame!: (url?: string) => void;
    const pool = {
      start: jest.fn().mockImplementation((_camera, onFrame) => {
        frame = onFrame;
        onFrame('first');
        return Promise.resolve(connected);
      }), stop: jest.fn().mockResolvedValue(undefined),
    };
    const view = render(<Tile pool={pool as never} />);
    await settle();
    await act(async () => { frame(undefined); frame('direct-upgrade'); jest.advanceTimersByTime(2000); });
    expect(pool.start).toHaveBeenCalledTimes(1);
    expect(view.getByText('live:direct-upgrade')).toBeTruthy();
    await act(async () => { frame(undefined); jest.advanceTimersByTime(1000); });
    await act(async () => { jest.advanceTimersByTime(1000); });
    await settle();
    expect(pool.start).toHaveBeenCalledTimes(2);
    view.unmount();
  });

  it('routes native presentation failure through the same single retry budget', async () => {
    const pool = {
      start: jest.fn().mockImplementation((_camera, onFrame) => {
        onFrame('decoded'); return Promise.resolve(connected);
      }), stop: jest.fn().mockResolvedValue(undefined),
    };
    const view = render(<Tile pool={pool as never} />);
    await settle();
    fireEvent.press(view.getByTestId('presentation-failed'));
    expect(view.getByText('unavailable:')).toBeTruthy();
    await act(async () => { jest.advanceTimersByTime(1000); });
    await settle();
    expect(pool.start).toHaveBeenCalledTimes(2);
    fireEvent.press(view.getByTestId('presentation-failed'));
    await act(async () => { jest.advanceTimersByTime(60_000); });
    expect(pool.start).toHaveBeenCalledTimes(2);
    view.unmount();
  });

  it('retries an explicitly transient failure once and caps retries', async () => {
    const pool = {
      start: jest.fn().mockResolvedValue({
        ok: false, error: { code: 'NETWORK_UNAVAILABLE', retryable: true },
      }),
      stop: jest.fn().mockResolvedValue(undefined),
    };
    const view = render(<Tile pool={pool as never} />);
    await settle();
    expect(view.getByText('unavailable:')).toBeTruthy();
    await act(async () => { jest.advanceTimersByTime(1000); });
    await settle();
    expect(pool.start).toHaveBeenCalledTimes(2);
    await act(async () => { jest.advanceTimersByTime(60_000); });
    expect(pool.start).toHaveBeenCalledTimes(2);
    view.unmount();
  });

  it('restores a picture after a transient failure without leaving Live', async () => {
    const pool = {
      start: jest.fn().mockResolvedValueOnce({
        ok: false, error: { code: 'NETWORK_UNAVAILABLE', retryable: true },
      }).mockImplementationOnce((_camera, onFrame) => {
        onFrame('recovered');
        return Promise.resolve(connected);
      }),
      stop: jest.fn().mockResolvedValue(undefined),
    };
    const view = render(<Tile pool={pool as never} />);
    await settle();
    await act(async () => { jest.advanceTimersByTime(1000); });
    await settle();
    expect(pool.start).toHaveBeenCalledTimes(2);
    expect(view.getByText('live:recovered')).toBeTruthy();
    view.unmount();
  });

  it('does not automatically renew an expired viewing allowance', async () => {
    const pool = {
      start: jest.fn().mockImplementation((_camera, _onFrame, onExpired) => {
        onExpired();
        return Promise.resolve(connected);
      }),
      stop: jest.fn().mockResolvedValue(undefined),
    };
    const view = render(<Tile pool={pool as never} />);
    await settle();
    await act(async () => { jest.advanceTimersByTime(60_000); });
    expect(pool.start).toHaveBeenCalledTimes(1);
    expect(view.getByText('relay-time-up:')).toBeTruthy();
    view.unmount();
  });

  it.each([
    { code: 'HTTP_401', status: 401, retryable: true },
    { code: 'HTTP_403', status: 403, retryable: true },
    { code: 'MOBILE_FORBIDDEN', retryable: true },
    { code: 'MOBILE_VALIDATION_FAILED', retryable: false },
  ])('does not retry terminal failure $code, including after the picture deadline', async (error) => {
    const pool = {
      start: jest.fn().mockResolvedValue({ ok: false, error }),
      stop: jest.fn().mockResolvedValue(undefined),
    };
    const view = render(<Tile pool={pool as never} />);
    await settle();
    await act(async () => { jest.advanceTimersByTime(60_000); });
    expect(pool.start).toHaveBeenCalledTimes(1);
    expect(view.getByText('unavailable:')).toBeTruthy();
    view.unmount();
  });

  it('stops timed-out startup and ignores its late frame before one replacement', async () => {
    const pool = {
      start: jest.fn().mockImplementationOnce(() => new Promise(() => {}))
        .mockImplementationOnce((_camera, onFrame) => {
          onFrame('recovered');
          return Promise.resolve(connected);
        }),
      stop: jest.fn().mockResolvedValue(undefined),
    };
    const view = render(<Tile pool={pool as never} />);
    await settle();
    await act(async () => { jest.advanceTimersByTime(15_000); });
    expect(pool.stop).toHaveBeenCalledTimes(1);
    await act(async () => { pool.start.mock.calls[0][1]('late-old-frame'); });
    expect(view.getByText('unavailable:')).toBeTruthy();
    await act(async () => { jest.advanceTimersByTime(1000); });
    await settle();
    expect(pool.start).toHaveBeenCalledTimes(2);
    expect(view.getByText('live:recovered')).toBeTruthy();
    view.unmount();
  });

  it.each(['inactive', 'unmount', 'actor-change'])('cancels pending recovery on %s', async (change) => {
    const pool = {
      start: jest.fn().mockResolvedValue({
        ok: false, error: { code: 'NETWORK_UNAVAILABLE', retryable: true },
      }),
      stop: jest.fn().mockResolvedValue(undefined),
    };
    const view = render(<Tile pool={pool as never} />);
    await settle();
    if (change === 'unmount') view.unmount();
    else if (change === 'inactive') view.rerender(<Tile pool={pool as never} active={false} />);
    else view.rerender(<Tile pool={{ start: jest.fn().mockResolvedValue(connected), stop: jest.fn() } as never} />);
    await act(async () => { jest.advanceTimersByTime(60_000); });
    expect(pool.start).toHaveBeenCalledTimes(1);
    if (change !== 'unmount') view.unmount();
  });
});
