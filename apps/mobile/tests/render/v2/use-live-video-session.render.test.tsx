import React from 'react';
import { Text } from 'react-native';
import { act, render } from '@testing-library/react-native';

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
    startLiveSession: jest.fn(() => startup.promise),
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
  return <Text testID="session">{session.status}:{session.streamUrl ?? ''}</Text>;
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
  it('keeps retry B playing when superseded startup A completes', async () => {
    const a = runtime();
    const b = runtime();
    mockRuntimeFactory.mockReturnValueOnce(a).mockReturnValueOnce(b);
    const { pool } = makePool();
    const view = render(<Tile pool={pool} />);
    await settle();
    expect(a.startLiveSession).toHaveBeenCalledTimes(1);

    view.rerender(<Tile pool={pool} attempt={1} />);
    await settle();
    expect(a.dispose).toHaveBeenCalledTimes(1);
    expect(b.startLiveSession).toHaveBeenCalledTimes(1);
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
    await act(async () => {
      mockRuntimeFactory.mock.calls[1][0].mediaAdapter.onRemoteStreamUrl('stream-b');
      b.startup.resolve(connected);
    });
    await act(async () => { disposal.resolve(); });

    expect(requestStreamToken).toHaveBeenCalledTimes(2);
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
