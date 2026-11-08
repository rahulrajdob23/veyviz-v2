/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { HistoricalRecordingPlayer } from './historical-recording-player';
import { historicalJson, openHistoricalPeer } from './historical-client';
import type { HistoricalSessionView } from '@veyviz/contracts/dist/recording-historical-session';
jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('./historical-client', () => ({ historicalJson: jest.fn(), openHistoricalPeer: jest.fn(), browserHistoricalCodecs: () => ['h264'] }));
let mockScope = 'scope-a';
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => mockScope }));
const uuid = '12345678-1234-4234-8234-123456789012';
const source = { protocol: 'recording-historical-v1', cameraResourceId: 'camera-a', sourceId: 'actual-source', sourceVersion: 'version-1', available: true, from: 0, to: 60000, maxRangeMs: 900000, seek: true, pause: true, maxPauseMs: 30000, rates: [1, 2], codecs: ['h264'], routes: ['direct', 'turn'], expiresAt: Date.now() + 60000 };
let host: HTMLDivElement; let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  host = document.createElement('div'); root = createRoot(host);
  let nonce = 0;
  Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: () => `12345678-1234-4234-8234-${String(++nonce).padStart(12, '0')}` });
  jest.mocked(historicalJson).mockImplementation(async (_scope, path) => path.startsWith('/sources?') ? { sources: [source] } : { available: true, protocol: source.protocol, codec: 'h264', sourceId: source.sourceId, sourceVersion: source.sourceVersion, seek: true, pause: true, maxPauseMs: 30000, rates: [1, 2], from: 0, to: 60000, transportPolicy: 'direct_then_turn' });
});
afterEach(async () => { await act(async () => root.unmount()); jest.resetAllMocks(); mockScope = 'scope-a'; });
it('discovers/capability-checks actual metadata without a peer and requires Play plus source/frame proof', async () => {
  const close = jest.fn();
  const observation: HistoricalSessionView = { sessionId: uuid, revision: 1, state: 'ready', cleanupPending: false, leaseExpiresAt: Date.now() + 30000, cameraResourceId: 'camera-a', sourceId: source.sourceId, sourceVersion: source.sourceVersion, from: 0, to: 60000, seek: true, pause: true, rates: [1, 2], sourceUtcMs: 5000, mediaPositionMs: 1234 };
  jest.mocked(openHistoricalPeer).mockImplementation(async input => {
    input.onView(observation);
    input.onReady(); return { close, control: jest.fn() };
  });
  await act(async () => root.render(<HistoricalRecordingPlayer cameraResourceId="camera-a" from={0} to={60000} canPlayback locale="en" />));
  expect(historicalJson).toHaveBeenCalledTimes(2); expect(openHistoricalPeer).not.toHaveBeenCalled(); expect(host.querySelector('video')).toBeNull();
  const play = Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Play recorder history')!;
  await act(async () => play.click()); expect(openHistoricalPeer).toHaveBeenCalledTimes(1);
  expect(jest.mocked(openHistoricalPeer).mock.calls[0][0].request).toMatchObject({ cameraResourceId: 'camera-a', sourceId: 'actual-source', sourceVersion: 'version-1', from: 0, to: 60000 });
  expect(host.textContent).toContain('Historical frames displayed'); expect(host.textContent).toContain('1.234 s');
  expect(host.querySelector('time')!.dateTime).toBe('1970-01-01T00:00:05.000Z');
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
