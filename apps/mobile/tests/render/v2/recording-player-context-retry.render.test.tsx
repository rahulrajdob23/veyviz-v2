import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { RecordingPlayerScreen } from '../../../src/redesign-v2/more/RecordingPlayerScreen';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { I18nextProvider } from 'react-i18next';
import { AppState } from 'react-native';
import { changeAppLanguage, i18n } from '../../../src/redesign-v2/i18n/instance';
import { SecondaryButton } from '../../../src/redesign-v2/design-system/components/SecondaryButton';

const mockStartPlayback = jest.fn();
const mockClear = jest.fn();
const mockHistorySources = jest.fn();
let mockSiteScope: { kind: 'all-sites' } | { kind: 'site'; siteId: string; siteName: string } = { kind: 'all-sites' };
jest.mock('../../../src/redesign-v2/state/ScopeContext', () => ({ useScope: () => ({ scope: mockSiteScope }) }));
jest.mock('../../../src/services/mobileRecordingPlaybackRuntime', () => ({
  recordingPlaybackUrl: (_base: string, id: string) => `https://staging.veyviz.com/api/mobile/v1/recordings/${encodeURIComponent(id)}/clip`,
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
const detail = (id = 'recording-1', cameraName = 'Loading Bay') => ({ ok: true, data: { recording: { id, cameraId: 'camera-1', cameraName, hasClip: true, startedAt: '2026-07-27T10:00:00Z', endedAt: '2026-07-27T10:05:05Z' } }, meta: {} });
const ready = (input: { session: typeof session; recordingId: string }, onSource: (value: unknown) => void) => {
  onSource({ ...source, uri: `https://staging.veyviz.com/api/mobile/v1/recordings/${encodeURIComponent(input.recordingId)}/clip`, headers: { ...source.headers, authorization: `Bearer ${input.session.accessToken}` } });
  return Promise.resolve({ ok: true, data: { recordingId: input.recordingId, status: 'ready' }, meta: {} });
};

function node(getRecordingDetail: jest.Mock, recordingId = 'recording-1', currentSession = session, canRead = true, navigation: unknown = { goBack: jest.fn() }, deletion: { allowed?: boolean; admin?: boolean; cameraIds?: string[]; me?: jest.Mock; deleteRecording?: jest.Mock } = {}) {
  return <ThemeProvider scheme="dark"><ServicesProvider value={{ session: currentSession, access: { granted: canRead ? ['recordings'] : [], roles: deletion.admin === true || deletion.allowed === true && deletion.admin !== false ? ['admin'] : ['viewer'], can: (permission: string, cameraId?: string) => permission === 'recording.files.delete' && deletion.allowed === true && (cameraId === undefined || (deletion.cameraIds ?? ['camera-1']).includes(cameraId)) }, api: { getRecordingDetail, me: deletion.me, deleteRecording: deletion.deleteRecording, getHistoricalRecordingSources: mockHistorySources }, names: { camera: new Map(), site: new Map(), zone: new Map() }, sites: [] } as never}>
    <RecordingPlayerScreen navigation={navigation as never} route={{ params: { recordingId } }} />
  </ServicesProvider></ThemeProvider>;
}
beforeEach(() => { mockStartPlayback.mockReset(); mockClear.mockReset(); mockHistorySources.mockReset().mockResolvedValue({ ok: true, data: { sources: [] }, meta: {} }); mockSiteScope = { kind: 'all-sites' }; });
const freshDeleteAccess = { ok: true, data: { roles: ['admin'], permissions: ['recording.files.delete'], permissionCameraIds: { 'recording.files.delete': ['camera-1'] } } };

test('confirmed deletion checks fresh explicit authority twice and returns only after completed owner receipt', async () => {
  const me = jest.fn().mockResolvedValue(freshDeleteAccess);
  const deleteRecording = jest.fn().mockResolvedValue({ ok: true, data: { deleted: true, status: 'completed', operationId: 'operation-1' } });
  const navigation = { goBack: jest.fn() };
  let finishDetail!: (value: ReturnType<typeof detail>) => void;
  const ownerDetail = new Promise<ReturnType<typeof detail>>(resolve => { finishDetail = resolve; });
  const getDetail = jest.fn().mockReturnValue(ownerDetail);
  const view = render(node(getDetail, 'recording-1', session, true, navigation, { allowed: true, me, deleteRecording }));
  await act(async () => { finishDetail(detail()); await ownerDetail; });
  expect(getDetail).toHaveBeenCalledWith(session, 'recording-1');
  fireEvent.press(await view.findByRole('button', { name: 'Delete recording' }));
  await view.findByText('Permanently delete this recording and its owned media? This cannot be undone.');
  expect(deleteRecording).not.toHaveBeenCalled(); expect(navigation.goBack).not.toHaveBeenCalled();
  fireEvent.press(view.getByText('Delete permanently'));
  await waitFor(() => expect(navigation.goBack).toHaveBeenCalledTimes(1));
  expect(me).toHaveBeenCalledTimes(2);
  expect(deleteRecording).toHaveBeenCalledWith(session, 'recording-1', expect.stringMatching(/^recording-delete-/));
  expect(mockStartPlayback).not.toHaveBeenCalled();
});

test.each(['missing', 'wildcard', 'failed'])('fresh %s authority does not inherit delete from the old profile', async kind => {
  const me = jest.fn().mockResolvedValue(kind === 'failed' ? { ok: false, error: { status: 403 } } : { ok: true, data: { roles: ['admin'], permissions: kind === 'wildcard' ? ['*'] : ['recording.files.read'] } });
  const deleteRecording = jest.fn();
  const view = render(node(jest.fn().mockResolvedValue(detail()), 'recording-1', session, true, undefined, { allowed: true, me, deleteRecording }));
  fireEvent.press(await view.findByText('Delete recording'));
  await view.findByText('Deletion is not allowed. Your current permissions could not authorize this action.');
  expect(view.queryByText('Delete permanently')).toBeNull(); expect(deleteRecording).not.toHaveBeenCalled();
});

test.each(['pending', 'malformed'])('a %s delete receipt keeps the recording context open', async kind => {
  const me = jest.fn().mockResolvedValue(freshDeleteAccess);
  const deleteRecording = jest.fn().mockResolvedValue({ ok: true, data: kind === 'pending' ? { deleted: false, status: 'pending', operationId: 'operation-1' } : {} });
  const navigation = { goBack: jest.fn() };
  const view = render(node(jest.fn().mockResolvedValue(detail()), 'recording-1', session, true, navigation, { allowed: true, me, deleteRecording }));
  fireEvent.press(await view.findByText('Delete recording')); fireEvent.press(await view.findByText('Delete permanently'));
  await view.findByText('Deletion was not confirmed complete. Refresh the recording before trying again.');
  expect(navigation.goBack).not.toHaveBeenCalled(); expect(view.getByText('Loading Bay')).toBeTruthy();
});

test('a session/scope/recording change discards delete confirmation and ignores late owner completion', async () => {
  const me = jest.fn().mockResolvedValue(freshDeleteAccess);
  let finish: (value: unknown) => void = () => undefined;
  const deleteRecording = jest.fn().mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const navigation = { goBack: jest.fn() }; const getDetail = jest.fn().mockImplementation((_session, id) => Promise.resolve(detail(id)));
  const options = { allowed: true, me, deleteRecording };
  const view = render(node(getDetail, 'recording-1', session, true, navigation, options));
  fireEvent.press(await view.findByText('Delete recording')); fireEvent.press(await view.findByText('Delete permanently'));
  await waitFor(() => expect(deleteRecording).toHaveBeenCalledTimes(1));
  mockSiteScope = { kind: 'site', siteId: 'site-b', siteName: 'Other site' };
  view.rerender(node(getDetail, 'recording-2', { ...session, accessToken: 'new-session' }, true, navigation, options));
  await view.findByText('Delete recording');
  await act(async () => finish({ ok: true, data: { deleted: true, status: 'completed', operationId: 'operation-old' } }));
  expect(navigation.goBack).not.toHaveBeenCalled(); expect(view.queryByText('Delete permanently')).toBeNull();
});

test('read permission alone hides delete and revocation removes a pending confirmation', async () => {
  const getDetail = jest.fn().mockResolvedValue(detail());
  const me = jest.fn().mockResolvedValue(freshDeleteAccess);
  const view = render(node(getDetail)); await view.findByText('Play recording');
  expect(view.queryByText('Delete recording')).toBeNull();
  view.rerender(node(getDetail, 'recording-1', session, true, undefined, { allowed: true, me }));
  fireEvent.press(await view.findByText('Delete recording')); await view.findByText('Delete permanently');
  view.rerender(node(getDetail)); await view.findByText('Play recording');
  expect(view.queryByText('Delete permanently')).toBeNull(); expect(view.queryByText('Delete recording')).toBeNull();
});

test.each(['missing', 'other-camera'])('a fresh %s camera map cannot authorize deletion of this recording', async kind => {
  const me = jest.fn().mockResolvedValue({ ok: true, data: { roles: ['admin'], permissions: ['recording.files.delete'], ...(kind === 'other-camera' ? { permissionCameraIds: { 'recording.files.delete': ['camera-2'] } } : {}) } });
  const deleteRecording = jest.fn();
  const view = render(node(jest.fn().mockResolvedValue(detail()), 'recording-1', session, true, undefined, { allowed: true, me, deleteRecording }));
  fireEvent.press(await view.findByText('Delete recording'));
  await view.findByText('Deletion is not allowed. Your current permissions could not authorize this action.');
  expect(view.queryByText('Delete permanently')).toBeNull(); expect(deleteRecording).not.toHaveBeenCalled();
});

test('scoped camera grant movement hides a wrong-camera control and invalidates confirmation without changing the any-scope grant', async () => {
  const getDetail = jest.fn().mockResolvedValue(detail()); const me = jest.fn().mockResolvedValue(freshDeleteAccess);
  const view = render(node(getDetail, 'recording-1', session, true, undefined, { allowed: true, cameraIds: ['camera-2'], me }));
  await view.findByText('Play recording'); expect(view.queryByText('Delete recording')).toBeNull();
  view.rerender(node(getDetail, 'recording-1', session, true, undefined, { allowed: true, cameraIds: ['camera-1'], me }));
  fireEvent.press(await view.findByText('Delete recording')); await view.findByText('Delete permanently');
  view.rerender(node(getDetail, 'recording-1', session, true, undefined, { allowed: true, cameraIds: ['camera-2'], me }));
  await view.findByText('Play recording'); expect(view.queryByText('Delete recording')).toBeNull(); expect(view.queryByText('Delete permanently')).toBeNull();
});
test('the existing admin actor prerequisite is separate from an explicit camera delete grant', async () => {
  const getDetail = jest.fn().mockResolvedValue(detail());
  const view = render(node(getDetail, 'recording-1', session, true, undefined, { allowed: true, admin: false }));
  await view.findByText('Play recording'); expect(view.queryByText('Delete recording')).toBeNull();
  view.rerender(node(getDetail, 'recording-1', session, true, undefined, { allowed: false, admin: true }));
  await view.findByText('Play recording'); expect(view.queryByText('Delete recording')).toBeNull();
});
test('fresh admin actor loss prevents confirmation even when the old profile still has a camera grant', async () => {
  const me = jest.fn().mockResolvedValue({ ...freshDeleteAccess, data: { ...freshDeleteAccess.data, roles: ['viewer'] } });
  const deleteRecording = jest.fn();
  const view = render(node(jest.fn().mockResolvedValue(detail()), 'recording-1', session, true, undefined, { allowed: true, me, deleteRecording }));
  fireEvent.press(await view.findByText('Delete recording')); await view.findByText('Deletion is not allowed. Your current permissions could not authorize this action.');
  expect(view.queryByText('Delete permanently')).toBeNull(); expect(deleteRecording).not.toHaveBeenCalled();
});

test('retry reports the runtime validation result instead of leaving a permanent loading skeleton', async () => {
  const getRecordingDetail = jest.fn().mockResolvedValue(detail());
  mockStartPlayback.mockResolvedValueOnce({ ok: false, error: { message: 'Recording is unavailable.' } })
    .mockResolvedValueOnce({ ok: false, error: { code: 'MOBILE_VALIDATION_FAILED', message: 'Recording playback requires an authenticated HTTPS session.' } });
  const view = render(node(getRecordingDetail));
  fireEvent.press(await view.findByText('Play recording'));
  await view.findByText('The recording could not be opened. Try again.');
  fireEvent.press(view.getByText('Try again'));
  await view.findByText('Sign in again and use a secure Veyviz server address to play recordings.');
  expect(view.queryByLabelText('Loading')).toBeNull();
  expect(mockStartPlayback).toHaveBeenCalledTimes(2);
  expect(mockStartPlayback.mock.calls[1][0]).toEqual({ session, recordingId: 'recording-1' });
  expect(getRecordingDetail).toHaveBeenCalledTimes(1);
});

test('an unexpected retry rejection is bounded and does not expose its raw exception', async () => {
  mockStartPlayback.mockResolvedValueOnce({ ok: false, error: { message: 'Recording is unavailable.' } })
    .mockRejectedValueOnce(new Error('private-token unexpected backend exception'));
  const view = render(node(jest.fn().mockResolvedValue(detail())));
  fireEvent.press(await view.findByText('Play recording'));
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
  expect(mockStartPlayback).not.toHaveBeenCalled();
  expect(view.queryByTestId('recording-test-surface')).toBeNull();
  fireEvent.press(view.getByText('Play recording'));
  await view.findByTestId('recording-test-surface');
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
  fireEvent.press(view.getByText('Play recording'));
  await view.findByTestId('recording-test-surface');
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

test.each(['denied', 'network'])('metadata %s failure offers metadata retry without allocating playback', async (failure) => {
  mockStartPlayback.mockImplementation(ready);
  const getRecordingDetail = failure === 'denied'
    ? jest.fn().mockResolvedValue({ ok: false, error: { code: 'FORBIDDEN', message: 'private backend detail' } })
    : jest.fn().mockRejectedValue(new Error('private network exception'));
  const view = render(node(getRecordingDetail));
  await view.findByText('Recording details could not be loaded. Try again.');
  expect(view.queryByTestId('recording-test-surface')).toBeNull();
  expect(mockStartPlayback).not.toHaveBeenCalled();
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
  const getRecordingDetail = jest.fn().mockResolvedValue(detail());
  const view = render(node(getRecordingDetail));
  fireEvent.press(await view.findByText('Play recording'));
  view.unmount();
  await act(async () => { finish({ ok: false, error: { message: 'Late validation failure' } }); await pending; });
  expect(mockClear).toHaveBeenCalledTimes(1);
  expect(getRecordingDetail).toHaveBeenCalledTimes(1);
});

test('missing thumbnails remain placeholders until an explicit Play request', async () => {
  mockStartPlayback.mockImplementation(ready);
  const view = render(node(jest.fn().mockResolvedValue(detail())));
  const image = await view.findByLabelText('Recording preview');
  expect(image.props.source.uri).toContain('/recordings/recording-1/thumbnail');
  fireEvent(image, 'error');
  expect(view.getByText('Preview unavailable')).toBeTruthy();
  expect(mockStartPlayback).not.toHaveBeenCalled();
  fireEvent.press(view.getByText('Play recording'));
  await view.findByTestId('recording-test-surface');
});

test('unavailable owner media never allocates a reader even after a Play press', async () => {
  const unavailable = detail(); unavailable.data.recording.hasClip = false;
  const view = render(node(jest.fn().mockResolvedValue(unavailable)));
  const play = await view.findByText('Play recording');
  fireEvent.press(play);
  expect(view.getByText('Not ready')).toBeTruthy(); expect(mockStartPlayback).not.toHaveBeenCalled();
});

test.each(['recording', 'session', 'scope'])('a changed %s cannot inherit an already started native player', async change => {
  mockStartPlayback.mockImplementation(ready);
  const getRecordingDetail = jest.fn((_session: unknown, id: string) => Promise.resolve(detail(id, `Camera ${id}`)));
  const view = render(node(getRecordingDetail));
  fireEvent.press(await view.findByText('Play recording')); await view.findByTestId('recording-test-surface');
  if (change === 'scope') mockSiteScope = { kind: 'site', siteId: 'other-site', siteName: 'Other site' };
  view.rerender(node(getRecordingDetail, change === 'recording' ? 'recording-2' : 'recording-1',
    change === 'session' ? { ...session, tenantId: 'tenant-b', accessToken: 'new-private-token' } : session));
  await view.findByText('Play recording');
  expect(view.queryByTestId('recording-test-surface')).toBeNull(); expect(mockStartPlayback).toHaveBeenCalledTimes(1);
  expect(mockClear).toHaveBeenCalled();
});

test('read revocation releases playback and restoration does not restart it', async () => {
  mockStartPlayback.mockImplementation(ready);
  const getRecordingDetail = jest.fn().mockResolvedValue(detail());
  const view = render(node(getRecordingDetail));
  fireEvent.press(await view.findByText('Play recording')); await view.findByTestId('recording-test-surface');
  view.rerender(node(getRecordingDetail, 'recording-1', session, false));
  expect(view.getByText('You do not have permission to play recordings.')).toBeTruthy();
  expect(view.queryByTestId('recording-test-surface')).toBeNull(); expect(mockClear).toHaveBeenCalled();
  view.rerender(node(getRecordingDetail)); await view.findByText('Play recording');
  expect(mockStartPlayback).toHaveBeenCalledTimes(1);
});

test('navigation blur releases its reader and returns to a still without restarting', async () => {
  mockStartPlayback.mockImplementation(ready);
  let blur: () => void = () => undefined;
  const navigation = { goBack: jest.fn(), addListener: jest.fn((_event: string, listener: () => void) => { blur = listener; return jest.fn(); }) };
  const view = render(node(jest.fn().mockResolvedValue(detail()), 'recording-1', session, true, navigation));
  fireEvent.press(await view.findByText('Play recording')); await view.findByTestId('recording-test-surface');
  act(() => blur()); await view.findByText('Play recording');
  expect(view.queryByTestId('recording-test-surface')).toBeNull(); expect(mockClear).toHaveBeenCalled();
  expect(mockStartPlayback).toHaveBeenCalledTimes(1);
});

test('backgrounding releases playback and returning active requires another Play press', async () => {
  mockStartPlayback.mockImplementation(ready);
  let changeState: (state: 'active' | 'background') => void = () => undefined;
  const originalAddEventListener = AppState.addEventListener;
  const removals: jest.Mock[] = [];
  // The RN preset already mocks this method; mockRestore would erase that existing implementation.
  AppState.addEventListener = jest.fn((_event, listener) => { changeState = listener; const remove = jest.fn(); removals.push(remove); return { remove }; });
  try {
    const view = render(node(jest.fn().mockResolvedValue(detail())));
    fireEvent.press(await view.findByText('Play recording')); await view.findByTestId('recording-test-surface');
    act(() => changeState('background')); await view.findByText('Play recording');
    act(() => changeState('active'));
    expect(view.queryByTestId('recording-test-surface')).toBeNull(); expect(mockStartPlayback).toHaveBeenCalledTimes(1);
    expect(mockClear).toHaveBeenCalled();
    view.unmount();
    expect(removals.length).toBeGreaterThan(0);
    removals.forEach(remove => expect(remove).toHaveBeenCalledTimes(1));
  } finally { AppState.addEventListener = originalAddEventListener; }
});

test('a late detail from a previous tenant/session cannot label the same recording in the current session', async () => {
  mockStartPlayback.mockImplementation(ready);
  let finishOld: (value: ReturnType<typeof detail>) => void = () => undefined;
  const old = new Promise<ReturnType<typeof detail>>((resolve) => { finishOld = resolve; });
  const getRecordingDetail = jest.fn().mockReturnValueOnce(old).mockResolvedValue(detail('recording-1', 'Current tenant gate'));
  const currentSession = { accessToken: 'new-private-token', tenantId: 'tenant-b', principalId: 'actor-b' };
  const view = render(node(getRecordingDetail));
  await waitFor(() => expect(getRecordingDetail).toHaveBeenCalledWith(session, 'recording-1'));
  try { await act(async () => view.rerender(node(getRecordingDetail, 'recording-1', currentSession))); }
  catch (error) {
    if (error instanceof AggregateError) throw new Error(error.errors.map(entry => entry instanceof Error ? entry.stack : String(entry)).join('\n'), { cause: error });
    throw error;
  }
  await view.findByText('Current tenant gate');
  await act(async () => { finishOld(detail('recording-1', 'Previous tenant gate')); await old; });
  expect(getRecordingDetail).toHaveBeenLastCalledWith(currentSession, 'recording-1');
  expect(view.getByText('Current tenant gate')).toBeTruthy();
  expect(view.queryByText('Previous tenant gate')).toBeNull();
  expect(view.queryByText(/private-token/)).toBeNull();
});

test('a retired runtime source callback cannot attach private media to the current session', async () => {
  let staleSource: (value: unknown) => void = () => undefined;
  let finish: (value: unknown) => void = () => undefined;
  mockStartPlayback.mockImplementation((_input, onSource) => { staleSource = onSource; return new Promise(resolve => { finish = resolve; }); });
  const getDetail = jest.fn().mockResolvedValue(detail());
  const view = render(node(getDetail)); fireEvent.press(await view.findByText('Play recording'));
  await waitFor(() => expect(mockStartPlayback).toHaveBeenCalledTimes(1));
  await act(async () => view.rerender(node(getDetail, 'recording-1', { ...session, tenantId: 'tenant-b', accessToken: 'new-private-token' })));
  await view.findByText('Play recording');
  await act(async () => { staleSource(source); finish({ ok: true, data: { status: 'ready', recordingId: 'recording-1' }, meta: {} }); });
  expect(mockClear).toHaveBeenCalled(); expect(view.queryByTestId('recording-test-surface')).toBeNull(); expect(view.queryByText(/private-token/)).toBeNull();
});

test('Recorder history hides retained deletion and rejects retired handlers while a fresh Saved clip action still completes', async () => {
  const me = jest.fn().mockResolvedValue(freshDeleteAccess);
  const deleteRecording = jest.fn().mockResolvedValue({ ok: true, data: { deleted: true, status: 'completed', operationId: 'operation-saved' } });
  const navigation = { goBack: jest.fn() };
  const view = render(node(jest.fn().mockResolvedValue(detail()), 'recording-1', session, true, navigation, { allowed: true, me, deleteRecording }));
  await view.findByRole('button', { name: 'Delete recording' });
  const oldDelete = view.UNSAFE_getAllByType(SecondaryButton).find(button => button.props.label === 'Delete recording')!.props.onPress;
  const oldPlay = view.UNSAFE_getAllByType(SecondaryButton).find(button => button.props.label === 'Play recording')!.props.onPress;
  fireEvent.press(view.getByRole('button', { name: 'Recorder history' }));
  await waitFor(() => expect(mockHistorySources).toHaveBeenCalledTimes(1));
  expect(view.queryByRole('button', { name: 'Delete recording' })).toBeNull();
  await act(async () => { oldDelete(); oldPlay(); });
  expect(me).not.toHaveBeenCalled(); expect(deleteRecording).not.toHaveBeenCalled(); expect(mockStartPlayback).not.toHaveBeenCalled();
  fireEvent.press(view.getByRole('button', { name: 'Saved clip' }));
  fireEvent.press(await view.findByRole('button', { name: 'Delete recording' }));
  fireEvent.press(await view.findByRole('button', { name: 'Delete permanently' }));
  await waitFor(() => expect(navigation.goBack).toHaveBeenCalledTimes(1));
  expect(me).toHaveBeenCalledTimes(2);
  expect(deleteRecording).toHaveBeenCalledWith(session, 'recording-1', expect.stringMatching(/^recording-delete-/));
});

test('a source-mode round trip invalidates a late fresh-permission confirmation and its old action callback', async () => {
  let finish!: (value: typeof freshDeleteAccess) => void;
  const permission = new Promise<typeof freshDeleteAccess>(resolve => { finish = resolve; });
  const me = jest.fn().mockReturnValue(permission), deleteRecording = jest.fn();
  const view = render(node(jest.fn().mockResolvedValue(detail()), 'recording-1', session, true, undefined, { allowed: true, me, deleteRecording }));
  await view.findByRole('button', { name: 'Delete recording' });
  const oldDelete = view.UNSAFE_getAllByType(SecondaryButton).find(button => button.props.label === 'Delete recording')!.props.onPress;
  fireEvent.press(view.getByRole('button', { name: 'Delete recording' }));
  await waitFor(() => expect(me).toHaveBeenCalledTimes(1));
  fireEvent.press(view.getByRole('button', { name: 'Recorder history' }));
  fireEvent.press(view.getByRole('button', { name: 'Saved clip' }));
  await act(async () => { finish(freshDeleteAccess); await permission; oldDelete(); });
  expect(view.queryByRole('button', { name: 'Delete permanently' })).toBeNull();
  expect(view.getByRole('button', { name: 'Delete recording' })).toBeTruthy();
  expect(me).toHaveBeenCalledTimes(1); expect(deleteRecording).not.toHaveBeenCalled();
});

test('source changes retire a confirmed delete callback and its late completion without navigating or deleting again', async () => {
  let finish!: (value: unknown) => void;
  const me = jest.fn().mockResolvedValue(freshDeleteAccess), deleteRecording = jest.fn().mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const navigation = { goBack: jest.fn() };
  const view = render(node(jest.fn().mockResolvedValue(detail()), 'recording-1', session, true, navigation, { allowed: true, me, deleteRecording }));
  fireEvent.press(await view.findByRole('button', { name: 'Delete recording' }));
  await view.findByRole('button', { name: 'Delete permanently' });
  const oldConfirm = view.UNSAFE_getAllByType(SecondaryButton).find(button => button.props.label === 'Delete permanently')!.props.onPress;
  fireEvent.press(view.getByRole('button', { name: 'Delete permanently' }));
  await waitFor(() => expect(deleteRecording).toHaveBeenCalledTimes(1));
  fireEvent.press(view.getByRole('button', { name: 'Recorder history' }));
  await act(async () => oldConfirm());
  expect(view.queryByRole('button', { name: 'Delete recording' })).toBeNull();
  fireEvent.press(view.getByRole('button', { name: 'Saved clip' }));
  await act(async () => { oldConfirm(); finish({ ok: true, data: { deleted: true, status: 'completed', operationId: 'operation-retired' } }); });
  expect(me).toHaveBeenCalledTimes(2); expect(deleteRecording).toHaveBeenCalledTimes(1); expect(navigation.goBack).not.toHaveBeenCalled();
  expect(view.queryByRole('button', { name: 'Delete permanently' })).toBeNull(); expect(view.getByRole('button', { name: 'Delete recording' })).toBeTruthy();
});
