import React from 'react';
import { NativeModules, Text } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { RetainedFrameAuthority } from '../../../src/redesign-v2/live/RetainedFrameAuthority';
import { RetainedLivePreview } from '../../../src/redesign-v2/live/RetainedLivePreview';
import { useLiveVideoSession } from '../../../src/redesign-v2/live/useLiveVideoSession';
import type { LiveCamera } from '../../../src/redesign-v2/live/liveProjection';

jest.mock('react-native', () => {
  const native = jest.requireActual('react-native');
  const React = require('react');
  return Object.defineProperties({}, { ...Object.getOwnPropertyDescriptors(native),
    Platform: { value: { ...native.Platform, OS: 'android' }, enumerable: true },
    NativeModules: { value: Object.assign(Object.create(native.NativeModules), { VeyvizPreviewCache: {
      setOwner: jest.fn(), clearOwner: jest.fn(), evict: jest.fn(),
    } }), enumerable: true },
    requireNativeComponent: { value: () => (props: unknown) => React.createElement(native.View,
      { ...(props as object), testID: 'native-retained-preview' }), enumerable: true },
  });
});
let mockScope = { kind: 'all-sites' } as { kind: string; siteId?: string };
jest.mock('../../../src/redesign-v2/state/ScopeContext', () => ({
  useScope: () => ({ scope: mockScope, scopeReady: true }),
}));

const camera: LiveCamera = { id: 'camera-1', cameraId: 'camera-1', resourceId: 'resource-1', agentId: 'agent-1',
  streamable: true, name: 'Entrance', location: 'Kitchen', site: 'Kitchen', floor: null, zone: 'Entrance', health: 'online' };
const pool = {
  frameIdentity: (value: LiveCamera, authority?: string) => ({ owner: `pool:${authority ?? ''}`, cameraKey: value.cameraId }),
  activatePreviewFrames: jest.fn(), clearPreviewFrames: jest.fn(),
  start: jest.fn(), stop: jest.fn().mockResolvedValue(undefined),
};
const access = { granted: ['live'], accessRevision: 'revision-a' };
const services = { livePool: pool, session: { principalId: 'actor', tenantId: 'tenant', sessionId: 'session' },
  activeWorkspaceId: 'tenant', access };
const active = { active: true, reason: 'streaming' as const };
const onPresentationState = jest.fn();
const session = { status: 'live' as const, streamUrl: 'stream-1', onPresentationState };

function wrap(node: React.ReactNode, revision = 'revision-a') {
  return <ThemeProvider scheme="light"><ServicesProvider value={{ ...services, access: { ...access, accessRevision: revision } } as never}>
    <RetainedFrameAuthority>{node}</RetainedFrameAuthority>
  </ServicesProvider></ThemeProvider>;
}

beforeEach(() => {
  jest.clearAllMocks(); mockScope = { kind: 'all-sites' };
  pool.start.mockImplementation((_camera, frame) => {
    frame('decoded-old-authority'); return Promise.resolve({ ok: true, data: {}, meta: {} });
  });
});

it('keeps a last-frame overlay until the matching native surface actually presents video', () => {
  const view = render(wrap(<RetainedLivePreview camera={camera} session={session} decision={active} />));
  expect(view.getByText('Connecting')).toBeTruthy();
  fireEvent(view.getByTestId('native-retained-preview'), 'frameState', {
    nativeEvent: { state: 'last-frame', capturedAt: 1_790_000_000_000, streamURL: undefined },
  });
  expect(view.queryByText(/Last frame/)).toBeNull();
  expect(view.queryByText('Connecting')).toBeNull();
  expect(view.queryByText('Reconnecting')).toBeNull();
  expect(view.getByLabelText('Connecting')).toBeTruthy();
  fireEvent(view.getByTestId('native-retained-preview'), 'frameState', {
    nativeEvent: { state: 'live', capturedAt: 1_790_000_000_001, streamURL: 'old-stream' },
  });
  expect(view.getByTestId('retained-preview-status')).toBeTruthy();
  expect(onPresentationState).not.toHaveBeenCalled();
  fireEvent(view.getByTestId('native-retained-preview'), 'frameState', {
    nativeEvent: { state: 'live', capturedAt: 1_790_000_000_002, streamURL: 'stream-1' },
  });
  expect(view.queryByTestId('retained-preview-status')).toBeNull();
  expect(onPresentationState).toHaveBeenCalledWith('stream-1', true);
});

it('leaves the retained native image unobstructed after the viewing session ends', () => {
  const view = render(wrap(<RetainedLivePreview camera={camera} session={session} decision={active} />));
  fireEvent(view.getByTestId('native-retained-preview'), 'frameState', {
    nativeEvent: { state: 'last-frame', streamURL: undefined },
  });
  view.rerender(wrap(<RetainedLivePreview camera={camera} session={{ status: 'relay-time-up' }} decision={active} />));
  expect(view.getByTestId('native-retained-preview')).toBeTruthy();
  expect(view.queryByTestId('retained-preview-status')).toBeNull();
});

it('keeps the picture scope for the same signed-in person across distinct sessions', () => {
  const first = render(wrap(<Text>First session</Text>));
  const [firstAuthority, firstScope] = pool.activatePreviewFrames.mock.calls[0];
  first.unmount();
  const next = render(
    <ServicesProvider value={{ ...services, session: { ...services.session, sessionId: 'fresh-session' } } as never}>
      <RetainedFrameAuthority><Text>Second session</Text></RetainedFrameAuthority>
    </ServicesProvider>,
  );
  const [secondAuthority, secondScope] = pool.activatePreviewFrames.mock.calls[1];
  expect(pool.clearPreviewFrames).toHaveBeenCalledWith(firstAuthority);
  expect(firstScope).toBeTruthy();
  expect(secondScope).toBe(firstScope);
  expect(secondAuthority).not.toBe(firstAuthority);
  next.rerender(
    <ServicesProvider value={{ ...services, session: { ...services.session, principalId: 'another-person' } } as never}>
      <RetainedFrameAuthority><Text>Another account</Text></RetainedFrameAuthority>
    </ServicesProvider>,
  );
  expect(pool.activatePreviewFrames.mock.calls[2][1]).not.toBe(firstScope);
});

it('removes cached media immediately when permission disappears', () => {
  const view = render(wrap(<RetainedLivePreview camera={camera} session={session} decision={active} />));
  fireEvent(view.getByTestId('native-retained-preview'), 'frameState', {
    nativeEvent: { state: 'last-frame', capturedAt: 1_790_000_000_000 },
  });
  view.rerender(wrap(<RetainedLivePreview camera={camera} session={session} decision={{ active: false, reason: 'not-permitted' }} />));
  expect(view.queryByTestId('native-retained-preview')).toBeNull();
  expect(view.queryByTestId('retained-preview-time')).toBeNull();
  expect(NativeModules.VeyvizPreviewCache.evict).toHaveBeenCalledWith(expect.any(String), camera.cameraId);
});

it('restarts authorization and suppresses the previous stream across site and permission changes', async () => {
  function Probe() {
    const value = useLiveVideoSession({ camera, active: true });
    return <Text testID="stream">{value.streamUrl ?? 'no-stream'}</Text>;
  }
  const view = render(wrap(<Probe />));
  await act(async () => { await Promise.resolve(); });
  expect(view.getByText('decoded-old-authority')).toBeTruthy();
  pool.start.mockImplementation(() => new Promise(() => {}));
  mockScope = { kind: 'site', siteId: 'second-site' };
  view.rerender(wrap(<Probe />));
  expect(view.getByText('no-stream')).toBeTruthy();
  expect(pool.stop).toHaveBeenCalledTimes(1);
  expect(pool.start).toHaveBeenCalledTimes(2);
  view.rerender(wrap(<Probe />, 'revision-b'));
  expect(view.getByText('no-stream')).toBeTruthy();
  expect(pool.stop).toHaveBeenCalledTimes(2);
  expect(pool.start).toHaveBeenCalledTimes(3);
  expect(pool.clearPreviewFrames).toHaveBeenCalledTimes(2);
  view.unmount();
});

it('masks camera A immediately when a mounted caller is recycled for another resource', async () => {
  function Probe({ selected }: { selected: LiveCamera }) {
    const value = useLiveVideoSession({ camera: selected, active: true });
    return <Text>{value.streamUrl ?? 'no-stream'}</Text>;
  }
  const view = render(wrap(<Probe selected={camera} />));
  await act(async () => { await Promise.resolve(); });
  expect(view.getByText('decoded-old-authority')).toBeTruthy();
  pool.start.mockImplementation(() => new Promise(() => {}));
  view.rerender(wrap(<Probe selected={{ ...camera, resourceId: 'different-resource' }} />));
  expect(view.getByText('no-stream')).toBeTruthy();
  expect(pool.start).toHaveBeenCalledTimes(2);
  expect(pool.stop).toHaveBeenCalledTimes(1);
  view.unmount();
});

it('bounds a decoded stream that never reaches the native surface', async () => {
  jest.useFakeTimers();
  function Probe() {
    const value = useLiveVideoSession({ camera, active: true });
    return <Text>{value.status}</Text>;
  }
  const view = render(wrap(<Probe />));
  try {
    await act(async () => { await Promise.resolve(); });
    expect(view.getByText('connecting')).toBeTruthy();
    await act(async () => { jest.advanceTimersByTime(10_000); });
    expect(view.getByText('unavailable')).toBeTruthy();
    await act(async () => { jest.advanceTimersByTime(1000); });
    await act(async () => { await Promise.resolve(); });
    expect(pool.start).toHaveBeenCalledTimes(2);
    await act(async () => { jest.advanceTimersByTime(60_000); });
    expect(pool.start).toHaveBeenCalledTimes(2);
    expect(view.getByText('unavailable')).toBeTruthy();
  } finally { view.unmount(); jest.useRealTimers(); }
});

it('reports Live only after presentation and cancels the presentation deadline', async () => {
  jest.useFakeTimers();
  function Probe() {
    const value = useLiveVideoSession({ camera, active: true });
    return <Text onPress={() => value.onPresentationState?.(value.streamUrl ?? '', true)}>{value.status}</Text>;
  }
  const view = render(wrap(<Probe />));
  try {
    await act(async () => { await Promise.resolve(); });
    fireEvent.press(view.getByText('connecting'));
    expect(view.getByText('live')).toBeTruthy();
    await act(async () => { jest.advanceTimersByTime(30_000); });
    expect(view.getByText('live')).toBeTruthy();
    expect(pool.start).toHaveBeenCalledTimes(1);
  } finally { view.unmount(); jest.useRealTimers(); }
});
