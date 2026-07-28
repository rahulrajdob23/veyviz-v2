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

describe('HomeNavigator', () => {
  afterEach(() => {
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
    await waitFor(() => expect(view.getByText('Warehouse')).toBeTruthy());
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

  it('pushes to Site Overview when a site is opened, with a way back', async () => {
    const view = wrap(<HomeNavigator />);
    await waitFor(() => expect(view.getByText('Warehouse')).toBeTruthy());

    fireEvent.press(view.getByText('Warehouse'));

    await waitFor(() => expect(view.getByRole('header', { name: 'Warehouse' })).toBeTruthy());
    expect(view.getByLabelText('Go back')).toBeTruthy();
  });
});
