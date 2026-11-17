import React from 'react';
import { ScrollView } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import HomeNavigator from '../../../src/redesign-v2/home/HomeNavigator';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { navigateToTabScreen } from '../../../src/redesign-v2/navigation/crossTabNavigation';
jest.mock('@react-native-community/netinfo', () => ({ __esModule: true, addEventListener: () => () => undefined, fetch: () => Promise.resolve({ isConnected: true, isInternetReachable: true }) }));
jest.mock('../../../src/redesign-v2/navigation/crossTabNavigation', () => ({ navigateToTabScreen: jest.fn() }));

const result = (data: unknown, meta: Record<string, unknown> = {}) => ({ ok: true as const, data, meta });
const complete = (data: unknown[]) => result(data, { page: 1, limit: 50, total: data.length, completeness: 'complete' });
const globalRows = Array.from({ length: 50 }, (_, index) => ({ id: `other-${index}`, name: `Other camera ${index}`, siteId: 'other', status: 'online' }));
const scopedCamera = { id: 'selected-camera', name: 'Scoped camera', siteId: 'site-a', status: 'online' };

function harness(scoped: (siteId: string, session: { sessionId?: string }) => Promise<unknown>, whole = result(globalRows, { page: 1, limit: 50, total: 51, completeness: 'partial' })) {
  const api = {
    me: jest.fn(async () => result({ displayName: 'Rajan Mehta' })),
    listNotifications: jest.fn(async () => result([])),
    listSites: jest.fn(async () => result([{ id: 'site-a', name: 'Warehouse' }, { id: 'site-b', name: 'Depot' }, { id: 'other', name: 'Other' }])),
    listZones: jest.fn(async () => result([])),
    getCameras: jest.fn((session: unknown, siteId?: string) => siteId ? scoped(siteId, session as { sessionId?: string }) : Promise.resolve(whole)),
    getAlerts: jest.fn(async () => result([])),
    listIncidents: jest.fn(async () => complete([])),
    getAlertAggregate: jest.fn(async (_session: unknown, _siteId?: string, query?: { view?: string }) => result({ total: 0, openTotal: 0, completeness: query?.view === 'incidents' ? 'unavailable' : 'complete', byStatus: [{ status: 'new', count: 0 }], byCategory: [], bySeverity: [] })),
  };
  const services = { api, session: { principalId: 'actor-a', tenantId: 'tenant-a', sessionId: 'session-a' }, activeWorkspaceId: 'tenant-a', sites: [{ id: 'site-a', name: 'Warehouse' }, { id: 'site-b', name: 'Depot' }], workspaces: [], onOpenAccount: jest.fn() };
  const tree = (value = services) => <ThemeProvider scheme="dark"><ServicesProvider value={value as never}><CapabilityProvider granted={['live', 'recordings']}><ScopeProvider><NavigationContainer><HomeNavigator /></NavigationContainer></ScopeProvider></CapabilityProvider></ServicesProvider></ThemeProvider>;
  const view = render(tree());
  const open = async (name = 'Warehouse') => {
    fireEvent.press(await view.findByRole('button', { name: new RegExp(`^${name}\\.`) }));
    await view.findAllByRole('header', { name });
  };
  return { view, api, services, tree, open };
}

it('uses authoritative selected-site zero without changing unavailable incident counts or fetching other sites', async () => {
  const { view, api, open } = harness(async () => complete([]));
  await view.findByRole('button', { name: /^Warehouse\./ });
  const portfolioMetric = view.getByLabelText(/^Cameras online:.*Opens live cameras$/).props.accessibilityLabel;
  await open();
  expect(await view.findByLabelText('Cameras online: 0 of 0')).toBeTruthy();
  expect(view.getByText('No cameras in your scope at this site.')).toBeTruthy();
  expect(view.getByRole('button', { name: 'View incidents' })).toBeTruthy();
  expect(api.getCameras.mock.calls.filter(call => call[1] !== undefined).map(call => call[1])).toEqual(['site-a']);
  expect(api.getAlertAggregate.mock.calls.filter(call => call[1] === 'site-a')).toHaveLength(1);
  fireEvent.press(view.getByLabelText('Cameras online: 0 of 0'));
  expect(navigateToTabScreen).toHaveBeenLastCalledWith(expect.anything(), 'Live', 'LiveGrid', { siteId: 'site-a', cameraHealth: 'online' });
  fireEvent.press(view.getByRole('button', { name: 'Go back' }));
  expect(await view.findByRole('button', { name: /^Warehouse\. Status unknown\. 0 of 0 cameras online$/ })).toBeTruthy();
  expect(view.getByLabelText(/^Cameras online:.*Opens live cameras$/).props.accessibilityLabel).toBe(portfolioMetric);
  expect(api.getCameras).toHaveBeenCalledTimes(2);
  expect(view.getByRole('button', { name: /^Depot\. Status unknown\. — of — cameras online$/ })).toBeTruthy();
  view.unmount();
});

it.each([
  [[scopedCamera], /^Cameras online: 1 of 1$/, /^Warehouse\. Status unknown\. 1 of 1 cameras online$/],
  [[scopedCamera, { ...scopedCamera, id: 'unknown-camera', name: 'Unreported camera', status: 'unknown' }], /^Known online: 1 of 2/, /^Warehouse\. Status unknown\. 1 known online · of 2 · 1 status not reported$/],
] as const)('keeps populated scoped camera facts on Back without changing site health or portfolio authority', async (cameras, metric, homeMetric) => {
  const { view, api, open } = harness(async () => complete([...cameras]));
  await open();
  expect(await view.findByLabelText(metric)).toBeTruthy();
  fireEvent.press(await view.findByRole('button', { name: /^Scoped camera\./ }));
  expect(navigateToTabScreen).toHaveBeenLastCalledWith(expect.anything(), 'Live', 'CameraDetail', { cameraId: 'selected-camera', returnTab: 'Home' });
  fireEvent.press(view.getByRole('button', { name: 'Go back' }));
  expect(await view.findByRole('button', { name: homeMetric })).toBeTruthy();
  expect(api.getCameras).toHaveBeenCalledTimes(2);
  view.unmount();
});

it.each([
  ['partial', result([], { page: 1, limit: 50, total: 1, completeness: 'partial' })],
  ['denied', { ok: false, error: { code: 'FORBIDDEN', status: 403, message: 'Denied', retryable: false } }],
  ['failure', { ok: false, error: { code: 'NETWORK_UNAVAILABLE', message: 'Failed', retryable: true } }],
  ['wrong-site', complete([{ ...scopedCamera, siteId: 'site-b' }])],
] as const)('keeps %s scoped camera inventory unknown and never invents a zero or another site row', async (_label, response) => {
  const { view, api, open } = harness(async () => response);
  await open();
  await waitFor(() => expect(api.getCameras).toHaveBeenCalledWith(expect.anything(), 'site-a'));
  await act(async () => { await Promise.resolve(); });
  expect(view.getByLabelText(/^Cameras online: Unavailable/)).toBeTruthy();
  expect(view.queryByText('No cameras in your scope at this site.')).toBeNull();
  expect(view.queryByRole('button', { name: /^Scoped camera\./ })).toBeNull();
  fireEvent.press(view.getByRole('button', { name: 'Go back' }));
  expect(await view.findByRole('button', { name: /^Warehouse\. Status unknown\. — of — cameras online$/ })).toBeTruthy();
  view.unmount();
});

it('retries only the failed camera resource and does not issue an additional incident aggregate', async () => {
  let fail = true;
  const { view, api, open } = harness(async () => fail ? { ok: false, error: { code: 'NETWORK_UNAVAILABLE', message: 'Failed', retryable: true } } : complete([]));
  await open();
  const retry = await view.findByRole('button', { name: 'Try again' });
  const aggregateCalls = api.getAlertAggregate.mock.calls.length;
  fail = false;
  fireEvent.press(retry);
  await view.findByLabelText('Cameras online: 0 of 0');
  expect(api.getAlertAggregate.mock.calls).toHaveLength(aggregateCalls);
  view.unmount();
});

it('discards a late previous-site scoped result after entering another site', async () => {
  let resolveOld!: (value: unknown) => void;
  const { view, open } = harness(siteId => siteId === 'site-a' ? new Promise(resolve => { resolveOld = resolve; }) : Promise.resolve(complete([])));
  await open();
  fireEvent.press(view.getByRole('button', { name: 'Go back' }));
  await open('Depot');
  await view.findByLabelText('Cameras online: 0 of 0');
  await act(async () => { resolveOld(complete([scopedCamera])); });
  expect(view.queryByRole('button', { name: /^Scoped camera\./ })).toBeNull();
  expect(view.getByLabelText('Cameras online: 0 of 0')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: 'Go back' }));
  expect(await view.findByRole('button', { name: /^Depot\. Status unknown\. 0 of 0 cameras online$/ })).toBeTruthy();
  expect(view.getByRole('button', { name: /^Warehouse\. Status unknown\. — of — cameras online$/ })).toBeTruthy();
  view.unmount();
});

it('discards retained and late camera facts when the actor session changes on the mounted site', async () => {
  let resolveOld!: (value: unknown) => void;
  const { view, open, services, tree } = harness((_siteId, session) => session.sessionId === 'session-a'
    ? new Promise(resolve => { resolveOld = resolve; }) : Promise.resolve(complete([])));
  await open();
  view.rerender(tree({ ...services, session: { principalId: 'actor-b', tenantId: 'tenant-a', sessionId: 'session-b' } }));
  await view.findByLabelText('Cameras online: 0 of 0');
  await act(async () => { resolveOld(complete([scopedCamera])); });
  expect(view.queryByRole('button', { name: /^Scoped camera\./ })).toBeNull();
  fireEvent.press(view.getByRole('button', { name: 'Go back' }));
  expect(await view.findByRole('button', { name: /^Warehouse\. Status unknown\. 0 of 0 cameras online$/ })).toBeTruthy();
  view.unmount();
});

it.each(['session', 'workspace', 'api'] as const)('invalidates Home presentation facts when the %s authority changes without fetching unvisited sites', async (authority) => {
  const { view, api, services, tree, open } = harness(async () => complete([scopedCamera]));
  await open();
  await view.findByLabelText('Cameras online: 1 of 1');
  fireEvent.press(view.getByRole('button', { name: 'Go back' }));
  await view.findByRole('button', { name: /^Warehouse\. Status unknown\. 1 of 1 cameras online$/ });
  const next = authority === 'session'
    ? { ...services, session: { ...services.session, principalId: 'actor-b', sessionId: 'session-b' } }
    : authority === 'workspace' ? { ...services, activeWorkspaceId: 'tenant-b' }
      : { ...services, api: { ...api } };
  view.rerender(tree(next));
  expect(await view.findByRole('button', { name: /^Warehouse\. Status unknown\. — of — cameras online$/ })).toBeTruthy();
  await waitFor(() => expect(api.getCameras.mock.calls.filter(call => call[1] === undefined)).toHaveLength(2));
  expect(api.getCameras.mock.calls.filter(call => call[1] !== undefined)).toHaveLength(1);
  view.unmount();
});

it('invalidates at Home refresh start and lets a newer complete portfolio answer replace scoped zero', async () => {
  const { view, api, open } = harness(async () => complete([]));
  await open();
  await view.findByLabelText('Cameras online: 0 of 0');
  fireEvent.press(view.getByRole('button', { name: 'Go back' }));
  await view.findByRole('button', { name: /^Warehouse\. Status unknown\. 0 of 0 cameras online$/ });
  let finishWhole!: (value: unknown) => void;
  api.getCameras.mockImplementation((_session, siteId) => siteId ? Promise.resolve(complete([]))
    : new Promise(resolve => { finishWhole = resolve; }));
  await act(async () => { view.UNSAFE_getAllByType(ScrollView).slice(-1)[0].props.refreshControl.props.onRefresh(); });
  expect(view.getByRole('button', { name: /^Warehouse\. Status unknown\. — of — cameras online$/ })).toBeTruthy();
  await act(async () => { finishWhole(complete([scopedCamera])); });
  await view.findByRole('button', { name: /^Warehouse\. Status unknown\. 1 of 1 cameras online$/ });
  await open();
  await view.findByLabelText('Cameras online: 1 of 1');
  expect(api.getCameras.mock.calls.filter(call => call[1] !== undefined)).toHaveLength(1);
  view.unmount();
});

it('rejects the previous load scoped response during a mounted-site Home refresh and waits for the portfolio before rechecking', async () => {
  let finishOld!: (value: unknown) => void;
  const { view, api, open } = harness(async () => new Promise(resolve => { finishOld = resolve; }));
  await open();
  await waitFor(() => expect(api.getCameras.mock.calls.filter(call => call[1] !== undefined)).toHaveLength(1));
  let finishWhole!: (value: unknown) => void;
  api.getCameras.mockImplementation((_session, siteId) => siteId ? Promise.resolve(complete([]))
    : new Promise(resolve => { finishWhole = resolve; }));
  await act(async () => { view.UNSAFE_getAllByType(ScrollView).slice(-1)[0].props.refreshControl.props.onRefresh(); });
  expect(api.getCameras.mock.calls.filter(call => call[1] !== undefined)).toHaveLength(1);
  expect(view.getByLabelText(/^Cameras online: Unavailable/)).toBeTruthy();
  await act(async () => { finishWhole(result(globalRows, { page: 1, limit: 50, total: 51, completeness: 'partial' })); });
  await view.findByLabelText('Cameras online: 0 of 0');
  await act(async () => { finishOld(complete([scopedCamera])); });
  expect(view.getByLabelText('Cameras online: 0 of 0')).toBeTruthy();
  expect(api.getCameras.mock.calls.filter(call => call[1] !== undefined)).toHaveLength(2);
  fireEvent.press(view.getByRole('button', { name: 'Go back' }));
  expect(await view.findByRole('button', { name: /^Warehouse\. Status unknown\. 0 of 0 cameras online$/ })).toBeTruthy();
  view.unmount();
});

it('does not revive previous scoped facts when the refreshed camera source fails', async () => {
  const { view, api, open } = harness(async () => complete([]));
  await open();
  await view.findByLabelText('Cameras online: 0 of 0');
  fireEvent.press(view.getByRole('button', { name: 'Go back' }));
  await view.findByRole('button', { name: /^Warehouse\. Status unknown\. 0 of 0 cameras online$/ });
  api.getCameras.mockResolvedValue({ ok: false, error: { code: 'NETWORK_UNAVAILABLE', message: 'Failed', retryable: true } });
  await act(async () => { view.UNSAFE_getAllByType(ScrollView).slice(-1)[0].props.refreshControl.props.onRefresh(); });
  await waitFor(() => expect(api.getCameras.mock.calls.filter(call => call[1] === undefined)).toHaveLength(2));
  expect(await view.findByRole('button', { name: /^Warehouse\. Status unknown\. — of — cameras online$/ })).toBeTruthy();
  expect(api.getCameras.mock.calls.filter(call => call[1] !== undefined)).toHaveLength(1);
  view.unmount();
});

it('honors authoritative complete fifty-row coverage while partial fifty-of-fifty-one still requires scoped proof', async () => {
  const completeGlobal = harness(async () => { throw new Error('No scoped request is needed'); }, complete(globalRows));
  await completeGlobal.open();
  await completeGlobal.view.findByLabelText('Cameras online: 0 of 0');
  expect(completeGlobal.api.getCameras.mock.calls.filter(call => call[1] !== undefined)).toHaveLength(0);
  completeGlobal.view.unmount();
  const partialGlobal = harness(async () => complete([]));
  await partialGlobal.open();
  await partialGlobal.view.findByLabelText('Cameras online: 0 of 0');
  expect(partialGlobal.api.getCameras.mock.calls.filter(call => call[1] !== undefined).map(call => call[1])).toEqual(['site-a']);
  partialGlobal.view.unmount();
});
