// apps/mobile/tests/render/v2/alerts-camera-scope.render.test.tsx
//
// "Alerts" on a camera used to open the whole tenant's queue - 536 rows for the
// owner who reported it - with nothing on screen saying it was not that camera's.
// The jump now carries the camera, and the queue has to do three things with it:
// ask the server for that camera alone, say so in words the owner can read, and
// offer a way back to everything.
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

const GATE_ALERT = {
  id: 'alert-gate',
  title: 'Main Gate motion',
  severity: 'high',
  status: 'new',
  cameraId: 'camera-1',
  siteId: 'site-hq',
  occurredAt: '2026-07-26T11:00:00.000Z',
  hasPreview: false,
  hasClip: false,
};

const LOBBY_ALERT = {
  id: 'alert-lobby',
  title: 'Lobby tailgating',
  severity: 'medium',
  status: 'new',
  cameraId: 'camera-2',
  siteId: 'site-hq',
  occurredAt: '2026-07-26T12:00:00.000Z',
  hasPreview: false,
  hasClip: false,
};

function buildServices() {
  return {
    api: {
      getAlerts: jest.fn(
        (_session: unknown, _siteId?: string, _page?: number, filters?: { cameraId?: string }) =>
          apiResult(filters?.cameraId === 'camera-1' ? [GATE_ALERT] : [GATE_ALERT, LOBBY_ALERT]),
      ),
      getAlertAggregate: jest.fn(() => apiResult({ bySeverity: null, byCategory: null })),
    },
    session: { accessToken: 'token', tenantId: 'tenant-a', principalId: 'principal-a' },
    names: {
      camera: new Map([
        ['camera-1', 'Main Gate'],
        ['camera-2', 'Lobby Camera'],
      ]),
      site: new Map([['site-hq', 'HQ']]),
      zone: new Map(),
    },
    sites: [{ id: 'site-hq', name: 'HQ' }],
    onOpenAccount: jest.fn(),
  };
}

function wrap(services: unknown, cameraId?: string) {
  return render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <CapabilityProvider granted={['live']}>
          <ScopeProvider>
            <NavigationContainer
              initialState={
                {
                  routes: [{ name: 'AlertsList', params: cameraId ? { cameraId } : undefined }],
                } as never
              }
            >
              <AlertsNavigator />
            </NavigationContainer>
          </ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );
}

describe('the alerts queue opened from one camera', () => {
  it("asks for that camera's alerts and says on screen that it has", async () => {
    const services = buildServices();
    const view = wrap(services, 'camera-1');

    await waitFor(() => expect(view.getByText('Main Gate motion')).toBeTruthy());
    // The other camera's alert is absent because the server was asked to leave it
    // out, not because anything on the phone hid it.
    expect(view.queryByText('Lobby tailgating')).toBeNull();
    expect(services.api.getAlerts).toHaveBeenCalledWith(
      expect.anything(),
      undefined,
      1,
      expect.objectContaining({ cameraId: 'camera-1' }),
      expect.any(AbortSignal),
    );
    // Named, because the app knows this camera's name. A queue that silently
    // holds three rows out of hundreds reads as a broken tab.
    expect(view.getByText('Showing alerts from Main Gate only.')).toBeTruthy();
  });

  it('goes back to every alert when the owner presses the way out', async () => {
    const services = buildServices();
    const view = wrap(services, 'camera-1');

    await waitFor(() => expect(view.getByText('Showing alerts from Main Gate only.')).toBeTruthy());
    fireEvent.press(view.getByRole('button', { name: 'Show all alerts' }));

    await waitFor(() => expect(view.getByText('Lobby tailgating')).toBeTruthy());
    expect(view.queryByText('Showing alerts from Main Gate only.')).toBeNull();
  });

  it('says nothing about a camera when the queue was opened from the tab itself', async () => {
    const services = buildServices();
    const view = wrap(services);

    await waitFor(() => expect(view.getByText('Lobby tailgating')).toBeTruthy());
    expect(view.queryByText(/Showing alerts from/)).toBeNull();
  });
});
