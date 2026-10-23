import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { RecordingPlayerScreen } from '../../../src/redesign-v2/more/RecordingPlayerScreen';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { I18nextProvider } from 'react-i18next';
import { changeAppLanguage, i18n } from '../../../src/redesign-v2/i18n/instance';

const mockStartPlayback = jest.fn();
const mockClear = jest.fn();
jest.mock('../../../src/services/mobileRecordingPlaybackRuntime', () => ({
  createExpoRecordingPlaybackRuntimeFromEnv: (onSource: (source: unknown) => void) => ({
    startPlayback: (input: unknown) => mockStartPlayback(input, onSource),
    clear: () => { mockClear(); onSource(undefined); },
  }),
}));
jest.mock('../../../src/native/media/NativeRecordingVideoSurface', () => ({
  NativeRecordingVideoSurface: (props: { cameraName?: string; momentLabel?: string; contextUnavailable?: boolean }) => {
    const React = require('react');
    const { Text, View } = require('react-native');
    return React.createElement(View, { testID: 'recording-test-surface' },
      React.createElement(Text, null, props.cameraName ?? 'Recording'),
      props.momentLabel ? React.createElement(Text, null, props.momentLabel) : null,
      props.contextUnavailable ? React.createElement(Text, null, 'Recording details unavailable.') : null);
  },
}));

const session = { accessToken: 'private-token', tenantId: 'tenant-a', principalId: 'actor-a' };
const source = { uri: 'https://staging.veyviz.com/api/mobile/v1/recordings/recording-1/clip', headers: { authorization: 'Bearer private-token', 'cache-control': 'no-store' }, contentType: 'progressive', useCaching: false };
const detail = (id = 'recording-1', cameraName = 'Loading Bay') => ({ ok: true, data: { recording: { id, cameraId: 'camera-1', cameraName, startedAt: '2026-07-27T10:00:00Z', endedAt: '2026-07-27T10:05:05Z' } }, meta: {} });
const ready = (input: { session: typeof session; recordingId: string }, onSource: (value: unknown) => void) => {
  onSource({ ...source, uri: `https://staging.veyviz.com/api/mobile/v1/recordings/${encodeURIComponent(input.recordingId)}/clip`, headers: { ...source.headers, authorization: `Bearer ${input.session.accessToken}` } });
  return Promise.resolve({ ok: true, data: { recordingId: input.recordingId, status: 'ready' }, meta: {} });
};

function node(getRecordingDetail: jest.Mock, recordingId = 'recording-1', currentSession = session) {
  return <ThemeProvider scheme="dark"><ServicesProvider value={{ session: currentSession, api: { getRecordingDetail }, names: { camera: new Map(), site: new Map(), zone: new Map() }, sites: [] } as never}>
    <RecordingPlayerScreen navigation={{ goBack: jest.fn() } as never} route={{ params: { recordingId } }} />
  </ServicesProvider></ThemeProvider>;
}
beforeEach(() => { mockStartPlayback.mockReset(); mockClear.mockReset(); });

test('retry reports the runtime validation result instead of leaving a permanent loading skeleton', async () => {
  const getRecordingDetail = jest.fn();
  mockStartPlayback.mockResolvedValueOnce({ ok: false, error: { message: 'Recording is unavailable.' } })
    .mockResolvedValueOnce({ ok: false, error: { code: 'MOBILE_VALIDATION_FAILED', message: 'Recording playback requires an authenticated HTTPS session.' } });
  const view = render(node(getRecordingDetail));
  await view.findByText('The recording could not be opened. Try again.');
  fireEvent.press(view.getByText('Try again'));
  await view.findByText('Sign in again and use a secure Veyviz server address to play recordings.');
  expect(view.queryByLabelText('Loading')).toBeNull();
  expect(mockStartPlayback).toHaveBeenCalledTimes(2);
  expect(mockStartPlayback.mock.calls[1][0]).toEqual({ session, recordingId: 'recording-1' });
  expect(getRecordingDetail).not.toHaveBeenCalled();
});

test('an unexpected retry rejection is bounded and does not expose its raw exception', async () => {
  mockStartPlayback.mockResolvedValueOnce({ ok: false, error: { message: 'Recording is unavailable.' } })
    .mockRejectedValueOnce(new Error('private-token unexpected backend exception'));
  const view = render(node(jest.fn()));
  await view.findByText('The recording could not be opened. Try again.');
  fireEvent.press(view.getByText('Try again'));
  await view.findByText('The recording could not be opened. Try again.');
  expect(view.queryByText(/private-token/)).toBeNull();
  expect(view.queryByLabelText('Loading')).toBeNull();
});

test('valid playback loads supported detail context with the current human session and requested identity', async () => {
  mockStartPlayback.mockImplementation(ready);
  const getRecordingDetail = jest.fn().mockResolvedValue(detail());
  const view = render(node(getRecordingDetail));
  await view.findByText('Loading Bay');
  expect(view.getByText(/Started.*Ended/)).toBeTruthy();
  expect(view.getByTestId('recording-test-surface')).toBeTruthy();
  expect(getRecordingDetail).toHaveBeenCalledWith(session, 'recording-1');
  expect(view.queryByText('Could not open recording')).toBeNull();
  expect(view.queryByText(/private-token/)).toBeNull();
});

test('changing display language translates recording context without restarting private playback', async () => {
  mockStartPlayback.mockImplementation(ready);
  const getRecordingDetail = jest.fn().mockResolvedValue(detail());
  const view = render(<I18nextProvider i18n={i18n}>{node(getRecordingDetail)}</I18nextProvider>);
  await view.findByText('Loading Bay');
  expect(mockStartPlayback).toHaveBeenCalledTimes(1);
  try {
    await act(async () => { await changeAppLanguage('ar', 'ar-EG'); });
    expect(view.getByText(/بدأ.*انتهى/)).toBeTruthy();
    expect(mockStartPlayback).toHaveBeenCalledTimes(1);
    expect(getRecordingDetail).toHaveBeenCalledTimes(1);
    expect(mockClear).not.toHaveBeenCalled();
  } finally {
    await act(async () => { await changeAppLanguage('en', 'en-US'); });
  }
});

test.each(['denied', 'network'])('metadata %s failure stays separate from valid protected playback', async (failure) => {
  mockStartPlayback.mockImplementation(ready);
  const getRecordingDetail = failure === 'denied'
    ? jest.fn().mockResolvedValue({ ok: false, error: { code: 'FORBIDDEN', message: 'private backend detail' } })
    : jest.fn().mockRejectedValue(new Error('private network exception'));
  const view = render(node(getRecordingDetail));
  await view.findByText('Recording details unavailable.');
  expect(view.getByTestId('recording-test-surface')).toBeTruthy();
  expect(view.queryByText('Could not open recording')).toBeNull();
  expect(view.queryByText(/private backend|private network/)).toBeNull();
});

test('late detail completion cannot replace the current recording context after a route change', async () => {
  mockStartPlayback.mockImplementation(ready);
  let finishOld: (value: ReturnType<typeof detail>) => void = () => undefined;
  const old = new Promise<ReturnType<typeof detail>>((resolve) => { finishOld = resolve; });
  const getRecordingDetail = jest.fn().mockReturnValueOnce(old).mockResolvedValue(detail('recording-2', 'New gate'));
  const view = render(node(getRecordingDetail));
  await waitFor(() => expect(getRecordingDetail).toHaveBeenCalledWith(session, 'recording-1'));
  view.rerender(node(getRecordingDetail, 'recording-2'));
  await view.findByText('New gate');
  await act(async () => { finishOld(detail('recording-1', 'Old gate')); await old; });
  expect(view.getByText('New gate')).toBeTruthy();
  expect(view.queryByText('Old gate')).toBeNull();
});

test('leaving the screen clears playback and ignores a late rejected startup', async () => {
  let finish: (value: unknown) => void = () => undefined;
  const pending = new Promise((resolve) => { finish = resolve; });
  mockStartPlayback.mockReturnValue(pending);
  const getRecordingDetail = jest.fn();
  const view = render(node(getRecordingDetail));
  view.unmount();
  await act(async () => { finish({ ok: false, error: { message: 'Late validation failure' } }); await pending; });
  expect(mockClear).toHaveBeenCalledTimes(1);
  expect(getRecordingDetail).not.toHaveBeenCalled();
});

test('a late detail from a previous tenant/session cannot label the same recording in the current session', async () => {
  mockStartPlayback.mockImplementation(ready);
  let finishOld: (value: ReturnType<typeof detail>) => void = () => undefined;
  const old = new Promise<ReturnType<typeof detail>>((resolve) => { finishOld = resolve; });
  const getRecordingDetail = jest.fn().mockReturnValueOnce(old).mockResolvedValue(detail('recording-1', 'Current tenant gate'));
  const currentSession = { accessToken: 'new-private-token', tenantId: 'tenant-b', principalId: 'actor-b' };
  const view = render(node(getRecordingDetail));
  await waitFor(() => expect(getRecordingDetail).toHaveBeenCalledWith(session, 'recording-1'));
  view.rerender(node(getRecordingDetail, 'recording-1', currentSession));
  await view.findByText('Current tenant gate');
  await act(async () => { finishOld(detail('recording-1', 'Previous tenant gate')); await old; });
  expect(getRecordingDetail).toHaveBeenLastCalledWith(currentSession, 'recording-1');
  expect(view.getByText('Current tenant gate')).toBeTruthy();
  expect(view.queryByText('Previous tenant gate')).toBeNull();
  expect(view.queryByText(/private-token/)).toBeNull();
});
