// apps/mobile/tests/render/v2/alerts-scope-filter.render.test.tsx
//
// The Alerts screen's header carries a site picker - the same ScopeSelector
// every other tab reads - but the queue used to ignore it entirely: it built
// its request from the Filter sheet's own site pick alone. An owner picking
// "Reception" up top saw no error and no warning, and the list did not change
// by a single row, so they went on believing they were looking at Reception's
// alerts. This walks the real header control, exactly the one on screen, and
// checks the queue itself changes with it.
import React from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  addEventListener: () => () => undefined,
  fetch: () => Promise.resolve({ isConnected: true, isInternetReachable: true }),
}));

import AlertsNavigator from '../../../src/redesign-v2/alerts/AlertsNavigator';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

function apiResult<T>(data: T) {
  return Promise.resolve({ ok: true as const, data, meta: {} });
}

const HQ_ALERT = {
  id: 'alert-hq',
  summary: 'HQ perimeter breach',
  severity: 'critical',
  status: 'new',
  cameraId: 'camera-1',
  siteId: 'site-hq',
  zoneId: 'zone-1',
  occurredAt: '2026-07-26T11:00:00.000Z',
  hasPreview: false,
  hasClip: false,
};

const RECEPTION_ALERT = {
  id: 'alert-reception',
  summary: 'Reception tailgating',
  severity: 'medium',
  status: 'new',
  cameraId: 'camera-2',
  siteId: 'site-reception',
  zoneId: 'zone-2',
  occurredAt: '2026-07-26T12:00:00.000Z',
  hasPreview: false,
  hasClip: false,
};

function buildServices() {
  return {
    api: {
      // The one behaviour under test: whichever site the header's own control
      // is set to must reach this call as `siteId`, not just whatever the
      // Filter sheet happens to hold.
      listIncidents: jest.fn((_session: unknown, query?: { siteId?: string }) =>
        apiResult((query?.siteId === 'site-reception' ? [RECEPTION_ALERT] : [HQ_ALERT]).map(row => ({ ...row, id: `incident-${row.id}`, incidentId: `incident-${row.id}`, latestEventId: row.id }))),
      ),
      getAlertAggregate: jest.fn(() => apiResult({ bySeverity: null, byCategory: null })),
    },
    session: { accessToken: 'token', tenantId: 'tenant-a', principalId: 'principal-a' },
    names: {
      camera: new Map([
        ['camera-1', 'Main Gate'],
        ['camera-2', 'Lobby Camera'],
      ]),
      site: new Map([
        ['site-hq', 'HQ'],
        ['site-reception', 'Reception'],
      ]),
      zone: new Map([
        ['zone-1', 'Loading Bay'],
        ['zone-2', 'Front Desk'],
      ]),
    },
    sites: [
      { id: 'site-hq', name: 'HQ' },
      { id: 'site-reception', name: 'Reception' },
    ],
    onOpenAccount: jest.fn(),
  };
}

function wrap(services: unknown) {
  return render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <CapabilityProvider granted={['live']}>
          <ScopeProvider>
            <NavigationContainer>
              <AlertsNavigator />
            </NavigationContainer>
          </ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );
}

describe('the header scope choice actually narrows the alerts queue', () => {
  it("shows the picked site's alerts, not every site's, once it is chosen up top", async () => {
    const services = buildServices();
    const view = wrap(services);

    // Nothing has been picked yet, so the all-sites request's own alert is on
    // screen.
    await waitFor(() => expect(view.getByText('HQ perimeter breach')).toBeTruthy());

    // The header control - the one every other tab already reads - not the
    // Filter sheet.
    fireEvent.press(view.getByLabelText(/Change scope\. Currently/));
    fireEvent.press(view.getByLabelText('Reception'));

    // The queue itself changes: Reception's alert appears, HQ's is gone.
    await waitFor(() => expect(view.getByText('Reception tailgating')).toBeTruthy());
    expect(view.queryByText('HQ perimeter breach')).toBeNull();
  });
});
