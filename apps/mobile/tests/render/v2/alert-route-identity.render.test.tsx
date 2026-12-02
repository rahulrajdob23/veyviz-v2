import React from 'react';
import { Alert, AppState } from 'react-native';
import { createNavigationContainerRef, NavigationContainer } from '@react-navigation/native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  addEventListener: () => () => undefined,
  fetch: () => Promise.resolve({ isConnected: true, isInternetReachable: true }),
}));

jest.mock('../../../src/native/media/NativeAlertEvidenceVideoSurface', () => {
  const ReactLib = require('react');
  const { View } = require('react-native');
  return {
    NativeAlertEvidenceVideoSurface: () =>
      ReactLib.createElement(View, { testID: 'protected-alert-video' }),
  };
});

import AlertsNavigator, { type AlertsStackParamList } from '../../../src/redesign-v2/alerts/AlertsNavigator';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { resolveAccess } from '../../../src/redesign-v2/state/accessResolution';

function apiResult<T>(data: T) {
  return Promise.resolve({ ok: true as const, data, meta: {} });
}

function buildServices(mediaAvailable = false) {
  return {
    api: {
      getAlertDetail: jest.fn((_session: unknown, alertId: string) =>
        apiResult({
          alert: {
            id: alertId,
            title: `Incident ${alertId}`,
            severity: 'critical',
            status: 'new',
            cameraId: 'camera-1',
            siteId: 'site-1',
            occurredAt: '2026-10-13T01:00:00.000Z',
            hasPreview: mediaAvailable,
            hasClip: mediaAvailable,
          },
          evidence: { previewPath: '', clipPath: '', downloadPath: '' },
        }),
      ),
    },
    session: { accessToken: 'token', tenantId: 'tenant-a', principalId: 'principal-a' },
    access: resolveAccess({ permissions: ['alerts.alerts.read', 'alerts.alerts.write'] }),
    names: {
      camera: new Map([['camera-1', 'Main Gate']]),
      site: new Map([['site-1', 'HQ']]),
      zone: new Map(),
    },
    sites: [],
    onOpenAccount: jest.fn(),
    onRequestReauth: jest.fn(() => Promise.resolve(false)),
    acknowledgement: {
      pending: jest.fn((_session: unknown, _alertId: string) => Promise.resolve({ ok: true, intent: null })),
      acknowledge: jest.fn(() => Promise.resolve({ status: 'acknowledged', alertId: 'a', terminalStatus: 'acknowledged' })),
      confirmTerminalReceipt: jest.fn(() => Promise.resolve({ status: 'acknowledged', alertId: 'a', terminalStatus: 'acknowledged' })),
    },
    evidenceRuntime: {
      loadPreview: jest.fn(({ alertId }: { alertId: string }) =>
        apiResult({ alertId, kind: 'preview', uri: `file:///${alertId}.jpg`, expiresAt: '' }),
      ),
      prepareClipPlayback: jest.fn(({ alertId }: { alertId: string }) =>
        apiResult({ alertId, kind: 'clip', source: { uri: `file:///${alertId}.mp4` }, expiresAt: '' }),
      ),
      handleNavigationAway: jest.fn(() => Promise.resolve(undefined)),
    },
  };
}

function wrap(services: unknown, name: 'AlertDetail' | 'EvidenceViewer', params: unknown) {
  const navigation = createNavigationContainerRef<AlertsStackParamList>();
  const view = render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <CapabilityProvider granted={['live']}>
          <ScopeProvider>
            <NavigationContainer ref={navigation} initialState={{ index: 0, routes: [{ name, params: params as object }] }}>
              <AlertsNavigator />
            </NavigationContainer>
          </ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );
  return { ...view, navigation };
}

describe('changing the alert within an existing route', () => {
  it('does not carry a local acknowledgement from alert A into alert B', async () => {
    const dialog = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const initialAppState = AppState.currentState;
    AppState.currentState = 'active';
    try {
      const services = buildServices();
      const view = wrap(services, 'AlertDetail', { alertId: 'a' });
      await waitFor(() => expect(view.getByText('Incident a')).toBeTruthy());
      await waitFor(() => expect(view.getByLabelText('Acknowledge').props.accessibilityState.disabled).toBe(false));
      expect(services.acknowledgement.pending).toHaveBeenLastCalledWith(services.session, 'a');
      const routeKey = view.navigation.getCurrentRoute()?.key;
      fireEvent.press(view.getByLabelText('Acknowledge'));
      const buttons = dialog.mock.calls[0][2] as Array<{ text: string; onPress?: () => void }>;
      await act(async () => { buttons.find((button) => button.text === 'Acknowledge')?.onPress?.(); });
      await waitFor(() => expect(view.getByText('Alert acknowledged.')).toBeTruthy());
      expect(services.acknowledgement.acknowledge).toHaveBeenCalledTimes(1);
      expect(services.acknowledgement.acknowledge).toHaveBeenLastCalledWith(services.session, 'a');

      act(() => view.navigation.setParams({ alertId: 'b' }));
      await waitFor(() => expect(view.getByText('Incident b')).toBeTruthy());
      expect(view.navigation.getCurrentRoute()?.key).toBe(routeKey);
      expect(view.getByLabelText('Acknowledge')).toBeTruthy();
      await waitFor(() => expect(view.getByLabelText('Acknowledge').props.accessibilityState.disabled).toBe(false));
      expect(services.acknowledgement.pending).toHaveBeenLastCalledWith(services.session, 'b');
      expect(services.acknowledgement.acknowledge).toHaveBeenCalledTimes(1);
      expect(view.queryByText('Alert acknowledged.')).toBeNull();
    } finally {
      AppState.currentState = initialAppState;
      dialog.mockRestore();
    }
  });

  it('clears the previous clip and starts the next alert with its own still image', async () => {
    const services = buildServices(true);
    const view = wrap(services, 'EvidenceViewer', { alertId: 'a' });
    await waitFor(() => expect(view.getByTestId('evidence-viewer.still')).toBeTruthy());
    fireEvent.press(view.getByLabelText('Play video'));
    await waitFor(() => expect(view.getByTestId('protected-alert-video')).toBeTruthy());
    const routeKey = view.navigation.getCurrentRoute()?.key;

    act(() => view.navigation.setParams({ alertId: 'b' }));
    await waitFor(() => expect(view.getByTestId('evidence-viewer.still').props.source.uri).toBe('file:///b.jpg'));
    expect(services.api.getAlertDetail).toHaveBeenCalledWith(services.session, 'b');
    expect(view.navigation.getCurrentRoute()?.key).toBe(routeKey);
    expect(view.queryByTestId('protected-alert-video')).toBeNull();
    fireEvent.press(view.getByLabelText('Play video'));
    await waitFor(() => expect(services.evidenceRuntime.prepareClipPlayback).toHaveBeenCalledTimes(2));
    expect(services.evidenceRuntime.prepareClipPlayback.mock.calls[1][0].alertId).toBe('b');
  });

  it('does not open private media for an owner detail returned under the wrong alert ID', async () => {
    const services = buildServices(true);
    const readForeignAlert = services.api.getAlertDetail.getMockImplementation()!;
    services.api.getAlertDetail.mockImplementation(session => readForeignAlert(session, 'foreign'));
    const view = wrap(services, 'EvidenceViewer', { alertId: 'a' });
    await view.findByText('No evidence available');
    expect(services.evidenceRuntime.loadPreview).not.toHaveBeenCalled();
    expect(view.queryByText('Incident foreign')).toBeNull();
  });
});
