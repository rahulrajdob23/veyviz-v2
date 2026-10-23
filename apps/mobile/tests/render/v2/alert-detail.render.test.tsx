// apps/mobile/tests/render/v2/alert-detail.render.test.tsx
import React from 'react';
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
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { AlertDetailScreen } from '../../../src/redesign-v2/alerts/AlertDetailScreen';

function apiResult<T>(data: T) {
  return Promise.resolve({ ok: true as const, data, meta: {} });
}

const names = {
  camera: new Map([['camera-1', 'Main Gate']]),
  site: new Map([['site-1', 'HQ']]),
  zone: new Map([['zone-1', 'Loading Bay']]),
};

function buildServices(alert: Record<string, unknown>) {
  return {
    api: {
      getAlertDetail: jest.fn(() =>
        apiResult({
          alert,
          evidence: { previewPath: '', clipPath: '', downloadPath: '' },
        }),
      ),
    },
    session: {},
    names,
    sites: [],
    onOpenAccount: jest.fn(),
    evidenceRuntime: {
      loadPreview: jest.fn(() =>
        Promise.resolve({
          ok: true as const,
          data: {
            alertId: alert.id,
            kind: 'preview' as const,
            uri: 'file://preview.jpg',
            expiresAt: '',
          },
          meta: {},
        }),
      ),
      prepareClipPlayback: jest.fn(),
    },
  };
}

function wrap(node: React.ReactElement, services: unknown, granted: string[] = ['live']) {
  return render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <CapabilityProvider granted={granted}>
          <ScopeProvider>{node}</ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );
}

describe('AlertDetailScreen', () => {
  it('keeps English configured labels and an independent replay warning through detail and evidence navigation', async () => {
    const services = buildServices({ id: 'replay-detail', title: 'Old title', typeKey: 'lnpr_detection',
      typeLabel: '  operator_code_01  ', testReplay: true, cameraId: 'camera-1', hasPreview: true, hasClip: false });
    const onOpenEvidence = jest.fn();
    const view = wrap(<AlertDetailScreen navigation={{ goBack: jest.fn() }} onOpenEvidence={onOpenEvidence}
      route={{ params: { alertId: 'replay-detail' } }} />, services);
    const heading = await view.findByRole('header', { name: /operator_code_01/ });
    expect(heading.props.children).toBe('TEST REPLAY —   operator_code_01  ');
    expect(view.getByLabelText('TEST REPLAY')).toBeTruthy();
    expect(view.queryByText('Old title')).toBeNull();
    fireEvent.press(view.getByRole('button', { name: 'View evidence' }));
    expect(onOpenEvidence).toHaveBeenCalledWith(expect.objectContaining({ alertId: 'replay-detail', title: 'TEST REPLAY —   operator_code_01  ', testReplay: true, cameraName: 'Main Gate' }));
  });

  it.each([
    { hasPreview: false, hasClip: false },
    { hasPreview: true, hasClip: false },
    { hasPreview: false, hasClip: true },
    { hasPreview: true, hasClip: true },
  ])('distinguishes no available capture from still/clip availability ($hasPreview/$hasClip)', async ({ hasPreview, hasClip }) => {
    const services = buildServices({ id: 'capture-alert', title: 'Capture alert', hasPreview, hasClip });
    const view = wrap(<AlertDetailScreen navigation={{ goBack: jest.fn() }} onOpenEvidence={jest.fn()} route={{ params: { alertId: 'capture-alert' } }} />, services);
    await view.findByText('Capture alert');
    if (!hasPreview && !hasClip) {
      expect(view.getByText('No image or video clip is available for this alert.')).toBeTruthy();
      expect(view.queryByRole('button', { name: 'View evidence' })).toBeNull();
    } else {
      expect(view.queryByText('No image or video clip is available for this alert.')).toBeNull();
      expect(view.getByRole('button', { name: 'View evidence' })).toBeTruthy();
      if (hasPreview) await view.findByText('Still evidence');
    }
  });

  it('keeps available-but-failed evidence distinct from absent capture', async () => {
    const base = buildServices({ id: 'failed-preview', title: 'Failed preview', hasPreview: true, hasClip: false });
    const services = { ...base, evidenceRuntime: { ...base.evidenceRuntime, loadPreview: jest.fn(async () => ({ ok: false, error: { code: 'HTTP_503', message: 'Unavailable', retryable: true } })) } };
    const view = wrap(<AlertDetailScreen navigation={{ goBack: jest.fn() }} onOpenEvidence={jest.fn()} route={{ params: { alertId: 'failed-preview' } }} />, services);
    await view.findByText('Evidence could not be loaded');
    expect(view.queryByText('No image or video clip is available for this alert.')).toBeNull();
    expect(view.getByRole('button', { name: 'View evidence' })).toBeTruthy();
  });

  it('does not describe a denied alert as having no capture', async () => {
    const base = buildServices({ id: 'denied-alert', title: 'Denied alert', hasPreview: false, hasClip: false });
    const services = { ...base, api: { getAlertDetail: jest.fn(async () => ({ ok: false, error: { code: 'HTTP_403', status: 403, message: 'Forbidden', retryable: false } })) } };
    const view = wrap(<AlertDetailScreen navigation={{ goBack: jest.fn() }} route={{ params: { alertId: 'denied-alert' } }} />, services);
    await view.findByText('Not available to you');
    expect(view.queryByText('No image or video clip is available for this alert.')).toBeNull();
  });
  it('returns a Home attention alert to its retained Home context, while an ordinary alert goes back in its stack', async () => {
    const services = buildServices({ id: 'alert-1', title: 'Gate alert', hasPreview: false, hasClip: false });
    const tabs = { navigate: jest.fn() };
    const navigation = { goBack: jest.fn(), getParent: () => tabs };
    const homeView = wrap(<AlertDetailScreen navigation={navigation} route={{ params: { alertId: 'alert-1', returnTab: 'Home' } }} />, services);
    await waitFor(() => expect(homeView.getByText('Gate alert')).toBeTruthy());
    fireEvent.press(homeView.getByRole('button', { name: 'Go back' }));
    expect(tabs.navigate).toHaveBeenCalledWith('Home');
    expect(navigation.goBack).not.toHaveBeenCalled();
    homeView.unmount();
    const normalView = wrap(<AlertDetailScreen navigation={navigation} route={{ params: { alertId: 'alert-1' } }} />, services);
    await waitFor(() => expect(normalView.getByText('Gate alert')).toBeTruthy());
    fireEvent.press(normalView.getByRole('button', { name: 'Go back' }));
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
  });

  it('Open live dispatches the exact camera fullscreen intent to the tab router', async () => {
    const services = buildServices({ id: 'alert-1', title: 'Gate alert', cameraId: 'camera-1', hasPreview: false, hasClip: false });
    const tabs = { navigate: jest.fn(), getState: () => ({ routeNames: ['Home', 'Live', 'Alerts'] }) };
    const view = wrap(<AlertDetailScreen navigation={{ goBack: jest.fn(), getParent: () => tabs }} route={{ params: { alertId: 'alert-1' } }} />, services);
    await waitFor(() => expect(view.getByRole('button', { name: 'Open live' })).toBeTruthy());
    fireEvent.press(view.getByRole('button', { name: 'Open live' }));
    expect(tabs.navigate).toHaveBeenCalledWith('Live', {
      screen: 'LiveGrid', initial: false, params: { openCameraId: 'camera-1', returnTab: 'Alerts' },
    });
  });

  it('renders correctly when mounted directly at AlertDetail with route params, not only via navigation', async () => {
    const services = buildServices({
      id: 'alert-1',
      title: 'Perimeter breach',
      severity: 'critical',
      cameraId: 'camera-1',
      cameraName: 'Main Gate',
      siteId: 'site-1',
      zoneId: 'zone-1',
      occurredAt: '2026-07-26T11:00:00.000Z',
      hasPreview: true,
      hasClip: false,
    });

    const view = wrap(
      <AlertDetailScreen
        navigation={{ goBack: jest.fn() }}
        route={{ params: { alertId: 'alert-1' } }}
      />,
      services,
    );

    await waitFor(() => expect(view.getByText('Perimeter breach')).toBeTruthy());
    expect(services.api.getAlertDetail).toHaveBeenCalledWith({}, 'alert-1');
    expect(view.getByText('Urgent')).toBeTruthy();
    expect(view.getByText('Main Gate')).toBeTruthy();
    // The large still leads the screen, not hidden behind a tap. The badge naming it
    // now sits ON the photograph (the design puts it bottom-right of the image), so it
    // arrives with the picture rather than before it - awaited, still never tapped for.
    expect(await view.findByText('Still evidence')).toBeTruthy();
    expect(view.getByRole('button', { name: 'Open live' })).toBeTruthy();
    // No video clip on this alert, so there is nothing to view.
    expect(view.queryByRole('button', { name: 'View Video' })).toBeNull();
  });

  it('shows the watchlist person name and the View Video action, never a match score', async () => {
    const services = buildServices({
      id: 'alert-2',
      title: 'Watchlist person seen',
      typeKey: 'watchlist_match',
      watchlistPersonName: 'A. Person',
      hasPreview: false,
      hasClip: true,
    });

    const view = wrap(
      <AlertDetailScreen
        navigation={{ goBack: jest.fn() }}
        route={{ params: { alertId: 'alert-2' } }}
      />,
      services,
    );

    await waitFor(() => expect(view.getByText('Watchlist person seen')).toBeTruthy());
    expect(view.getByText('Watchlist match')).toBeTruthy();
    expect(view.getByText('A. Person')).toBeTruthy();
    expect(view.getByRole('button', { name: 'View Video' })).toBeTruthy();
    // hasPreview is false, so no still-evidence section is shown at all.
    expect(view.queryByText('Still evidence')).toBeNull();
  });

  it('gives a way back to the alert list', async () => {
    const services = buildServices({ id: 'alert-3', title: 'Camera fault', severity: 'low' });
    const goBack = jest.fn();
    const view = wrap(
      <AlertDetailScreen navigation={{ goBack }} route={{ params: { alertId: 'alert-3' } }} />,
      services,
    );
    await waitFor(() => expect(view.getByText('Camera fault')).toBeTruthy());
    expect(view.getByLabelText('Go back')).toBeTruthy();
  });
});
