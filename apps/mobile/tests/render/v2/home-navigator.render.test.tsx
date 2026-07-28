// apps/mobile/tests/render/v2/home-navigator.render.test.tsx
import React from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

// useConnectivity loads this lazily; the installed native module has no
// native side under jest, so it is stubbed to report "online" rather than
// throwing partway through every fetch.
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  addEventListener: () => () => undefined,
  fetch: () => Promise.resolve({ isConnected: true, isInternetReachable: true }),
}));

// The site the owner picked on Live is remembered in the device keystore, and there is
// no keystore under jest. This stands in for one: `mockStoredScope` is what the phone
// would have remembered, and a test that leaves it null gets the default of all sites.
let mockStoredScope: string | null = null;
jest.mock('expo-secure-store', () => ({
  __esModule: true,
  getItemAsync: () => Promise.resolve(mockStoredScope),
  setItemAsync: () => Promise.resolve(),
  deleteItemAsync: () => Promise.resolve(),
}));

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import HomeNavigator from '../../../src/redesign-v2/home/HomeNavigator';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

function apiResult<T>(data: T) {
  return Promise.resolve({ ok: true as const, data, meta: {} });
}

const api = {
  // The design greets a person. `displayName` is the only field that carries one.
  me: jest.fn(() =>
    apiResult({
      principalType: 'user' as const,
      principalIds: ['u1'],
      roles: [],
      permissions: [],
      scopedPermissions: [],
      displayName: 'Rajan Mehta',
    }),
  ),
  listNotifications: jest.fn(() => apiResult([{ id: 'n1', read: false }])),
  listSites: jest.fn(() => apiResult([{ id: 'site-1', name: 'Warehouse' }])),
  getCameras: jest.fn(() =>
    apiResult([{ id: 'cam-1', siteId: 'site-1', status: 'online', name: 'Cam 1' }]),
  ),
  listZones: jest.fn(() => apiResult([])),
  getAlerts: jest.fn(() => apiResult([])),
  getAlertAggregate: jest.fn(() =>
    apiResult({
      total: 0,
      byStatus: [{ status: 'open', count: 0 }],
      bySeverity: [],
      byCategory: [],
      from: 0,
      to: 0,
      generatedAt: '',
      completeness: 'complete' as const,
    }),
  ),
};

const services = {
  api,
  session: {},
  sites: [{ id: 'site-1', name: 'Warehouse' }],
  workspaces: [{ tenantId: 'kgf-studio', displayLabel: 'Mehta Group' }],
  activeWorkspaceId: 'kgf-studio',
  // What the app really holds when the gateway sends no display name.
  accountLabel: 'kgf-studio-admin@veyviz.com',
  onOpenAccount: jest.fn(),
};

function wrap(node: React.ReactElement) {
  return render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <CapabilityProvider granted={['live', 'recordings']}>
          <ScopeProvider>
            <NavigationContainer>{node}</NavigationContainer>
          </ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );
}

// One page of the alerts list is fifty rows. These two fixtures are what that page
// looks like in the two ways it has actually gone wrong on this tenant.
const openPage = Array.from({ length: 50 }, (_unused, index) => ({
  id: `alert-${index}`,
  title: 'Crowd threshold exceeded',
  severity: 'high',
  status: 'new',
  siteId: 'site-1',
  hasPreview: true,
  hasClip: false,
}));

const resolvedPage = openPage.map((row, index) => ({
  ...row,
  id: `closed-${index}`,
  title: 'Handled last week',
  status: 'closed',
}));

// The alert set this tenant really holds: 78 unresolved, and a pile already handled
// behind them. Both mocks below answer out of this one set, so the list and the rollup
// cannot disagree in a way the server would not.
const ALERT_SET = [
  ...Array.from({ length: 77 }, (_unused, index) => ({
    id: `open-${index}`,
    title: 'Crowd threshold exceeded',
    severity: 'high',
    status: 'new',
    siteId: 'site-1',
    hasPreview: true,
    hasClip: false,
  })),
  {
    id: 'open-77',
    title: 'Door held open',
    severity: 'medium',
    status: 'ack',
    siteId: 'site-1',
    hasPreview: true,
    hasClip: false,
  },
  ...Array.from({ length: 412 }, (_unused, index) => ({
    id: `handled-${index}`,
    title: 'Handled last week',
    severity: 'high',
    status: 'closed',
    siteId: 'site-1',
    hasPreview: false,
    hasClip: false,
  })),
];

function askedFor(status: string | undefined, siteId: string | undefined) {
  const statuses = (status ?? '').split(',').filter(Boolean);
  return ALERT_SET.filter(
    (row) =>
      (statuses.length === 0 || statuses.includes(row.status)) &&
      (!siteId || row.siteId === siteId),
  );
}

function tally<T extends string>(values: readonly T[]) {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return Array.from(counts);
}

// The list endpoint: fifty rows a page, newest first, narrowed to whatever the caller
// asked for. A caller that reads page one and stops is holding 50 of 78.
function servesAlertPages(...args: unknown[]) {
  const siteId = args[1] as string | undefined;
  const page = (args[2] as number | undefined) ?? 1;
  const filters = args[3] as { status?: string } | undefined;
  const rows = askedFor(filters?.status, siteId);
  return apiResult(rows.slice((page - 1) * 50, page * 50));
}

// The rollup endpoint: one tally per status and one per severity, each describing the
// population the caller asked for and nothing else. Asked with no status filter it counts
// the 412 handled alerts into the severity tally too - which is exactly why an unfiltered
// rollup cannot be read as a count of what is still urgent.
function servesAlertRollup(...args: unknown[]) {
  const siteId = args[1] as string | undefined;
  const filters = args[2] as { status?: string } | undefined;
  const rows = askedFor(filters?.status, siteId);
  return apiResult({
    total: rows.length,
    byStatus: tally(rows.map((row) => row.status)).map(([status, count]) => ({ status, count })),
    bySeverity: tally(rows.map((row) => row.severity)).map(([severity, count]) => ({
      severity,
      count,
    })),
    byCategory: [],
    from: 0,
    to: 0,
    generatedAt: '',
    completeness: 'complete' as const,
  });
}

describe('HomeNavigator', () => {
  afterEach(() => {
    mockStoredScope = null;
    api.listSites.mockImplementation(() => apiResult([{ id: 'site-1', name: 'Warehouse' }]));
    api.getCameras.mockImplementation(() =>
      apiResult([{ id: 'cam-1', siteId: 'site-1', status: 'online', name: 'Cam 1' }]),
    );
    api.getAlerts.mockImplementation(() => apiResult([]));
    api.getAlertAggregate.mockImplementation(() =>
      apiResult({
        total: 0,
        byStatus: [{ status: 'open', count: 0 }],
        bySeverity: [],
        byCategory: [],
        from: 0,
        to: 0,
        generatedAt: '',
        completeness: 'complete' as const,
      }),
    );
  });

  it('mounts Portfolio Home as the root screen and greets the owner by name', async () => {
    const view = wrap(<HomeNavigator />);
    // The design gives Home no title bar (prototype 207-316) - the greeting is
    // the heading, and carries accessibilityRole="header" so a screen reader
    // still lands on one. Asserting a 'Home' title here was asserting a bar the
    // design does not have.
    await waitFor(() =>
      expect(
        view.getByRole('header', { name: /^Good (morning|afternoon|evening), Rajan$/ }),
      ).toBeTruthy(),
    );
    // Time-of-day varies with the clock the test runs on; the name never does.
    expect(view.getByText(/, Rajan$/)).toBeTruthy();
    expect(view.getByText('Warehouse')).toBeTruthy();
  });

  // Home asked for one unfiltered page of alerts, newest first. A tenant whose newest
  // fifty alerts are all resolved would see an empty "Needs your attention" list under
  // a headline saying things need attention. This mock answers the way the server does:
  // it honours the status filter if one is sent, and returns the raw newest page if not.
  it('reads the unresolved alerts, so a page of handled ones cannot hide them', async () => {
    api.getAlerts.mockImplementation((...args: unknown[]) => {
      const filters = args[3] as { status?: string } | undefined;
      const wanted = (filters?.status ?? '').split(',').filter(Boolean);
      const rows = [...resolvedPage, { ...openPage[0], title: 'Perimeter breach' }];
      return apiResult(
        wanted.length > 0 ? rows.filter((row) => wanted.includes(row.status)) : rows.slice(0, 50),
      );
    });

    const view = wrap(<HomeNavigator />);
    await waitFor(() => expect(view.getByText('Perimeter breach')).toBeTruthy());
    expect(view.queryByText('Handled last week')).toBeNull();
  });

  // The blocker: fifty is the page size, not the site's total. The card has to stop
  // short of a number rather than restate the page limit as a fact about the site.
  it('never prints one page of alerts as a site’s own total', async () => {
    // Page-blind on purpose: this server hands back the same fifty rows whatever page is
    // asked for, so Home can never assemble the 78 the rollup says exist. Holding a
    // prefix is exactly when a site's own number has to be withheld.
    api.getAlerts.mockImplementation(() => apiResult(openPage));
    api.getAlertAggregate.mockImplementation(() =>
      apiResult({
        total: 78,
        byStatus: [
          { status: 'new', count: 77 },
          { status: 'ack', count: 1 },
        ],
        bySeverity: [
          { severity: 'high', count: 77 },
          { severity: 'medium', count: 1 },
        ],
        byCategory: [],
        from: 0,
        to: 0,
        generatedAt: '',
        completeness: 'complete' as const,
      }),
    );

    const view = wrap(<HomeNavigator />);
    // Waiting on the site name here used to be how this test waited for the load, and it
    // stopped working once attention cards appeared on Home. That is not a defect: the
    // design's attention card carries its own line naming where the alert happened
    // ("Apex Warehouse · Loading Dock", prototype 247), so a Home with cards on it says
    // the site's name once per card and again on the site card at the bottom. The summary
    // sentence is the one line only the finished load can produce.
    await waitFor(() => expect(view.getByText('78 things need your attention.')).toBeTruthy());
    expect(view.getAllByText('Warehouse').length).toBeGreaterThan(0);
    expect(view.queryByText('50 need attention')).toBeNull();
    expect(view.getAllByText('Needs attention').length).toBeGreaterThan(0);
    // The portfolio figure does have a rollup behind it, so it is still stated.
    expect(view.getByText('78 things need your attention.')).toBeTruthy();
  });

  // The design shows a short ranked teaser here, not the whole feed.
  it('shows a few of the attention cards and a way through to the rest', async () => {
    api.getAlerts.mockImplementation(() => apiResult(openPage));

    const view = wrap(<HomeNavigator />);
    await waitFor(() =>
      expect(view.getByLabelText('See everything needing attention')).toBeTruthy(),
    );
    expect(view.getAllByText('Crowd threshold exceeded').length).toBe(3);
  });

  // Home read the newest fifty alerts and nothing else, so a business with 78 open had 28
  // of them behind a wall with no door and no sign on it, and every site's own figure was
  // withheld because fifty was only ever a share of page one.
  it('reads every open alert the rollup counts, so a site can state its own number', async () => {
    api.getAlerts.mockImplementation(servesAlertPages);
    api.getAlertAggregate.mockImplementation(servesAlertRollup);

    const view = wrap(<HomeNavigator />);
    await waitFor(() => expect(view.getByText('78 things need your attention.')).toBeTruthy());
    // The site card now says how many, because Home is holding all 78 and not the 50 that
    // one page carries.
    expect(view.getByText('78 need attention')).toBeTruthy();
    expect(view.queryByText('50 need attention')).toBeNull();
    expect(view.queryByText('Needs attention')).toBeNull();
  });

  // The red count beside "Needs your attention" is the number the owner uses to decide
  // whether to get out of bed. It used to disappear for good the moment a business closed
  // its first alert, because the rollup's severity tally counted handled alerts too.
  it('keeps the urgent count after the business has closed alerts', async () => {
    api.getAlerts.mockImplementation(servesAlertPages);
    api.getAlertAggregate.mockImplementation(servesAlertRollup);

    const view = wrap(<HomeNavigator />);
    await waitFor(() => expect(view.getByText('77 urgent')).toBeTruthy());
    // 489 is 77 still urgent plus the 412 already dealt with. Crying wolf with that
    // number would be worse than the dash it replaced.
    expect(view.queryByText('489 urgent')).toBeNull();
  });

  // Pick a site on Live, come back to Home, and Home used to answer for every site the
  // business has with nothing on the screen saying it had ignored the choice.
  it('answers for the site the owner picked, not for the whole business', async () => {
    mockStoredScope = JSON.stringify({ kind: 'site', siteId: 'site-2', siteName: 'Depot' });
    api.listSites.mockImplementation(() =>
      apiResult([
        { id: 'site-1', name: 'Warehouse' },
        { id: 'site-2', name: 'Depot' },
      ]),
    );
    api.getCameras.mockImplementation((...args: unknown[]) => {
      const siteId = args[1] as string | undefined;
      const rows = [
        { id: 'cam-1', siteId: 'site-1', status: 'online', name: 'Cam 1' },
        { id: 'cam-2', siteId: 'site-2', status: 'online', name: 'Cam 2' },
      ];
      return apiResult(siteId ? rows.filter((row) => row.siteId === siteId) : rows);
    });

    const view = wrap(<HomeNavigator />);
    // The site list narrows with the numbers. Leaving the other site on screen beside
    // figures that no longer describe it would put "we could not tell" against a site the
    // owner knows is running.
    await waitFor(() => {
      expect(view.getByText('Depot')).toBeTruthy();
      expect(view.queryByText('Warehouse')).toBeNull();
    });
  });

  // The picked site is remembered on the device and only its shape is checked when it
  // is read back, never whether the business still has that site. A site since removed
  // narrowed Home's site list to nothing, and an empty site list is what makes Home
  // render "Nothing to show yet" - for a business whose cameras and alerts are
  // reporting in fine.
  it('answers for the whole business when the remembered site is gone', async () => {
    mockStoredScope = JSON.stringify({ kind: 'site', siteId: 'site-gone', siteName: 'Depot' });
    api.getAlerts.mockImplementation(servesAlertPages);
    api.getAlertAggregate.mockImplementation(servesAlertRollup);
    api.getCameras.mockImplementation((...args: unknown[]) => {
      const siteId = args[1] as string | undefined;
      const rows = [{ id: 'cam-1', siteId: 'site-1', status: 'online', name: 'Cam 1' }];
      return apiResult(siteId ? rows.filter((row) => row.siteId === siteId) : rows);
    });

    const view = wrap(<HomeNavigator />);

    // Only an unscoped re-ask can produce this line: every alert this server holds
    // belongs to site-1, so a Home still asking about the site that is gone would have
    // been handed nothing and would have said all was quiet.
    await waitFor(() => expect(view.getByText('78 things need your attention.')).toBeTruthy());
    expect(view.queryByText('Nothing to show yet')).toBeNull();
    expect(view.getAllByText('Warehouse').length).toBeGreaterThan(0);
  });

  it('pushes to Site Overview when a site is opened, with a way back', async () => {
    const view = wrap(<HomeNavigator />);
    await waitFor(() => expect(view.getByText('Warehouse')).toBeTruthy());

    fireEvent.press(view.getByText('Warehouse'));

    await waitFor(() => expect(view.getByRole('header', { name: 'Warehouse' })).toBeTruthy());
    expect(view.getByLabelText('Go back')).toBeTruthy();
  });
});
