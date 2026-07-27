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

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import HomeNavigator from '../../../src/redesign-v2/home/HomeNavigator';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

function apiResult<T>(data: T) {
  return Promise.resolve({ ok: true as const, data, meta: {} });
}

const api = {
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
  accountLabel: 'Rajan Mehta',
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

describe('HomeNavigator', () => {
  it('mounts Portfolio Home as the root screen and greets the owner by name', async () => {
    const view = wrap(<HomeNavigator />);
    await waitFor(() => expect(view.getByRole('header', { name: 'Home' })).toBeTruthy());
    // Time-of-day varies with the clock the test runs on; the name never does.
    expect(view.getByText(/, Rajan$/)).toBeTruthy();
    expect(view.getByText('Warehouse')).toBeTruthy();
  });

  it('pushes to Site Overview when a site is opened, with a way back', async () => {
    const view = wrap(<HomeNavigator />);
    await waitFor(() => expect(view.getByText('Warehouse')).toBeTruthy());

    fireEvent.press(view.getByText('Warehouse'));

    await waitFor(() => expect(view.getByRole('header', { name: 'Warehouse' })).toBeTruthy());
    expect(view.getByLabelText('Go back')).toBeTruthy();
  });
});
