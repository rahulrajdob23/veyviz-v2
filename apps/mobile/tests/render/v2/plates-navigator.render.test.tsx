// apps/mobile/tests/render/v2/plates-navigator.render.test.tsx
import React from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { RefreshControl } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

// useConnectivity loads this lazily and the installed module has no native side
// under jest, so it is stubbed to report "online" rather than throwing partway
// through every fetch.
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  addEventListener: () => () => undefined,
  fetch: () => Promise.resolve({ isConnected: true, isInternetReachable: true }),
}));

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import PlatesNavigator from '../../../src/redesign-v2/insights/PlatesNavigator';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

function apiResult<T>(data: T) {
  return Promise.resolve({ ok: true as const, data, meta: {} });
}

const visits = [
  {
    id: 'visit-1',
    plateText: 'KA05 MH 2231',
    direction: 'Entry',
    policyStatus: 'watchlist',
    siteId: 'site-gate',
    occurredAt: '2026-07-27T12:00:00.000Z',
  },
];

// The plate counts come from the analytics `lpr` section, which answers for one
// site only - the defect this file exists to lock is that number sitting under an
// "All sites" subtitle with nothing saying it is narrower.
const analytics = {
  generatedAt: '2026-07-28T10:00:00.000Z',
  scope: {
    tenantId: 'tenant-a',
    siteId: 'site-gate',
    cameraIds: [],
    window: '7d',
    from: '2026-07-21T10:00:00.000Z',
    to: '2026-07-28T10:00:00.000Z',
  },
  sections: {
    lpr: {
      status: 'available' as const,
      metrics: [
        { key: 'totalVisits', value: 312 },
        { key: 'uniqueVehicles', value: 186 },
        { key: 'monitoredHits', value: 4 },
      ],
      points: [],
      buckets: [],
      cameras: [],
    },
  },
};

const api = {
  getLnprVisits: jest.fn(() => apiResult(visits)),
  getAnalytics: jest.fn(() => apiResult(analytics)),
  getLnprVisitDetail: jest.fn(() => apiResult({
    ...visits[0],
    entrySnapshot: { tag: 'entry', media: { state: 'available' } },
    exitSnapshot: { tag: 'exit', media: { state: 'missing' } },
  })),
  getVehicleHistory: jest.fn(() => apiResult([])),
  listSites: jest.fn(() => apiResult([])),
  listZones: jest.fn(() => apiResult([])),
  getCameras: jest.fn(() => apiResult([])),
};

const evidenceRuntime = {
  loadVisitSnapshot: jest.fn(() => apiResult({ uri: 'file:///private-cache/visit-1-entry.jpg' })),
  handleNavigationAway: jest.fn(() => Promise.resolve()),
};

const services = {
  api,
  session: {},
  // Deliberately not in alphabetical order: the site the summary narrows to is
  // picked by name, not by the order the server happened to answer in.
  sites: [
    { id: 'site-yard', name: 'Yard' },
    { id: 'site-gate', name: 'Gate House' },
  ],
  names: {
    camera: new Map<string, string>(),
    site: new Map([['site-gate', 'Gate House']]),
    zone: new Map<string, string>(),
  },
  onOpenAccount: jest.fn(),
  onRequestReauth: jest.fn(),
  evidenceRuntime,
};

function wrap(node: React.ReactElement) {
  return render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <CapabilityProvider granted={['live']}>
          <ScopeProvider>
            <NavigationContainer>{node}</NavigationContainer>
          </ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );
}

describe('PlatesNavigator', () => {
  it('opens protected visit capture and returns to the same visit and search', async () => {
    const view = wrap(<PlatesNavigator />);
    const search = await waitFor(() => view.getByLabelText('Search a plate number'));
    fireEvent.changeText(search, 'KA05');
    const row = await waitFor(() => view.getByLabelText(/Plate ending 31/));
    fireEvent.press(row);
    fireEvent.press(await waitFor(() => view.getByText('View evidence')));
    await waitFor(() => expect(view.getByLabelText('Entry visit capture')).toBeTruthy());
    expect(evidenceRuntime.loadVisitSnapshot).toHaveBeenCalledWith(expect.objectContaining({
      visitId: 'visit-1', kind: 'entry',
    }));
    let backs = view.getAllByLabelText('Go back');
    fireEvent.press(backs[backs.length - 1]);
    await waitFor(() => expect(view.queryByLabelText('Entry visit capture')).toBeNull());
    expect(view.getByText('View evidence')).toBeTruthy();
    backs = view.getAllByLabelText('Go back');
    fireEvent.press(backs[backs.length - 1]);
    await waitFor(() => expect(view.getByLabelText('Search a plate number').props.value).toBe('KA05'));
    expect(view.getByText('All sites')).toBeTruthy();
  });
  // ScopeProvider starts at "all sites", which is the scope the defect lives in:
  // the list really does cover every site, the counts above it cannot.
  it('says which site the header counts cover when they are narrower than the list', async () => {
    const view = wrap(<PlatesNavigator />);

    await waitFor(() => expect(view.getByText('312')).toBeTruthy());
    // The subtitle still describes the list, because the list really is all
    // sites - so the narrowing has to be disclosed beside the counts instead.
    expect(view.getByText('All sites')).toBeTruthy();
    expect(
      view.getByText('Showing Gate House — plate counts cover one site at a time'),
    ).toBeTruthy();
    // Named, never identified: no site id reaches the screen.
    expect(view.queryByText(/site-gate/)).toBeNull();
  });

  it('never lets the counts and the list disagree in silence', async () => {
    const view = wrap(<PlatesNavigator />);

    await waitFor(() =>
      expect(view.getByText('plate reads · 186 unique plates · 4 watchlist matches')).toBeTruthy(),
    );
    // A headline count and an "All sites" subtitle on one screen with no
    // disclosure between them is the wrong-number bug, so the disclosure is
    // required whenever the count is on screen at this scope.
    expect(view.queryByText(/cover one site at a time/)).not.toBeNull();
  });

  it('pulling to refresh also asks again for the header count, not just the rows', async () => {
    const view = wrap(<PlatesNavigator />);
    await waitFor(() => expect(view.getByText('312')).toBeTruthy());

    const listCallsBefore = api.getLnprVisits.mock.calls.length;
    const summaryCallsBefore = api.getAnalytics.mock.calls.length;

    // Pulling down on the list is the only gesture the design offers here
    // (useRefreshControl.tsx) - triggering the RefreshControl's own callback
    // is what that gesture does under the hood.
    const control = view.UNSAFE_getByType(RefreshControl);
    await act(async () => {
      control.props.onRefresh();
    });

    await waitFor(() =>
      expect(api.getLnprVisits.mock.calls.length).toBeGreaterThan(listCallsBefore),
    );
    // Before this fix, only the list re-asked; the count above it kept
    // whatever it read before the pull, so a fresh list could sit under a
    // stale headline on the same screen.
    expect(api.getAnalytics.mock.calls.length).toBeGreaterThan(summaryCallsBefore);
  });

  // The rows and the header count are two independent resources sharing one
  // spinner and one "may be out of date" banner. Without this, a summary that
  // failed to refresh left the old headline on screen with the spinner already
  // retracted and no warning at all, because only the
  // rows resource - which had refreshed fine - was asked whether anything was
  // stale.
  it('a header count that fails to refresh still shows the "may be out of date" warning', async () => {
    const view = wrap(<PlatesNavigator />);
    await waitFor(() => expect(view.getByText('312')).toBeTruthy());

    api.getAnalytics.mockImplementationOnce(() =>
      Promise.resolve({
        ok: false,
        error: { code: 'HTTP_500', message: 'failed', retryable: true },
      }),
    );

    const control = view.UNSAFE_getByType(RefreshControl);
    await act(async () => {
      control.props.onRefresh();
    });

    await waitFor(() =>
      expect(view.getByText('Showing saved information · may be out of date')).toBeTruthy(),
    );
    // The old headline is never silently dropped or zeroed - it stays on
    // screen, just now flagged as possibly old.
    expect(view.getByText('312')).toBeTruthy();
  });
});
