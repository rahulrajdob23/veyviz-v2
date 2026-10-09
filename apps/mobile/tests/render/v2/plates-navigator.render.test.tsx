// apps/mobile/tests/render/v2/plates-navigator.render.test.tsx
import React from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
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

jest.mock('../../../src/native/media/NativeRecordingVideoSurface', () => {
  const ReactLib = require('react');
  const { View } = require('react-native');
  return {
    NativeRecordingVideoSurface: (props: { source: { uri: string } }) =>
      ReactLib.createElement(View, {
        accessibilityLabel: props.source.uri.endsWith('/recording-owner-1/clip')
          ? 'Protected visit recording'
          : 'Unexpected recording',
      }),
  };
});

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import PlatesNavigator from '../../../src/redesign-v2/insights/PlatesNavigator';
import AlertsNavigator from '../../../src/redesign-v2/alerts/AlertsNavigator';
import { RecordingPlayerScreen } from '../../../src/redesign-v2/more/RecordingPlayerScreen';
import type { MoreStackParamList } from '../../../src/redesign-v2/more/MoreNavigator';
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
  it.each([
    'available',
    'opaque',
    'recording',
    'denied',
    'unauthorized',
    'missing',
    'restricted',
    'unresolved',
    'url',
    'path',
    'backslash',
    'storage',
  ] as const)('opens visit evidence through the real alert owner route (%s)', async (outcome) => {
    const startedAt = Date.now();
    const checkpoint = (stage: string) =>
      console.info(
        `native-evidence case=${outcome} stage=${stage} elapsedMs=${Date.now() - startedAt}`,
      );
    checkpoint('begin');
    const Root = createNativeStackNavigator();
    const Tabs = createNativeStackNavigator();
    const More = createNativeStackNavigator<MoreStackParamList>();
    function TestMore() {
      return (
        <More.Navigator screenOptions={{ headerShown: false }}>
          <More.Screen name="RecordingPlayer" component={RecordingPlayerScreen} />
        </More.Navigator>
      );
    }
    function TestTabs() {
      return (
        <Tabs.Navigator initialRouteName="Plates" screenOptions={{ headerShown: false }}>
          <Tabs.Screen name="Plates" component={PlatesNavigator} />
          <Tabs.Screen name="Alerts" component={AlertsNavigator} />
          <Tabs.Screen name="More" component={TestMore} />
        </Tabs.Navigator>
      );
    }

    const rejectedReference = ['url', 'path', 'backslash', 'storage'].includes(outcome);
    const alertId =
      outcome === 'opaque'
        ? `owner#${'x'.repeat(240)}?opaque=1`
        : outcome === 'url'
          ? 'https://owner.invalid/object'
          : outcome === 'path'
            ? 'private/owner-1'
            : outcome === 'backslash'
              ? 'private\\owner-1'
              : outcome === 'storage'
                ? 'gs:owner-key'
                : 'alert-owner-1';
    const alert = {
      id: alertId,
      title: 'Vehicle detected',
      hasPreview: true,
      hasClip: false,
      cameraId: 'camera-1',
      siteId: 'site-gate',
      occurredAt: visits[0].occurredAt,
    };
    const session = {
      accessToken: 'test-token',
      tenantId: 'tenant-a',
      principalId: 'principal-a',
    };
    const loadPreview = jest.fn((_input: unknown) =>
      apiResult({ uri: 'file:///private/visit-still.jpg' }),
    );
    const status =
      outcome === 'denied'
        ? 403
        : outcome === 'unauthorized'
          ? 401
          : outcome === 'missing'
            ? 404
            : null;
    const getAlertDetail = jest.fn(() =>
      status
        ? Promise.resolve({
            ok: false as const,
            error: { status, code: `HTTP_${status}`, message: 'refused', retryable: false },
          })
        : apiResult({ alert }),
    );
    const testServices = {
      ...services,
      session,
      names: { ...services.names, camera: new Map([['camera-1', 'Gate camera']]) },
      api: {
        getLnprVisits: jest.fn(() => apiResult(visits)),
        getAnalytics: jest.fn(() => apiResult(analytics)),
        getLnprVisitDetail: jest.fn(() =>
          apiResult({
            ...visits[0],
            relationRefs:
              outcome === 'unresolved'
                ? { evidenceRef: 'generic-evidence-1', evidence: { state: 'available' } }
                : outcome === 'recording'
                  ? { recordingRef: 'recording-owner-1', evidence: { state: 'available' } }
                  : {
                      alertRef: alert.id,
                      evidence: {
                        state: outcome === 'restricted' ? 'restricted' : 'available',
                        alertRef: alert.id,
                      },
                    },
          }),
        ),
        listSites: jest.fn(() => apiResult(services.sites)),
        listZones: jest.fn(() => apiResult([])),
        getCameras: jest.fn(() => apiResult([])),
        getVehicleHistory: jest.fn(() => apiResult([])),
        getAlerts: jest.fn(() => apiResult([])),
        getAlertAggregate: jest.fn(() => apiResult({ bySeverity: null, byCategory: null })),
        getAlertDetail,
      },
      acknowledgement: { acknowledge: jest.fn(), confirmTerminalReceipt: jest.fn() },
      evidenceRuntime: {
        loadPreview,
        prepareClipPlayback: jest.fn(),
        handleNavigationAway: jest.fn(() => Promise.resolve()),
      },
    };
    checkpoint('render-start');
    const view = render(
      <ThemeProvider scheme="dark">
        <ServicesProvider value={testServices as never}>
          <CapabilityProvider granted={['live']}>
            <ScopeProvider>
              <NavigationContainer>
                <Root.Navigator screenOptions={{ headerShown: false }}>
                  <Root.Screen name="Tabs" component={TestTabs} />
                </Root.Navigator>
              </NavigationContainer>
            </ScopeProvider>
          </CapabilityProvider>
        </ServicesProvider>
      </ThemeProvider>,
    );
    checkpoint('render-complete');
    try {
      await waitFor(() => expect(view.getByText('•••• •• ••31')).toBeTruthy());
      checkpoint('visit-list-ready');
      fireEvent.press(view.getByText('•••• •• ••31'));
      await waitFor(() => expect(view.getByText('KA05 MH 2231')).toBeTruthy());
      checkpoint('visit-detail-ready');
      if (outcome === 'unresolved' || outcome === 'restricted' || rejectedReference) {
        expect(view.queryByText('View evidence')).toBeNull();
        expect(
          view.getByText(
            outcome !== 'restricted'
              ? 'This evidence cannot be opened on this device.'
              : 'Evidence is restricted for your current role or camera scope.',
          ),
        ).toBeTruthy();
        expect(getAlertDetail).not.toHaveBeenCalled();
        expect(loadPreview).not.toHaveBeenCalled();
        if (rejectedReference) expect(view.queryByText('Related alert')).toBeNull();
        checkpoint('non-routable-assertions-complete');
        return;
      }
      checkpoint('evidence-navigation-start');
      fireEvent.press(view.getByText('View evidence'));
      if (outcome === 'recording') {
        await waitFor(() => expect(view.getByLabelText('Protected visit recording')).toBeTruthy());
        expect(getAlertDetail).not.toHaveBeenCalled();
        expect(loadPreview).not.toHaveBeenCalled();
        checkpoint('recording-source-issued');
        return;
      }
      await waitFor(() => expect(getAlertDetail).toHaveBeenCalledWith(session, alert.id));
      checkpoint('alert-owner-requested');
      if (status) {
        const title =
          status === 403
            ? 'Not available to you'
            : status === 401
              ? 'Sign in again'
              : 'Not available here';
        await waitFor(() => expect(view.getByText(title)).toBeTruthy());
        expect(view.queryByLabelText('Close evidence viewer')).toBeNull();
        checkpoint('owner-refusal-observed');
      } else {
        await waitFor(() => expect(view.getByLabelText('Close evidence viewer')).toBeTruthy());
        checkpoint('evidence-viewer-ready');
        expect(view.getAllByText('Gate camera').length).toBeGreaterThan(0);
        // The detail photo and the viewer each ask the existing private
        // runtime; the visit id or generic evidenceRef is never an alert id.
        expect(loadPreview.mock.calls.length).toBeGreaterThanOrEqual(2);
        for (const [input] of loadPreview.mock.calls) {
          expect(input).toEqual({ session, alertId: alert.id });
        }
      }
      expect(testServices.evidenceRuntime.prepareClipPlayback).not.toHaveBeenCalled();
      checkpoint('assertions-complete');
    } finally {
      checkpoint('cleanup-start');
      view.unmount();
      checkpoint('cleanup-complete');
    }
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
