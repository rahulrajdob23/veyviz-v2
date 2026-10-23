import React from 'react';
import { FlatList } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { createNavigationContainerRef, NavigationContainer } from '@react-navigation/native';
import AlertsNavigator, { type AlertsStackParamList } from '../../../src/redesign-v2/alerts/AlertsNavigator';
import { navigateToTabScreen } from '../../../src/redesign-v2/navigation/crossTabNavigation';
import { analyticsAlertIntent } from '../../../src/redesign-v2/insights/analyticsIntent';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

jest.mock('@react-native-community/netinfo', () => ({ __esModule: true, addEventListener: () => () => undefined, fetch: () => Promise.resolve({ isConnected: true, isInternetReachable: true }) }));

test('analytics raw drilldown replaces conflicting filters, includes closed events and preserves the exact population through detail Back and older pages', async () => {
  const from = 1791849000000, to = 1791935400000;
  const closed = { id: 'closed-event', title: 'Closed gate event', cameraId: 'camera-2', severity: 'high', status: 'closed', hasPreview: false, hasClip: false };
  const session = { tenantId: 'tenant-1', principalId: 'actor-1' };
  const getAlerts = jest.fn((_session: unknown, _site: unknown, page: number, query: Record<string, unknown>) => Promise.resolve({ ok: true,
    data: query.from === from && query.to === to && query.status === undefined
      ? page === 1 ? [closed, ...Array.from({ length: 49 }, (_, index) => ({ ...closed, id: `window-${index}`, title: `Window event ${index}` }))] : [{ ...closed, id: 'older-closed', title: 'Older closed event' }]
      : [{ ...closed, id: 'old-event', title: 'Old active event', status: 'new' }],
    meta: { total: query.from === from ? 51 : 1 },
  }));
  const getAlertAggregate = jest.fn(() => Promise.resolve({ ok: true, data: { bySeverity: [{ severity: 'high', count: 51 }], byCategory: [{ category: 'motion', count: 51 }] }, meta: {} }));
  const services = {
    api: { getAlerts, getAlertAggregate, getAlertDetail: jest.fn((_session: unknown, id: string) => Promise.resolve({ ok: true, data: { alert: { ...closed, id }, evidence: {} } })) },
    session, activeWorkspaceId: 'tenant-1', sites: [{ id: 'site-1', name: 'Old site' }, { id: 'site-2', name: 'Analytics site' }],
    names: { site: new Map([['site-1', 'Old site'], ['site-2', 'Analytics site']]), camera: new Map([['camera-old', 'Old camera'], ['camera-2', 'Gate']]), zone: new Map() },
    onOpenAccount: jest.fn(), onRequestReauth: jest.fn(),
  };
  const navigation = createNavigationContainerRef<AlertsStackParamList>();
  const view = render(<ThemeProvider scheme="light"><ServicesProvider value={services as never}><CapabilityProvider granted={['live']}><ScopeProvider>
    <NavigationContainer ref={navigation} initialState={{ routes: [{ name: 'AlertsList', params: { view: 'events', cameraId: 'camera-old' } }] } as never}><AlertsNavigator /></NavigationContainer>
  </ScopeProvider></CapabilityProvider></ServicesProvider></ThemeProvider>);
  await waitFor(() => expect(getAlerts).toHaveBeenCalledWith(session, undefined, 1, expect.objectContaining({ cameraId: 'camera-old', status: undefined }), expect.any(AbortSignal)));
  await waitFor(() => expect(view.getByTestId('alert-chip-motion')).toBeTruthy());
  fireEvent.press(view.getByTestId('alert-chip-motion'));
  fireEvent.press(view.getByRole('button', { name: 'Filter' }));
  fireEvent.press(view.getByRole('button', { name: 'Old site' }));
  fireEvent.press(view.getByRole('button', { name: 'Apply filters' }));
  await waitFor(() => expect(getAlerts).toHaveBeenLastCalledWith(session, 'site-1', 1, expect.objectContaining({ cameraId: undefined, category: 'motion', status: undefined }), expect.any(AbortSignal)));
  fireEvent.press(view.getByText('Old active event'));
  await waitFor(() => expect(services.api.getAlertDetail).toHaveBeenCalledWith(session, 'old-event'));
  await act(async () => { navigation.goBack(); });
  await view.findByText('Old active event');
  await waitFor(() => expect(getAlerts).toHaveBeenLastCalledWith(session, 'site-1', 1, expect.objectContaining({ cameraId: undefined, category: 'motion', status: undefined }), expect.any(AbortSignal)));
  const openIntent = async () => {
    // InsightsOverlay produces a fresh intent on every press, even for the same answered window.
    const intent = analyticsAlertIntent({ scope: { tenantId: 'tenant-1', siteId: 'site-2', window: '24h', from: new Date(from).toISOString(), to: new Date(to).toISOString() } } as never)!;
    // Use the production crosslink boundary: each press allocates its entry revision.
    const tabs = { getState: () => ({ routeNames: ['Alerts'] }), navigate: (_tab: string, destination: { screen: 'AlertsList'; params: AlertsStackParamList['AlertsList'] }) => navigation.navigate(destination.screen, destination.params) };
    await act(async () => { navigateToTabScreen({ getParent: () => tabs }, 'Alerts', 'AlertsList', intent as never); });
  };
  const expected = { from, to, search: undefined, status: undefined, category: undefined, severity: undefined, zoneId: undefined, cameraId: undefined };
  await openIntent();
  await view.findByText('Closed gate event');
  await waitFor(() => expect(getAlerts).toHaveBeenLastCalledWith(session, 'site-2', 1, expected, expect.any(AbortSignal)));
  expect(getAlertAggregate).toHaveBeenLastCalledWith(session, 'site-2', expected);
  expect(view.queryByText('Active alert events · All time')).toBeNull();
  expect(view.getByText(/All alert events in this time range.*All statuses/)).toBeTruthy();
  fireEvent.press(view.getByText('Closed gate event'));
  await waitFor(() => expect(services.api.getAlertDetail).toHaveBeenCalledWith(session, 'closed-event'));
  await act(async () => { navigation.goBack(); });
  await view.findByText('Closed gate event');
  await waitFor(() => expect(getAlerts).toHaveBeenLastCalledWith(session, 'site-2', 1, expected, expect.any(AbortSignal)));
  fireEvent.press(view.getByRole('button', { name: 'Show older' }));
  await waitFor(() => expect(getAlerts).toHaveBeenLastCalledWith(session, 'site-2', 2, expected, expect.any(AbortSignal)));
  await waitFor(() => expect(view.UNSAFE_getByType(FlatList).props.data.map((row: { id: string }) => row.id)).toContain('older-closed'));
  const detailRequestsBeforePagedBack = services.api.getAlertDetail.mock.calls.length;
  fireEvent.press(view.getByText('Closed gate event'));
  await waitFor(() => {
    expect(services.api.getAlertDetail).toHaveBeenCalledTimes(detailRequestsBeforePagedBack + 1);
    expect(services.api.getAlertDetail).toHaveBeenLastCalledWith(session, 'closed-event');
  });
  await act(async () => { navigation.goBack(); });
  await view.findByText('Closed gate event');
  await waitFor(() => expect(getAlerts).toHaveBeenLastCalledWith(session, 'site-2', 2, expected, expect.any(AbortSignal)));
  expect(view.UNSAFE_getByType(FlatList).props.data.map((row: { id: string }) => row.id)).toContain('older-closed');
  fireEvent.press(view.getByTestId('alert-chip-motion'));
  await waitFor(() => expect(getAlerts).toHaveBeenLastCalledWith(session, 'site-2', 1, expect.objectContaining({ ...expected, category: 'motion' }), expect.any(AbortSignal)));
  const requestsBeforeRepeat = getAlerts.mock.calls.length;
  await openIntent();
  await waitFor(() => expect(getAlerts).toHaveBeenLastCalledWith(session, 'site-2', 1, expected, expect.any(AbortSignal)));
  await waitFor(() => expect(navigation.getCurrentRoute()?.params).toMatchObject({ siteId: undefined, from, to }));
  expect(getAlerts.mock.calls.slice(requestsBeforeRepeat)).toHaveLength(1);
  await waitFor(() => expect(view.UNSAFE_getByType(FlatList).props.data.map((row: { id: string }) => row.id)).not.toContain('older-closed'));
});
