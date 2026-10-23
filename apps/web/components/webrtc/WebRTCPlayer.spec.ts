/** @jest-environment jsdom */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
    streams: { sd: '/sd', hd: '/hd' }, rtspUrl: '',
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
