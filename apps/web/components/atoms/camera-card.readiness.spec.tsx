import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CameraCard } from './camera-card';
import type { LiveCamera } from '@/lib/live-camera';
import SdPlaybackSurface from '@/components/live/sd-playback-surface';
import WebRTCPlayer from '@/components/webrtc/WebRTCPlayer';

jest.mock('next-intl', () => ({ useLocale: () => 'en', useTranslations: () => (key: string) => key }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => 'test-scope' }));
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

beforeEach(() => jest.clearAllMocks());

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
