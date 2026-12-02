// apps/mobile/tests/render/v2/live-navigator.render.test.tsx
import React from 'react';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { BackHandler, Modal, Text } from 'react-native';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';

// useConnectivity loads this lazily; the installed native module has no native
// side under jest, so it is stubbed to report "online" rather than throwing
// partway through every fetch.
const mockConnectivityListeners = new Set<(state: { isConnected: boolean; isInternetReachable: boolean }) => void>();
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  addEventListener: (listener: (state: { isConnected: boolean; isInternetReachable: boolean }) => void) => {
    mockConnectivityListeners.add(listener);
    return () => { mockConnectivityListeners.delete(listener); };
  },
  fetch: () => Promise.resolve({ isConnected: true, isInternetReachable: true }),
}));

// The video session is the one thing these tests cannot honestly run: it negotiates a
// real peer connection to a live agent. Mocking it is what lets the overlay's state be
// asserted at all - and every assertion below is about the state that session reports,
// never about a picture this suite pretends arrived.
const mockVideoSession = {
  status: 'connecting' as string,
  streamUrl: undefined as string | undefined,
  startupSlow: false,
};
const mockUseLiveVideoSession = jest.fn(({ active }: { active: boolean }) =>
  active ? mockVideoSession : { status: 'idle' },
);
jest.mock('../../../src/redesign-v2/live/useLiveVideoSession', () => ({
  useLiveVideoSession: (input: { active: boolean }) => mockUseLiveVideoSession(input),
}));

// The video view itself is a native component with no JS side under jest. What is
// asserted below is the state the owner reads, never the pixels, so it stands in as a
// plain box - and its presence proves the stream reached a real surface rather than an
// <Image> holding a one-frame-per-second still.
jest.mock('react-native-webrtc', () => ({ RTCView: 'RTCView' }));

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { RawLiveVideoView } from '../../../src/native/media/NativeLiveVideoSurface';
import LiveNavigator from '../../../src/redesign-v2/live/LiveNavigator';
import LiveTab from '../../../src/redesign-v2/navigation/tabs/LiveTab';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

function apiResult<T>(data: T) {
  return Promise.resolve({ ok: true as const, data, meta: {} });
}

// The live-cameras payload as mobile-live.service.ts builds it: it carries
// `name` and `zoneLabel`, and no timestamp of any kind.
const LIVE_ROWS = [
  {
    id: 'camera-1',
    cameraId: 'cam-01',
    agentId: 'agent-1',
    name: 'Loading Dock C',
    siteId: 'site-1',
    zoneLabel: 'Loading bay',
    status: 'online',
  },
  {
    id: 'camera-2',
    cameraId: 'cam-02',
    name: 'Side Gate',
    siteId: 'site-1',
    zoneLabel: 'Entrance',
    status: 'online',
  },
];

const api = {
  getLiveGroups: jest.fn((_session?: unknown, _query?: { siteId?: string }) => apiResult(LIVE_ROWS)),
  getCameraDetail: jest.fn(() => apiResult(LIVE_ROWS[0])),
  listSites: jest.fn(() => apiResult([{ id: 'site-1', name: 'Apex Warehouse' }])),
  listZones: jest.fn(() => apiResult([])),
  getAlerts: jest.fn(() => apiResult([])),
  getRecordings: jest.fn(() => apiResult([])),
};

// The bounded pool the tiles and the overlay now play through. The hook above is
// mocked, so nothing here is ever called - it exists so an unmocked path fails loudly
// rather than on undefined.
const livePool = {
  start: jest.fn(() => Promise.resolve({ ok: true as const, data: {}, meta: {} })),
  stop: jest.fn(),
  stopAll: jest.fn(),
  size: jest.fn(() => 0),
};

const services = {
  api,
  livePool,
  session: {},
  names: { camera: new Map(), site: new Map([['site-1', 'Apex Warehouse']]), zone: new Map() },
  sites: [{ id: 'site-1', name: 'Apex Warehouse' }],
  workspaces: [{ tenantId: 'tenant-1', displayLabel: 'Mehta Group' }],
  activeWorkspaceId: 'tenant-1',
  accountLabel: 'Rajan Mehta',
  onOpenAccount: jest.fn(),
  onRequestReauth: jest.fn(),
};

function tree(activeWorkspaceId = 'tenant-1', initialState?: object, checkingForegroundAccess = false) {
  return (
    <ThemeProvider scheme="light">
      <ServicesProvider value={{ ...services, activeWorkspaceId, checkingForegroundAccess } as never}>
        <CapabilityProvider granted={['live', 'recordings']}>
          <ScopeProvider>
            <NavigationContainer initialState={initialState as never}>
              <LiveNavigator />
            </NavigationContainer>
          </ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>
  );
}

function wrap(initialState?: object) {
  return render(tree('tenant-1', initialState));
}

const Tabs = createBottomTabNavigator();
function HomeDestination() { return <Text>Retained Home destination</Text>; }
function AlertsDestination() { return <Text>Retained Alerts destination</Text>; }

function wrapTabs(returnTab: 'Home' | 'Alerts', initiallyFocused = true) {
  const navigation = createNavigationContainerRef();
  const view = render(
    <ThemeProvider scheme="light">
      <ServicesProvider value={services as never}>
        <CapabilityProvider granted={['live', 'recordings']}>
          <ScopeProvider>
            <NavigationContainer ref={navigation} initialState={{ index: initiallyFocused ? 1 : 0, routes: [
              { name: 'Home' },
              { name: 'Live', state: { index: 0, routes: [{ name: 'LiveGrid', params: { openCameraId: 'cam-01', returnTab } }] } },
              { name: 'Alerts' },
            ] } as never}>
              <Tabs.Navigator screenOptions={{ headerShown: false, lazy: false }}>
                <Tabs.Screen name="Home" component={HomeDestination} />
                <Tabs.Screen name="Live" component={LiveNavigator} />
                <Tabs.Screen name="Alerts" component={AlertsDestination} />
              </Tabs.Navigator>
            </NavigationContainer>
          </ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );
  return { view, navigation };
}

beforeEach(() => {
  mockVideoSession.status = 'connecting';
  mockVideoSession.startupSlow = false;
  mockVideoSession.streamUrl = undefined;
  mockUseLiveVideoSession.mockClear();
  api.getLiveGroups.mockClear();
  api.getLiveGroups.mockImplementation(() => apiResult(LIVE_ROWS));
  api.getCameraDetail.mockImplementation(() => apiResult(LIVE_ROWS[0]));
});

// Nothing is folded on arrival any more - the product owner overruled the
// collapsed-by-default tree, so a camera is on screen the moment the tab has
// loaded and no test has to open anything to reach one. This waits for the load
// rather than pressing through it.
//
// Deliberately matched on the camera's own name: the site heading and the tiles
// underneath it both answer to "Apex Warehouse" now that the tiles are drawn,
// and a role query on the site name alone finds several buttons.
async function showCameras(view: ReturnType<typeof wrap>) {
  await waitFor(() => expect(view.getByRole('button', { name: /Loading Dock C/ })).toBeTruthy());
}

function fullscreenSurfaces(view: ReturnType<typeof wrap>) {
  return view.UNSAFE_queryAllByType(RawLiveVideoView).filter((surface) => surface.props.objectFit === 'contain');
}

function fullscreenConnecting(view: ReturnType<typeof wrap>) {
  const videoArea = view.getByTestId('fullscreen-top-row').parent;
  return videoArea ? within(videoArea).queryByText('Connecting') : null;
}

describe('LiveNavigator', () => {
  it.each(['Home', 'Alerts'] as const)('consumes an exact camera intent once and closes back to %s', async (returnTab) => {
    const { view, navigation } = wrapTabs(returnTab);
    await waitFor(() => expect(view.getByLabelText('Exit fullscreen')).toBeTruthy());
    const rootState = navigation.getRootState();
    const live = rootState.routes.find(route => route.name === 'Live');
    const grid = live?.state?.routes.find(route => route.name === 'LiveGrid');
    expect(grid?.params).toEqual(expect.objectContaining({ openCameraId: undefined, returnTab }));
    fireEvent.press(view.getByLabelText('Exit fullscreen'));
    await waitFor(() => expect(view.getByText(`Retained ${returnTab} destination`)).toBeTruthy());
    expect(navigation.getCurrentRoute()?.name).toBe(returnTab);
    const callsAfterClose = api.getLiveGroups.mock.calls.length;
    await act(async () => navigation.navigate('Live'));
    await showCameras(view);
    expect(view.queryByLabelText('Exit fullscreen')).toBeNull();
    expect(api.getLiveGroups.mock.calls.length).toBe(callsAfterClose);
  });

  it('keeps a camera intent pending while Live is blurred, then consumes it on focus', async () => {
    const { view, navigation } = wrapTabs('Home', false);
    await waitFor(() => expect(api.getLiveGroups).toHaveBeenCalled());
    expect(navigation.getCurrentRoute()?.name).toBe('Home');
    expect(view.queryByLabelText('Exit fullscreen')).toBeNull();
    const live = navigation.getRootState().routes.find(route => route.name === 'Live');
    expect(live?.state?.routes.find(route => route.name === 'LiveGrid')?.params).toEqual(expect.objectContaining({ openCameraId: 'cam-01' }));
    await act(async () => navigation.navigate('Live'));
    await waitFor(() => expect(view.getByLabelText('Exit fullscreen')).toBeTruthy());
    fireEvent.press(view.getByLabelText('Exit fullscreen'));
    await waitFor(() => expect(navigation.getCurrentRoute()?.name).toBe('Home'));
  });

  it.each(['Home', 'Alerts'] as const)('camera Details carries its %s origin into focused hardware Back', async (returnTab) => {
    const listener = jest.spyOn(BackHandler, 'addEventListener');
    try {
      const { view, navigation } = wrapTabs(returnTab);
      await waitFor(() => expect(view.getByLabelText('Exit fullscreen')).toBeTruthy());
      const registrationsBeforeDetails = listener.mock.calls.length;
      fireEvent.press(view.getByRole('button', { name: 'Details' }));
      await waitFor(() => expect(view.getByRole('button', { name: 'Go back' })).toBeTruthy());
      const handler = listener.mock.calls.slice(registrationsBeforeDetails).find(([event]) => event === 'hardwareBackPress')?.[1];
      expect(handler).toBeDefined();
      act(() => expect(handler?.()).toBe(true));
      await waitFor(() => expect(view.getByText(`Retained ${returnTab} destination`)).toBeTruthy());
      expect(navigation.getCurrentRoute()?.name).toBe(returnTab);
      view.unmount();
    } finally {
      listener.mockRestore();
    }
  });

  it('a new online route intent replaces a remembered zone filter and can clear to every camera', async () => {
    api.getLiveGroups.mockImplementation(() => apiResult([LIVE_ROWS[0], { ...LIVE_ROWS[1], status: 'offline' }]));
    const { view, navigation } = wrapTabs('Home');
    await waitFor(() => expect(view.getByLabelText('Exit fullscreen')).toBeTruthy());
    fireEvent.press(view.getByLabelText('Exit fullscreen'));
    await act(async () => navigation.navigate('Live'));
    await showCameras(view);
    fireEvent.press(view.getByRole('button', { name: 'Filter cameras' }));
    fireEvent.press(view.getByRole('button', { name: 'Entrance' }));
    fireEvent.press(view.getByRole('button', { name: 'Apply filters' }));
    expect(view.queryByText('Loading Dock C')).toBeNull();
    await act(async () => navigation.navigate('Live', { screen: 'LiveGrid', params: { siteId: 'site-1', cameraHealth: 'online' }, initial: false }));
    await waitFor(() => expect(view.getByText('Loading Dock C')).toBeTruthy());
    expect(view.queryByText('Side Gate')).toBeNull();
    fireEvent.press(view.getByRole('button', { name: 'Show all cameras' }));
    await waitFor(() => expect(view.getByText('Side Gate')).toBeTruthy());
    expect(view.getByText('Loading Dock C')).toBeTruthy();
    expect(view.queryByTestId('live-filter-active-dot')).toBeNull();
  });

  it('closes a fullscreen camera when the workspace changes under the mounted navigator', async () => {
    const view = wrap();
    await showCameras(view);
    fireEvent.press(view.getByRole('button', { name: /Loading Dock C/ }));
    await waitFor(() => expect(view.getByLabelText('Exit fullscreen')).toBeTruthy());

    view.rerender(tree('tenant-2'));
    await waitFor(() => expect(view.queryByLabelText('Exit fullscreen')).toBeNull());
    expect(fullscreenSurfaces(view)).toHaveLength(0);
    view.rerender(tree('tenant-1'));
    expect(view.queryByLabelText('Exit fullscreen')).toBeNull();
  });

  it('closes fullscreen after reconnect returns a camera-list denial', async () => {
    const view = wrap();
    await showCameras(view);
    fireEvent.press(view.getByRole('button', { name: /Loading Dock C/ }));
    await waitFor(() => expect(view.getByLabelText('Exit fullscreen')).toBeTruthy());

    api.getLiveGroups.mockImplementation(() => Promise.resolve({
      ok: false, error: { status: 403, code: 'HTTP_403', message: 'Forbidden', retryable: false },
    }) as never);
    const reads = api.getLiveGroups.mock.calls.length;
    await act(async () => {
      for (const listener of mockConnectivityListeners) listener({ isConnected: false, isInternetReachable: false });
    });
    await act(async () => {
      for (const listener of mockConnectivityListeners) listener({ isConnected: true, isInternetReachable: true });
    });
    await waitFor(() => expect(api.getLiveGroups.mock.calls.length).toBeGreaterThan(reads));
    await waitFor(() => expect(view.queryByLabelText('Exit fullscreen')).toBeNull());
    expect(fullscreenSurfaces(view)).toHaveLength(0);
  });

  it('unmounts the native fullscreen modal until foreground access has been checked', async () => {
    const view = wrap();
    await showCameras(view);
    fireEvent.press(view.getByRole('button', { name: /Loading Dock C/ }));
    await waitFor(() => expect(view.getByLabelText('Exit fullscreen')).toBeTruthy());
    const closeFullscreen = view.UNSAFE_queryAllByType(Modal).find(modal => modal.props.visible)?.props.onRequestClose;
    expect(closeFullscreen).toBeDefined();

    view.rerender(tree('tenant-1', undefined, true));
    expect(view.UNSAFE_queryAllByType(Modal).some(modal => modal.props.onRequestClose === closeFullscreen)).toBe(false);
    expect(fullscreenSurfaces(view)).toHaveLength(0);

    view.rerender(tree());
    await showCameras(view);
    expect(view.queryByLabelText('Exit fullscreen')).toBeNull();
    fireEvent.press(view.getByRole('button', { name: /Loading Dock C/ }));
    expect(await view.findByLabelText('Exit fullscreen')).toBeTruthy();
  });

  it('ignores a deep-link camera lookup that completes after the workspace changes', async () => {
    type LookupResult = { ok: true; data: typeof LIVE_ROWS; meta: object };
    let finishLookup!: (result: LookupResult) => void;
    const pendingLookup = new Promise<LookupResult>((resolve) => {
      finishLookup = resolve;
    });
    // Grid and deep-link playback both ask for the unscoped live list. Camera
    // detail now also checks this camera's site health before exposing its
    // action; that scoped read must not consume the deferred playback answer.
    let unscopedReads = 0;
    api.getLiveGroups.mockImplementation((_session?: unknown, query?: { siteId?: string }) => {
      if (query?.siteId === 'site-1') return apiResult([]);
      unscopedReads += 1;
      return unscopedReads === 2 ? pendingLookup : apiResult([]);
    });
    const initialState = {
      routes: [{ name: 'LiveGrid' }, { name: 'CameraDetail', params: { cameraId: 'cam-01' } }],
      index: 1,
    };
    const view = wrap(initialState);
    fireEvent.press(await waitFor(() => view.getByRole('button', { name: 'Open live view' })));
    await waitFor(() => expect(view.getByText('Opening live view…')).toBeTruthy());
    expect(api.getLiveGroups).toHaveBeenCalledWith({}, { siteId: 'site-1' });

    view.rerender(tree('tenant-2', initialState));
    await waitFor(() => expect(view.queryByText('Opening live view…')).toBeNull());
    await act(async () => finishLookup({ ok: true, data: LIVE_ROWS, meta: {} }));
    expect(view.queryByLabelText('Exit fullscreen')).toBeNull();
    expect(view.queryByText('Opening live view…')).toBeNull();
  });

  it('is the default export the tab entry file re-exports', () => {
    // LiveTab.tsx is `export { default } from '../../live/LiveNavigator'`. A
    // named export alone makes that undefined, the tab silently keeps its
    // placeholder, and every other test here still passes because they mount
    // the navigator directly and never go through AppTabs.
    expect(LiveTab).toBe(LiveNavigator);
    // No props: AppTabs renders it bare, so anything it expected would arrive
    // undefined - which is how a site switcher once shipped permanently empty.
    expect(LiveNavigator.length).toBe(0);
  });

  it('renders the real payload as named cameras grouped by the zone the row carries', async () => {
    const view = wrap();
    await showCameras(view);
    // The row's own name, not the id the endpoint falls back to.
    await waitFor(() => expect(view.getByText('Loading Dock C')).toBeTruthy());
    // zoneLabel, not zoneName: reading the wrong key put every camera in the
    // estate under "Other cameras" while the real zone name sat unread. The
    // zone heading itself renders upper-cased (LiveGridScreen's own zone-row
    // styling), so match case-insensitively rather than the raw payload case.
    expect(view.getByText(/^Loading bay$/i)).toBeTruthy();
    expect(view.getByText(/^Entrance$/i)).toBeTruthy();
    expect(view.queryByText('Other cameras')).toBeNull();
    expect(view.queryByText('cam-01')).toBeNull();
    expect(view.queryByText('camera-1')).toBeNull();
  });

  it('opens fullscreen as an overlay, not as a pushed screen that leaves the tab bar up', async () => {
    const view = wrap();
    await showCameras(view);
    await waitFor(() => expect(view.getByText('Loading Dock C')).toBeTruthy());
    expect(view.queryByLabelText('Exit fullscreen')).toBeNull();

    fireEvent.press(view.getByRole('button', { name: /Loading Dock C/ }));

    // The overlay's own chrome: an exit, and the design's three actions.
    await waitFor(() => expect(view.getByLabelText('Exit fullscreen')).toBeTruthy());
    expect(view.getByRole('button', { name: 'Recordings' })).toBeTruthy();
    expect(view.getByRole('button', { name: 'Alerts' })).toBeTruthy();
    expect(view.getByRole('button', { name: 'Details' })).toBeTruthy();

    // The grid is still underneath, because fullscreen is a Modal over it
    // rather than a route that replaced it.
    expect(view.getByText('Search cameras or sites')).toBeTruthy();
  });

  it('never claims LIVE without a frame: the overlay reads the socket, not the camera health', async () => {
    // The camera reports status: 'online'. The overlay must not inherit that -
    // nothing has connected yet, and a LIVE badge over a black rectangle is the
    // exact lie this screen exists to avoid.
    const view = wrap();
    await showCameras(view);
    await waitFor(() => expect(view.getByText('Loading Dock C')).toBeTruthy());
    fireEvent.press(view.getByRole('button', { name: /Loading Dock C/ }));

    await waitFor(() => expect(view.getAllByText('Connecting').length).toBeGreaterThan(0));
    expect(fullscreenSurfaces(view)).toHaveLength(1);
    expect(view.queryByText('LIVE')).toBeNull();
  });

  it('keeps delayed-start feedback while connecting without a transport badge', async () => {
    mockVideoSession.startupSlow = true;
    const view = wrap();
    await showCameras(view);
    fireEvent.press(view.getByRole('button', { name: /Loading Dock C/ }));
    await waitFor(() => expect(view.getByLabelText('Exit fullscreen')).toBeTruthy());
    expect(view.getByText('Taking longer than expected')).toBeTruthy();
    expect(fullscreenConnecting(view)).toBeTruthy();
    expect(view.queryByText('Connection mode unknown')).toBeNull();
    expect(view.queryByText('LIVE')).toBeNull();
    fireEvent.press(view.getByLabelText('Exit fullscreen'));
    await waitFor(() => expect(view.queryByText('Taking longer than expected')).toBeNull());
  });
  it('keeps recovery and retry feedback without a transport badge', async () => {
    mockVideoSession.status = 'stale';
    mockVideoSession.streamUrl = 'recovering-stream';
    const view = wrap();
    await showCameras(view);
    fireEvent.press(view.getByRole('button', { name: /Loading Dock C/ }));
    await waitFor(() => expect(view.getByLabelText('Try again')).toBeTruthy());
    expect(view.getByText('Reconnecting')).toBeTruthy();
    expect(view.queryByText('Connection mode unknown')).toBeNull();
    expect(view.queryByText('LIVE')).toBeNull();
    const attempt = mockUseLiveVideoSession.mock.calls[mockUseLiveVideoSession.mock.calls.length - 1]?.[0] as unknown as { attempt: number };
    fireEvent.press(view.getByLabelText('Try again'));
    expect(mockUseLiveVideoSession).toHaveBeenLastCalledWith(
      expect.objectContaining({ attempt: attempt.attempt + 1, active: true }));
    fireEvent.press(view.getByLabelText('Exit fullscreen'));
    await waitFor(() => expect(view.queryByLabelText('Exit fullscreen')).toBeNull());
    expect(view.getByText('Search cameras or sites')).toBeTruthy();
  });
  it('says Live view not available for a camera with no agent id, and offers no retry', async () => {
    // Side Gate has no agentId, so this client cannot stream it at all. That is
    // a gap on our side, not a camera fault - it must never read "Camera
    // unavailable", and Try again cannot fix it so it is not offered.
    const view = wrap();
    await showCameras(view);
    await waitFor(() => expect(view.getByText('Side Gate')).toBeTruthy());
    const before = view.getAllByText('Live view not available').length;

    fireEvent.press(view.getByRole('button', { name: /Side Gate/ }));

    await waitFor(() =>
      expect(view.getAllByText('Live view not available').length).toBe(before + 1),
    );
    expect(view.queryByText('Camera unavailable')).toBeNull();
    expect(view.queryByLabelText('Try again')).toBeNull();
    expect(fullscreenSurfaces(view)).toHaveLength(0);
    expect(fullscreenConnecting(view)).toBeNull();
    expect(mockUseLiveVideoSession).toHaveBeenLastCalledWith(expect.objectContaining({ active: false }));
  });

  it('offers Try again only when a real session failed', async () => {
    mockVideoSession.status = 'unavailable';
    const view = wrap();
    await showCameras(view);
    await waitFor(() => expect(view.getByText('Loading Dock C')).toBeTruthy());
    fireEvent.press(view.getByRole('button', { name: /Loading Dock C/ }));

    await waitFor(() => expect(view.getByLabelText('Try again')).toBeTruthy());
    expect(fullscreenSurfaces(view)).toHaveLength(0);
    expect(fullscreenConnecting(view)).toBeNull();
    fireEvent.press(view.getByLabelText('Try again'));
    // A retry rebuilds the session rather than re-rendering a dead one, so the
    // overlay is still there afterwards.
    expect(view.getByLabelText('Exit fullscreen')).toBeTruthy();
  });

  it('leaves fullscreen for camera detail when Details is pressed', async () => {
    const view = wrap();
    await showCameras(view);
    await waitFor(() => expect(view.getByText('Loading Dock C')).toBeTruthy());
    fireEvent.press(view.getByRole('button', { name: /Loading Dock C/ }));
    await waitFor(() => expect(view.getByLabelText('Exit fullscreen')).toBeTruthy());

    fireEvent.press(view.getByRole('button', { name: 'Details' }));

    await waitFor(() => expect(view.getByRole('button', { name: 'Open live view' })).toBeTruthy());
    // The overlay closed; it did not stay stacked behind the detail screen
    // holding its socket open.
    expect(view.queryByLabelText('Exit fullscreen')).toBeNull();
  });

  it('shows the picture, and says LIVE, once the video session actually carries one', async () => {
    // The whole point of the tab. Before this the only render path was a one-frame-
    // per-second still drawn in an <Image> and labelled LIVE, so the tile said Live
    // over a picture that never moved - or, on the device, never arrived at all.
    mockVideoSession.status = 'live';
    mockVideoSession.streamUrl = 'veyviz-stream-handle-1';
    const view = wrap();
    await showCameras(view);
    await waitFor(() => expect(view.getByText('Loading Dock C')).toBeTruthy());
    fireEvent.press(view.getByRole('button', { name: /Loading Dock C/ }));

    await waitFor(() => expect(view.getByText('LIVE')).toBeTruthy());
    expect(fullscreenSurfaces(view)).toHaveLength(1);
    expect(view.queryByText('Connection mode unknown')).toBeNull();
    expect(view.queryByText('Connecting')).toBeNull();
    expect(view.queryByText('Camera unavailable')).toBeNull();
  });

  it('a video connection of ours that fails never tells the owner their camera is down', async () => {
    // Loading Dock C reports status online. A failure inside this phone's own video
    // transport must not be announced as a broken camera - that is a false alarm in a
    // product whose entire job is raising true ones.
    mockVideoSession.status = 'unavailable';
    const view = wrap();
    await showCameras(view);
    await waitFor(() => expect(view.getByText('Loading Dock C')).toBeTruthy());
    fireEvent.press(view.getByRole('button', { name: /Loading Dock C/ }));

    await waitFor(() => expect(view.getByText('Unable to connect right now')).toBeTruthy());
    expect(view.queryByText('Camera unavailable')).toBeNull();
  });

  it('a camera reached by deep link can still be played: its agent id is looked up', async () => {
    // The flat camera row carries no agent id at all - it exists only on the live
    // endpoint. Settling for the flat row meant a deep link or a notification tap
    // opened a camera that could never stream, and the overlay told the owner "Live
    // view not available" about a camera that plays perfectly from the Live tab.
    api.getLiveGroups.mockImplementationOnce(() => apiResult([]));
    api.getCameraDetail.mockImplementationOnce(() =>
      apiResult({
        id: 'camera-1',
        cameraId: 'cam-01',
        name: 'Loading Dock C',
        siteId: 'site-1',
        status: 'online',
      }),
    );
    const view = wrap({
      routes: [{ name: 'LiveGrid' }, { name: 'CameraDetail', params: { cameraId: 'cam-01' } }],
      index: 1,
    });

    await waitFor(() => expect(view.getByRole('button', { name: 'Open live view' })).toBeTruthy());
    fireEvent.press(view.getByRole('button', { name: 'Open live view' }));

    await waitFor(() => expect(view.getByLabelText('Exit fullscreen')).toBeTruthy());
    expect(view.queryByText('Live view not available')).toBeNull();
    expect(view.getAllByText('Connecting').length).toBeGreaterThan(0);
  });

  it('camera detail opens on the camera, with a play control, not on a line of text', async () => {
    // Design screen C3 leads with the camera's own frame and a play control. The
    // screen used to lead with its location line and hide the only way to see the
    // camera behind three sections of list.
    const view = wrap({
      routes: [{ name: 'LiveGrid' }, { name: 'CameraDetail', params: { cameraId: 'cam-01' } }],
      index: 1,
    });

    await waitFor(() => expect(view.getByLabelText('Play live view')).toBeTruthy());
    fireEvent.press(view.getByLabelText('Play live view'));
    await waitFor(() => expect(view.getByLabelText('Exit fullscreen')).toBeTruthy());
  });

  it('says so when play finds nothing, instead of leaving the phone unchanged', async () => {
    // Two network round trips used to run behind a press that changed nothing on
    // screen, and said nothing when they came back empty - so pressing play on a
    // camera opened from a notification looked like a phone ignoring the owner.
    api.getLiveGroups.mockImplementation(() => apiResult([]));
    api.getCameraDetail
      .mockImplementationOnce(() =>
        apiResult({
          id: 'camera-1',
          cameraId: 'cam-01',
          name: 'Loading Dock C',
          siteId: 'site-1',
          status: 'online',
        }),
      )
      .mockImplementation(
        () =>
          Promise.resolve({
            ok: false,
            error: { code: 'MOBILE_UPSTREAM_FAILED', message: 'no', retryable: true },
            meta: {},
          }) as never,
      );
    const view = wrap({
      routes: [{ name: 'LiveGrid' }, { name: 'CameraDetail', params: { cameraId: 'cam-01' } }],
      index: 1,
    });

    await waitFor(() => expect(view.getByRole('button', { name: 'Open live view' })).toBeTruthy());
    fireEvent.press(view.getByRole('button', { name: 'Open live view' }));

    await waitFor(() => expect(view.getByText('Live view did not open')).toBeTruthy());
    // Never "we could not reach this camera": every failure on this path is the phone
    // failing to load a list, and an owner reading the old wording heard that their
    // camera was broken.
    expect(
      view.getByText(
        'We could not open the live view just now. This may be the connection rather than the camera.',
      ),
    ).toBeTruthy();
    // Both ways out are offered, and no black player is thrown open over the owner.
    expect(view.getByLabelText('Try again')).toBeTruthy();
    expect(view.getByLabelText('Close')).toBeTruthy();
    expect(view.queryByLabelText('Exit fullscreen')).toBeNull();
  });

  it('a dropped live-list request is offered as try again, not as a camera that has no live view', async () => {
    // The live list is the ONLY place a camera's agent id exists. When that request
    // itself failed, the app used to fall back to the detail row - which never carries
    // one - and open a player that announced "Live view not available": a permanent
    // answer, with nothing to press, about a camera that plays perfectly the moment the
    // list loads. A dropped request is not a capability answer.
    api.getLiveGroups.mockImplementation(
      () =>
        Promise.resolve({
          ok: false,
          error: { code: 'MOBILE_UPSTREAM_FAILED', message: 'no', retryable: true },
          meta: {},
        }) as never,
    );
    // The detail row as the wire really sends it: no agentId anywhere on it.
    api.getCameraDetail.mockImplementation(() =>
      apiResult({
        id: 'camera-1',
        cameraId: 'cam-01',
        name: 'Loading Dock C',
        siteId: 'site-1',
        status: 'online',
      }),
    );
    const view = wrap({
      routes: [{ name: 'LiveGrid' }, { name: 'CameraDetail', params: { cameraId: 'cam-01' } }],
      index: 1,
    });

    await waitFor(() => expect(view.getByRole('button', { name: 'Open live view' })).toBeTruthy());
    fireEvent.press(view.getByRole('button', { name: 'Open live view' }));

    await waitFor(() => expect(view.getByText('Live view did not open')).toBeTruthy());
    expect(view.getByLabelText('Try again')).toBeTruthy();
    // No player was opened over the owner to say the camera cannot be streamed.
    expect(view.queryByLabelText('Exit fullscreen')).toBeNull();
  });

  it('opens camera detail straight from route params, as a notification tap does', async () => {
    // The route arrives carrying a cameraId and nothing else: no tile was
    // tapped, so there is no navigator-local selection to read. Depending on
    // one meant every deep link and notification tap landed on a blank screen.
    const view = wrap({
      routes: [{ name: 'LiveGrid' }, { name: 'CameraDetail', params: { cameraId: 'cam-01' } }],
      index: 1,
    });

    await waitFor(() => expect(view.getByRole('button', { name: 'Open live view' })).toBeTruthy());
    expect(api.getCameraDetail).toHaveBeenCalled();
    // The human location chain, joined into one line - never the site id.
    expect(view.getByText(/Apex Warehouse/)).toBeTruthy();
    expect(view.queryByText(/site-1/)).toBeNull();
  });
});
