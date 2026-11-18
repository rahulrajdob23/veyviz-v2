// apps/mobile/tests/render/v2/live-grid.render.test.tsx
import React from 'react';
import { Dimensions, FlatList } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';

import { buildTheme, ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import * as scopeContext from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { LiveGridScreen } from '../../../src/redesign-v2/live/LiveGridScreen';
import type { LiveCamera } from '../../../src/redesign-v2/live/liveProjection';
import { RawLiveVideoView } from '../../../src/native/media/NativeLiveVideoSurface';
import { changeAppLanguage } from '../../../src/redesign-v2/i18n/translate';

// A camera actually streaming cannot be produced in a test environment, so the video
// session is stood in for. What is under test here is what the screen does with a
// session's reported state, never that a picture arrives - that can only be proven on a
// device.
const mockVideoSession = { status: 'live' as string, streamUrl: undefined as string | undefined };
jest.mock('../../../src/redesign-v2/live/useLiveVideoSession', () => ({
  useLiveVideoSession: ({ active }: { active: boolean }) =>
    active ? mockVideoSession : { status: 'idle' },
}));

const services = {
  sites: [{ id: 'site-1', name: 'Apex Warehouse' }],
  workspaces: [{ tenantId: 'tenant-1', displayLabel: 'Mehta Group' }],
  activeWorkspaceId: 'tenant-1',
  onOpenAccount: jest.fn(),
  // The pool the tiles now play through. Mocked at the hook above, so nothing here is
  // ever called - it exists so an unmocked path fails loudly rather than on undefined.
  livePool: {
    start: jest.fn(() => Promise.resolve({ ok: true, data: {}, meta: {} })),
    stop: jest.fn(),
    stopAll: jest.fn(),
    size: jest.fn(() => 0),
  },
};

const wrap = (node: React.ReactElement, overrides: Record<string, unknown> = {}) =>
  render(
    <ThemeProvider scheme="light">
      <ServicesProvider value={{ ...services, ...overrides } as never}>
        <ScopeProvider>{node}</ScopeProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );

function camera(overrides: Partial<LiveCamera>): LiveCamera {
  return {
    id: 'cam-1',
    cameraId: 'cam-1',
    resourceId: 'cam-1',
    agentId: 'agent-1',
    streamable: true,
    name: 'Loading Dock C',
    location: 'Apex Warehouse · Loading bay',
    site: 'Apex Warehouse',
    floor: null,
    zone: 'Loading bay',
    health: 'online',
    ...overrides,
  };
}

const baseProps = {
  search: '',
  onSearchChange: jest.fn(),
  onOpenCamera: jest.fn(),
  onRetry: jest.fn(),
};

beforeEach(() => {
  mockVideoSession.status = 'live';
  mockVideoSession.streamUrl = undefined;
});

type TileRow = { kind: string; key: string; cameras: Array<{ name: string }>; columns: number };

// How many tiles ride in one row depends on the screen width the test environment
// reports, so nothing below counts cameras by hand - it reads them off the rows the
// screen actually built.
const namesIn = (rows: TileRow[]) => rows.flatMap((row) => row.cameras.map((c) => c.name));

function tileRowsOf(list: { props: { data: unknown } }): TileRow[] {
  return (list.props.data as TileRow[]).filter((row) => row.kind === 'tiles');
}

// Stands in for the list reporting what is on screen, which only a real viewport can do.
// The screen asks FlatList two separate questions - which rows the owner is squarely
// looking at, and which are only peeking over the top or bottom edge - so a test has to
// answer both. Default: everything named is squarely on screen.
function reportOnScreen(
  list: { props: Record<string, unknown> },
  watching: TileRow[],
  peeking: TileRow[] = watching,
) {
  const pairs = list.props.viewabilityConfigCallbackPairs as Array<{
    onViewableItemsChanged: (report: { viewableItems: Array<{ key: string; item: TileRow }> }) => void;
  }>;
  act(() => {
    pairs[0].onViewableItemsChanged({ viewableItems: watching.map((item) => ({ key: item.key, item })) });
    pairs[1].onViewableItemsChanged({ viewableItems: peeking.map((item) => ({ key: item.key, item })) });
  });
}

describe('v2 LiveGridScreen', () => {
  let restoreFixtureWindow: (() => void) | undefined;

  afterEach(() => {
    restoreFixtureWindow?.();
    restoreFixtureWindow = undefined;
  });

  function mountAllFixtureRows() {
    const window = Dimensions.get('window');
    const screen = Dimensions.get('screen');
    const size = { width: 1200, height: 900, scale: 2, fontScale: 1 };
    // These stream-budget tests report every fixture row as on-screen.
    act(() => Dimensions.set({ window: size, screen: size }));
    restoreFixtureWindow = () => act(() => Dimensions.set({ window, screen }));
  }

  it('scrolls controls with the cameras and uses larger cards in a short wide window', () => {
    const window = Dimensions.get('window');
    const screen = Dimensions.get('screen');
    const landscape = { width: 840, height: 380, scale: 2, fontScale: 1 };
    const cameras = Array.from({ length: 6 }, (_, index) =>
      camera({ id: `wide-${index}`, cameraId: `wide-${index}`, name: `Camera ${index + 1}`, zone: index === 0 ? 'Entrance' : 'Kitchen' }));
    act(() => Dimensions.set({ window: landscape, screen: landscape }));
    try {
      const view = wrap(<LiveGridScreen {...baseProps} state={{ status: 'ready', data: cameras, error: null, truncated: null }} />);
      const list = view.UNSAFE_getByType(FlatList);
      expect(list.props.ListHeaderComponent).toBeTruthy();
      expect(view.getByRole('button', { name: 'Filter cameras' })).toBeTruthy();
      expect(tileRowsOf(list).map(row => [row.cameras.length, row.columns])).toEqual([[1, 1], [2, 2], [2, 2], [1, 2]]);
      fireEvent(list, 'layout', { nativeEvent: { layout: { width: 840, height: 230 } } });
      expect(view.getAllByTestId('camera-preview-media-frame')[0]).toHaveStyle({ maxHeight: 230 });
      const portrait = { ...landscape, width: 380, height: 840 };
      act(() => Dimensions.set({ window: portrait, screen: portrait }));
      expect(tileRowsOf(view.UNSAFE_getByType(FlatList)).map(row => [row.cameras.length, row.columns])).toEqual(Array.from({ length: 6 }, () => [1, 1]));
      view.unmount();
    } finally {
      act(() => Dimensions.set({ window, screen }));
    }
  });
  it('keeps collapsed tree state when existing data changes language', async () => {
    const onRetry = jest.fn();
    const view = wrap(<LiveGridScreen {...baseProps} onRetry={onRetry}
      state={{ status: 'ready', data: [camera({})], error: null, truncated: null }} />);
    fireEvent.press(view.getByLabelText('Apex Warehouse. 1 camera · all online.'));
    expect(tileRowsOf(view.UNSAFE_getByType(FlatList))).toHaveLength(0);
    try {
      await act(async () => { await changeAppLanguage('ar', 'ar-SA'); });
      expect(view.getByText('البث المباشر')).toBeTruthy();
      expect(tileRowsOf(view.UNSAFE_getByType(FlatList))).toHaveLength(0);
      fireEvent.press(view.getByRole('button', { name: 'البحث عن كاميرات أو مواقع' }));
      expect(view.getByLabelText('البحث عن كاميرات أو مواقع').props.value).toBe('');
      expect(onRetry).not.toHaveBeenCalled();
    } finally {
      await act(async () => { await changeAppLanguage('en', 'en-US'); });
    }
  });

  it('an online intent includes known online cameras only, and clearing returns offline and unknown rows', () => {
    const data = [
      camera({ id: 'online', cameraId: 'online', name: 'Online gate', health: 'online', healthState: 'status_unavailable' }),
      camera({ id: 'offline', cameraId: 'offline', name: 'Offline gate', health: 'offline' }),
      camera({ id: 'unknown', cameraId: 'unknown', name: 'Unreported gate', health: null }),
    ];
    function ControlledGrid() {
      const [cameraHealth, setCameraHealth] = React.useState<'online' | undefined>('online');
      return <LiveGridScreen {...baseProps} cameraHealth={cameraHealth} onClearCameraHealth={() => setCameraHealth(undefined)}
        state={{ status: 'ready', data, error: null, truncated: null }} />;
    }
    const view = wrap(<ControlledGrid />);
    expect(view.getByText('Online gate')).toBeTruthy();
    expect(view.queryByText('Offline gate')).toBeNull();
    expect(view.queryByText('Unreported gate')).toBeNull();
    expect(view.getByText('Site total: 3 cameras · 1 offline')).toBeTruthy();
    expect(view.getByRole('button', { name: /Online gate.*Streaming status unavailable/ })).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'Show all cameras' }));
    expect(view.getByText('Online gate')).toBeTruthy();
    expect(view.getByText('Offline gate')).toBeTruthy();
    expect(view.getByText('Unreported gate')).toBeTruthy();
    expect(view.getByText('3 cameras · 1 offline')).toBeTruthy();
    expect(view.queryByText('Site total: 3 cameras · 1 offline')).toBeNull();
    expect(view.queryByRole('button', { name: 'Show all cameras' })).toBeNull();
  });

  it('fits healthy video and names the actual site, floor and area below it', () => {
    mockVideoSession.streamUrl = 'local-stream';
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{
          status: 'ready',
          data: [camera({ floor: 'Level 1', healthState: 'streaming' })],
          error: null,
          truncated: null,
        }}
      />,
    );
    const list = view.UNSAFE_getByType(FlatList);
    reportOnScreen(list, tileRowsOf(list));
    expect(view.getByText('Level 1 · Loading bay · Apex Warehouse')).toBeTruthy();
    expect(view.getByRole('button', { name: /Loading Dock C.*Apex Warehouse.*Level 1.*Loading bay/ })).toBeTruthy();
    const media = view.UNSAFE_getByType(RawLiveVideoView);
    expect(media.props.objectFit).toBe('contain');
    expect(media.props.showConnectionBadge).toBe(false);
    expect(view.queryByText('Streaming')).toBeNull();
    expect(view.getAllByText('Live')).toHaveLength(1);
  });

  it('keeps distinct floor and zone context when search narrows a grouped camera', () => {
    const view = wrap(<LiveGridScreen {...baseProps} search="North camera"
      state={{ status: 'ready', data: [camera({ name: 'North camera 01', floor: 'Level 2', zone: 'North bay' })], error: null, truncated: null }} />);
    expect(view.getByText('Level 2 · North bay · Apex Warehouse')).toBeTruthy();
    const target = view.getByRole('button', { name: /North camera 01.*Apex Warehouse.*Level 2.*North bay/ });
    fireEvent.press(target);
    expect(baseProps.onOpenCamera).toHaveBeenCalledWith(expect.objectContaining({ name: 'North camera 01', floor: 'Level 2', zone: 'North bay' }));
  });

  it('keeps known place context for a camera without a named site group', () => {
    const view = wrap(<LiveGridScreen {...baseProps}
      state={{ status: 'ready', data: [camera({ site: null, floor: 'Level 3', zone: 'East bay' })], error: null, truncated: null }} />);
    expect(view.getByText('Level 3 · East bay')).toBeTruthy();
    expect(view.getByRole('button', { name: /Loading Dock C.*Level 3.*East bay/ })).toBeTruthy();
  });
  it('shows a connection placeholder rather than an empty native surface before a stream arrives', () => {
    mockVideoSession.status = 'connecting';
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{ status: 'ready', data: [camera({})], error: null, truncated: null }}
      />,
    );
    const list = view.UNSAFE_getByType(FlatList);
    reportOnScreen(list, tileRowsOf(list));
    expect(view.getByText('Connecting')).toBeTruthy();
    expect(view.UNSAFE_queryAllByType(RawLiveVideoView)).toHaveLength(0);
  });

  it('shows cameras before opening search and keeps search reachable from the toolbar', () => {
    const onSearchChange = jest.fn();
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        onSearchChange={onSearchChange}
        state={{ status: 'ready', data: [camera({})], error: null, truncated: null }}
      />,
    );
    const search = view.getByRole('button', { name: 'Search cameras or sites' });
    expect(search.props.accessibilityState.expanded).toBe(false);
    expect(view.getByTestId('live-camera-toolbar')).toBeTruthy();
    expect(view.getByRole('button', { name: 'Filter cameras' })).toBeTruthy();
    fireEvent.press(search);
    fireEvent.changeText(view.getByLabelText('Search cameras or sites'), 'entrance');
    expect(onSearchChange).toHaveBeenCalledWith('entrance');
    fireEvent.press(view.getByRole('button', { name: 'Clear search' }));
    expect(onSearchChange).toHaveBeenLastCalledWith('');
    expect(view.getByRole('button', { name: 'Search cameras or sites' }).props.accessibilityState.expanded).toBe(false);
  });

  it('leads the subtitle with the business name, never the tenant id', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{ status: 'ready', data: [camera({})], error: null, truncated: null }}
      />,
    );
    expect(view.getByText('Mehta Group · 1 of 1 online')).toBeTruthy();
    expect(view.queryByText(/tenant-1/)).toBeNull();
  });

  // These three used to expect an "All businesses" segment between the business name and
  // the count, copied from the design's Live header (markup line 319: "Mehta Group · All
  // businesses · 198 of 210 online"). The design puts no scope control on Live, so there
  // that line is the only thing naming the scope. This build carries a tappable scope
  // selector in the top bar of every tab root, one line above - so the owner was reading
  // the same setting twice, in two different words, with the two disagreeing: the control
  // said "All sites" while the line under it said "All businesses". The scope is named
  // once now, by the control that can change it.
  it('names the scope once, by the control that changes it - never twice in two words', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{ status: 'ready', data: [camera({})], error: null, truncated: null }}
      />,
    );
    expect(view.getAllByText('All sites')).toHaveLength(1);
    expect(view.queryByText(/All businesses/)).toBeNull();
  });

  it('drops the business segment when the server sent the tenant id as the label', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{ status: 'ready', data: [camera({})], error: null, truncated: null }}
      />,
      { workspaces: [{ tenantId: 'tenant-1', displayLabel: 'tenant-1' }] },
    );
    expect(view.getByText('1 of 1 online')).toBeTruthy();
    expect(view.queryByText(/tenant-1/)).toBeNull();
  });

  it('drops the business segment when no workspace matches, rather than showing nothing real', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{ status: 'ready', data: [camera({})], error: null, truncated: null }}
      />,
      { workspaces: [], activeWorkspaceId: null },
    );
    expect(view.getByText('1 of 1 online')).toBeTruthy();
  });

  // The product owner's decision, replacing the collapsed-by-default tree this suite used
  // to hold: every camera is on screen when the tab opens. The places are still named and
  // still answer "which of mine can I not see?" - they are now headings over the cameras
  // rather than doors the owner has to open to find one.
  it('shows every camera on arrival, under its place, with nothing left folded', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{
          status: 'ready',
          data: [
            camera({ id: 'a', cameraId: 'a', name: 'Loading Dock C', zone: 'Loading bay' }),
            camera({ id: 'b', cameraId: 'b', name: 'Main Entrance', zone: 'Entrance' }),
          ],
          error: null,
          truncated: null,
        }}
      />,
    );
    expect(view.getByText('Apex Warehouse')).toBeTruthy();
    expect(view.getByText('LOADING BAY')).toBeTruthy();
    expect(view.getByText('ENTRANCE')).toBeTruthy();
    expect(view.getByText('Loading Dock C')).toBeTruthy();
    expect(view.getByText('Main Entrance')).toBeTruthy();
  });

  // Revealing everything must not have quietly turned the headings into decoration: a
  // place the owner does not want to look at right now still folds away on a tap.
  it('still folds a place away when the owner taps its heading', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{
          status: 'ready',
          data: [
            camera({ id: 'a', cameraId: 'a', name: 'Loading Dock C', zone: 'Loading bay' }),
            camera({ id: 'b', cameraId: 'b', name: 'Main Entrance', zone: 'Entrance' }),
          ],
          error: null,
          truncated: null,
        }}
      />,
    );
    fireEvent.press(view.getByRole('button', { name: /LOADING BAY/ }));
    expect(view.queryByText('Loading Dock C')).toBeNull();
    // Only the zone that was tapped: the rest of the site is untouched.
    expect(view.getByText('Main Entrance')).toBeTruthy();

    // The site heading by its whole spoken label: a camera tile carries the site name in
    // its own label too, so matching on the name alone finds the tile as well.
    // The site heading by its whole spoken label: a camera tile carries the site name in
    // its own label too, so matching on the name alone finds the tile as well.
    fireEvent.press(view.getByLabelText('Apex Warehouse. 2 cameras · all online.'));
    expect(view.queryByText('Main Entrance')).toBeNull();
    expect(view.queryByText('ENTRANCE')).toBeNull();
    expect(view.getByText('Apex Warehouse')).toBeTruthy();

    // And a folded place opens again. Losing this would leave a camera unreachable for an
    // owner who had tidied its site away, with the heading still on screen pretending
    // otherwise.
    fireEvent.press(view.getByLabelText('Apex Warehouse. 2 cameras · all online.'));
    expect(view.getByText('ENTRANCE')).toBeTruthy();
    expect(view.getByText('Main Entrance')).toBeTruthy();
    // The zone the owner folded first stays folded - reopening the site did not undo a
    // separate decision they made inside it.
    expect(view.queryByText('Loading Dock C')).toBeNull();
    fireEvent.press(view.getByRole('button', { name: /LOADING BAY/ }));
    expect(view.getByText('Loading Dock C')).toBeTruthy();
  });

  it('the site line names the cameras that are down, and says so in the danger colour', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{
          status: 'ready',
          data: [
            camera({ id: 'a', cameraId: 'a', health: 'offline' }),
            camera({ id: 'b', cameraId: 'b', health: 'online' }),
          ],
          error: null,
          truncated: null,
        }}
      />,
    );
    expect(view.getByText('2 cameras · 1 offline')).toBeTruthy();
  });

  it('never cries wolf: a malfunctioning camera is counted, but not as an offline one', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{
          status: 'ready',
          data: [
            camera({ id: 'a', cameraId: 'a', health: 'degraded' }),
            camera({ id: 'b', cameraId: 'b', health: 'online' }),
          ],
          error: null,
          truncated: null,
        }}
      />,
    );
    expect(view.getByText('2 cameras · 1 not working properly')).toBeTruthy();
    expect(view.queryByText(/offline/)).toBeNull();
  });

  it('a site whose cameras are all malfunctioning is never reported as all online', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{
          status: 'ready',
          data: [
            camera({ id: 'a', cameraId: 'a', health: 'degraded' }),
            camera({ id: 'b', cameraId: 'b', health: 'degraded' }),
          ],
          error: null,
          truncated: null,
        }}
      />,
    );
    expect(view.getByText('2 cameras · 2 not working properly')).toBeTruthy();
    expect(view.queryByText(/all online/)).toBeNull();
  });

  it('searching narrows what is shown and never restates how many cameras a site has', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        search="Main"
        state={{
          status: 'ready',
          data: [
            camera({ id: 'a', cameraId: 'a', name: 'Loading Dock C', zone: 'Loading bay' }),
            camera({ id: 'b', cameraId: 'b', name: 'Main Entrance', zone: 'Entrance' }),
          ],
          error: null,
          truncated: null,
        }}
      />,
    );
    // Two cameras is what the site has. One matched the search; that does not change
    // the answer to "how many cameras are at Apex Warehouse".
    expect(view.getByText('Site total: 2 cameras · all online')).toBeTruthy();
    expect(view.getByText('ENTRANCE')).toBeTruthy();
    expect(view.queryByText('LOADING BAY')).toBeNull();
  });

  // The owner folds a zone to tidy the tree, then later types the name of a camera that
  // lives inside it. Before this, they got nothing: no tile, and no "nothing matched"
  // line either - the folded site still drew its heading, so the list was not empty and
  // the message never fired. The screen read as broken rather than as empty.
  it('a search reaches inside a place the owner folded, and gives the fold back afterwards', () => {
    const data = [
      camera({ id: 'a', cameraId: 'a', name: 'Loading Dock C', zone: 'Loading bay' }),
      camera({ id: 'b', cameraId: 'b', name: 'Main Entrance', zone: 'Entrance' }),
    ];
    const state = { status: 'ready' as const, data, error: null, truncated: null };
    const screen = (search: string) => (
      <ThemeProvider scheme="light">
        <ServicesProvider value={services as never}>
          <ScopeProvider>
            <LiveGridScreen {...baseProps} search={search} state={state} />
          </ScopeProvider>
        </ServicesProvider>
      </ThemeProvider>
    );

    const view = render(screen(''));
    fireEvent.press(view.getByRole('button', { name: /LOADING BAY/ }));
    expect(view.queryByText('Loading Dock C')).toBeNull();

    view.rerender(screen('Loading Dock'));
    expect(view.getByText('Loading Dock C')).toBeTruthy();

    // A search that finds nothing says so, rather than leaving a site heading over
    // nothing and no explanation.
    view.rerender(screen('Bakery'));
    expect(view.queryByText('Loading Dock C')).toBeNull();
    expect(view.getByText('No cameras or sites match "Bakery".')).toBeTruthy();

    // Clearing the box puts the tree back the way the owner had it. Searching reveals a
    // fold for as long as it is looking; it does not undo the owner's own tidying.
    view.rerender(screen(''));
    expect(view.getByText('Main Entrance')).toBeTruthy();
    expect(view.queryByText('Loading Dock C')).toBeNull();
  });

  // A heading that a search has forced open must not still say it is closed. The caret
  // pointed the closed way and a screen reader announced "collapsed" over cameras that
  // were plainly on screen, and tapping it rewrote a fold the owner could not see the
  // effect of until they cleared the box.
  it('a heading a search forced open is never announced as collapsed', () => {
    const data = [
      camera({ id: 'a', cameraId: 'a', name: 'Loading Dock C', zone: 'Loading bay' }),
      camera({ id: 'b', cameraId: 'b', name: 'Main Entrance', zone: 'Entrance' }),
    ];
    const state = { status: 'ready' as const, data, error: null, truncated: null };
    const screen = (search: string) => (
      <ThemeProvider scheme="light">
        <ServicesProvider value={services as never}>
          <ScopeProvider>
            <LiveGridScreen {...baseProps} search={search} state={state} />
          </ScopeProvider>
        </ServicesProvider>
      </ThemeProvider>
    );

    const view = render(screen(''));
    fireEvent.press(view.getByRole('button', { name: /LOADING BAY/ }));

    view.rerender(screen('Loading Dock'));
    expect(view.getByText('Loading Dock C')).toBeTruthy();
    // While the search holds it open it is a label, not a control that lies about its
    // own state and quietly changes the tree the owner will come back to.
    expect(view.queryByRole('button', { name: /LOADING BAY/ })).toBeNull();
    expect(view.getByRole('header', { name: /LOADING BAY/ })).toBeTruthy();

    // Clearing the box hands the control back, still folded exactly as it was left.
    view.rerender(screen(''));
    expect(view.getByRole('button', { name: /LOADING BAY/ })).toBeTruthy();
    expect(view.queryByText('Loading Dock C')).toBeNull();
  });

  // Eight tiles on screen, six streams in the phone. The two that cannot be served used
  // to say "Unable to connect right now", which blamed a failure that never happened -
  // nothing was even attempted for them.
  it('never tells the owner a connection failed when the phone simply ran out of streams', () => {
    mountAllFixtureRows();
    const data = Array.from({ length: 8 }, (_, index) =>
      camera({ id: `c${index + 1}`, cameraId: `c${index + 1}`, name: `Camera ${index + 1}` }),
    );
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{ status: 'ready', data, error: null, truncated: null }}
      />,
    );

    const list = view.UNSAFE_getByType(FlatList);
    reportOnScreen(list, tileRowsOf(list));

    // Six get a picture, in the order the owner reads them.
    expect(view.getByLabelText(/^Camera 1\..*Live\.$/)).toBeTruthy();
    expect(view.getByLabelText(/^Camera 6\..*Live\.$/)).toBeTruthy();
    // The last two wait their turn, and say that rather than either of the two
    // untruths available: nothing went wrong, and nobody paused them - "Live view
    // paused" reads as a choice the owner made about a card they can plainly see.
    expect(view.getAllByText('Waiting its turn')).toHaveLength(2);
    expect(view.getByLabelText(/^Camera 7\..*Waiting its turn\.$/)).toBeTruthy();
    expect(view.getByLabelText(/^Camera 8\..*Waiting its turn\.$/)).toBeTruthy();
    expect(view.queryByText('Unable to connect right now')).toBeNull();
    expect(view.queryByText('Camera unavailable')).toBeNull();
    expect(view.queryByText('Live view paused')).toBeNull();
  });

  // A camera the site itself reported offline is never dialled, so it holds no stream.
  // Counting it against the six anyway was how a working camera further down the screen
  // sat paused behind a dead one, for a slot that was never in use.
  it('a camera that is offline or has no agent does not use up one of the six streams', () => {
    mountAllFixtureRows();
    const data = Array.from({ length: 8 }, (_, index) =>
      camera({
        id: `c${index + 1}`,
        cameraId: `c${index + 1}`,
        name: `Camera ${index + 1}`,
        ...(index === 0 ? { health: 'offline' as const } : {}),
        ...(index === 1 ? { agentId: null, streamable: false } : {}),
      }),
    );
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{ status: 'ready', data, error: null, truncated: null }}
      />,
    );
    const list = view.UNSAFE_getByType(FlatList);
    reportOnScreen(list, tileRowsOf(list));

    // The two that cannot stream say why, in their own words.
    expect(view.getByLabelText(/^Camera 1\..*Camera unavailable\.$/)).toBeTruthy();
    expect(view.getByLabelText(/^Camera 2\..*Live view not available\.$/)).toBeTruthy();
    // And all six that can stream do, including the last tile on the screen.
    expect(view.getByLabelText(/^Camera 8\..*Live\.$/)).toBeTruthy();
    expect(view.queryByText('Live view paused')).toBeNull();
  });

  // The owner scrolls until a row of cameras is sitting half over the bottom edge. They
  // can see those cards. Judging "on screen" by a single 60% rule meant the app decided
  // they were not there and wrote "Live view paused" across them - a pause nobody chose,
  // over a card the owner is plainly looking at.
  it('a card half over the edge of the screen still gets a picture when the phone has room', () => {
    const data = Array.from({ length: 6 }, (_, index) =>
      camera({ id: `c${index + 1}`, cameraId: `c${index + 1}`, name: `Camera ${index + 1}` }),
    );
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{ status: 'ready', data, error: null, truncated: null }}
      />,
    );

    const list = view.UNSAFE_getByType(FlatList);
    const rows = tileRowsOf(list);
    // Every row but the last is squarely on screen; the last is the one hanging over the
    // bottom edge, and the whole workspace fits inside the six streams the phone runs.
    reportOnScreen(list, rows.slice(0, -1), rows);

    for (const name of namesIn(rows.slice(-1))) {
      expect(view.getByLabelText(new RegExp(`^${name}\\..*Live\\.$`))).toBeTruthy();
    }
    expect(view.queryByText('Live view paused')).toBeNull();
    expect(view.queryByText('Waiting its turn')).toBeNull();
  });

  // And the other side of the same change: revealing the edge cards must not let one that
  // is nearly scrolled away take a picture from one in the middle of the screen. The phone
  // still runs six, so the cards the owner is actually looking at are served first and the
  // edge card queues - which it says, rather than claiming a failure or a pause.
  it('serves the cards the owner is looking at before the one hanging off the top', () => {
    mountAllFixtureRows();
    const data = Array.from({ length: 12 }, (_, index) =>
      camera({ id: `c${index + 1}`, cameraId: `c${index + 1}`, name: `Camera ${index + 1}` }),
    );
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{ status: 'ready', data, error: null, truncated: null }}
      />,
    );

    const list = view.UNSAFE_getByType(FlatList);
    const rows = tileRowsOf(list);
    // The first row is mostly scrolled off the top; everything below it is squarely on
    // screen, and there are more of those than the six the phone will run.
    const squarely = namesIn(rows.slice(1));
    const edge = namesIn(rows.slice(0, 1));
    expect(squarely.length).toBeGreaterThan(6);
    reportOnScreen(list, rows.slice(1), rows);

    // The six pictures all go to cards the owner is squarely looking at.
    for (const name of squarely.slice(0, 6)) {
      expect(view.getByLabelText(new RegExp(`^${name}\\..*Live\\.$`))).toBeTruthy();
    }
    // The row hanging off the top gets none of them, and says it is queueing rather than
    // claiming a failure or a pause nobody chose.
    for (const name of edge) {
      expect(view.getByLabelText(new RegExp(`^${name}\\..*Waiting its turn\\.$`))).toBeTruthy();
    }
    expect(view.queryByText('Unable to connect right now')).toBeNull();
    expect(view.queryByText('Live view paused')).toBeNull();
  });

  it('a tile the list has not measured yet reads Connecting, never paused', () => {
    // The list has reported nothing about what is on screen here, which is exactly the
    // first paint on a device. No session is opened for that beat - six is all the pool
    // serves at once, and a whole windowful of tiles racing for them would leave most of
    // them wrongly told they could not connect. What the owner reads meanwhile is
    // Connecting, which is true; "Live view paused" would not be.
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{ status: 'ready', data: [camera({})], error: null, truncated: null }}
      />,
    );
    expect(view.getAllByText('Connecting').length).toBeGreaterThan(0);
    expect(view.queryByText('Live view paused')).toBeNull();
    expect(view.queryByText('Camera unavailable')).toBeNull();
  });

  it('the Filter control opens the sheet the design draws, and narrows to the place chosen', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{
          status: 'ready',
          data: [
            camera({ id: 'a', cameraId: 'a', name: 'Loading Dock C', zone: 'Loading bay' }),
            camera({ id: 'b', cameraId: 'b', name: 'Main Entrance', zone: 'Entrance' }),
          ],
          error: null,
          truncated: null,
        }}
      />,
    );
    fireEvent.press(view.getByRole('button', { name: 'Filter cameras' }));
    expect(view.getByText('Narrow the view to a site, floor, or zone.')).toBeTruthy();
    // No Floor group: no camera in this workspace carries a floor that can be named,
    // and a heading over nothing is worse than no heading.
    expect(view.queryByText('Floor')).toBeNull();

    fireEvent.press(view.getByRole('button', { name: 'Entrance' }));
    fireEvent.press(view.getByRole('button', { name: 'Apply filters' }));

    expect(view.getByText('Site total: 2 cameras · all online')).toBeTruthy();
    expect(view.getByText('ENTRANCE')).toBeTruthy();
    expect(view.queryByText('LOADING BAY')).toBeNull();
  });

  it('claims nothing about a site whose cameras never reported a status', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{ status: 'ready', data: [camera({ health: null })], error: null, truncated: null }}
      />,
    );
    // Singular, and no verdict at all - not "all online", not "0 offline". The site line
    // and the zone line under it both count one camera, so this counts occurrences
    // rather than demanding the phrase appear exactly once.
    // Twice, and exactly twice: the site line counts the site's cameras and the zone line
    // under it counts the zone's. A third would mean a level had started counting itself.
    expect(view.getAllByText('1 camera')).toHaveLength(2);
    expect(view.queryByText(/all online/)).toBeNull();
    expect(view.queryByText(/offline/)).toBeNull();
  });

  it('names the zone, counts its cameras, and shows them without being asked', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{ status: 'ready', data: [camera({})], error: null, truncated: null }}
      />,
    );
    expect(view.getByText('LOADING BAY')).toBeTruthy();
    // Once: this camera reports online, so the site line reads "1 camera · all online"
    // and only the zone heading carries the bare count.
    expect(view.getAllByText('1 camera')).toHaveLength(1);
    expect(view.getByText('Loading Dock C')).toBeTruthy();
  });

  it('never shows a blank card: an offline camera says Camera unavailable', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{
          status: 'ready',
          data: [camera({ health: 'offline' })],
          error: null,
          truncated: null,
        }}
      />,
    );
    expect(view.getByText('Camera unavailable')).toBeTruthy();
  });

  it('opens the camera on tap', () => {
    const onOpenCamera = jest.fn();
    const singleCamera = camera({});
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        onOpenCamera={onOpenCamera}
        state={{ status: 'ready', data: [singleCamera], error: null, truncated: null }}
      />,
    );
    fireEvent.press(view.getByRole('button', { name: /Loading Dock C/ }));
    expect(onOpenCamera).toHaveBeenCalledWith(singleCamera);
  });

  it('keeps a camera whose place cannot be named, under a plain heading rather than an id', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{
          status: 'ready',
          data: [camera({ site: null, zone: null, location: '' })],
          error: null,
          truncated: null,
        }}
      />,
    );
    expect(view.getByText('Other cameras')).toBeTruthy();
    expect(view.queryByText(/cam-1/)).toBeNull();
    // No zone to open, so the camera rides directly under the site it could not be
    // filed under - still one tap away, never hidden.
    expect(view.getByText('Loading Dock C')).toBeTruthy();
  });

  // What the owner is looking for when they scroll a tree of buildings is where one
  // building's cameras stop and the next building's start. These four hold that: an
  // opened site's contents sit inside the site's own card, stepped in by how deep they
  // are, and the card visibly closes before the next site begins.
  it("an opened site's zone sits inside the site's card and closes it", () => {
    const theme = buildTheme('light');
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{ status: 'ready', data: [camera({})], error: null, truncated: null }}
      />,
    );

    const zone = view.getByTestId('live-row-zone').props.style;
    // Same fill and same left/right edge as the site header above it, so the two read as
    // one card rather than two boxes stacked with a seam between them.
    expect(zone.backgroundColor).toBe(theme.color.surface);
    expect(zone.borderLeftWidth).toBe(1);
    expect(zone.borderRightWidth).toBe(1);
    // The zone is no longer the last thing in the card - its cameras are drawn under it
    // now that nothing arrives folded - so the tiles below it are what closes the card.
    expect(zone.borderBottomWidth).toBe(0);
    const tiles = view.getByTestId('live-row-tiles').props.style;
    expect(tiles.borderBottomWidth).toBe(1);
    expect(tiles.borderBottomLeftRadius).toBe(theme.radius.lg);
  });

  it('steps each level further in than its parent, and closes the card on the deepest row', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{
          status: 'ready',
          data: [camera({ floor: 'Level 1' })],
          error: null,
          truncated: null,
        }}
      />,
    );
    // All three levels are drawn at once now, so the stepping is readable in one shot
    // rather than assembled tap by tap.
    expect(view.getByTestId('live-row-floor').props.style.paddingStart).toBe(8);
    expect(view.getByTestId('live-row-zone').props.style.paddingStart).toBe(16);
    expect(view.getByTestId('live-row-tiles').props.style.paddingStart).toBe(20);

    // Exactly one row closes the card, and it is the deepest one. Any other row still
    // drawing a bottom edge would cut a line through the middle of the site.
    expect(view.getByTestId('live-row-floor').props.style.borderBottomWidth).toBe(0);
    expect(view.getByTestId('live-row-zone').props.style.borderBottomWidth).toBe(0);
    expect(view.getByTestId('live-row-tiles').props.style.borderBottomWidth).toBe(1);

    // Folding the zone hands the closing edge back up to the row above it.
    fireEvent.press(view.getByRole('button', { name: /LOADING BAY/ }));
    expect(view.queryByTestId('live-row-tiles')).toBeNull();
    expect(view.getByTestId('live-row-zone').props.style.borderBottomWidth).toBe(1);
  });

  it('puts a real gap between one site and the next, and none above the first', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{
          status: 'ready',
          data: [
            camera({ id: 'a', cameraId: 'a', site: 'Apex Warehouse' }),
            camera({ id: 'b', cameraId: 'b', site: 'North Depot', zone: 'Gate' }),
          ],
          error: null,
          truncated: null,
        }}
      />,
    );
    const sites = view.getAllByTestId('live-row-site');
    expect(sites).toHaveLength(2);
    expect(sites[0].props.style.marginTop).toBe(0);
    expect(sites[1].props.style.marginTop).toBe(10);
  });

  it('marks the filter button when a filter is on, so a short tree is never read as missing cameras', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{
          status: 'ready',
          data: [
            camera({ id: 'a', cameraId: 'a', name: 'Loading Dock C', zone: 'Loading bay' }),
            camera({ id: 'b', cameraId: 'b', name: 'Main Entrance', zone: 'Entrance' }),
          ],
          error: null,
          truncated: null,
        }}
      />,
    );
    expect(view.queryByTestId('live-filter-active-dot')).toBeNull();

    fireEvent.press(view.getByRole('button', { name: 'Filter cameras' }));
    fireEvent.press(view.getByRole('button', { name: 'Entrance' }));
    fireEvent.press(view.getByRole('button', { name: 'Apply filters' }));

    expect(view.getByTestId('live-filter-active-dot')).toBeTruthy();
    expect(view.getByRole('button', { name: 'Filter cameras. Filter is active' })).toBeTruthy();
  });

  it('shows an unknown online count as a dash, never as zero, when no health is readable', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{
          status: 'ready',
          data: [camera({ health: null })],
          error: null,
          truncated: null,
        }}
      />,
    );
    expect(view.getAllByText(/— of 1 online/).length).toBeGreaterThan(0);
  });
});

describe('Live empty scope copy', () => {
  it.each(['site', 'all-sites'] as const)('describes confirmed empty cameras for %s', (kind) => {
    const scope = kind === 'site'
      ? { kind, siteId: 'site-1', siteName: 'Apex Warehouse' }
      : { kind };
    const selected = jest.spyOn(scopeContext, 'useScope').mockReturnValue({
      scope, setScope: jest.fn(), scopeNotice: null,
    });
    try {
      const view = wrap(<LiveGridScreen {...baseProps}
        state={{ status: 'empty', data: [], error: null, truncated: null }} />);
      expect(view.getByText(kind === 'site'
        ? 'No cameras are available to your account in this site.'
        : 'No cameras are available to your account in this business.')).toBeTruthy();
      expect(view.queryByText(/Once cameras are added/)).toBeNull();
      expect(view.queryByText('Could not load')).toBeNull();
      expect(view.getByText('Search cameras or sites')).toBeTruthy();
    } finally {
      selected.mockRestore();
    }
  });

  it.each(['denied', 'error'] as const)('never describes %s as a confirmed empty scope', (status) => {
    const retry = jest.fn();
    const view = wrap(<LiveGridScreen {...baseProps} onRetry={retry}
      state={{ status, data: null, error: { code: 'HTTP_503', message: 'Unavailable', retryable: true }, truncated: null }} />);
    expect(view.getByText(status === 'denied' ? 'Not available to you' : 'Could not load')).toBeTruthy();
    expect(view.queryByText('No cameras available')).toBeNull();
    expect(view.queryByText('0 of 0 online')).toBeNull();
    if (status === 'error') {
      fireEvent.press(view.getByRole('button', { name: 'Try again' }));
      expect(retry).toHaveBeenCalledTimes(1);
    }
  });
});
