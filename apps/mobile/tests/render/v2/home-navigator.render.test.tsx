// apps/mobile/tests/render/v2/home-navigator.render.test.tsx
import React from 'react';
import { FlatList, ScrollView, Text } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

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
import HomeNavigator, { todayIncidentWindow, siteIncidentDay } from '../../../src/redesign-v2/home/HomeNavigator';
import { validSiteTimezone } from '../../../src/redesign-v2/home/homeProjection';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider, useScope } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { navigateToTabScreen } from '../../../src/redesign-v2/navigation/crossTabNavigation';

jest.mock('../../../src/redesign-v2/navigation/crossTabNavigation', () => ({ navigateToTabScreen: jest.fn() }));

function ScopeProbe() {
  const { scope } = useScope();
  return <Text testID="home-test-scope">{JSON.stringify(scope)}</Text>;
}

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
  listIncidents: jest.fn(serveHomeIncidents),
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

function tree(node: React.ReactElement) {
  return (
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <CapabilityProvider granted={['live', 'recordings']}>
          <ScopeProvider>
            <ScopeProbe />
            <NavigationContainer>{node}</NavigationContainer>
          </ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>
  );
}

function wrap(node: React.ReactElement) {
  return render(tree(node));
}

// Adapt the retained raw fixtures to the grouped owner contract without making raw API calls.
function incidentPage(rows: Array<Record<string, unknown>>, page: number, total: number) {
  const lastSeenAt = Date.now();
  return Promise.resolve({ ok: true as const, data: rows.map(row => ({ ...row,
    id: `incident-${row.id}`, incidentId: `incident-${row.id}`, latestEventId: row.id,
    incidentStatus: 'active', summary: row.title, lastSeenAt,
    snapshotUrl: row.hasPreview ? '/representative.jpg' : undefined,
  })), meta: { page, limit: 50, total, completeness: total > page * 50 ? 'partial' : 'complete' } });
}
async function serveHomeIncidents(...args: unknown[]): ReturnType<typeof incidentPage> {
  const query = args[1] as { page: number };
  const fetch = api.getAlerts.getMockImplementation()! as (...args: unknown[]) => Promise<{ data: Array<Record<string, unknown>> }>;
  const count = api.getAlertAggregate.getMockImplementation()! as (...args: unknown[]) => Promise<{ data: { total: number } }>;
  const [rows, aggregate] = await Promise.all([fetch(args[0], undefined, query.page, { status: 'new,ack' }), count(args[0], undefined, { status: 'new,ack' })]);
  return incidentPage(rows.data, query.page, aggregate.data.total);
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
  const filters = args[2] as { status?: string; view?: string } | undefined;
  // In this fixture unresolved events occurred today; handled rows are from last week.
  const rows = askedFor(filters?.view === 'incidents' ? 'new,ack' : filters?.status, siteId);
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

// The business whose sites the registry cannot put a name to. Both site rows arrive
// with an id and nothing readable, so homeProjection drops them rather than printing an
// identifier at the owner - and behind those two nameless rows sit five cameras
// reporting in and seventy-eight alerts still open. Everything Home draws apart from
// the site cards themselves is still there to draw.
function servesSitesNobodyCanName() {
  api.listSites.mockImplementation(() => apiResult([{ id: 'site-1' }, { id: 'site-2' }]));
  api.getCameras.mockImplementation(() =>
    apiResult(
      Array.from({ length: 5 }, (_unused, index) => ({
        id: `cam-${index}`,
        siteId: 'site-1',
        status: 'online',
        name: `Cam ${index + 1}`,
      })),
    ),
  );
  api.getAlerts.mockImplementation(servesAlertPages);
  api.getAlertAggregate.mockImplementation(servesAlertRollup);
}

describe('HomeNavigator', () => {
  it('keeps all three original attention items on the full route after reducing the Home preview', async () => {
    const alerts = [openPage[0], { ...openPage[1], title: 'Second attention item' }, { ...openPage[2], title: 'Third attention item' }];
    api.getAlerts.mockImplementation(() => apiResult(alerts));
    api.getAlertAggregate.mockImplementation(() => apiResult(largeRollup(3)));
    const view = wrap(<HomeNavigator />);
    try {
      await view.findByText('Crowd threshold exceeded');
      expect(view.queryByText('Second attention item')).toBeNull();
      expect(view.queryByText('Third attention item')).toBeNull();
      fireEvent.press(view.getByLabelText('View active incidents and camera issues'));
      await view.findByRole('header', { name: 'Needs your attention' });
      const list = view.UNSAFE_getAllByType(FlatList).find((node) => node.props.data?.some((item: { target?: { incidentId?: string } }) => item.target?.incidentId === `incident-${alerts[0].id}`));
      expect(list).toBeDefined();
      expect(list!.props.data.map((item: { target: { incidentId: string } }) => item.target.incidentId)).toEqual(expect.arrayContaining(alerts.map((item) => `incident-${item.id}`)));
      expect(list!.props.data).toHaveLength(3);
      expect(await view.findByText('Second attention item')).toBeTruthy();
      expect(view.getByText('Third attention item')).toBeTruthy();
    } finally { view.unmount(); }
  });

  it('the portfolio attention remainder opens all-site alerts despite a remembered site', async () => {
    mockStoredScope = JSON.stringify({ kind: 'site', siteId: 'site-1', siteName: 'Warehouse' });
    api.listIncidents.mockImplementation(async (...args: unknown[]) => {
      const page = (args[1] as { page: number }).page;
      return incidentPage(openPage.map((row, index) => ({ ...row, id: `page-${page}-${index}` })), page, 201);
    });
    api.getAlertAggregate.mockImplementation(() => apiResult(largeRollup(78)));
    const view = wrap(<HomeNavigator />);
    await view.findByText('78 incidents today.');
    await waitFor(() => expect(view.getByTestId('home-test-scope').props.children).toContain('site-1'));
    fireEvent.press(view.getByLabelText('View active incidents and camera issues'));
    fireEvent.press(await view.findByText('Showing 200 of 201 active incidents. Open incidents for the rest.'));
    expect(navigateToTabScreen).toHaveBeenLastCalledWith(expect.anything(), 'Alerts', 'AlertsList', { view: 'incidents', status: 'active', returnTab: 'Home' });
    await waitFor(() => expect(view.getByTestId('home-test-scope').props.children).toBe(JSON.stringify({ kind: 'all-sites' })));
    view.unmount();
  });

  it('keeps named-site online cameras and grouped incident drilldowns in the counted scope/window', async () => {
    api.getAlertAggregate.mockClear();
    api.getAlertAggregate.mockImplementation((...args: unknown[]) => apiResult({ ...largeRollup(217), openTotal: 3 }));
    const view = wrap(<HomeNavigator />);
    await view.findByText('217 incidents today.');
    fireEvent.press(view.getByLabelText(/^Warehouse\./));
    await view.findByLabelText('Incidents today: 217');
    await waitFor(() => expect(view.getByTestId('home-test-scope').props.children).toBe(JSON.stringify({ kind: 'site', siteId: 'site-1', siteName: 'Warehouse' })));
    fireEvent.press(view.getByLabelText('Cameras online: 1 of 1'));
    expect(navigateToTabScreen).toHaveBeenLastCalledWith(expect.anything(), 'Live', 'LiveGrid', { siteId: 'site-1', cameraHealth: 'online' });
    const scopedCall = api.getAlertAggregate.mock.calls.find((call) => call[1] === 'site-1')!;
    const window = scopedCall[2] as unknown as { from: number; to: number };
    fireEvent.press(view.getByLabelText('Incidents today: 217'));
    expect(navigateToTabScreen).toHaveBeenLastCalledWith(expect.anything(), 'Alerts', 'AlertsList', {
      view: 'incidents', windowIntent: 'today', from: window.from, to: window.to, siteId: 'site-1', timeBasis: 'detection_event_time', returnTab: 'Home',
    });
    fireEvent.press(view.getByLabelText('Open incidents today: 3'));
    expect(navigateToTabScreen).toHaveBeenLastCalledWith(expect.anything(), 'Alerts', 'AlertsList', {
      view: 'incidents', windowIntent: 'today', from: window.from, to: window.to, siteId: 'site-1', timeBasis: 'detection_event_time', status: 'active', returnTab: 'Home',
    });
    fireEvent.press(view.getByLabelText('Cam 1. Online'));
    expect(navigateToTabScreen).toHaveBeenLastCalledWith(expect.anything(), 'Live', 'CameraDetail', { cameraId: 'cam-1', returnTab: 'Home' });
    view.unmount();
  });

  it('portfolio camera and today doors explicitly clear a remembered site and retain counted bounds', async () => {
    mockStoredScope = JSON.stringify({ kind: 'site', siteId: 'site-1', siteName: 'Warehouse' });
    api.getAlertAggregate.mockClear();
    api.getAlertAggregate.mockImplementation(() => apiResult({ ...largeRollup(217), openTotal: 3 }));
    const view = wrap(<HomeNavigator />);
    await view.findByText('217 incidents today.');
    await waitFor(() => expect(view.getByTestId('home-test-scope').props.children).toContain('site-1'));
    const counted = api.getAlertAggregate.mock.calls.find((call) => (call[2] as unknown as { view?: string })?.view === 'incidents')![2] as unknown as { from: number; to: number };
    fireEvent.press(view.getByLabelText('Cameras online: 1 of 1. Opens live cameras'));
    expect(navigateToTabScreen).toHaveBeenLastCalledWith(expect.anything(), 'Live', 'LiveGrid', { cameraHealth: 'online' });
    await waitFor(() => expect(view.getByTestId('home-test-scope').props.children).toBe(JSON.stringify({ kind: 'all-sites' })));
    fireEvent.press(view.getByLabelText("Open incidents today: 3. Opens today's open incidents"));
    expect(navigateToTabScreen).toHaveBeenLastCalledWith(expect.anything(), 'Alerts', 'AlertsList', {
      view: 'incidents', windowIntent: 'today', from: counted.from, to: counted.to, timeBasis: 'detection_event_time', status: 'active', returnTab: 'Home',
    });
    view.unmount();
  });

  it('the shared helper preserves tab landing roots through direct and root-fallback navigation', () => {
    const actual = jest.requireActual('../../../src/redesign-v2/navigation/crossTabNavigation') as { navigateToTabScreen: typeof navigateToTabScreen };
    const navigate = jest.fn();
    actual.navigateToTabScreen({ getParent: () => ({ navigate, getState: () => ({ routeNames: ['Home', 'Live'] }) }) }, 'Live', 'CameraDetail', { cameraId: 'cam-1', returnTab: 'Home' });
    expect(navigate).toHaveBeenLastCalledWith('Live', { screen: 'CameraDetail', params: { cameraId: 'cam-1', returnTab: 'Home' }, initial: false });
    actual.navigateToTabScreen({ getParent: () => ({ navigate }) }, 'More', 'Recordings', { returnTab: 'Home' });
    expect(navigate).toHaveBeenLastCalledWith('Tabs', { screen: 'More', initial: false, params: { screen: 'Recordings', params: { returnTab: 'Home' }, initial: false } });
  });

  it('uses local midnight and a rounded current minute for the explicit today window', () => {
    const now = new Date(2026, 9, 13, 21, 17, 43, 789);
    expect(todayIncidentWindow(now)).toEqual({
      from: new Date(2026, 9, 13, 0, 0, 0, 0).getTime(),
      to: new Date(2026, 9, 13, 21, 17, 0, 0).getTime(),
    });
    expect(todayIncidentWindow(new Date(2026, 9, 14, 0, 1)).from).not.toBe(todayIncidentWindow(now).from);
  });

  it('keeps grouped today incidents and certified open incidents separate from raw detections and all-time backlog', async () => {
    api.getAlertAggregate.mockClear();
    api.getAlerts.mockImplementation(() => apiResult(openPage));
    api.getAlertAggregate.mockImplementation((...args: unknown[]) => {
      const filters = args[2] as { view?: string; from?: number; to?: number };
      return apiResult(filters.view === 'incidents'
        ? { ...largeRollup(217), metric: 'grouped_incidents', timeBasis: 'detection_event_time',
          from: filters.from!, to: filters.to!, generatedAt: new Date().toISOString(), detectionTotal: 4158, openTotal: 3 }
        : largeRollup(54884));
    });
    const view = wrap(<HomeNavigator />);
    expect(await view.findByText('217 incidents today.')).toBeTruthy();
    expect(view.getByLabelText(/^Incidents today: 217(?:\. Opens today\x27s (?:open )?incidents)?$/)).toBeTruthy();
    expect(view.getByLabelText(/^Open incidents today: 3(?:\. Opens today\x27s (?:open )?incidents)?$/)).toBeTruthy();
    expect(view.queryByLabelText('Open alerts: 54884. Opens alerts')).toBeNull();
    expect(view.queryByText('3553 urgent')).toBeNull();
    expect(view.getByText('Active incidents and camera issues')).toBeTruthy();
    fireEvent.press(view.getByLabelText(/^Warehouse\./));
    expect(await view.findByLabelText(/^Incidents today: 217(?:\. Opens today\x27s (?:open )?incidents)?$/)).toBeTruthy();
    expect(view.getByLabelText(/^Open incidents today: 3(?:\. Opens today\x27s (?:open )?incidents)?$/)).toBeTruthy();
    const siteCall = api.getAlertAggregate.mock.calls.find((call) => call[1] === 'site-1') as unknown[] | undefined;
    expect(siteCall).toBeDefined();
    expect(siteCall![2]).toEqual({ view: 'incidents', ...todayIncidentWindow() });
    expect((siteCall![2] as { status?: string }).status).toBeUndefined();
    view.unmount();
  });

  it('refreshes the today query window and automatically drops the previous day question', async () => {
    jest.useFakeTimers();
    const firstNow = new Date(2026, 9, 13, 23, 59, 30);
    jest.setSystemTime(firstNow);
    api.getAlertAggregate.mockClear();
    api.getAlertAggregate.mockImplementation((...args: unknown[]) => {
      const filters = args[2] as { view?: string; from?: number; to?: number };
      return apiResult({ ...largeRollup(filters.view === 'incidents' ? 217 : 54884), from: filters.from ?? 0, to: filters.to ?? 0 });
    });
    const view = wrap(<HomeNavigator />);
    try {
      await act(async () => { await Promise.resolve(); await Promise.resolve(); });
      await waitFor(() => expect(view.getByText('217 incidents today.')).toBeTruthy());
      await act(async () => { jest.advanceTimersByTime(30_001); });
      await waitFor(() => expect(api.getAlertAggregate.mock.calls.some((call) => {
        const filters = call[2] as { view?: string; from?: number };
        return filters.view === 'incidents' && filters.from === new Date(2026, 9, 14).getTime();
      })).toBe(true));
      jest.setSystemTime(new Date(2026, 9, 14, 0, 5, 43));
      await act(async () => { view.UNSAFE_getAllByType(ScrollView).slice(-1)[0].props.refreshControl.props.onRefresh(); });
      await waitFor(() => expect(api.getAlertAggregate).toHaveBeenCalledWith(services.session, undefined, { view: 'incidents', ...todayIncidentWindow() }));
    } finally {
      view.unmount();
      jest.useRealTimers();
    }
  });

  function largeRollup(total: number) {
    return { total, byStatus: [{ status: 'new', count: total }], bySeverity: [], byCategory: [], from: 0, to: 0, generatedAt: '', completeness: 'complete' as const };
  }

  it('reads an exact selected-site total independently of a seventy-thousand-alert portfolio preview', async () => {
    api.getAlerts.mockClear();
    api.getAlertAggregate.mockClear();
    api.getAlerts.mockImplementation((...args: unknown[]) => apiResult(openPage.map((row, index) => ({ ...row, id: `page-${args[2]}-${index}` }))));
    api.getAlertAggregate.mockImplementation((...args: unknown[]) => apiResult(largeRollup(args[1] === 'site-1' ? 5123 : 71658)));
    const view = wrap(<HomeNavigator />);
    await waitFor(() => expect(view.getByText('71,658 incidents today.')).toBeTruthy());
    expect(api.getAlertAggregate).not.toHaveBeenCalledWith(services.session, 'site-1', expect.anything());
    fireEvent.press(view.getByLabelText(/^Warehouse\./));
    await waitFor(() => expect(view.getByLabelText(/^Incidents today: 5,123(?:\. Opens today\x27s (?:open )?incidents)?$/)).toBeTruthy());
    expect(api.getAlertAggregate).toHaveBeenCalledWith(services.session, 'site-1', expect.objectContaining({ view: 'incidents', from: expect.any(Number), to: expect.any(Number) }));
    expect(api.listIncidents).toHaveBeenCalledTimes(4);
    expect(api.getAlerts).not.toHaveBeenCalled();
    fireEvent.press(view.getByLabelText('Go back'));
    expect(await view.findByText('71,658 incidents today.')).toBeTruthy();
    view.unmount();
  });

  it.each([403, 503])('a scoped aggregate refusal %s does not reuse a sampled portfolio count and offers recovery when retryable', async (status) => {
    api.getAlertAggregate.mockImplementation((...args: unknown[]) => args[1]
      ? Promise.resolve({ ok: false, error: { code: `HTTP_${status}`, status, message: 'Scoped aggregate refused', retryable: status === 503 }, meta: {} }) as never
      : apiResult(largeRollup(71658)));
    api.getAlerts.mockImplementation(() => apiResult(openPage));
    const view = wrap(<HomeNavigator />);
    await waitFor(() => expect(view.getByText('71,658 incidents today.')).toBeTruthy());
    fireEvent.press(view.getByLabelText(/^Warehouse\./));
    expect(await view.findByText(status === 403 ? 'Not available to you' : "We couldn’t load today’s incident count")).toBeTruthy();
    expect(view.queryByLabelText(/^Incidents today: 50(?:\. Opens today\x27s (?:open )?incidents)?$/)).toBeNull();
    if (status === 503) {
      api.getAlertAggregate.mockImplementation((...args: unknown[]) => apiResult(largeRollup(args[1] ? 0 : 71658)));
      fireEvent.press(view.getByText('Try again'));
      expect(await view.findByLabelText(/^Incidents today: 0(?:\. Opens today\x27s (?:open )?incidents)?$/)).toBeTruthy();
    }
    view.unmount();
  });

  it('a late aggregate for the previous selected site cannot overwrite the current site count', async () => {
    api.listSites.mockImplementation(() => apiResult([{ id: 'site-1', name: 'Warehouse' }, { id: 'site-2', name: 'Depot' }]));
    type Aggregate = Awaited<ReturnType<typeof api.getAlertAggregate>>;
    let finishOld!: (result: Aggregate) => void;
    api.getAlertAggregate.mockImplementation((...args: unknown[]) => args[1] === 'site-1'
      ? new Promise<Aggregate>((resolve) => { finishOld = resolve; })
      : apiResult(largeRollup(args[1] === 'site-2' ? 9 : 71658)));
    api.getAlerts.mockImplementation(() => apiResult(openPage));
    const view = wrap(<HomeNavigator />);
    await waitFor(() => expect(view.getByText('71,658 incidents today.')).toBeTruthy());
    fireEvent.press(view.getByLabelText(/^Warehouse\./));
    await waitFor(() => expect(view.getAllByRole('header', { name: 'Warehouse' })[0]).toBeTruthy());
    fireEvent.press(view.getByLabelText('Go back'));
    fireEvent.press(view.getByLabelText(/^Depot\./));
    expect(await view.findByLabelText(/^Incidents today: 9(?:\. Opens today\x27s (?:open )?incidents)?$/)).toBeTruthy();
    await act(async () => { finishOld({ ok: true, data: largeRollup(5123), meta: {} }); });
    expect(view.getByLabelText(/^Incidents today: 9(?:\. Opens today\x27s (?:open )?incidents)?$/)).toBeTruthy();
    expect(view.queryByLabelText(/^Incidents today: 5,123(?:\. Opens today\x27s (?:open )?incidents)?$/)).toBeNull();
    view.unmount();
  });

  it('a replacement actor/workspace hides the prior site count and ignores its late answer', async () => {
    const previousSession = services.session;
    const previousWorkspace = services.activeWorkspaceId;
    type Aggregate = Awaited<ReturnType<typeof api.getAlertAggregate>>;
    let finishOld!: (result: Aggregate) => void;
    let siteRequest = 0;
    api.getAlertAggregate.mockImplementation((...args: unknown[]) => {
      if (!args[1]) return apiResult(largeRollup(71658));
      siteRequest += 1;
      if (siteRequest === 1) return apiResult(largeRollup(5123));
      if (siteRequest === 2) return new Promise<Aggregate>((resolve) => { finishOld = resolve; });
      return Promise.resolve({ ok: false, error: { code: 'HTTP_403', status: 403, message: 'New actor denied', retryable: false }, meta: {} }) as never;
    });
    api.getAlerts.mockImplementation(() => apiResult(openPage));
    const view = wrap(<HomeNavigator />);
    try {
      await waitFor(() => expect(view.getByText('71,658 incidents today.')).toBeTruthy());
      fireEvent.press(view.getByLabelText(/^Warehouse\./));
      expect(await view.findByLabelText(/^Incidents today: 5,123(?:\. Opens today\x27s (?:open )?incidents)?$/)).toBeTruthy();
      // Pull-to-refresh starts an old actor's request while retaining its same-question count.
      await act(async () => {
        view.UNSAFE_getAllByType(ScrollView).slice(-1)[0].props.refreshControl.props.onRefresh();
      });
      await waitFor(() => expect(siteRequest).toBe(2));
      services.session = { tenantId: 'new-workspace', principalId: 'new-actor' };
      services.activeWorkspaceId = 'new-workspace';
      view.rerender(tree(<HomeNavigator />));
      expect(await view.findByText('Not available to you')).toBeTruthy();
      expect(view.queryByLabelText(/^Incidents today: 5,123(?:\. Opens today\x27s (?:open )?incidents)?$/)).toBeNull();
      await act(async () => { finishOld({ ok: true, data: largeRollup(9999), meta: {} }); });
      expect(view.queryByLabelText(/^Incidents today: 9,999(?:\. Opens today\x27s (?:open )?incidents)?$/)).toBeNull();
      expect(view.getByText('Not available to you')).toBeTruthy();
    } finally {
      services.session = previousSession;
      services.activeWorkspaceId = previousWorkspace;
      view.unmount();
    }
  });

  it.each([undefined, '5123', -1, Number.NaN])('a malformed scoped aggregate total %s never becomes zero', async (total) => {
    api.getAlerts.mockImplementation(() => apiResult(openPage));
    api.getAlertAggregate.mockImplementation((...args: unknown[]) => apiResult(args[1] ? { ...largeRollup(5123), total } : largeRollup(71658)) as never);
    const view = wrap(<HomeNavigator />);
    await waitFor(() => expect(view.getByText('71,658 incidents today.')).toBeTruthy());
    fireEvent.press(view.getByLabelText(/^Warehouse\./));
    expect(await view.findByText("We couldn’t load today’s incident count")).toBeTruthy();
    expect(view.queryByLabelText(/^Incidents today: 0(?:\. Opens today\x27s (?:open )?incidents)?$/)).toBeNull();
    view.unmount();
  });

  it('uses the selected site calendar for counts, links and DST-day rollover', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-03-09T03:59:30Z'));
    api.listSites.mockImplementation(() => apiResult([{ id: 'site-1', name: 'Warehouse', timezone: 'America/New_York' }]));
    api.getAlertAggregate.mockClear();
    api.getAlertAggregate.mockImplementation(() => apiResult({ ...largeRollup(217), openTotal: 3 }));
    const view = wrap(<HomeNavigator />);
    try {
      await view.findByText('217 incidents today.');
      fireEvent.press(view.getByLabelText(/^Warehouse\./));
      await view.findByLabelText('Incidents today: 217');
      const first = api.getAlertAggregate.mock.calls.find((call) => call[1] === 'site-1')![2] as unknown as { from: number; to: number };
      expect(first.from).toBe(Date.parse('2026-03-08T05:00:00Z'));
      fireEvent.press(view.getByLabelText('Incidents today: 217'));
      expect(navigateToTabScreen).toHaveBeenLastCalledWith(expect.anything(), 'Alerts', 'AlertsList', {
        view: 'incidents', windowIntent: 'today', from: first.from, to: first.to, siteId: 'site-1', timeBasis: 'detection_event_time', returnTab: 'Home',
      });
      await act(async () => { jest.advanceTimersByTime(30_001); });
      await waitFor(() => expect(api.getAlertAggregate.mock.calls.some((call) =>
        call[1] === 'site-1' && (call[2] as unknown as { from: number }).from === Date.parse('2026-03-09T04:00:00Z'),
      )).toBe(true));
    } finally { view.unmount(); jest.useRealTimers(); }
  });
  afterEach(() => {
    jest.mocked(navigateToTabScreen).mockClear();
    mockStoredScope = null;
    // ScopeContext now only restores a stored site if it is on this same list
    // (the fix for the "remembered site the owner no longer has" defect), so
    // any test that stores a scope naming a site beyond site-1 must also put
    // that site on the fixture services.sites reads - reset it here so that
    // widening stays scoped to the one test that needs it.
    services.sites = [{ id: 'site-1', name: 'Warehouse' }];
    api.listSites.mockImplementation(() => apiResult([{ id: 'site-1', name: 'Warehouse' }]));
    api.getCameras.mockImplementation(() =>
      apiResult([{ id: 'cam-1', siteId: 'site-1', status: 'online', name: 'Cam 1' }]),
    );
    api.listIncidents.mockClear();
    api.listIncidents.mockImplementation(serveHomeIncidents);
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

  it('loads active grouped lifecycle across pages without any raw list or all-time aggregate request', async () => {
    api.getAlerts.mockClear(); api.getAlertAggregate.mockClear();
    api.listIncidents.mockImplementation(async (...args: unknown[]) => {
      const query = args[1] as { page: number };
      const result = await incidentPage(Array.from({ length: query.page === 1 ? 50 : 28 }, (_, i) => ({
        ...openPage[0], id: `latest-${(query.page - 1) * 50 + i}`, title: `Grouped incident ${(query.page - 1) * 50 + i}`, status: 'closed',
      })), query.page, 78);
      return { ...result, data: result.data.map(row => ({ ...row, lastSeenAt: Date.UTC(2026, 9, 16) + Number(String(row.latestEventId).replace('latest-', '')) * 1000 })) };
    });
    const view = wrap(<HomeNavigator />);
    try {
      expect(await view.findByText('78 need attention')).toBeTruthy();
      expect(api.listIncidents.mock.calls.map(call => call[1])).toEqual([
        { status: 'active', page: 1, limit: 50 }, { status: 'active', page: 2, limit: 50 },
      ]);
      expect(api.getAlerts).not.toHaveBeenCalled();
      expect(api.getAlertAggregate.mock.calls.every(call => (call[2] as { view?: string }).view === 'incidents')).toBe(true);
      fireEvent.press(view.getByRole('button', { name: /Grouped incident 77\./ }));
      expect(navigateToTabScreen).toHaveBeenLastCalledWith(expect.anything(), 'Alerts', 'IncidentDetail', { incidentId: 'incident-latest-77', returnTab: 'Home' });
    } finally { view.unmount(); }
  });

  it.each(['failed-page', 'changed-total', 'duplicate'] as const)('keeps useful grouped rows but withholds exact site counts after %s', async variant => {
    api.listIncidents.mockImplementation(async (...args: unknown[]) => {
      const page = (args[1] as { page: number }).page;
      if (page === 2 && variant === 'failed-page') return { ok: false, error: { status: 502, code: 'HTTP_502', message: 'Unavailable', retryable: true }, meta: {} } as never;
      return incidentPage(Array.from({ length: page === 1 ? 50 : 28 }, (_, i) => ({ ...openPage[0], id: page === 2 && variant === 'duplicate' ? `item-${i}` : `item-${(page - 1) * 50 + i}` })), page, page === 2 && variant === 'changed-total' ? 79 : 78);
    });
    const view = wrap(<HomeNavigator />);
    try {
      expect(await view.findByText('Active incidents could not be loaded.')).toBeTruthy();
      expect(view.queryByText('50 need attention')).toBeNull();
      expect(view.queryByText('78 need attention')).toBeNull();
      expect(view.getByText('Crowd threshold exceeded')).toBeTruthy();
    } finally { view.unmount(); }
  });

  it('discards a delayed active incident collection after the account/session changes', async () => {
    const previousSession = services.session;
    let resolveOld!: (value: Awaited<ReturnType<typeof incidentPage>>) => void;
    const oldPage = new Promise<Awaited<ReturnType<typeof incidentPage>>>(resolve => { resolveOld = resolve; });
    api.listIncidents.mockImplementation((...args: unknown[]) => args[0] === previousSession
      ? oldPage : incidentPage([{ ...openPage[0], id: 'new-account', title: 'New account incident' }], 1, 1));
    const view = wrap(<HomeNavigator />);
    try {
      await waitFor(() => expect(api.listIncidents).toHaveBeenCalledWith(previousSession, { status: 'active', page: 1, limit: 50 }));
      services.session = { changed: true };
      view.rerender(tree(<HomeNavigator />));
      expect(await view.findByText('New account incident')).toBeTruthy();
      await act(async () => { resolveOld(await incidentPage([{ ...openPage[0], id: 'old-account', title: 'Old account incident' }], 1, 1)); });
      expect(view.queryByText('Old account incident')).toBeNull();
      expect(view.getByText('New account incident')).toBeTruthy();
    } finally { services.session = previousSession; view.unmount(); }
  });

  it('shows the current incidents while the site inventory is still loading', async () => {
    let resolveSites!: (value: Awaited<ReturnType<typeof api.listSites>>) => void;
    api.listSites.mockImplementationOnce(() => new Promise(resolve => { resolveSites = resolve; }));
    api.listIncidents.mockImplementation(() =>
      incidentPage([{ ...openPage[0], id: 'urgent', title: 'Current incident before inventory' }], 1, 1));
    const view = wrap(<HomeNavigator />);
    try {
      expect(await view.findByText('Current incident before inventory')).toBeTruthy();
      expect(view.queryByLabelText(/^Warehouse\./)).toBeNull();
      await act(async () => { resolveSites(await apiResult([{ id: 'site-1', name: 'Warehouse' }])); });
      expect(await view.findByLabelText(/^Warehouse\./)).toBeTruthy();
      expect(view.getByText('Current incident before inventory')).toBeTruthy();
    } finally { view.unmount(); }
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
    await waitFor(() => expect(view.getByText('78 incidents today.')).toBeTruthy());
    expect(view.getAllByText('Warehouse').length).toBeGreaterThan(0);
    expect(view.queryByText('50 need attention')).toBeNull();
    expect(view.getAllByText('Needs attention').length).toBeGreaterThan(0);
    // The portfolio figure does have a rollup behind it, so it is still stated.
    expect(view.getByText('78 incidents today.')).toBeTruthy();
  });

  // The design shows a short ranked teaser here, not the whole feed.
  it('shows the leading attention card and a way through to the rest', async () => {
    api.getAlerts.mockImplementation(() => apiResult(openPage));

    const view = wrap(<HomeNavigator />);
    await waitFor(() =>
      expect(view.getByLabelText('View active incidents and camera issues')).toBeTruthy(),
    );
    expect(view.getAllByText('Crowd threshold exceeded').length).toBe(1);
  });

  // Home read the newest fifty alerts and nothing else, so a business with 78 open had 28
  // of them behind a wall with no door and no sign on it, and every site's own figure was
  // withheld because fifty was only ever a share of page one.
  it('reads every open alert the rollup counts, so a site can state its own number', async () => {
    api.getAlerts.mockImplementation(servesAlertPages);
    api.getAlertAggregate.mockImplementation(servesAlertRollup);

    const view = wrap(<HomeNavigator />);
    await waitFor(() => expect(view.getByText('78 incidents today.')).toBeTruthy());
    // The site card now says how many, because Home is holding all 78 and not the 50 that
    // one page carries.
    expect(view.getByText('78 need attention')).toBeTruthy();
    expect(view.queryByText('50 need attention')).toBeNull();
    expect(view.queryByText('Needs attention')).toBeNull();
  });

  // The red count beside "Needs your attention" is the number the owner uses to decide
  // whether to get out of bed. It used to disappear for good the moment a business closed
  // its first alert, because the rollup's severity tally counted handled alerts too.
  it('does not present raw unresolved urgency as high/critical detections today', async () => {
    api.getAlerts.mockImplementation(servesAlertPages);
    api.getAlertAggregate.mockImplementation(servesAlertRollup);

    const view = wrap(<HomeNavigator />);
    await waitFor(() => expect(view.getByText('78 incidents today.')).toBeTruthy());
    expect(view.queryByText('77 urgent')).toBeNull();
    // 489 is 77 still urgent plus the 412 already dealt with. Crying wolf with that
    // number would be worse than the dash it replaced.
    expect(view.queryByText('489 urgent')).toBeNull();
  });

  // Pick a site on Live, come back to Home, and Home used to answer only for that site
  // while every screen around it still spoke as if it were the whole business - a
  // "Business" page with the tenant's own name over one site's cameras and alerts, with
  // nothing on screen saying so. Home is the one screen that always adds up the whole
  // business; the site the owner picked elsewhere is Live's business, not Home's.
  it('answers for the whole business, ignoring a site picked elsewhere', async () => {
    mockStoredScope = JSON.stringify({ kind: 'site', siteId: 'site-2', siteName: 'Depot' });
    services.sites = [
      { id: 'site-1', name: 'Warehouse' },
      { id: 'site-2', name: 'Depot' },
    ];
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
    // Both sites are still Home's, regardless of what is picked on Live.
    await waitFor(() => {
      expect(view.getByText('Depot')).toBeTruthy();
      expect(view.getByText('Warehouse')).toBeTruthy();
    });
    // And the calls that built those numbers asked for the whole business, not site-2.
    expect(api.getCameras).toHaveBeenCalledWith(expect.anything(), undefined);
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
    await waitFor(() => expect(view.getByText('78 incidents today.')).toBeTruthy());
    expect(view.queryByText('Nothing to show yet')).toBeNull();
    expect(view.getAllByText('Warehouse').length).toBeGreaterThan(0);
  });

  // A business whose sites cannot be named is not a business with nothing in it. Home
  // asked whether the site list was empty, and the site list is what is left AFTER the
  // nameless rows are dropped - so a tenant with five cameras and seventy-eight open
  // alerts was shown "Nothing to show yet", with the one warning that would have
  // explained it sitting inside the very section that was suppressed.
  it('shows the numbers, the attention list and the doors when no site can be named', async () => {
    servesSitesNobodyCanName();

    const view = wrap(<HomeNavigator />);

    // The line that names what is missing. It is the reason the site cards are absent,
    // and it has to reach the screen rather than be hidden by the same condition.
    await waitFor(() => expect(view.getByText('Sites could not be loaded.')).toBeTruthy());
    expect(view.queryByText('Nothing to show yet')).toBeNull();
    // The red count the owner uses to decide whether to get out of bed.
    expect(view.queryByText('77 urgent')).toBeNull();
    // The summary-first layout's one-card teaser, and the way through to the rest of the feed.
    expect(view.getAllByText('Crowd threshold exceeded').length).toBe(1);
    expect(view.getByLabelText('View active incidents and camera issues')).toBeTruthy();
    // All three doors, each with the number it is entitled to state. Sites needing
    // attention is genuinely unknowable here - no site's health could be established -
    // so it reads as a dash rather than a reassuring zero.
    // The total travels with the count now. "5" alone and "5 of 5" sound identical to a
    // sighted owner reading the tile but not to a screen reader, where a bare number could
    // be five of five or five of four hundred. The door speaks the caption too.
    expect(view.getByLabelText('Cameras online: 5 of 5. Opens live cameras')).toBeTruthy();
    expect(view.getByLabelText(/^Incidents today: 78(?:\. Opens today\x27s (?:open )?incidents)?$/)).toBeTruthy();
    // A screen reader hears "Unavailable", not the raw em dash sighted
    // owners see on the tile - the same word MetricCard already uses for an
    // unknown count, so this door does not invent a second way to say it.
    expect(
      view.getByLabelText(
        'Sites need attention: Unavailable. Opens everything needing attention',
      ),
    ).toBeTruthy();
    expect(view.getByText('Sites could not be named.')).toBeTruthy();
    expect(view.queryByText('Sites in Mehta Group')).toBeNull();
  });

  // The same one predicate blanked Business overview too, where "No sites yet" is not
  // merely unhelpful but false: this business has two sites, and the tile that counts
  // them counts the nameless ones as well.
  it('still counts the business and its cameras when no site can be named', async () => {
    servesSitesNobodyCanName();

    const view = wrap(<HomeNavigator />);
    await waitFor(() => expect(view.getByText('Sites could not be loaded.')).toBeTruthy());

    fireEvent.press(view.getByLabelText('Mehta Group. View business'));

    await waitFor(() => expect(view.getByRole('header', { name: 'Business' })).toBeTruthy());
    expect(view.queryByText('No sites yet')).toBeNull();
    expect(view.getByLabelText('Sites. 2')).toBeTruthy();
    expect(view.queryByLabelText('Urgent. 77')).toBeNull();
    expect(view.getByLabelText(/^Incidents today: 78(?:\. Opens today\x27s (?:open )?incidents)?$/)).toBeTruthy();
    expect(view.getByLabelText(/^Open incidents today: Unavailable(?:\. Opens today\x27s (?:open )?incidents)?$/)).toBeTruthy();
    expect(view.getByLabelText('Cameras online: 5 of 5')).toBeTruthy();
    expect(view.getByText('Sites could not be named.')).toBeTruthy();
    expect(view.getAllByText('Sites').length).toBe(1);
  });

  // And the Attention centre, where the blank screen made the opposite claim from the
  // truth: "Everything looks normal" over seventy-seven unread high-severity alerts.
  it('still lists everything needing attention when no site can be named', async () => {
    servesSitesNobodyCanName();

    const view = wrap(<HomeNavigator />);
    await waitFor(() => expect(view.getByText('Sites could not be loaded.')).toBeTruthy());

    fireEvent.press(view.getByLabelText('View active incidents and camera issues'));

    await waitFor(() =>
      expect(view.getByRole('header', { name: 'Needs your attention' })).toBeTruthy(),
    );
    expect(view.queryByText('Everything looks normal.')).toBeNull();
    // Portfolio Home is still mounted underneath with its one-card teaser, so this
    // screen still supplies the full attention list, beyond the one preview.
    expect(view.getAllByText('Crowd threshold exceeded').length).toBeGreaterThan(3);
  });

  // The other half of the same rule. A business that genuinely has nothing yet still has
  // to be told so plainly - widening the emptiness test must not make the empty state
  // unreachable and leave a new owner staring at a greeting over three dashes.
  it('still says there is nothing to show for a business that really has nothing', async () => {
    api.listSites.mockImplementation(() => apiResult([]));
    api.getCameras.mockImplementation(() => apiResult([]));
    api.listIncidents.mockClear();
    api.listIncidents.mockImplementation(serveHomeIncidents);
    api.getAlerts.mockImplementation(() => apiResult([]));
    api.getAlertAggregate.mockImplementation(() =>
      apiResult({
        total: 0,
        byStatus: [],
        bySeverity: [],
        byCategory: [],
        from: 0,
        to: 0,
        generatedAt: '',
        completeness: 'complete' as const,
      }),
    );

    const view = wrap(<HomeNavigator />);
    await waitFor(() => expect(view.getByText('Nothing to show yet')).toBeTruthy());
  });

  it('pushes to Site Overview when a site is opened, with a way back', async () => {
    const view = wrap(<HomeNavigator />);
    await waitFor(() => expect(view.getByText('Warehouse')).toBeTruthy());

    fireEvent.press(view.getByText('Warehouse'));

    await waitFor(() => expect(view.getAllByRole('header', { name: 'Warehouse' })[0]).toBeTruthy());
    expect(view.getByLabelText('Go back')).toBeTruthy();
  });
});

describe('site incident calendar bounds', () => {
  it.each([
    ['2026-03-08T16:00:00Z', '2026-03-08T05:00:00Z', '2026-03-09T04:00:00Z', 23],
    ['2026-11-01T17:00:00Z', '2026-11-01T04:00:00Z', '2026-11-02T05:00:00Z', 25],
  ])('resolves both New York boundaries on %s', (now, from, next, hours) => {
    const day = siteIncidentDay(new Date(now as string), 'America/New_York', 'Asia/Kolkata')!;
    expect(day.from).toBe(Date.parse(from as string));
    expect(day.nextDayAt).toBe(Date.parse(next as string));
    expect(day.nextDayAt - day.from).toBe((hours as number) * 3_600_000);
  });
  it('validates projected zones and falls back site to device to UTC', () => {
    const now = new Date('2026-10-14T00:15:00Z');
    expect(validSiteTimezone(' Asia/Kolkata ')).toBe('Asia/Kolkata');
    expect(validSiteTimezone('bad/zone')).toBeUndefined();
    expect(validSiteTimezone(42)).toBeUndefined();
    expect(siteIncidentDay(now, 'Asia/Kolkata', 'UTC')?.from).toBe(Date.parse('2026-10-13T18:30:00Z'));
    expect(siteIncidentDay(now, 'bad/zone', 'Asia/Kolkata')?.from).toBe(Date.parse('2026-10-13T18:30:00Z'));
    expect(siteIncidentDay(now, undefined, 'bad/zone')?.from).toBe(Date.parse('2026-10-14T00:00:00Z'));
    expect(siteIncidentDay(new Date(NaN), 'UTC')).toBeNull();
  });
});

it.each(['error', 'incomplete'] as const)('retains a %s grouped count response through the real Home loader', async (variant) => {
  const previous = api.getAlertAggregate.getMockImplementation();
  api.getAlertAggregate.mockImplementation(((...args: unknown[]) => {
    const filters = args[2] as { view?: string } | undefined;
    if (filters?.view !== 'incidents') return servesAlertRollup(...args);
    if (variant === 'error') return Promise.resolve({ ok: false, error: { status: 502, code: 'HTTP_502', message: 'Could not load', retryable: true } });
    return apiResult({ total: 0, byStatus: [], bySeverity: [], byCategory: [], from: 0, to: 0, generatedAt: '', completeness: 'partial' });
  }) as never);
  const view = wrap(<HomeNavigator />);
  try {
    await view.findByText(variant === 'error' ? 'We couldn’t load today’s incident count' : 'Today’s incident count is incomplete');
    expect(view.queryByText('No incidents today')).toBeNull();
    expect(view.getByText('View incidents')).toBeTruthy();
    if (variant === 'incomplete') expect(view.queryByText('Try again')).toBeNull();
    else expect(view.getByText('Try again')).toBeTruthy();
  } finally {
    view.unmount();
    api.getAlertAggregate.mockImplementation(previous!);
  }
});
