import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { HistoricalRecordingPlayer } from '../../../src/redesign-v2/more/HistoricalRecordingPlayer';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { nativeHistoricalCodecs, openMobileHistoricalRecording, type HistoricalSessionView } from '../../../src/services/mobileHistoricalRecordingRuntime';
import { randomUUID } from 'expo-crypto';
jest.mock('../../../src/services/mobileHistoricalRecordingRuntime', () => ({ nativeHistoricalCodecs: jest.fn(() => ['h264']), openMobileHistoricalRecording: jest.fn() }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));
jest.mock('../../../src/native/media/NativeLiveVideoSurface', () => ({ RawLiveVideoView: () => {
  const React = require('react'); const { Text } = require('react-native'); return React.createElement(Text, null, 'Native historical view');
} }));
const session = { accessToken: 'fixture-human-token', tenantId: 'tenant', principalId: 'reader' };
const source = { protocol: 'recording-historical-v1', cameraResourceId: 'canonical', sourceId: 'actual-source', sourceVersion: 'version-1', available: true, from: 0, to: 60000, maxRangeMs: 900000, seek: true, pause: true, maxPauseMs: 30000, rates: [1, 2], codecs: ['h264'], routes: ['direct', 'turn'], expiresAt: Date.now() + 60000 };
const capability = { available: true, protocol: 'recording-historical-v1', codec: 'h264', sourceId: 'actual-source', sourceVersion: 'version-1', from: 0, to: 60000, seek: true, pause: true, maxPauseMs: 30000, rates: [1, 2], transportPolicy: 'direct_then_turn' };
const ok = (data: unknown) => ({ ok: true, data, meta: {} });
const api = { getHistoricalRecordingSources: jest.fn(), getHistoricalRecordingCapability: jest.fn() };
function node(currentSession = session, allowed = true, subscribeBlur?: (callback: () => void) => () => void) {
  return <ThemeProvider scheme="dark"><ServicesProvider value={{ session: currentSession, api } as never}>
    <HistoricalRecordingPlayer cameraResourceId="canonical" from={0} to={60000} canPlayback={allowed} subscribeBlur={subscribeBlur} />
  </ServicesProvider></ThemeProvider>;
}
beforeEach(() => {
  let nonce = 0; jest.mocked(randomUUID).mockImplementation(() => `12345678-1234-4234-8234-${String(++nonce).padStart(12, '0')}`);
  jest.mocked(nativeHistoricalCodecs).mockReturnValue(['h264']); jest.mocked(openMobileHistoricalRecording).mockReset();
  api.getHistoricalRecordingSources.mockReset().mockResolvedValue(ok({ sources: [source] }));
  api.getHistoricalRecordingCapability.mockReset().mockResolvedValue(ok(capability));
});
test('native historical browsing is passive and Play uses actual source identity before showing acknowledged clock', async () => {
  const close = jest.fn(); const control = jest.fn();
  const observation: HistoricalSessionView = { sessionId: '12345678-1234-4234-8234-123456789012', revision: 1, state: 'ready', cleanupPending: false, leaseExpiresAt: Date.now() + 30000, cameraResourceId: 'canonical', sourceId: 'actual-source', sourceVersion: 'version-1', from: 0, to: 60000, seek: true, pause: true, rates: [1, 2], sourceUtcMs: 5000, mediaPositionMs: 1234 };
  jest.mocked(openMobileHistoricalRecording).mockImplementation(async input => {
    input.onView(observation);
    input.onStream('ephemeral-native-stream'); input.onReady(); return { close, control };
  });
  const view = render(node()); await view.findByText('Play recorder history');
  expect(api.getHistoricalRecordingSources).toHaveBeenCalledWith(session, { cameraResourceId: 'canonical', from: 0, to: 60000 }, expect.anything());
  expect(openMobileHistoricalRecording).not.toHaveBeenCalled(); expect(view.queryByText('Native historical view')).toBeNull();
  fireEvent.press(view.getByText('Play recorder history')); await view.findByText('Historical video decoded');
  expect(jest.mocked(openMobileHistoricalRecording).mock.calls[0][0].request).toMatchObject({ cameraResourceId: 'canonical', sourceId: 'actual-source', sourceVersion: 'version-1' });
  expect(view.getByText('1970-01-01T00:00:05.000Z UTC')).toBeTruthy(); expect(view.getByText('Acknowledged media position: 1.234 s')).toBeTruthy();
  fireEvent.press(view.getByText('Forward 10 seconds')); expect(control).toHaveBeenCalledWith('seek', 15000);
  expect(view.getByText('Source reader time observation')).toBeTruthy(); expect(view.getByText('Displayed frame/time alignment has not been verified.')).toBeTruthy();
  await act(async () => jest.mocked(openMobileHistoricalRecording).mock.calls[0][0].onView({ ...observation, state: 'paused' }));
  expect(view.queryByText('Forward 10 seconds')).toBeNull(); expect(view.queryByText('2×')).toBeNull(); expect(view.getByText('Resume source')).toBeTruthy();
  fireEvent.press(view.getByText('Stop recorder history')); fireEvent.press(await view.findByText('Play recorder history'));
  await view.findByText('Historical video decoded');
  expect(jest.mocked(openMobileHistoricalRecording).mock.calls[1][0].request.idempotencyKey).not.toBe(jest.mocked(openMobileHistoricalRecording).mock.calls[0][0].request.idempotencyKey);
  view.unmount(); expect(close).toHaveBeenCalled();
});
test('blur and a new authenticated session release historical playback and require another Play', async () => {
  let blur: () => void = () => undefined; let signal: AbortSignal;
  const close = jest.fn(); const subscribe = (callback: () => void) => { blur = callback; return jest.fn(); };
  jest.mocked(openMobileHistoricalRecording).mockImplementation(async input => { signal = input.signal; return { close, control: jest.fn() }; });
  const view = render(node(session, true, subscribe)); fireEvent.press(await view.findByText('Play recorder history'));
  await act(async () => blur()); await view.findByText('Play recorder history');
  expect(signal!.aborted).toBe(true); expect(close).toHaveBeenCalled();
  fireEvent.press(view.getByText('Play recorder history'));
  view.rerender(node({ ...session, accessToken: 'new-session-token' }, true, subscribe)); await view.findByText('Play recorder history');
  expect(view.queryByText('Native historical view')).toBeNull(); expect(openMobileHistoricalRecording).toHaveBeenCalledTimes(2);
});
test('missing actual sources, an unsupported native decoder and revoked permission never open a peer', async () => {
  api.getHistoricalRecordingSources.mockResolvedValue(ok({ sources: [] }));
  const view = render(node()); await view.findByText('No compatible historical source is advertised for this window. The connector may need an update.');
  view.rerender(node(session, false)); await view.findByText('You do not have permission to play recordings.');
  jest.mocked(nativeHistoricalCodecs).mockReturnValue([]);
  view.rerender(node({ ...session, accessToken: 'new-session' })); await view.findByText('A compatible native decoder could not be confirmed.');
  expect(openMobileHistoricalRecording).not.toHaveBeenCalled();
});
