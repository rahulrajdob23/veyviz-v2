/** @jest-environment jsdom */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CameraCard } from '@/components/atoms/camera-card';
import type { LiveCamera } from '@/lib/live-camera';

// Use the web renderer's React 18 when the shared install also contains mobile's React 19.
jest.mock('react', () =>
  jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })),
);
jest.mock('react/jsx-runtime', () =>
  jest.requireActual(
    require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] }),
  ),
);
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string) => key,
}));
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: null }) }));
jest.mock('@/hooks/use-authenticated-scope', () => ({
  useAuthenticatedScope: () => 'playback-test:viewer:session',
}));
jest.mock('@/store/alertsStream', () => ({
  useAlertsStream: (select: (state: { countsByCamera: Record<string, number> }) => unknown) =>
    select({ countsByCamera: {} }),
}));
jest.mock('@/hooks/use-stream-viewport-demand', () => ({ useStreamViewportDemand: () => true }));
let mockHdFallback: ((info?: Record<string, unknown>) => void) | undefined;
jest.mock('@/components/webrtc/WebRTCPlayer', () => ({
  __esModule: true,
  default: ({ onFallback }: { onFallback: typeof mockHdFallback }) => {
    mockHdFallback = onFallback;
    return React.createElement('div', { 'data-testid': 'hd-player' });
  },
}));
jest.mock('@/components/live/sd-playback-surface', () => ({
  __esModule: true,
  default: () => React.createElement('div', { 'data-testid': 'sd-player' }),
}));

const source = readFileSync(resolve(__dirname, 'WebRTCPlayer.tsx'), 'utf8');

describe('WebRTCPlayer stream failure status guard', () => {
  it('keeps cloud recovery alive after the startup target expires', () => {
    expect(source).toContain('export const STREAM_START_DEADLINE_MS = 15_000');
    expect(source).toContain('export const STREAM_CONNECT_ATTEMPT_MS = 3_000');
    expect(source).toContain('const startupDeadline = Date.now() + STREAM_START_DEADLINE_MS');
    expect(source).toContain(
      'const cloudRecoveryDeadline = Date.now() + CLOUD_RECOVERY_DEADLINE_MS',
    );
    expect(source).toContain('const postDeadline = cloudRecoveryDeadline');
    expect(source).toContain('attemptSignal(startupSignal, cloudRecoveryDeadline)');
    expect(source).toContain('scheduleStartupReconnect()');
    expect(source).toContain('WHEP_RETRY_INTERVAL_MS * 2 ** attempt');
  });

  it('does not report success until a usable decoded video frame exists', () => {
    expect(source).toContain("markFirstUsableFrame('decoded_frame')");
    expect(source).toContain('firstUsableFrame: true');
    expect(source).not.toContain('onConnected?.(true, { state: st })');
  });
  it.each([
    ['publisher_absent', 'Waiting for publisher'],
    ['publisher_disconnected', 'Publisher disconnected'],
    ['stream_source_offline', 'Stream source offline'],
    ['auth_failed', 'Stream authentication unavailable'],
    ['ticket_failed', 'Stream authentication unavailable'],
    ['media_server_unavailable', 'Media server unavailable'],
  ])('maps %s to the precise safe operator message', (classification, message) => {
    expect(source).toContain(`classified === '${classification}'`);
    expect(source).toContain(`return '${message}'`);
  });

  it('classifies WHEP HTTP failures without displaying raw response bodies', () => {
    expect(source).toContain('export function classifyWhepFailure');
    expect(source).toMatch(/status === 401 \|\| status === 403/u);
    expect(source).toMatch(/status === 404/u);
    expect(source).toMatch(/status === 502/u);
    expect(source).toContain('throw new Error(reasonText)');
    expect(source).not.toContain('throw new Error(responseText');
  });

  it('shows terminal status text without requiring debug overlays', () => {
    expect(source).toMatch(/\{isBad \? \(\s*<p/u);
    expect(source).not.toMatch(/\{STREAM_DEBUG_OVERLAYS && isBad \? \(\s*<p/u);
  });

  it('keeps browser playback variants separate from service-client HD_AI', () => {
    expect(source).toContain(
      "type PlaybackStreamPathSuffix = 'sd' | 'sd_h264' | 'hd_source' | 'hd_hevc'",
    );
    expect(source).not.toMatch(/type PlaybackStreamPathSuffix =[^\n]*hd_ai/u);
  });
});

describe('CameraCard HD fallback', () => {
  let container: HTMLDivElement;
  let root: Root;
  const onHdPlaybackFailure = jest.fn();
  const camera: LiveCamera = {
    id: 'agent-camera', agentId: 'agent', cameraId: 'camera', name: 'Entrance',
    site: 'site', status: 'online', fps: 25, alertCount: 0,
    streams: { sd: '/sd', hd: '/hd' },
  };

  beforeEach(async () => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
      .IS_REACT_ACT_ENVIRONMENT = true;
    onHdPlaybackFailure.mockClear();
    mockHdFallback = undefined;
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(CameraCard, { camera, quality: 'hd', onHdPlaybackFailure }));
    });
    expect(mockHdFallback).toBeDefined();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it('keeps the HD player mounted and its lease callback untouched after the startup target expires', async () => {
    const player = container.querySelector('[data-testid="hd-player"]');
    expect(player).not.toBeNull();
    await act(async () => mockHdFallback!({ reason: 'timeout' }));
    expect(container.querySelector('[data-testid="hd-player"]')).toBe(player);
    expect(container.querySelector('[data-testid="sd-player"]')).toBeNull();
    expect(onHdPlaybackFailure).not.toHaveBeenCalled();
  });

  it.each(['publisher_absent', 'publisher_disconnected', 'auth_failed', 'stale_stream', undefined])(
    'still returns to SD and reports HD failure for %s after a soft timeout',
    async (reason) => {
      await act(async () => mockHdFallback!({ reason: 'timeout' }));
      await act(async () => mockHdFallback!(reason ? { reason } : undefined));
      expect(container.querySelector('[data-testid="hd-player"]')).toBeNull();
      expect(container.querySelector('[data-testid="sd-player"]')).not.toBeNull();
      expect(onHdPlaybackFailure).toHaveBeenCalledTimes(1);
    },
  );
});

describe('WebRTCPlayer route lifetime', () => {
  let container: HTMLDivElement;
  let root: Root;
  const originalFetch = global.fetch;
  const originalPeer = global.RTCPeerConnection;
  const originalFrame = Object.getOwnPropertyDescriptor(HTMLVideoElement.prototype, 'requestVideoFrameCallback');
  const originalTimeout = Object.getOwnPropertyDescriptor(AbortSignal, 'timeout');
  const originalUuid = Object.getOwnPropertyDescriptor(crypto, 'randomUUID');
  const peers: Array<{ close: jest.Mock }> = [];
  let cloudTrackDelayMs = 0;
  let latestCloudStream: object | undefined;
  const response = (payload: unknown, text = '') => ({
    ok: true, status: 200, json: async () => payload, text: async () => text,
    headers: { get: () => null },
  }) as unknown as Response;

  beforeEach(() => {
    jest.useFakeTimers();
    peers.length = 0;
    cloudTrackDelayMs = 0;
    latestCloudStream = undefined;
    // The pinned jsdom 20 lacks these browser APIs; keep their timing in Jest's clock.
    Object.defineProperty(AbortSignal, 'timeout', {
      configurable: true,
      value: (ms: number) => {
        const controller = new AbortController();
        setTimeout(() => controller.abort(new DOMException('Timed out', 'TimeoutError')), ms);
        return controller.signal;
      },
    });
    Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: randomUUID });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    jest.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
    Object.defineProperty(HTMLVideoElement.prototype, 'requestVideoFrameCallback', {
      configurable: true,
      value: (callback: () => void) => setTimeout(callback, 0),
    });
    class Peer {
      iceGatheringState = 'complete';
      localDescription = { sdp: 'v=0\r\n' };
      ontrack?: (event: { streams: unknown[] }) => void;
      addTransceiver() {}
      createOffer = async () => this.localDescription;
      setLocalDescription = async () => {};
      setRemoteDescription = async () => {
        if (cloudTrackDelayMs) await new Promise((resolve) => setTimeout(resolve, cloudTrackDelayMs));
        latestCloudStream = {};
        this.ontrack?.({ streams: [latestCloudStream] });
      };
      getStats = async () => new Map([['v', {
        type: 'inbound-rtp', kind: 'video', framesDecoded: performance.now() + 1, framesPerSecond: 25,
      }]]);
      close = jest.fn();
      constructor() { peers.push(this); }
    }
    global.RTCPeerConnection = Peer as unknown as typeof RTCPeerConnection;
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    global.fetch = originalFetch;
    global.RTCPeerConnection = originalPeer;
    if (originalFrame) Object.defineProperty(HTMLVideoElement.prototype, 'requestVideoFrameCallback', originalFrame);
    else Reflect.deleteProperty(HTMLVideoElement.prototype, 'requestVideoFrameCallback');
    if (originalTimeout) Object.defineProperty(AbortSignal, 'timeout', originalTimeout);
    else Reflect.deleteProperty(AbortSignal, 'timeout');
    if (originalUuid) Object.defineProperty(crypto, 'randomUUID', originalUuid);
    else Reflect.deleteProperty(crypto, 'randomUUID');
    jest.clearAllTimers();
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('keeps HD demand alive at 15s and displays the cloud stream when it appears at 20s', async () => {
    const Player = (jest.requireActual('./WebRTCPlayer') as typeof import('./WebRTCPlayer')).default;
    const onFallback = jest.fn();
    const onConnected = jest.fn();
    const onCloudDemand = jest.fn(async () => {});
    global.fetch = jest.fn(async (path) => {
      if (String(path).endsWith('/credentials')) return response({ iceServers: [{ urls: 'stun:turn.example' }] });
      if (new URL(String(path), 'https://example.test').pathname.endsWith('/cameras')) {
        await new Promise((resolve) => setTimeout(resolve, 20000));
        return response({ data: [{ agentId: 'hd-agent', cameraId: 'hd-camera', streams: { hd: '/hd/whep' } }] });
      }
      if (String(path).includes('/stream-token')) return response({ token: 'stream-token' });
      return response({}, 'v=0\r\n');
    });
    await act(async () => root.render(React.createElement(Player, {
      agentId: 'hd-agent', cameraId: 'hd-camera', streamPathSuffix: 'hd_hevc',
      onFallback, onConnected, onCloudDemand,
    })));
    const element = container.querySelector('video');
    await act(async () => jest.advanceTimersByTimeAsync(15000));
    expect(onFallback).toHaveBeenCalledWith({ reason: 'timeout' });
    expect(onCloudDemand.mock.calls).toEqual([[true]]);
    expect(container.querySelector('video')).toBe(element);
    await act(async () => jest.advanceTimersByTimeAsync(5010));
    expect(onConnected).toHaveBeenCalledWith(true, expect.objectContaining({ firstUsableFrame: true }));
    expect(container.querySelector('video')).toBe(element);
    expect(peers[0].close).not.toHaveBeenCalled();
    expect(onCloudDemand.mock.calls).toEqual([[true]]);
  });

  it.each(['compositor', 'native fallback'] as const)(
    'keeps decoded stats from reporting streaming before the %s confirms the current video', async (mode) => {
      const Player = (jest.requireActual('./WebRTCPlayer') as typeof import('./WebRTCPlayer')).default;
      const onConnected = jest.fn();
      const onStats = jest.fn();
      let frameCallback: (() => void) | undefined;
      Object.defineProperty(HTMLVideoElement.prototype, 'requestVideoFrameCallback', {
        configurable: true,
        value: mode === 'compositor' ? (callback: () => void) => { frameCallback = callback; return 1; } : undefined,
      });
      global.fetch = jest.fn(async (path) => {
        if (String(path).endsWith('/credentials')) return response({ iceServers: [{ urls: 'stun:turn.example' }] });
        if (String(path).includes('/stream-token')) return response({ token: 'stream-token' });
        return response({}, 'v=0\r\n');
      });
      await act(async () => root.render(React.createElement(Player, {
        agentId: 'frame-proof-agent', cameraId: mode === 'compositor' ? 'frame-proof-compositor' : 'frame-proof-native',
        streamPathSuffix: 'hd_source', whepUrl: '/hd/whep', onConnected, onStats,
      })));
      await act(async () => jest.advanceTimersByTimeAsync(600));
      const video = container.querySelector('video')!;
      expect(latestCloudStream).toBeDefined();
      expect(video.srcObject).toBe(latestCloudStream);
      expect(onStats).toHaveBeenCalledWith(expect.objectContaining({ framesDecoded: expect.any(Number), fps: 25 }));
      expect(onStats.mock.calls[0][0].framesDecoded).toBeGreaterThan(0);
      expect(onConnected).not.toHaveBeenCalledWith(true, expect.anything());

      if (mode === 'compositor') {
        expect(frameCallback).toBeDefined();
        await act(async () => frameCallback!());
        expect(onConnected).toHaveBeenCalledWith(true, { state: 'cloud_decoded_frame', firstUsableFrame: true });
      } else {
        video.srcObject = {} as MediaStream;
        Object.defineProperties(video, {
          paused: { value: false },
          readyState: { value: HTMLMediaElement.HAVE_CURRENT_DATA },
          videoWidth: { value: 640 },
          videoHeight: { value: 360 },
        });
        await act(async () => jest.advanceTimersByTimeAsync(500));
        expect(onConnected).not.toHaveBeenCalledWith(true, expect.anything());
        video.srcObject = latestCloudStream as MediaStream;
        await act(async () => jest.advanceTimersByTimeAsync(500));
        expect(onConnected).toHaveBeenCalledWith(true, { state: 'decoded_frame', firstUsableFrame: true });
      }
    },
  );

  it.each([0, 800])('keeps the cloud stream after failed connector presentation with its track delayed %sms', async (trackDelayMs) => {
    cloudTrackDelayMs = trackDelayMs;
    const Player = (jest.requireActual('./WebRTCPlayer') as typeof import('./WebRTCPlayer')).default;
    const connector = jest.requireActual('@/lib/live/connector-peer') as typeof import('@/lib/live/connector-peer');
    const closeCandidate = jest.fn();
    const cloudStream = {};
    const candidateStats = new Map([
      ['pair', { id: 'pair', type: 'candidate-pair', selected: true, state: 'succeeded', localCandidateId: 'local', remoteCandidateId: 'remote' }],
      ['local', { id: 'local', type: 'local-candidate', candidateType: 'host' }],
      ['remote', { id: 'remote', type: 'remote-candidate', candidateType: 'host' }],
    ]);
    const open = jest.spyOn(connector, 'openConnectorPeer').mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      return { peer: { getStats: async () => candidateStats } as unknown as RTCPeerConnection, stream: cloudStream as MediaStream, close: closeCandidate };
    });
    jest.spyOn(connector, 'presentConnectorFrame').mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      throw new Error('Displayed frame unavailable');
    });
    global.fetch = jest.fn(async (path) => {
      if (String(path).endsWith('/credentials')) return response({ iceServers: [{ urls: 'stun:turn.example' }] });
      if (String(path).includes('/sd-demand-leases')) return response({ leaseId: 'lease' });
      if (String(path).includes('/stream-token')) return response({ token: 'stream-token' });
      return response({}, 'v=0\r\n');
    });
    await act(async () => root.render(React.createElement(Player, {
      agentId: 'sd-agent', cameraId: 'sd-camera', streamPathSuffix: 'sd', whepUrl: '/sd/whep',
    })));
    await act(async () => jest.advanceTimersByTimeAsync(3100));
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ startupDeadline: 15000 }));
    expect(closeCandidate).toHaveBeenCalledTimes(1);
    expect(peers[0].close).not.toHaveBeenCalled();
    expect(container.querySelector('video')?.srcObject).toBe(latestCloudStream);
  });

  it('uses the same viewing key on a restart and releases only when the tile changes', async () => {
    const Player = (jest.requireActual('./WebRTCPlayer') as typeof import('./WebRTCPlayer')).default;
    const starts: Array<{ key: string; signal?: AbortSignal | null }> = [];
    const releases: string[] = [];
    let resolveFirstStart: ((value: Response) => void) | undefined;
    global.fetch = jest.fn(async (path, init) => {
      const url = String(path);
      if (!url.includes('/sd-demand-leases')) return response({});
      if (init?.method === 'DELETE') {
        releases.push(url);
        return response({});
      }
      if (init?.method !== 'POST') return response({});
      const { idempotencyKey, cameraId } = JSON.parse(String(init.body));
      starts.push({ key: idempotencyKey, signal: init.signal });
      if (starts.length === 1) {
        return new Promise<Response>((resolve) => { resolveFirstStart = resolve; });
      }
      return response({ leaseId: cameraId === 'first-tile' ? 'first-lease' : 'next-lease' });
    });
    const renderTile = (cameraId: string, whepUrl: string) =>
      act(async () => root.render(React.createElement(Player, {
        agentId: 'same-agent', cameraId, streamPathSuffix: 'sd', whepUrl,
      })));

    await renderTile('first-tile', '/path/one');
    await renderTile('first-tile', '/path/two');

    expect(starts).toHaveLength(2);
    expect(starts[0].signal?.aborted).toBe(true);
    expect(starts[1].key).toBe(starts[0].key);
    await act(async () => resolveFirstStart?.(response({ leaseId: 'first-lease' })));
    expect(releases).toEqual([]);

    await renderTile('second-tile', '/path/two');
    expect(starts).toHaveLength(3);
    expect(starts[2].key).not.toBe(starts[1].key);
    expect(releases).toEqual(['/web-api/live/sd-demand-leases/first-lease']);
  });

  it('rechecks permission with the same viewing key when renewal reports a missing lease', async () => {
    const Player = (jest.requireActual('./WebRTCPlayer') as typeof import('./WebRTCPlayer')).default;
    const connector = jest.requireActual('@/lib/live/connector-peer') as typeof import('@/lib/live/connector-peer');
    const starts: string[] = [];
    const renewals: string[] = [];
    const releases: string[] = [];
    const stream = {} as MediaStream;
    jest.spyOn(connector, 'openConnectorPeer').mockResolvedValue({
      peer: { getStats: async () => new Map(), close: jest.fn() } as unknown as RTCPeerConnection,
      stream,
      close: jest.fn(),
    });
    jest.spyOn(connector, 'presentConnectorFrame').mockImplementation(async (video) => {
      video.srcObject = stream;
    });
    global.fetch = jest.fn(async (path, init) => {
      const url = String(path);
      if (url.endsWith('/credentials')) return response({ iceServers: [{ urls: 'stun:turn.example' }] });
      if (url.includes('/sd-demand-leases')) {
        if (init?.method === 'POST') {
          starts.push(JSON.parse(String(init.body)).idempotencyKey);
          return response({ leaseId: 'lease-' + starts.length });
        }
        if (init?.method === 'DELETE') releases.push(url);
        if (init?.method === 'PATCH' && !init.body) {
          renewals.push(url);
          return response({ data: { state: 'missing' } });
        }
      }
      return response({});
    });
    await act(async () => root.render(React.createElement(Player, {
      agentId: 'renewal-agent', cameraId: 'renewal-camera', streamPathSuffix: 'sd', whepUrl: '/sd/whep',
    })));
    await act(async () => jest.advanceTimersByTimeAsync(11_000));

    expect(renewals).toEqual(['/web-api/live/sd-demand-leases/lease-1']);
    expect(starts).toEqual([starts[0], starts[0]]);
    expect(releases).toEqual([]);
  });

  it('closes a cloud peer created during successful connector presentation', async () => {
    const Player = (jest.requireActual('./WebRTCPlayer') as typeof import('./WebRTCPlayer')).default;
    const connector = jest.requireActual('@/lib/live/connector-peer') as typeof import('@/lib/live/connector-peer');
    const candidateStream = {} as MediaStream;
    const candidatePeer = { getStats: async () => new Map(), close: jest.fn() };
    jest.spyOn(connector, 'openConnectorPeer').mockResolvedValue({
      peer: candidatePeer as unknown as RTCPeerConnection, stream: candidateStream, close: jest.fn(),
    });
    jest.spyOn(connector, 'presentConnectorFrame').mockImplementation(async (video) => {
      video.srcObject = candidateStream;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    });
    global.fetch = jest.fn(async (path) => {
      if (String(path).endsWith('/credentials')) return response({ iceServers: [{ urls: 'stun:turn.example' }] });
      if (String(path).includes('/sd-demand-leases')) return response({ leaseId: 'lease' });
      if (String(path).includes('/stream-token')) return response({ token: 'stream-token' });
      return response({}, 'v=0\r\n');
    });
    await act(async () => root.render(React.createElement(Player, {
      agentId: 'sd-agent-race', cameraId: 'sd-camera-race', streamPathSuffix: 'sd', whepUrl: '/sd/whep',
    })));
    await act(async () => jest.advanceTimersByTimeAsync(2100));
    expect(peers).toHaveLength(1);
    expect(peers[0].close).toHaveBeenCalledTimes(1);
    expect(candidatePeer.close).not.toHaveBeenCalled();
    expect(container.querySelector('video')?.srcObject).toBe(candidateStream);
  });
});
