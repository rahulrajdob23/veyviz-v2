import React from 'react';
import { FlatList } from 'react-native';
import { createNavigationContainerRef, NavigationContainer } from '@react-navigation/native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
jest.mock('@react-native-community/netinfo', () => ({ __esModule: true, addEventListener: () => () => undefined, fetch: () => Promise.resolve({ isConnected: true, isInternetReachable: true }) }));
import AlertsNavigator, { type AlertsStackParamList } from '../../../src/redesign-v2/alerts/AlertsNavigator';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import type { CanonicalIncident } from '../../../src/services/canonicalModels';

// services/alerts listIncidents owner fields, not the raw mobile event projection.
const incident = { id: 'group-1', incidentId: 'group-1', latestEventId: 'event-99', summary: 'Gate motion', type: 'ai_rule_restricted_presence', severity: 'high', status: 'closed', cameraId: 'camera-1', firstSeenAt: 1791943332000, lastSeenAt: 1791943932000, ts: 1791943932000, detectionCount: 93, latestImage: null as CanonicalIncident['latestImage'] };
const result = <T,>(data: T, meta: Record<string, unknown> = {}) => Promise.resolve({ ok: true as const, data, meta });
function buildServices() {
  return {
    api: {
      listIncidents: jest.fn((_session: unknown, _query: Record<string, unknown>) => result([incident], { total: 1, hasMore: false })),
      getIncident: jest.fn(() => result({ ...incident, sourceEvents: [{ id: 'event-99' }] })),
      getAlerts: jest.fn(() => result([{ id: 'event-99', title: 'Gate motion', cameraId: 'camera-1', severity: 'high', status: 'new', hasPreview: true, hasClip: false }])),
      getAlertAggregate: jest.fn(() => result({ bySeverity: [{ severity: 'high', count: 999 }], byCategory: [] })),
      getAlertDetail: jest.fn(() => result({ alert: { id: 'event-99', title: 'Restricted zone presence', severity: 'high', status: 'new', hasPreview: true, hasClip: false }, evidence: {} })),
    },
    evidenceRuntime: { loadThumbnail: jest.fn(async ({ alertId }: { alertId: string }) => ({ ok: true, data: { alertId, kind: 'preview', uri: 'file:///private/authorized-preview.jpg', expiresAt: new Date(Date.now() + 60_000).toISOString() } })) },
    session: { tenantId: 'tenant-1', principalId: 'actor-1' }, activeWorkspaceId: 'tenant-1',
    names: { camera: new Map([['camera-1', 'Gate camera']]), site: new Map([['site-1', 'HQ'], ['site-2', 'Reception']]), zone: new Map() },
    sites: [{ id: 'site-1', name: 'HQ' }, { id: 'site-2', name: 'Reception' }], onOpenAccount: jest.fn(), onRequestReauth: jest.fn(),
  };
}
function wrap(services: ReturnType<typeof buildServices>, params?: AlertsStackParamList['AlertsList']) {
  const navigation = createNavigationContainerRef<AlertsStackParamList>();
  const view = render(<ThemeProvider scheme="light"><ServicesProvider value={services as never}><CapabilityProvider granted={['live']}><ScopeProvider>
    <NavigationContainer ref={navigation} initialState={{ routes: [{ name: 'AlertsList', params }] } as never}><AlertsNavigator /></NavigationContainer>
  </ScopeProvider></CapabilityProvider></ServicesProvider></ThemeProvider>);
  return { view, navigation };
}

describe('Alerts follows the grouped web default', () => {
  // The first mount loads the native navigation and list modules on a cold runner.
  it('uses the grouped incident image event when the latest detection has no still', async () => {
    const services = buildServices();
    const imageEvent = { ...incident, latestImage: { sourceEventId: 'event-77', url: '/preview' } };
    services.api.listIncidents.mockImplementation(() => result([imageEvent], { total: 1, hasMore: false }));
    const { view } = wrap(services);
    await view.findByText('Restricted zone presence');
    act(() => view.UNSAFE_getByType(FlatList).props.onViewableItemsChanged({
      viewableItems: [{ key: imageEvent.incidentId, item: imageEvent, index: 0, isViewable: true }],
      changed: [],
    }));
    await waitFor(() => expect(services.evidenceRuntime.loadThumbnail).toHaveBeenCalledWith({
      session: services.session, alertId: 'event-77',
    }, undefined, expect.anything()));
    expect(services.evidenceRuntime.loadThumbnail).toHaveBeenCalledTimes(1);
    await view.findByTestId('alert-thumbnail');
  }, 60_000);

  it('applies day and hour filters to both grouped incidents and raw events', async () => {
    const services = buildServices();
    const { view } = wrap(services);
    await view.findByText('Restricted zone presence');
    expect(view.queryByText('Time range')).toBeNull();
    fireEvent.press(view.getByRole('button', { name: 'Filter' }));
    fireEvent.press(view.getByRole('button', { name: 'Last 7 days' }));
    expect(services.api.listIncidents.mock.calls.at(-1)?.[1].from).toBeUndefined();
    fireEvent.press(view.getByRole('button', { name: 'Apply filters' }));
    const range = await waitFor(() => {
      const query = services.api.listIncidents.mock.calls.at(-1)?.[1];
      expect(query?.timeBasis).toBe('detection_event_time');
      expect(Number(query?.to) - Number(query?.from)).toBe(7 * 24 * 3_600_000);
      return { from: query!.from, to: query!.to };
    });
    fireEvent.press(view.getByRole('button', { name: 'View raw alert events' }));
    await waitFor(() => expect(services.api.getAlerts).toHaveBeenLastCalledWith(services.session, undefined, 1, expect.objectContaining(range), expect.any(AbortSignal)));
    fireEvent.press(view.getByRole('button', { name: 'Filter · narrowed' }));
    fireEvent.press(view.getByRole('button', { name: 'Last hour' }));
    fireEvent.press(view.getByRole('button', { name: 'Apply filters' }));
    await waitFor(() => {
      const query = (services.api.getAlerts.mock.lastCall as unknown[] | undefined)?.[3] as { from: number; to: number };
      expect(query.to - query.from).toBe(3_600_000);
    });
    view.unmount();
  });

  it('keeps a bounded initial render when a grouped page contains many incidents', async () => {
    const services = buildServices();
    const incidents = Array.from({ length: 50 }, (_, index) => ({
      ...incident,
      id: `group-${index}`,
      incidentId: `group-${index}`,
      summary: `Incident ${index}`,
    }));
    services.api.listIncidents.mockImplementation((_session, query) => query.page === 1
      ? result(incidents, { total: 51, hasMore: true })
      : result([{ ...incident, id: 'group-older', incidentId: 'group-older' }], { total: 51, hasMore: false }));
    const { view } = wrap(services);
    await view.findAllByText('Restricted zone presence');
    const list = view.UNSAFE_getByType(FlatList);
    expect(list.props.initialNumToRender).toBeLessThan(incidents.length);
    expect(list.props.data).toHaveLength(50);
    fireEvent.press(view.getByRole('button', { name: 'Show older incidents' }));
    await waitFor(() => expect(view.UNSAFE_getByType(FlatList).props.data.at(-1)?.incidentId).toBe('group-older'));
    expect(view.UNSAFE_getByType(FlatList).props.data).toHaveLength(51);
    expect(view.queryByRole('button', { name: 'Show older incidents' })).toBeNull();
  });

  it.each([
    { siteId: 'site-1', label: 'Site: Aluva', status: 'active' as const },
    { siteId: 'site-2', label: 'Site: a1', status: undefined },
    { siteId: 'missing-site', label: 'Site: Selected site', status: undefined },
    { siteId: undefined, label: 'All sites', status: undefined },
  ])('names the exact windowed site scope as $label without removing Back', async ({ siteId, label, status }) => {
    const services = buildServices();
    services.sites = [{ id: 'site-1', name: 'Aluva' }, { id: 'site-2', name: 'a1' }];
    const window = { from: 1791849000000, to: 1791935400000, timeBasis: 'detection_event_time' as const, returnTab: 'Home' as const, siteId, status };
    const { view } = wrap(services, window);
    await view.findByText('Restricted zone presence');
    expect(view.getByText('Restricted zone presence')).toBeTruthy();
    expect(view.getByText(label)).toBeTruthy();
    expect(view.getByRole('button', { name: 'Go back' })).toBeTruthy();
    expect(services.api.listIncidents).toHaveBeenLastCalledWith(services.session, expect.objectContaining({ siteId, status, from: window.from, to: window.to, timeBasis: window.timeBasis }));
    expect(view.queryByText('missing-site')).toBeNull();
  });

  it('shows the filter site and restores the Home site label and query when that filter is cleared', async () => {
    const services = buildServices();
    services.sites = [{ id: 'site-1', name: 'Aluva' }, { id: 'site-2', name: 'a1' }];
    const window = { from: 1791849000000, to: 1791935400000, timeBasis: 'detection_event_time' as const, returnTab: 'Home' as const, siteId: 'site-1', status: 'active' as const };
    const { view } = wrap(services, window);
    await view.findByText('Restricted zone presence');
    expect(view.getByText('Restricted zone presence')).toBeTruthy();
    expect(view.getByText('Site: Aluva')).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: /^Filter(?: · narrowed)?$/ }));
    fireEvent.press(view.getByRole('button', { name: 'a1' }));
    fireEvent.press(view.getByRole('button', { name: 'Apply filters' }));
    await waitFor(() => expect(services.api.listIncidents).toHaveBeenLastCalledWith(services.session, expect.objectContaining({ siteId: 'site-2', status: 'active', from: window.from, to: window.to })));
    expect(view.getByText('Site: a1')).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: /^Filter(?: · narrowed)?$/ }));
    fireEvent.press(view.getByRole('button', { name: 'Clear' }));
    fireEvent.press(view.getByRole('button', { name: 'Apply filters' }));
    await waitFor(() => expect(services.api.listIncidents).toHaveBeenLastCalledWith(services.session, expect.objectContaining({ siteId: 'site-1', status: 'active', from: window.from, to: window.to })));
    expect(view.getByText('Site: Aluva')).toBeTruthy();
    expect(view.queryByText('Site: a1')).toBeNull();
    expect(view.getByRole('button', { name: 'Go back' })).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: /^Filter(?: · narrowed)?$/ }));
    fireEvent.press(view.getByRole('button', { name: 'All sites' }));
    fireEvent.press(view.getByRole('button', { name: 'Apply filters' }));
    await waitFor(() => expect(services.api.listIncidents).toHaveBeenLastCalledWith(services.session, expect.objectContaining({ siteId: undefined, status: 'active', from: window.from, to: window.to })));
    expect(view.getByText('All sites')).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'View raw alert events' }));
    await waitFor(() => expect(services.api.getAlerts).toHaveBeenLastCalledWith(services.session, undefined, 1, expect.objectContaining({ status: undefined, from: window.from, to: window.to }), expect.any(AbortSignal)));
    fireEvent.press(view.getByRole('button', { name: /^Filter/ }));
    fireEvent.press(view.getByRole('button', { name: 'Clear' }));
    fireEvent.press(view.getByRole('button', { name: 'Apply filters' }));
    await waitFor(() => expect(services.api.getAlerts).toHaveBeenLastCalledWith(services.session, 'site-1', 1, expect.objectContaining({ status: undefined, from: window.from, to: window.to }), expect.any(AbortSignal)));
    fireEvent.press(view.getByRole('button', { name: 'View grouped incidents' }));
    await waitFor(() => expect(services.api.listIncidents).toHaveBeenLastCalledWith(services.session, expect.objectContaining({ siteId: 'site-1', status: 'active', from: window.from, to: window.to })));
    expect(view.getByText('Site: Aluva')).toBeTruthy();
  });

  it('defaults to grouped all-time/all-status data and its matching server total, without raw-event stats', async () => {
    const services = buildServices();
    const { view, navigation } = wrap(services);
    await view.findByText('Restricted zone presence');
    expect(view.queryByText('Original text: Gate motion')).toBeNull();
    expect(view.getByText('Restricted zone presence')).toBeTruthy();
    expect(view.getByText('Grouped incidents · All time · All statuses')).toBeTruthy();
    expect(view.getByText('1 grouped incident matches this view')).toBeTruthy();
    expect(services.api.listIncidents).toHaveBeenCalledWith(services.session, expect.objectContaining({ from: undefined, to: undefined, timeBasis: undefined, status: undefined, page: 1 }));
    expect(services.api.getAlerts).not.toHaveBeenCalled();
    expect(services.api.getAlertAggregate).not.toHaveBeenCalled();
    const range = `First seen: ${new Date(incident.firstSeenAt).toLocaleString()} · Last seen: ${new Date(incident.lastSeenAt).toLocaleString()}`;
    expect(view.getByRole('button', { name: /Restricted zone presence/ }).props.accessibilityLabel).toContain(range);
    expect(view.getByLabelText('Open an event to view available evidence')).toBeTruthy();
    expect(view.queryByText(/no evidence available/i)).toBeNull();
    fireEvent.press(view.getByRole('button', { name: /Restricted zone presence/ }));
    await waitFor(() => expect(services.api.getIncident).toHaveBeenCalledWith(services.session, 'group-1', expect.any(AbortSignal)));
    expect(navigation.getCurrentRoute()?.params).toEqual({ incidentId: 'group-1' });
    expect(view.getAllByText(range).length).toBeGreaterThan(0);
    expect(view.getByText('93 detections')).toBeTruthy();
    expect(view.getByText('Original text: Gate motion')).toBeTruthy();
    fireEvent.press(await view.findByRole('button', { name: /^Detection 1\./ }));
    await waitFor(() => expect(services.api.getAlertDetail).toHaveBeenCalledWith(services.session, 'event-99'));
  });

  it('keeps the exact camera when raw events are explicitly selected and when returning to incidents', async () => {
    const services = buildServices();
    const { view } = wrap(services, { cameraId: 'camera-1' });
    await view.findByText('Showing incidents from Gate camera only.');
    fireEvent.press(view.getByRole('button', { name: 'View raw alert events' }));
    await waitFor(() => expect(services.api.getAlerts).toHaveBeenCalledWith(services.session, undefined, 1, expect.objectContaining({ cameraId: 'camera-1' }), expect.any(AbortSignal)));
    expect(view.getByText('All alert events · All time · All statuses')).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'View grouped incidents' }));
    await view.findByText('Showing incidents from Gate camera only.');
    expect(services.api.listIncidents).toHaveBeenLastCalledWith(services.session, expect.objectContaining({ cameraId: 'camera-1', status: undefined, from: undefined, to: undefined }));
  });

  it('keeps Home Open Today bounds, detection basis and active status on every older page', async () => {
    const services = buildServices();
    services.names.camera.set('camera-2', 'Second camera');
    services.api.listIncidents.mockImplementation((_session, query) => query.page === 1
      ? result([incident], { total: 2, hasMore: true })
      : result([{ ...incident, id: 'group-2', incidentId: 'group-2', cameraId: 'camera-2' }], { total: 2, hasMore: false }));
    const window = { view: 'incidents' as const, from: 1791849000000, to: 1791935400000, timeBasis: 'detection_event_time' as const, status: 'active' as const, siteId: 'site-1' };
    const { view } = wrap(services, window);
    await view.findByText('Restricted zone presence');
    expect(view.getByText('Restricted zone presence')).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'Show older incidents' }));
    await view.findByRole('button', { name: /Second camera/ });
    expect(view.getByRole('button', { name: /Gate camera/ })).toBeTruthy();
    expect(services.api.listIncidents).toHaveBeenCalledWith(services.session, expect.objectContaining({ from: window.from, to: window.to, timeBasis: window.timeBasis, status: 'active', siteId: 'site-1', page: 2 }));
    for (const [, query] of services.api.listIncidents.mock.calls) {
      expect(query).toEqual(expect.objectContaining({ from: window.from, to: window.to, timeBasis: window.timeBasis, status: 'active', siteId: 'site-1' }));
    }
    expect(view.getByText('2 grouped incidents match this view')).toBeTruthy();
    expect(view.queryByRole('button', { name: 'Show older incidents' })).toBeNull();
  });

  it('lets the header replace a consumed Home site intent while keeping its exact detection window', async () => {
    const services = buildServices();
    const window = { from: 1791849000000, to: 1791935400000, timeBasis: 'detection_event_time' as const, status: 'active' as const, siteId: 'site-1' };
    const { view, navigation } = wrap(services, window);
    await view.findByText('Restricted zone presence');
    expect(view.getByText('Restricted zone presence')).toBeTruthy();
    await waitFor(() => expect(navigation.getCurrentRoute()?.params).toEqual(expect.objectContaining({ siteId: undefined })));
    fireEvent.press(view.getByRole('button', { name: /^Filter(?: · narrowed)?$/ }));
    fireEvent.press(view.getByTestId('alert-chip-high'));
    fireEvent.press(view.getByRole('button', { name: 'Apply filters' }));
    await waitFor(() => expect(services.api.listIncidents).toHaveBeenLastCalledWith(services.session, expect.objectContaining({ severity: 'high' })));
    fireEvent.press(view.getByLabelText(/Change scope\. Currently/));
    fireEvent.press(view.getByLabelText('Reception'));
    await waitFor(() => expect(services.api.listIncidents).toHaveBeenLastCalledWith(services.session, expect.objectContaining({ siteId: 'site-2', from: window.from, to: window.to, timeBasis: window.timeBasis, status: 'active', severity: undefined, page: 1 })));
  });

  it('places the authorized still on the matching detection and opens that exact event', async () => {
    const services = buildServices();
    const first = { id: 'event-99' };
    const second = {
      id: 'event-100',
      title: 'Door held open',
      ts: Date.UTC(2026, 9, 14, 10, 35),
      presentation: { cameraId: 'camera-1' },
      snapshotUrl: '/evidence/other-route-hint',
    };
    services.api.getIncident.mockImplementation(() => result({ ...incident, sourceEvents: [first, second] }));
    const { view } = wrap(services);
    fireEvent.press(await view.findByRole('button', { name: /Restricted zone presence/ }));
    expect(await view.findByRole('button', { name: /^Detection 1\. Time unknown$/ })).toBeTruthy();
    const row = await view.findByRole('button', { name: /^Door held open\. Gate camera\./ });
    expect(row.props.accessibilityLabel).toContain('2026');
    expect(services.evidenceRuntime.loadThumbnail).not.toHaveBeenCalled();
    const timeline = view.UNSAFE_getAllByType(FlatList).find(list => list.props.data?.[1]?.id === second.id);
    expect(timeline).toBeDefined();
    act(() => timeline?.props.onViewableItemsChanged({
      viewableItems: [
        { key: first.id, item: first, index: 0, isViewable: true },
        { key: second.id, item: second, index: 1, isViewable: true },
      ],
      changed: [],
    }));
    await view.findByTestId('alert-thumbnail');
    expect(services.evidenceRuntime.loadThumbnail).toHaveBeenCalledTimes(1);
    expect(services.evidenceRuntime.loadThumbnail).toHaveBeenCalledWith(
      { session: services.session, alertId: second.id }, undefined, expect.anything(),
    );
    fireEvent.press(row);
    await waitFor(() => expect(services.api.getAlertDetail).toHaveBeenCalledWith(services.session, second.id));
  });

  it('labels a single detection without implying an evidence guarantee', async () => {
    const services = buildServices();
    services.api.getIncident.mockImplementation(() => result({ ...incident, detectionCount: 1, sourceEvents: [{ id: 'event-99' }] }));
    const { view } = wrap(services);
    fireEvent.press(await view.findByRole('button', { name: /Restricted zone presence/ }));
    expect(await view.findByText('1 detection')).toBeTruthy();
    expect(view.queryByText('1 detections')).toBeNull();
    fireEvent.press(view.getByRole('button', { name: /^Detection 1\. Time unknown$/ }));
    await waitFor(() => expect(services.api.getAlertDetail).toHaveBeenCalledWith(services.session, 'event-99'));
  });

  it('uses each filtered grouped response total and clears a previous total when metadata is absent', async () => {
    const services = buildServices();
    services.api.listIncidents.mockImplementation((_session, query) => query.severity === 'high'
      ? result([incident, { ...incident, id: 'group-2', incidentId: 'group-2', summary: 'Second incident' }], { total: 2, hasMore: false })
      : query.severity === 'low' ? result([]) : result([incident], { total: 1, hasMore: false }));
    const { view } = wrap(services);
    await view.findByText('1 grouped incident matches this view');
    fireEvent.press(view.getByRole('button', { name: /^Filter(?: · narrowed)?$/ }));
    fireEvent.press(view.getByTestId('alert-chip-high'));
    fireEvent.press(view.getByRole('button', { name: 'Apply filters' }));
    await view.findByText('2 grouped incidents match this view');
    fireEvent.press(view.getByRole('button', { name: /^Filter(?: · narrowed)?$/ }));
    fireEvent.press(view.getByTestId('alert-chip-low'));
    fireEvent.press(view.getByRole('button', { name: 'Apply filters' }));
    await view.findByText('No incidents match your filters');
    expect(view.getByText('No incidents match your filters. Try changing or clearing them.')).toBeTruthy();
    expect(view.getByText('Incident total unavailable')).toBeTruthy();
    expect(view.queryByText('2 grouped incidents match this view')).toBeNull();
    expect(services.api.getAlertAggregate).not.toHaveBeenCalled();
  });
});


it.each([
  ['تسلل', ['intrusion_detected', 'intrusion']],
  ['Bay manager 712', undefined],
] as const)('shared grouped/raw search preserves the original query and classification aliases for %s', async (search, expected) => {
  const services = buildServices();
  const { view } = wrap(services, { siteId: 'site-1', from: 100, to: 200, timeBasis: 'detection_event_time' });
  await view.findByText('Restricted zone presence');
  fireEvent.changeText(view.getByLabelText('Search incidents'), search);
  await waitFor(() => expect(services.api.listIncidents).toHaveBeenLastCalledWith(services.session, expect.objectContaining({ siteId: 'site-1', search, page: 1, from: 100, to: 200, timeBasis: 'detection_event_time' })));
  const grouped = services.api.listIncidents.mock.calls.slice(-1)[0][1];
  expect(grouped.searchTypeAliases).toEqual(expected ? expect.arrayContaining([...expected]) : undefined);
  fireEvent.press(view.getByRole('button', { name: 'View raw alert events' }));
  await waitFor(() => expect(services.api.getAlerts).toHaveBeenLastCalledWith(services.session, 'site-1', 1, expect.objectContaining({ search, from: 100, to: 200 }), expect.any(AbortSignal)));
  const raw = (services.api.getAlerts.mock.calls as unknown as Array<unknown[]>).slice(-1)[0][3] as { searchTypeAliases?: string[] };
  expect(raw.searchTypeAliases).toEqual(grouped.searchTypeAliases);
  await waitFor(() => expect(services.api.getAlertAggregate).toHaveBeenCalledWith(services.session, 'site-1', expect.objectContaining({ search, from: 100, to: 200, ...(expected ? { searchTypeAliases: expect.arrayContaining([...expected]) } : {}) })));
  fireEvent.press(view.getByRole('button', { name: 'View grouped incidents' }));
  expect(view.getByLabelText('Search incidents').props.value).toBe(search);
  view.unmount();
});
