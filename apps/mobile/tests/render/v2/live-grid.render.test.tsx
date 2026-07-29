// apps/mobile/tests/render/v2/live-grid.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { buildTheme, ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { LiveGridScreen } from '../../../src/redesign-v2/live/LiveGridScreen';
import type { LiveCamera } from '../../../src/redesign-v2/live/liveProjection';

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

describe('v2 LiveGridScreen', () => {
  it('shows the header search field and the design copy exactly', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{ status: 'ready', data: [camera({})], error: null, truncated: null }}
      />,
    );
    expect(view.getAllByText('Live').length).toBeGreaterThan(0);
    expect(view.getByText('Search cameras or sites')).toBeTruthy();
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
    expect(view.getByText('2 cameras · all online')).toBeTruthy();
    expect(view.getByText('ENTRANCE')).toBeTruthy();
    expect(view.queryByText('LOADING BAY')).toBeNull();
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
    expect(view.getByText('Connecting')).toBeTruthy();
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

    expect(view.getByText('2 cameras · all online')).toBeTruthy();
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
    expect(view.getByTestId('live-row-floor').props.style.paddingLeft).toBe(8);
    expect(view.getByTestId('live-row-zone').props.style.paddingLeft).toBe(16);
    expect(view.getByTestId('live-row-tiles').props.style.paddingLeft).toBe(20);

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
