/** @jest-environment jsdom */
import React, { act } from 'react';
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
let mockPlaybackFeedback = false;
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => mockScope }));
jest.mock('@/store/alertsStream', () => ({ useAlertsStream: (select: (state: unknown) => unknown) =>
  select({ scope: 'test-scope', countsByCamera: {} }) }));
jest.mock('@/hooks/use-stream-viewport-demand', () => ({ useStreamViewportDemand: () => true }));
jest.mock('@/components/live/sd-playback-surface', () => ({ __esModule: true, default: jest.fn(function SdStatusFeedback(props: {
  onPlaybackStateChange?: (state: 'connected') => void;
}) => {
  const React = jest.requireActual<typeof import('react')>(require.resolve('react', { paths: [require.resolve('react-dom')] }));
  React.useEffect(() => {
    if (mockPlaybackFeedback) props.onPlaybackStateChange?.('connected');
  });
  return null;
}) }));
jest.mock('@/components/webrtc/WebRTCPlayer', () => ({ __esModule: true, default: jest.fn(() => null) }));

const camera: LiveCamera = {
  id: 'registry-a', agentId: 'agent-a', cameraId: 'camera-a', name: 'Entrance', site: 'Site A',
  status: 'online', healthState: 'streaming', fps: 10, alertCount: 0,
  streams: { sd: '', hd: '' }, rtspUrl: '',
};

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  jest.clearAllMocks();
  mockScope = 'test-scope';
  mockPlaybackFeedback = false;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});
async function renderCamera(value: LiveCamera, quality: 'sd' | 'hd') {
  await act(async () => root.render(<CameraCard camera={value} quality={quality} />));
}

it.each(['sd', 'hd'] as const)('shows unknown readiness without starting %s playback when control is unavailable', async (quality) => {
  await renderCamera({ ...camera, readinessStatus: 'unavailable' }, quality);
  const html = container.innerHTML;
  expect(html).toContain('health.status_unavailable');
  expect(html).not.toContain('health.streaming');
  expect(SdPlaybackSurface).not.toHaveBeenCalled();
  expect(WebRTCPlayer).not.toHaveBeenCalled();
});

it('retains normal SD playback when readiness control is available', async () => {
  await renderCamera(camera, 'sd');
  expect(SdPlaybackSurface).toHaveBeenCalled();
});

it('settles repeated connected notifications without a playback render loop', async () => {
  mockPlaybackFeedback = true;
  await renderCamera({ ...camera, healthState: 'offline' }, 'sd');
  expect(container.textContent).toContain('health.streaming');
  expect(jest.mocked(SdPlaybackSurface).mock.calls.length).toBeLessThanOrEqual(3);
});

it.each(['sd', 'hd'] as const)('shows actual %s playback over a stale offline label, and clears it on disconnect or camera change', async (quality) => {
  const source = quality === 'sd' ? SdPlaybackSurface : WebRTCPlayer;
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
});
