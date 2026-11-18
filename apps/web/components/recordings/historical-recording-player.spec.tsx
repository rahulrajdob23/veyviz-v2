/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { HistoricalRecordingPlayer } from './historical-recording-player';
import { historicalJson, openHistoricalPeer } from './historical-client';
import type { HistoricalSessionView } from '@veyviz/contracts/dist/recording-historical-session';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
jest.mock('@/lib/authenticated-fetch', () => ({ authenticatedFetch: jest.fn() }));
jest.mock('./recording-event-actions', () => ({ RecordingEventActions: () => null }));
jest.mock('@/i18n/navigation', () => ({ Link: ({ prefetch: _prefetch, ...props }: Record<string, unknown>) => require('react').createElement('a', props) }));
jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('./historical-client', () => ({ historicalJson: jest.fn(), openHistoricalPeer: jest.fn(), browserHistoricalCodecs: () => ['h264'] }));
let mockScope = 'scope-a';
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => mockScope }));
const uuid = '12345678-1234-4234-8234-123456789012';
const source = { protocol: 'recording-historical-v1', cameraResourceId: 'camera-a', sourceId: 'actual-source', sourceVersion: 'version-1', available: true, from: 0, to: 60000, maxRangeMs: 900000, seek: true, pause: true, maxPauseMs: 30000, rates: [1, 2], codecs: ['h264'], routes: ['direct', 'turn'], expiresAt: Date.now() + 60000 };
let host: HTMLDivElement; let root: ReturnType<typeof createRoot>;
const originalFullscreen = Object.getOwnPropertyDescriptor(HTMLVideoElement.prototype, 'requestFullscreen');
const originalFullscreenEnabled = Object.getOwnPropertyDescriptor(document, 'fullscreenEnabled');
beforeEach(() => {
  host = document.createElement('div'); root = createRoot(host);
  let nonce = 0;
  Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: () => `12345678-1234-4234-8234-${String(++nonce).padStart(12, '0')}` });
  jest.mocked(historicalJson).mockImplementation(async (_scope, path) => path.startsWith('/sources?') ? { sources: [source] } : { available: true, protocol: source.protocol, codec: 'h264', sourceId: source.sourceId, sourceVersion: source.sourceVersion, seek: true, pause: true, maxPauseMs: 30000, rates: [1, 2], from: 0, to: 60000, transportPolicy: 'direct_then_turn' });
});
afterEach(async () => {
  await act(async () => root.unmount()); jest.resetAllMocks(); mockScope = 'scope-a';
  if (originalFullscreen) Object.defineProperty(HTMLVideoElement.prototype, 'requestFullscreen', originalFullscreen); else Reflect.deleteProperty(HTMLVideoElement.prototype, 'requestFullscreen');
  if (originalFullscreenEnabled) Object.defineProperty(document, 'fullscreenEnabled', originalFullscreenEnabled); else Reflect.deleteProperty(document, 'fullscreenEnabled');
});
it('discovers/capability-checks actual metadata without a peer and requires Play plus source/frame proof', async () => {
  const close = jest.fn(); const control = jest.fn();
  const fullscreen = jest.fn().mockRejectedValue(new Error('Browser rejected fullscreen'));
  Object.defineProperty(HTMLVideoElement.prototype, 'requestFullscreen', { configurable: true, value: fullscreen });
  Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: true });
  const observation: HistoricalSessionView = { sessionId: uuid, revision: 1, state: 'ready', cleanupPending: false, leaseExpiresAt: Date.now() + 30000, cameraResourceId: 'camera-a', sourceId: source.sourceId, sourceVersion: source.sourceVersion, from: 0, to: 60000, seek: true, pause: true, rates: [1, 2], sourceUtcMs: 5000, mediaPositionMs: 1234 };
  jest.mocked(openHistoricalPeer).mockImplementation(async input => {
    input.onView(observation);
    input.onReady(); return { close, control };
  });
  await act(async () => root.render(<HistoricalRecordingPlayer cameraResourceId="camera-a" from={0} to={60000} canPlayback locale="en" />));
  expect(historicalJson).toHaveBeenCalledTimes(2); expect(openHistoricalPeer).not.toHaveBeenCalled(); expect(host.querySelector('video')).toBeNull();
  expect(host.textContent).not.toContain('Fullscreen');
  const play = Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Play recorder history')!;
  await act(async () => play.click()); expect(openHistoricalPeer).toHaveBeenCalledTimes(1);
  expect(jest.mocked(openHistoricalPeer).mock.calls[0][0].request).toMatchObject({ cameraResourceId: 'camera-a', sourceId: 'actual-source', sourceVersion: 'version-1', from: 0, to: 60000 });
  expect(host.textContent).toContain('Historical frames displayed'); expect(host.textContent).toContain('1.234 s');
  expect(host.querySelector('time')!.dateTime).toBe('1970-01-01T00:00:05.000Z');
  await act(async () => Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Fullscreen')!.click());
  expect(fullscreen).toHaveBeenCalledTimes(1); expect(host.textContent).toContain('Playback remains here'); expect(openHistoricalPeer).toHaveBeenCalledTimes(1);
  const seek = host.querySelector<HTMLInputElement>('input[type="range"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(seek, '20000');
    seek.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => jest.mocked(openHistoricalPeer).mock.calls[0][0].onView({ ...observation, sourceUtcMs: 6000 }));
  expect(seek.value).toBe('20000'); expect(seek.getAttribute('aria-valuetext')).toBe('1970-01-01T00:00:20.000Z');
  await act(async () => Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Seek to selected time')!.click());
  expect(control).toHaveBeenCalledWith('seek', 20000);
  expect(host.textContent).toContain('Source reader time observation'); expect(host.textContent).toContain('Displayed frame/time alignment has not been verified');
  await act(async () => jest.mocked(openHistoricalPeer).mock.calls[0][0].onView({ ...observation, state: 'paused' }));
  expect(host.querySelector('input[type="range"]')).toBeNull();
  expect(Array.from(host.querySelectorAll('button')).some(button => button.textContent === '2×')).toBe(false);
  expect(host.textContent).toContain('Resume source');
  await act(async () => Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Stop recorder history')!.click());
  await act(async () => Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Play recorder history')!.click());
  expect(jest.mocked(openHistoricalPeer).mock.calls[1][0].request.idempotencyKey).not.toBe(jest.mocked(openHistoricalPeer).mock.calls[0][0].request.idempotencyKey);
  mockScope = 'scope-b'; await act(async () => root.render(<HistoricalRecordingPlayer cameraResourceId="camera-a" from={0} to={60000} canPlayback locale="ar" />));
  expect(close).toHaveBeenCalled(); expect(host.querySelector('video')).toBeNull(); expect(openHistoricalPeer).toHaveBeenCalledTimes(2);
});
it('keeps missing/unauthorized historical sources honest without creating a session or falling back', async () => {
  jest.mocked(historicalJson).mockResolvedValue({ sources: [] });
  await act(async () => root.render(<HistoricalRecordingPlayer cameraResourceId="camera-a" from={0} to={60000} canPlayback locale="en" />));
  expect(host.textContent).toContain('No compatible historical source'); expect(openHistoricalPeer).not.toHaveBeenCalled();
  jest.mocked(historicalJson).mockClear();
  await act(async () => root.render(<HistoricalRecordingPlayer cameraResourceId="camera-a" from={0} to={60000} canPlayback={false} locale="en" />));
  expect(historicalJson).not.toHaveBeenCalled(); expect(host.textContent).toContain('Recorder history is not allowed');
});
it('joins authorized NVR-window events lazily and sends occurrence UTC to the actual historical seek control only after Play', async () => {
  const control = jest.fn(); const close = jest.fn();
  jest.mocked(authenticatedFetch).mockResolvedValue({ ok: true, json: async () => ({ data: [{ eventId: 'event-nvr', incidentId: 'incident', cameraId: 'camera-a', occurredAt: 15000, typeKey: 'door', typeLabel: 'Door', description: 'Actual owner event', severity: 'high', severitySource: 'original_event' }], meta: { authorized: true, total: 1, hasNextPage: false, nextCursor: null, countConsistency: 'live_occurrences' } }) } as Response);
  jest.mocked(openHistoricalPeer).mockImplementation(async input => {
    input.onView({ sessionId: uuid, revision: 2, state: 'ready', cleanupPending: false, leaseExpiresAt: Date.now() + 30000, cameraResourceId: 'camera-a', sourceId: source.sourceId, sourceVersion: source.sourceVersion, from: 0, to: 60000, seek: true, pause: true, rates: [1], sourceUtcMs: 5000, mediaPositionMs: 1234 });
    input.onReady(); return { close, control };
  });
  await act(async () => root.render(<HistoricalRecordingPlayer cameraResourceId="camera-a" from={0} to={60000} canPlayback canReadEvents locale="en" />));
  expect(authenticatedFetch).not.toHaveBeenCalled(); expect(openHistoricalPeer).not.toHaveBeenCalled();
  await act(async () => Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Related events')!.click());
  expect(authenticatedFetch).toHaveBeenCalledWith('scope-a', '/web-api/recording-catalog/events?cameraId=camera-a&from=0&to=60000&includeFidelity=1&limit=100', expect.objectContaining({ cache: 'no-store' }));
  expect(host.textContent).toContain('Actual owner event'); expect(host.textContent).not.toContain('Jump to event time'); expect(control).not.toHaveBeenCalled();
  await act(async () => Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Play recorder history')!.click());
  await act(async () => Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Jump to event time')!.click());
  expect(control).toHaveBeenCalledWith('seek', 15000);
  await act(async () => root.render(<HistoricalRecordingPlayer cameraResourceId="camera-a" from={0} to={60000} canPlayback canReadEvents={false} locale="en" />));
  expect(host.textContent).not.toContain('Actual owner event'); expect(close).not.toHaveBeenCalled(); expect(openHistoricalPeer).toHaveBeenCalledTimes(1);
});

it('separates presented frame UTC from reader observations and clears it before source controls or context changes', async () => {
  let callbacks!: Parameters<typeof openHistoricalPeer>[0];
  const close = jest.fn();
  const control = jest.fn(async () => { callbacks.onFrameUtc?.(null); });
  const observation: HistoricalSessionView = { sessionId: uuid, revision: 2, state: 'ready', cleanupPending: false, leaseExpiresAt: Date.now() + 30000,
    cameraResourceId: 'camera-a', sourceId: source.sourceId, sourceVersion: source.sourceVersion, from: 0, to: 60000, seek: true, pause: true, rates: [1], sourceUtcMs: 5000, mediaPositionMs: 5000 };
  jest.mocked(openHistoricalPeer).mockImplementation(async input => { callbacks = input; input.onView(observation); input.onReady(); return { close, control }; });
  await act(async () => root.render(<HistoricalRecordingPlayer cameraResourceId="camera-a" from={0} to={60000} canPlayback locale="en" />));
  await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Play recorder history')!.click());
  expect(host.textContent).not.toContain('Presented frame UTC'); expect(host.textContent).toContain('alignment has not been verified');
  await act(async () => callbacks.onFrameUtc?.(10_000));
  expect(host.textContent).toContain('Presented frame UTC'); expect(host.textContent).toContain('1970-01-01T00:00:10.000Z');
  await act(async () => callbacks.onView({ ...observation, sourceUtcMs: 20_000 }));
  expect(host.querySelector<HTMLInputElement>('input[type="range"]')!.value).toBe('10000');
  await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Seek to selected time')!.click());
  expect(control).toHaveBeenCalledWith('seek', 10_000); expect(host.textContent).not.toContain('Presented frame UTC');
  expect(host.textContent).toContain('Source reader time observation'); expect(host.textContent).toContain('1970-01-01T00:00:20.000Z');
  mockScope = 'scope-b'; await act(async () => root.render(<HistoricalRecordingPlayer cameraResourceId="camera-a" from={0} to={60000} canPlayback locale="en" />));
  await act(async () => callbacks.onFrameUtc?.(30_000));
  expect(close).toHaveBeenCalled(); expect(host.textContent).not.toContain('Presented frame UTC'); expect(host.querySelector('video')).toBeNull();
});
