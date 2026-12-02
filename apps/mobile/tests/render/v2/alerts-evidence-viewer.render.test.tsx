// apps/mobile/tests/render/v2/alerts-evidence-viewer.render.test.tsx
//
// The evidence viewer (design screen D3) was fully built and no navigator ever
// mounted it, so the owner could not look at the evidence for an alert from
// anywhere in the app. This walks the real route - queue, alert, evidence -
// because a test of the viewer in isolation is exactly what let it stay
// unreachable while every suite was green.
import React from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  addEventListener: () => () => undefined,
  fetch: () => Promise.resolve({ isConnected: true, isInternetReachable: true }),
}));

// The clip surface is native and has no JS side under jest. Nothing below plays
// a clip, but the viewer reaches for this module the moment one is ready.
jest.mock('../../../src/native/media/NativeAlertEvidenceVideoSurface', () => {
  const ReactLib = require('react');
  const { View } = require('react-native');
  return {
    NativeAlertEvidenceVideoSurface: (props: { label: string }) =>
      ReactLib.createElement(View, { accessibilityLabel: `${props.label} protected video` }),
  };
});

import AlertsNavigator from '../../../src/redesign-v2/alerts/AlertsNavigator';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

function apiResult<T>(data: T) {
  return Promise.resolve({ ok: true as const, data, meta: {} });
}

const ALERT = {
  id: 'alert-1',
  title: 'Perimeter breach',
  severity: 'critical',
  status: 'new',
  cameraId: 'camera-1',
  siteId: 'site-1',
  zoneId: 'zone-1',
  occurredAt: '2026-07-26T11:00:00.000Z',
  hasPreview: true,
  hasClip: false,
};

function buildServices() {
  return {
    api: {
      getAlerts: jest.fn(() => apiResult([ALERT])),
      getAlertAggregate: jest.fn(() => apiResult({ bySeverity: null, byCategory: null })),
      getAlertDetail: jest.fn(() =>
        apiResult({
          alert: ALERT,
          evidence: { previewPath: '', clipPath: '', downloadPath: '' },
        }),
      ),
    },
    session: { accessToken: 'token', tenantId: 'tenant-a', principalId: 'principal-a' },
    names: {
      camera: new Map([['camera-1', 'Main Gate']]),
      site: new Map([['site-1', 'HQ']]),
      zone: new Map([['zone-1', 'Loading Bay']]),
    },
    sites: [{ id: 'site-1', name: 'HQ' }],
    onOpenAccount: jest.fn(),
    onRequestReauth: jest.fn(() => Promise.resolve(false)),
    acknowledgement: { acknowledge: jest.fn(), confirmTerminalReceipt: jest.fn() },
    evidenceRuntime: {
      loadPreview: jest.fn(() =>
        apiResult({
          alertId: 'alert-1',
          kind: 'preview' as const,
          uri: 'file:///still.jpg',
          expiresAt: '',
        }),
      ),
      prepareClipPlayback: jest.fn(),
      handleNavigationAway: jest.fn(() => Promise.resolve(undefined)),
    },
  };
}

function wrap(services: unknown) {
  return render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <CapabilityProvider granted={['live']}>
          <ScopeProvider>
            <NavigationContainer initialState={{ routes: [{ name: 'AlertsList', params: { view: 'events' } }] } as never}>
              <AlertsNavigator />
            </NavigationContainer>
          </ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );
}

describe('reaching the evidence for an alert', () => {
  it('opens the evidence viewer from the alert, showing human names and no identifiers', async () => {
    const services = buildServices();
    const view = wrap(services);

    // The queue, then the alert.
    await waitFor(() => expect(view.getByText('Perimeter breach')).toBeTruthy());
    fireEvent.press(view.getByText('Perimeter breach'));

    // The design's own secondary action on the alert detail.
    const openEvidence = await waitFor(() => view.getByLabelText('View evidence'));
    fireEvent.press(openEvidence);

    await view.findByLabelText('Close evidence viewer');
    await view.findByTestId('evidence-viewer.caption');
    expect(services.api.getAlertDetail.mock.calls.length).toBeGreaterThanOrEqual(2);
    // The viewer resolves names from its own authorized detail read.
    // getAllBy, because the queue card and the alert behind the viewer are still
    // mounted and carry the same names.
    expect(view.getAllByText('HQ · Loading Bay').length).toBeGreaterThan(0);
    expect(view.getAllByText('Main Gate').length).toBeGreaterThan(0);
    expect(view.queryByText('camera-1')).toBeNull();
    expect(view.queryByText('zone-1')).toBeNull();
    expect(view.queryByText('alert-1')).toBeNull();

    // And a way back out of it.
    expect(view.getByLabelText('Close evidence viewer')).toBeTruthy();
  });
});
