import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { NavigationContext } from '@react-navigation/native';
const mockNavigate = jest.fn();
const mockParent = { getState: () => ({ routeNames: ['Alerts', 'Plates'] }), navigate: mockNavigate };
jest.mock('@react-native-community/netinfo', () => ({ __esModule: true, addEventListener: () => () => undefined, fetch: async () => ({ isConnected: true, isInternetReachable: true }) }));
jest.mock('../../../src/redesign-v2/insights/InsightsHomeScreen', () => {
  const React = require('react');
  const { Text, Pressable } = require('react-native');
  return { InsightsHomeScreen: (props: any) => <>
  <Text>{props.state.status}</Text><Text>{props.state.error?.code}</Text>
  {props.onReviewAlerts ? <Pressable accessibilityRole="button" accessibilityLabel="Review alerts" onPress={props.onReviewAlerts} /> : null}
  {props.onViewPlates ? <Pressable accessibilityRole="button" accessibilityLabel="View plates" onPress={props.onViewPlates} /> : null}
  <Pressable accessibilityRole="button" accessibilityLabel="Sign in again" onPress={props.onReauthenticate} />
</> };
});
import { InsightsOverlayProvider, InsightsButton } from '../../../src/redesign-v2/insights/InsightsOverlay';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';

const response = { scope: { tenantId: 'tenant-a', siteId: 'site-a', window: '7d', from: '2026-10-07T00:00:00Z', to: '2026-10-14T00:00:00Z' }, sections: { alerts: { status: 'available' } } };
function setup(data = response, withNavigator = true) {
  const services = { session: { tenantId: 'tenant-a', principalId: 'actor-a' }, activeWorkspaceId: 'tenant-a',
    sites: [{ id: 'site-a', name: 'Aluva' }], names: { site: new Map([['site-a', 'Aluva']]) },
    onRequestReauth: jest.fn(), api: { getAnalytics: jest.fn(async () => ({ ok: true, data })), getOperatorFacts: jest.fn(async () => ({ ok: false, error: { code: 'unavailable', retryable: false } })) } };
  const content = <SafeAreaInsetsContext.Provider value={{ top: 0, bottom: 0, left: 0, right: 0 }}><ThemeProvider scheme="light"><ServicesProvider value={services as never}><CapabilityProvider granted={['analytics', 'lnpr']}><ScopeProvider><InsightsOverlayProvider><InsightsButton /></InsightsOverlayProvider></ScopeProvider></CapabilityProvider></ServicesProvider></ThemeProvider></SafeAreaInsetsContext.Provider>;
  const view = render(withNavigator ? <NavigationContext.Provider value={{ getParent: () => mockParent } as never}>{content}</NavigationContext.Provider> : content);
  fireEvent.press(view.getByRole('button', { name: 'Insights' }));
  return { view, services };
}
beforeEach(() => mockNavigate.mockClear());
it('binds a crosslink to the answered raw alert window and closes the modal', async () => {
  const { view, services } = setup();
  await waitFor(() => expect(view.getByText('ready')).toBeTruthy());
  fireEvent.press(view.getByRole('button', { name: 'Review alerts' }));
  expect(mockNavigate).toHaveBeenCalledWith('Alerts', expect.objectContaining({ screen: 'AlertsList', params: expect.objectContaining({ view: 'events', siteId: 'site-a', from: Date.parse(response.scope.from), to: Date.parse(response.scope.to), status: undefined }) }));
  expect(view.queryByTestId('insights-modal-content')).toBeNull();
  expect(services.api.getAnalytics).toHaveBeenCalledWith(services.session, 'site-a', '7d', expect.anything());
});
it('withholds another sites response rather than putting it under the selected site', async () => {
  const { view } = setup({ ...response, scope: { ...response.scope, siteId: 'site-b' } });
  await waitFor(() => expect(view.getByText('analytics_scope_mismatch')).toBeTruthy());
  expect(view.queryByRole('button', { name: 'Review alerts' })).toBeNull();
});
it('passes the existing reauthentication action through the overlay boundary', async () => {
  const { view, services } = setup();
  fireEvent.press(view.getByRole('button', { name: 'Sign in again' }));
  expect(services.onRequestReauth).toHaveBeenCalledTimes(1);
});
it('opens standalone Insights without a navigator and withholds unsupported drilldowns', async () => {
  const { view, services } = setup(response, false);
  await waitFor(() => expect(view.getByText('ready')).toBeTruthy());
  expect(view.getByTestId('insights-modal-content')).toBeTruthy();
  expect(view.queryByRole('button', { name: 'Review alerts' })).toBeNull();
  expect(view.queryByRole('button', { name: 'View plates' })).toBeNull();
  fireEvent.press(view.getByRole('button', { name: 'Sign in again' }));
  expect(services.onRequestReauth).toHaveBeenCalledTimes(1);
  expect(mockNavigate).not.toHaveBeenCalled();
});
