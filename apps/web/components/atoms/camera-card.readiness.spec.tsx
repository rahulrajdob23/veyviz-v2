/** @jest-environment jsdom */
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot } from 'react-dom/client';
import { CameraCard } from './camera-card';
import type { LiveCamera } from '@/lib/live-camera';
import SdPlaybackSurface from '@/components/live/sd-playback-surface';
import WebRTCPlayer from '@/components/webrtc/WebRTCPlayer';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));

jest.mock('next-intl', () => ({ useLocale: () => 'en', useTranslations: () => (key: string) => key }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
let mockScope = 'test-scope';
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => mockScope }));
jest.mock('@/store/alertsStream', () => ({ useAlertsStream: (select: (state: unknown) => unknown) =>
  select({ scope: 'test-scope', countsByCamera: {} }) }));
jest.mock('@/hooks/use-stream-viewport-demand', () => ({ useStreamViewportDemand: () => true }));
jest.mock('@/components/live/sd-playback-surface', () => ({ __esModule: true, default: jest.fn(() => null) }));
jest.mock('@/components/webrtc/WebRTCPlayer', () => ({ __esModule: true, default: jest.fn(() => null) }));

const camera: LiveCamera = {
  id: 'registry-a', agentId: 'agent-a', cameraId: 'camera-a', name: 'Entrance', site: 'Site A',
  status: 'online', healthState: 'streaming', fps: 10, alertCount: 0,
  streams: { sd: '', hd: '' }, rtspUrl: '',
};

beforeEach(() => { jest.clearAllMocks(); mockScope = 'test-scope'; });

it.each(['sd', 'hd'] as const)('shows unknown readiness without starting %s playback when control is unavailable', (quality) => {
  const html = renderToStaticMarkup(<CameraCard camera={{ ...camera, readinessStatus: 'unavailable' }} quality={quality} />);
  expect(html).toContain('health.status_unavailable');
  expect(html).not.toContain('health.streaming');
  expect(SdPlaybackSurface).not.toHaveBeenCalled();
  expect(WebRTCPlayer).not.toHaveBeenCalled();
});

it('retains normal SD playback when readiness control is available', () => {
  renderToStaticMarkup(<CameraCard camera={camera} quality="sd" />);
  expect(SdPlaybackSurface).toHaveBeenCalled();
});

it.each(['sd', 'hd'] as const)('shows actual %s playback over a stale offline label, and clears it on disconnect or camera change', async (quality) => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const source = quality === 'sd' ? SdPlaybackSurface : WebRTCPlayer;
  try {
    await act(async () => root.render(<CameraCard camera={{ ...camera, healthState: 'offline' }} quality={quality} />));
    const notify = jest.mocked(source).mock.calls.at(-1)![0].onPlaybackStateChange!;
    expect(container.textContent).toContain('health.offline');
    await act(async () => notify('connected'));
    expect(container.textContent).toContain('health.streaming');
    expect(container.textContent).not.toContain('health.offline');
    await act(async () => notify('failed'));
    expect(container.textContent).toContain('health.offline');
    await act(async () => notify('connected'));
    await act(async () => root.render(<CameraCard camera={{ ...camera, id: 'another-camera', healthState: 'offline' }} quality={quality} />));
    expect(container.textContent).toContain('health.offline');
    expect(container.textContent).not.toContain('health.streaming');
    await act(async () => notify('connected'));
    expect(container.textContent).not.toContain('health.streaming');
    const currentNotify = jest.mocked(source).mock.calls.at(-1)![0].onPlaybackStateChange!;
    await act(async () => currentNotify('connected'));
    expect(container.textContent).toContain('health.streaming');
    await act(async () => root.render(<CameraCard camera={{ ...camera, id: 'another-camera', readinessStatus: 'unavailable' }} quality={quality} />));
    expect(container.textContent).toContain('health.status_unavailable');
    expect(container.textContent).not.toContain('health.streaming');
    await act(async () => root.render(<CameraCard camera={{ ...camera, id: 'another-camera', healthState: 'offline' }} quality={quality} />));
    const sameIdNotify = jest.mocked(source).mock.calls.at(-1)![0].onPlaybackStateChange!;
    await act(async () => sameIdNotify('connected'));
    mockScope = 'another-tenant-scope';
    await act(async () => root.render(<CameraCard camera={{ ...camera, id: 'another-camera', healthState: 'offline' }} quality={quality} />));
    await act(async () => sameIdNotify('connected'));
    expect(container.textContent).toContain('health.offline');
    expect(container.textContent).not.toContain('health.streaming');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
