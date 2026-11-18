// apps/mobile/tests/render/v2/nav-cross-tab.render.test.tsx
//
// Mount the real navigators and exercise cross-screen actions. Isolated screen
// mocks cannot detect a dropped parent route or a tab retaining its old detail.
import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { BackHandler } from 'react-native';
import { NavigationContainer, type NavigationContainerRef, type ParamListBase } from '@react-navigation/native';
import AlertsNavigator from '../../../src/redesign-v2/alerts/AlertsNavigator';
import { siteIncidentDay } from '../../../src/redesign-v2/home/incidentDay';
import { IncidentListScreen } from '../../../src/redesign-v2/alerts/IncidentScreens';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

// useConnectivity loads this lazily and there is no native side under jest, so
// it is stubbed to report "online" rather than throwing partway through a fetch.
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  addEventListener: () => () => undefined,
  fetch: () => Promise.resolve({ isConnected: true, isInternetReachable: true }),
}));

const mockEvidenceRuntime = {
  loadPreview: jest.fn(({ alertId }: { alertId: string }) => Promise.resolve({ ok: true, data: { alertId, kind: 'preview', uri: 'file:///still.jpg', expiresAt: '' }, meta: {} })),
  prepareClipPlayback: jest.fn(),
  handleNavigationAway: jest.fn(() => Promise.resolve()),
  handleAppStateChange: jest.fn(() => Promise.resolve()),
  cancelAll: jest.fn(() => Promise.resolve()),
  dispose: jest.fn(() => Promise.resolve()),
};
jest.mock('../../../src/services/mobileAlertEvidenceRuntime', () => ({
  ...jest.requireActual('../../../src/services/mobileAlertEvidenceRuntime'),
  createExpoAlertEvidenceRuntimeFromEnv: () => mockEvidenceRuntime,
}));

import { RedesignV2App } from '../../../src/redesign-v2/RedesignV2App';
import { HOME_HEADER_NAME, createEnvironment } from './authControllerHarness';

function ok<T>(data: T) {
  return Promise.resolve({ ok: true as const, data, meta: {} });
}

// Status 'new', because the vocabulary is new | ack | closed and there is no
// 'open' - an alert that is not closed is what Home and Alerts both count.
const ALERT = {
  id: 'alert-1',
  title: 'Perimeter breach',
  severity: 'critical',
  status: 'new',
  cameraId: 'camera-a',
  siteId: 'site-a',
  zoneId: 'zone-a',
  occurredAt: '2030-01-01T11:00:00.000Z',
  hasPreview: false,
  hasClip: false,
};

// The live endpoint disagrees with the camera registry about the same estate,
// so this is its own row shape rather than a reuse of the registry fixture.
const LIVE_CAMERA = {
  id: 'camera-1',
  cameraId: 'camera-a',
  agentId: 'agent-1',
  name: 'Loading Dock C',
  siteId: 'site-a',
  zoneLabel: 'Loading bay',
  status: 'online',
};

const NOTIFICATION = {
  id: 'notification-1',
  title: 'Someone at the fence',
  typeLabel: 'Perimeter breach',
  message: 'Perimeter breach',
  severity: 'high',
  occurredAt: '2030-01-01T11:00:00.000Z',
  read: false,
  resource: { resourceType: 'alert', resourceId: 'alert-1' },
  scope: { siteId: 'site-a' },
};

const VISIT = {
  id: 'visit-1',
  plateText: 'TEST 0001',
  direction: 'in',
  policyStatus: 'known',
  cameraId: 'camera-a',
  siteId: 'site-a',
  occurredAt: '2030-01-01T10:00:00.000Z',
};

async function launch(withPreview = false, additionalAlert?: typeof ALERT, sites?: Array<{ id: string; name: string; timezone?: string }>, additionalCameras: Array<{ id: string; name: string; siteId: string }> = []) {
  const environment = await createEnvironment({ storedSession: true });
  // createApi() only defines what Home needs; the target tabs each fetch their
  // own data, and an undefined port is a TypeError rather than an empty screen.
  const api = environment.api as unknown as Record<string, jest.Mock>;
  if (sites) api.listSites.mockImplementation(() => ok(sites));
  if (additionalCameras.length) api.getCameras.mockImplementation(() => ok([{ id: 'camera-a', name: 'Front door', siteId: 'site-a' }, ...additionalCameras]));
  const alerts = additionalAlert ? [ALERT, additionalAlert] : [ALERT];
  const incidents = alerts.map((alert, index) => ({ ...alert, summary: alert.title,
    incidentStatus: 'active', status: 'closed', firstSeenAt: Date.parse(alert.occurredAt), lastSeenAt: Date.parse(alert.occurredAt),
    id: `incident-${index + 1}`, incidentId: `incident-${index + 1}`, latestEventId: alert.id }));
  api.listIncidents = jest.fn(async (_session: unknown, query: { page?: number; limit?: number }) => ({
    ok: true, data: incidents, meta: { page: query.page ?? 1, limit: query.limit ?? 50, total: incidents.length, completeness: 'complete', hasMore: false },
  }));
  api.getIncident = jest.fn(async (_session: unknown, id: string) => ok({
    ...incidents.find(incident => incident.incidentId === id), sourceEvents: [{ id: incidents.find(incident => incident.incidentId === id)?.latestEventId }], detectionCount: 2,
  }));
  api.getAlerts = jest.fn(async () => ok(alerts));
  api.getAlertAggregate = jest.fn(async () =>
    ok({
      total: 1,
      byStatus: [{ status: 'new', count: 1 }],
      bySeverity: [{ severity: 'critical', count: 1 }],
      byCategory: [],
      from: 0,
      to: 0,
      generatedAt: '',
      completeness: 'complete' as const,
    }),
  );
  api.getAlertDetail = jest.fn(async (_session: unknown, alertId: string) =>
    ok({ alert: { ...(alerts.find(alert => alert.id === alertId) ?? ALERT), hasPreview: withPreview }, evidence: { previewPath: '', clipPath: '', downloadPath: '' } }),
  );
  api.getLiveGroups = jest.fn(async () => ok([LIVE_CAMERA]));
  api.getCameraDetail = jest.fn(async () => ok(LIVE_CAMERA));
  api.getRecordings = jest.fn(async () => ok([]));
  api.requestSdPreviewTicket = jest.fn(async () => ok({}));
  api.listNotifications = jest.fn(async () => ok([NOTIFICATION]));
  api.markNotificationsRead = jest.fn(async () => ok({}));
  api.markAllNotificationsRead = jest.fn(async () => ok({}));
  api.getLnprVisits = jest.fn(async () => ok([VISIT]));
  api.getLnprVisitDetail = jest.fn(async () =>
    ok({ ...VISIT, relationRefs: { alertRef: 'alert-1' } }),
  );
  api.getVehicleHistory = jest.fn(async () => ok([]));

  const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);
  // An unfocused tab is hidden from the accessibility tree, so every assertion
  // below is about the screen actually in front of the owner.
  await view.findByRole('header', { name: HOME_HEADER_NAME });
  return Object.assign(view, { api });
}

describe('cross-tab navigation', () => {

  it.each(['online', 'live', 'today', 'open-today'] as const)('a fresh site %s entry replaces retained camera and alert details, then one Android Back returns to that site', async (entry) => {
    const handlers = new Set<() => boolean | null | undefined>();
    const subscription = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
      handlers.add(handler);
      return { remove: () => { handlers.delete(handler); } };
    });
    const hardwareBack = async () => {
      await act(async () => {
        expect(Array.from(handlers).reverse().some(handler => handler() === true)).toBe(true);
      });
    };
    let view: Awaited<ReturnType<typeof launch>> | undefined;
    try {
      view = await launch(false, undefined, [
        { id: 'site-a', name: 'Head office', timezone: 'Asia/Kolkata' },
        { id: 'site-b', name: 'Perf A1', timezone: 'Asia/Kolkata' },
      ], [{ id: 'camera-b', name: 'Perf entrance', siteId: 'site-b' }]);
      view.api.getLiveGroups.mockImplementation((_session: unknown, query?: { siteId?: string }) => ok(query?.siteId === 'site-b'
        ? [{ ...LIVE_CAMERA, id: 'camera-b', cameraId: 'camera-b', siteId: 'site-b', name: 'Perf entrance', status: 'unknown' }]
        : [LIVE_CAMERA]));
      fireEvent.press(await view.findByRole('button', { name: /^Head office\./ }));
      fireEvent.press(await view.findByRole('button', { name: /^Front door\./ }));
      await view.findByRole('header', { name: 'Loading Dock C' });
      fireEvent.press(await view.findByRole('button', { name: /Perimeter breach/ }));
      await view.findByRole('header', { name: 'Alert detail' });
      await hardwareBack();
      await view.findByRole('header', { name: 'Loading Dock C' });
      await hardwareBack();
      await view.findAllByRole('header', { name: 'Head office' });
      await hardwareBack();
      await view.findByRole('header', { name: HOME_HEADER_NAME });

      // Neither retained tab is reselected: that would reset away the defect first.
      fireEvent.press(await view.findByRole('button', { name: /^Perf A1\./ }));
      await view.findAllByRole('header', { name: 'Perf A1' });
      if (entry === 'online' || entry === 'live') {
        fireEvent.press(await view.findByRole('button', { name: entry === 'online' ? /^Confirmed online:/ : 'Open live view' }));
        await view.findByText('Search cameras or sites');
        expect(view.getByLabelText('Change scope. Currently \u2068Perf A1\u2069')).toBeTruthy();
        await waitFor(() => expect(view!.api.getLiveGroups).toHaveBeenLastCalledWith(expect.anything(), { siteId: 'site-b' }));
        if (entry === 'online') expect(await view.findByRole('button', { name: 'Show all cameras' })).toBeTruthy();
        expect(view.queryByRole('header', { name: 'Loading Dock C' })).toBeNull();
      } else {
        view.api.listIncidents.mockImplementation(() => Promise.resolve({ ok: true, data: [], meta: { total: 0, hasMore: false } }));
        fireEvent.press(await view.findByRole('button', { name: entry === 'today' ? /^Incidents today:/ : /^Open incidents today:/ }));
        await view.findByRole('header', { name: entry === 'today' ? 'Incidents today' : 'Open incidents today' });
        await waitFor(() => expect(view!.api.listIncidents).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
          siteId: 'site-b', status: entry === 'open-today' ? 'active' : undefined,
          timeBasis: 'detection_event_time', page: 1,
        })));
        expect(view.queryByRole('header', { name: 'Alert detail' })).toBeNull();
      }
      await hardwareBack();
      await view.findAllByRole('header', { name: 'Perf A1' });
      expect(view.queryByRole('header', { name: 'Loading Dock C' })).toBeNull();
      expect(view.queryByRole('header', { name: 'Alert detail' })).toBeNull();
      await hardwareBack();
      await view.findByRole('header', { name: HOME_HEADER_NAME });
    } finally { view?.unmount(); subscription.mockRestore(); }
  });

  it('opens Portfolio online cameras, returns with Android Back, then replaces an old all-time Alerts intent with Today and Open Today', async () => {
    const handlers = new Set<() => boolean | null | undefined>();
    const subscription = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
      handlers.add(handler);
      return { remove: () => { handlers.delete(handler); } };
    });
    try {
      const view = await launch();
      fireEvent.press(view.getByRole('button', { name: 'Alerts' }));
      expect(await view.findByText('Grouped incidents · All time · All statuses')).toBeTruthy();
      fireEvent.press(view.getByLabelText(/Change scope\. Currently/));
      fireEvent.press(view.getByLabelText('Head office'));
      fireEvent.press(view.getByRole('button', { name: 'Home' }));
      expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
      fireEvent.press(await view.findByLabelText(/Opens live cameras/));
      expect(await view.findByText('Search cameras or sites')).toBeTruthy();
      expect(view.getByLabelText('Change scope. Currently \u2068All sites\u2069')).toBeTruthy();
      await waitFor(() => expect(view.api.getLiveGroups).toHaveBeenLastCalledWith(expect.anything(), undefined));
      fireEvent.press(await view.findByRole('button', { name: 'Show all cameras' }));
      expect(view.queryByRole('button', { name: 'Show all cameras' })).toBeNull();
      await act(async () => { expect(Array.from(handlers).reverse().some(handler => handler() === true)).toBe(true); });
      expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();

      fireEvent.press(await view.findByLabelText(/Opens today's incidents$/));
      expect(await view.findByRole('header', { name: 'Incidents today' })).toBeTruthy();
      expect(view.getByText('All sites')).toBeTruthy();
      await waitFor(() => expect(view.api.listIncidents).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ siteId: undefined, status: undefined, timeBasis: 'detection_event_time', page: 1 })));
      const window = view.api.listIncidents.mock.calls[view.api.listIncidents.mock.calls.length - 1][1] as { from: number; to: number };
      expect(typeof window.from).toBe('number');
      expect(window.to).toBeGreaterThan(window.from);
      expect(view.queryByText('Grouped incidents · All time · All statuses')).toBeNull();
      fireEvent.press(view.getByRole('button', { name: 'Go back' }));
      expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
      fireEvent.press(await view.findByLabelText(/Opens today's open incidents$/));
      expect(await view.findByRole('header', { name: 'Open incidents today' })).toBeTruthy();
      expect(view.getByText('All sites')).toBeTruthy();
      await waitFor(() => expect(view.api.listIncidents).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ siteId: undefined, status: 'active', timeBasis: 'detection_event_time', from: window.from, to: window.to, page: 1 })));
      fireEvent.press(view.getByRole('button', { name: 'Go back' }));
      expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
      expect(await view.findByLabelText(/Opens today's incidents$/)).toBeTruthy();
    } finally { subscription.mockRestore(); }
  });

  it('one Home press clears prior site and Open Today history, then the Home preview and full attention list open their exact incident IDs before opening detection evidence', async () => {
    const secondAlert = { ...ALERT, id: 'alert-2', title: 'Loading bay motion' };
    const view = await launch(false, secondAlert);
    fireEvent.press(await view.findByRole('button', { name: /^Head office\./ }));
    fireEvent.press(await view.findByRole('button', { name: /^Open incidents today:/ }));
    expect(await view.findByRole('header', { name: 'Open incidents today' })).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'Go back' }));
    expect((await view.findAllByRole('header', { name: 'Head office' })).length).toBeGreaterThan(0);
    fireEvent.press(view.getByRole('button', { name: 'Plates' }));
    fireEvent.press(await view.findByRole('button', { name: /Plate ending 01/ }));
    expect(await view.findByRole('header', { name: 'Vehicle visit' })).toBeTruthy();

    fireEvent.press(view.getByRole('button', { name: 'Home' }));
    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
    expect(view.queryByRole('header', { name: 'Head office' })).toBeNull();
    fireEvent.press(await view.findByRole('button', { name: /Perimeter breach/ }));
    expect(await view.findByRole('header', { name: 'Incident' })).toBeTruthy();
    await waitFor(() => expect(view.api.getIncident).toHaveBeenLastCalledWith(expect.anything(), 'incident-1', expect.anything()));
    expect(view.api.getAlertDetail).not.toHaveBeenCalled();
    fireEvent.press(view.getByRole('button', { name: 'Open detection' }));
    expect(await view.findByRole('header', { name: 'Alert detail' })).toBeTruthy();
    await waitFor(() => expect(view.api.getAlertDetail).toHaveBeenLastCalledWith(expect.anything(), ALERT.id));
    expect(view.queryByRole('header', { name: 'Open incidents today' })).toBeNull();
    expect(view.queryByRole('header', { name: 'Incidents today' })).toBeNull();
    expect(view.queryByText('Grouped incidents · All time · All statuses')).toBeNull();
    fireEvent.press(view.getByRole('button', { name: 'Open live' }));
    expect(await view.findByRole('button', { name: 'Exit fullscreen' })).toBeTruthy();
    expect(view.getAllByText(LIVE_CAMERA.name).length).toBeGreaterThan(0);
    fireEvent.press(view.getByRole('button', { name: 'Exit fullscreen' }));
    expect(await view.findByRole('header', { name: 'Alert detail' })).toBeTruthy();
    expect(view.api.getAlertDetail).toHaveBeenLastCalledWith(expect.anything(), ALERT.id);
    fireEvent.press(view.getByRole('button', { name: 'Go back' }));
    expect(await view.findByRole('header', { name: 'Incident' })).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'Go back' }));
    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
    expect(view.queryByRole('header', { name: 'Head office' })).toBeNull();
    expect(view.queryByRole('button', { name: /Loading bay motion/ })).toBeNull();
    fireEvent.press(await view.findByRole('button', { name: /View active incidents and camera issues|See everything needing attention/ }));
    fireEvent.press(await view.findByRole('button', { name: /Loading bay motion/ }));
    expect(await view.findByRole('header', { name: 'Incident' })).toBeTruthy();
    await waitFor(() => expect(view.api.getIncident).toHaveBeenLastCalledWith(expect.anything(), 'incident-2', expect.anything()));
    fireEvent.press(view.getByRole('button', { name: 'Open detection' }));
    expect(await view.findByRole('header', { name: 'Alert detail' })).toBeTruthy();
    await waitFor(() => expect(view.api.getAlertDetail).toHaveBeenLastCalledWith(expect.anything(), secondAlert.id));
    expect(view.getByText(secondAlert.title)).toBeTruthy();
    expect(view.queryByRole('header', { name: 'Open incidents today' })).toBeNull();
  });

  it('Android Back from a Home active incident returns directly to Home despite retained Alerts history', async () => {
    const handlers = new Set<() => boolean | null | undefined>();
    const subscription = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
      handlers.add(handler); return { remove: () => { handlers.delete(handler); } };
    });
    const view = await launch();
    try {
      fireEvent.press(await view.findByRole('button', { name: /Opens today\'s open incidents/ }));
      expect(await view.findByRole('header', { name: 'Open incidents today' })).toBeTruthy();
      fireEvent.press(view.getByRole('button', { name: 'Go back' }));
      fireEvent.press(await view.findByRole('button', { name: /Perimeter breach/ }));
      expect(await view.findByRole('header', { name: 'Incident' })).toBeTruthy();
      await waitFor(() => expect(view.api.getIncident).toHaveBeenCalledWith(expect.anything(), 'incident-1', expect.anything()));
      await act(async () => { expect(Array.from(handlers).reverse().some(handler => handler() === true)).toBe(true); });
      expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
      expect(view.queryByRole('header', { name: 'Open incidents today' })).toBeNull();
    } finally { view.unmount(); subscription.mockRestore(); }
  });

  it('lands on MoreHub on the first More press after a recordings crosslink, stays stable on reselect, and accepts a fresh crosslink', async () => {
    const view = await launch();
    fireEvent.press(await view.findByRole('button', { name: /^Head office\./ }));
    fireEvent.press(await view.findByRole('button', { name: 'View recordings' }));
    expect(await view.findByText('Showing recordings at Head office only.')).toBeTruthy();
    expect(view.getByRole('button', { name: 'Go back' })).toBeTruthy();

    fireEvent.press(view.getByRole('button', { name: 'Live' }));
    expect(await view.findByText('Search cameras or sites')).toBeTruthy();
    expect(view.getByLabelText('Change scope. Currently \u2068Head office\u2069')).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'More' }));
    expect(await view.findByRole('button', { name: 'Sign out' })).toBeTruthy();
    expect(view.queryByText('Showing recordings at Head office only.')).toBeNull();
    expect(view.queryByRole('button', { name: /back|navigate up/i })).toBeNull();

    fireEvent.press(view.getByRole('button', { name: 'More' }));
    expect(await view.findByRole('button', { name: 'Sign out' })).toBeTruthy();
    expect(view.queryByText('Showing recordings at Head office only.')).toBeNull();
    expect(view.queryByRole('button', { name: /back|navigate up/i })).toBeNull();

    fireEvent.press(view.getByRole('button', { name: 'Home' }));
    fireEvent.press(await view.findByRole('button', { name: /^Head office\./ }));
    fireEvent.press(await view.findByRole('button', { name: 'View recordings' }));
    expect(await view.findByText('Showing recordings at Head office only.')).toBeTruthy();
    expect(view.getByRole('button', { name: 'Go back' })).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'Go back' }));
    expect((await view.findAllByRole('header', { name: 'Head office' })).length).toBeGreaterThan(0);
  });

  it('opens ordinary grouped Alerts after a Home Open Today crosslink without carrying its window or status', async () => {
    const view = await launch();
    fireEvent.press(await view.findByRole('button', { name: /^Head office\./ }));
    fireEvent.press(await view.findByRole('button', { name: /^Open incidents today:/ }));
    expect(await view.findByRole('header', { name: 'Open incidents today' })).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'Live' }));
    fireEvent.press(view.getByRole('button', { name: 'Alerts' }));
    expect(await view.findByText('Grouped incidents · All time · All statuses')).toBeTruthy();
    expect(view.getByLabelText('Change scope. Currently \u2068Head office\u2069')).toBeTruthy();
    expect(view.queryByRole('button', { name: 'Go back' })).toBeNull();
    await waitFor(() => expect(view.api.listIncidents).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ siteId: 'site-a', cameraId: undefined, from: undefined, to: undefined, timeBasis: undefined, status: undefined })));
  });
  it('returns from camera alert evidence and live view to the exact camera, retains Home origin, and clears origin on a notification alert', async () => {
    const view = await launch(true);
    fireEvent.press(await view.findByRole('button', { name: /^Head office\./ }));
    fireEvent.press(await view.findByRole('button', { name: /^Front door\./ }));
    fireEvent.press(await view.findByRole('button', { name: /Perimeter breach/ }));
    expect(await view.findByRole('header', { name: 'Alert detail' })).toBeTruthy();
    expect(view.api.getAlertDetail).toHaveBeenCalledWith(expect.anything(), 'alert-1');
    fireEvent.press(await view.findByLabelText('View evidence'));
    expect(await view.findByTestId('evidence-viewer.frame')).toBeTruthy();
    fireEvent.press(view.getByLabelText('Close evidence viewer'));
    expect(await view.findByRole('header', { name: 'Alert detail' })).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'Open live' }));
    fireEvent.press(await view.findByRole('button', { name: 'Exit fullscreen' }));
    expect(await view.findByRole('header', { name: 'Alert detail' })).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'Go back' }));
    expect(await view.findByRole('header', { name: 'Loading Dock C' })).toBeTruthy();
    expect(view.api.getCameraDetail).toHaveBeenLastCalledWith(expect.anything(), 'camera-a');
    fireEvent.press(view.getByRole('button', { name: 'Go back' }));
    expect((await view.findAllByRole('header', { name: 'Head office' })).length).toBeGreaterThan(0);
    fireEvent.press(view.getByRole('button', { name: 'Go back' }));
    fireEvent.press(await view.findByLabelText(/^Notifications(, new items)?$/));
    fireEvent.press(await view.findByRole('button', { name: /^Unread\. Perimeter breach\./ }));
    expect(await view.findByRole('header', { name: 'Alert detail' })).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'Go back' }));
    expect(await view.findByText('Grouped incidents · All time · All statuses')).toBeTruthy();
    expect(view.queryByRole('header', { name: 'Loading Dock C' })).toBeNull();
  });

  it('focused Android Back returns a camera-origin alert to the same Camera detail', async () => {
    const handlers = new Set<() => boolean | null | undefined>();
    const subscription = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
      handlers.add(handler);
      return { remove: () => { handlers.delete(handler); } };
    });
    try {
      const view = await launch();
      fireEvent.press(await view.findByRole('button', { name: /^Head office\./ }));
      fireEvent.press(await view.findByRole('button', { name: /^Front door\./ }));
      fireEvent.press(await view.findByRole('button', { name: /Perimeter breach/ }));
      expect(await view.findByRole('header', { name: 'Alert detail' })).toBeTruthy();
      await act(async () => { expect(Array.from(handlers).reverse().some(handler => handler() === true)).toBe(true); });
      expect(await view.findByRole('header', { name: 'Loading Dock C' })).toBeTruthy();
      expect(view.api.getCameraDetail).toHaveBeenLastCalledWith(expect.anything(), 'camera-a');
    } finally { subscription.mockRestore(); }
  });

  it('replaces Open Today with Today on the same mounted site route and restores active status on the next Open Today', async () => {
    const view = await launch();
    fireEvent.press(await view.findByRole('button', { name: /^Head office\./ }));
    fireEvent.press(await view.findByRole('button', { name: /^Open incidents today:/ }));
    expect(await view.findByRole('header', { name: 'Open incidents today' })).toBeTruthy();
    await waitFor(() => expect(view.api.listIncidents).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ siteId: 'site-a', status: 'active', timeBasis: 'detection_event_time', page: 1 })));
    const window = view.api.listIncidents.mock.calls[view.api.listIncidents.mock.calls.length - 1][1] as { from: number; to: number };
    expect(typeof window.from).toBe('number');
    expect(window.to).toBeGreaterThan(window.from);

    fireEvent.press(view.getByRole('button', { name: 'Go back' }));
    expect((await view.findAllByRole('header', { name: 'Head office' })).length).toBeGreaterThan(0);
    fireEvent.press(await view.findByRole('button', { name: /^Incidents today:/ }));
    expect(await view.findByRole('header', { name: 'Incidents today' })).toBeTruthy();
    expect(view.queryByRole('header', { name: 'Open incidents today' })).toBeNull();
    await waitFor(() => expect(view.api.listIncidents).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ siteId: 'site-a', status: undefined, timeBasis: 'detection_event_time', from: window.from, to: window.to, page: 1 })));

    fireEvent.press(view.getByRole('button', { name: 'Go back' }));
    fireEvent.press(await view.findByRole('button', { name: /^Open incidents today:/ }));
    expect(await view.findByRole('header', { name: 'Open incidents today' })).toBeTruthy();
    await waitFor(() => expect(view.api.listIncidents).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ siteId: 'site-a', status: 'active', timeBasis: 'detection_event_time', from: window.from, to: window.to, page: 1 })));
  });

  it('returns to the selected site grid when Live is pressed after Home site camera detail', async () => {
    const view = await launch();
    fireEvent.press(await view.findByRole('button', { name: /^Head office\./ }));
    expect((await view.findAllByRole('header', { name: 'Head office' })).length).toBeGreaterThan(0);
    fireEvent.press(await view.findByRole('button', { name: /^Front door\./ }));
    expect(await view.findByRole('header', { name: 'Loading Dock C' })).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'Live' }));
    expect(await view.findByText('Search cameras or sites')).toBeTruthy();
    expect(view.getByLabelText('Change scope. Currently \u2068Head office\u2069')).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'Home' }));
    fireEvent.press(view.getByRole('button', { name: 'Live' }));
    expect(await view.findByText('Search cameras or sites')).toBeTruthy();
    expect(view.getByLabelText('Change scope. Currently \u2068Head office\u2069')).toBeTruthy();
  });
  it('opens grouped incidents through Alerts and exposes raw events only by explicit choice', async () => {
    const view = await launch();

    fireEvent.press(view.getByText('Alerts'));

    expect(await view.findByText('Grouped incidents · All time · All statuses')).toBeTruthy();
    expect(await view.findByText('1 grouped incident matches this view')).toBeTruthy();
    expect(view.getByLabelText(/^Change scope\. Currently \u2068All sites\u2069/)).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'View raw alert events' }));
    expect(await view.findByRole('button', { name: /Critical alert\. Perimeter breach/ })).toBeTruthy();
    expect(view.getByLabelText(/^Change scope\. Currently \u2068All sites\u2069/)).toBeTruthy();
    expect(view.getByLabelText('Search alerts')).toBeTruthy();
    expect(view.queryByText('Showing alerts from one camera only.')).toBeNull();
  });

  // The greeting is on screen before Home has read anything: the owner's name comes
  // from the session the app already restored, while the portfolio numbers wait on
  // five calls of their own. So the camera tile has to be waited for, not grabbed the
  // instant the heading appears.
  it('opens the Live tab from the Cameras online tile on Home', async () => {
    const view = await launch();

    fireEvent.press(await view.findByLabelText(/Opens live cameras/));

    expect(await view.findByText('Search cameras or sites')).toBeTruthy();
  });

  it('opens an attention incident, its actual detection, and the camera, then returns through the same journey', async () => {
    const view = await launch();

    // Home names the incident; its detection retains the raw alert and camera action.
    fireEvent.press(await view.findByRole('button', { name: /Perimeter breach/ }));
    expect(await view.findByRole('header', { name: 'Incident' })).toBeTruthy();
    await waitFor(() => expect(view.api.getIncident).toHaveBeenLastCalledWith(expect.anything(), 'incident-1', expect.anything()));
    expect(view.api.getAlertDetail).not.toHaveBeenCalled();
    fireEvent.press(view.getByRole('button', { name: 'Open detection' }));
    expect(await view.findByRole('header', { name: 'Alert detail' })).toBeTruthy();
    await waitFor(() => expect(view.api.getAlertDetail).toHaveBeenLastCalledWith(expect.anything(), ALERT.id));

    // And back out again to a different tab, which is the second call site.
    fireEvent.press(await view.findByRole('button', { name: 'Open live' }));
    expect(await view.findByRole('button', { name: 'Exit fullscreen' })).toBeTruthy();
    expect((await view.findAllByText('Loading Dock C')).length).toBeGreaterThan(0);
    fireEvent.press(view.getByRole('button', { name: 'Exit fullscreen' }));
    expect(await view.findByRole('header', { name: 'Alert detail' })).toBeTruthy();
    expect(view.api.getAlertDetail).toHaveBeenLastCalledWith(expect.anything(), ALERT.id);
    fireEvent.press(view.getByRole('button', { name: 'Go back' }));
    expect(await view.findByRole('header', { name: 'Incident' })).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'Go back' }));
    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
  });

  it('opens notifications from the bell, and the alert behind a notification', async () => {
    const view = await launch();

    fireEvent.press(await view.findByLabelText(/^Notifications(, new items)?$/));
    expect(await view.findByLabelText('Read all')).toBeTruthy();

    fireEvent.press(await view.findByRole('button', { name: /^Unread\. Perimeter breach\./ }));
    expect(await view.findByRole('header', { name: 'Alert detail' })).toBeTruthy();
  });

  it('opens the related alert from a vehicle visit', async () => {
    const view = await launch();

    fireEvent.press(view.getByText('Plates'));
    // A number plate is personal data. maskPlateForList (LnprListScreen.tsx:91-99)
    // now bullets every group, not only the tail, so the printed form leaks neither
    // the characters nor the shape of the plate: 'TEST 0001' shows as '•••• ••01'.
    expect(await view.findByText('•••• ••01')).toBeTruthy();
    expect(view.queryByText('TEST 0001')).toBeNull();
    // The spoken name is not the bulleted string - read aloud that is "bullet
    // bullet bullet" and nothing about the vehicle - so the row announces only the
    // legible tail. Pressing by that name is what a screen-reader owner does.
    fireEvent.press(await view.findByRole('button', { name: /Plate ending 01/ }));

    fireEvent.press(await view.findByRole('button', { name: 'Related alert' }));
    expect(await view.findByRole('header', { name: 'Alert detail' })).toBeTruthy();
  });
});

it('Open Today keeps its counted NY window, shares supported facets across all-status raw mode, changes site atomically and ignores a late old page', async () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-03-09T03:59:30Z'));
  let view: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    view = await launch(false, undefined, [{ id: 'site-a', name: 'Head office', timezone: 'America/New_York' }, { id: 'site-b', name: 'Depot', timezone: 'Asia/Tokyo' }]);
    const incident = { ...ALERT, id: 'incident-a', incidentId: 'incident-a', latestEventId: ALERT.id, summary: ALERT.title, category: 'operational', firstSeenAt: Date.parse(ALERT.occurredAt), lastSeenAt: Date.parse(ALERT.occurredAt) };
    let finishOld!: (value: unknown) => void;
    view.api.listIncidents.mockImplementation((_session: unknown, query: { siteId?: string; page?: number }) => {
      if (query.page === 2 && query.siteId === 'site-a') return new Promise(resolve => { finishOld = resolve; });
      return Promise.resolve({ ok: true, data: [incident], meta: { total: 2, hasMore: query.siteId === 'site-a' } });
    });
    fireEvent.press(await view.findByRole('button', { name: /^Head office\./ }));
    await view.findAllByRole('header', { name: 'Head office' });
    await waitFor(() => expect(view!.api.getAlertAggregate.mock.calls.some(call => call[1] === 'site-a' && call[2]?.view === 'incidents')).toBe(true));
    const count = view.api.getAlertAggregate.mock.calls.filter(call => call[1] === 'site-a' && call[2]?.view === 'incidents').slice(-1)[0][2] as { from: number; to: number };
    fireEvent.press(await view.findByRole('button', { name: /^Open incidents today:/ }));
    await view.findByRole('header', { name: 'Open incidents today' });
    await waitFor(() => expect(view!.api.listIncidents).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ siteId: 'site-a', from: count.from, to: count.to, status: 'active', timeBasis: 'detection_event_time', page: 1 })));
    fireEvent.press(view.getByRole('button', { name: /^Filter(?: · narrowed)?$/ }));
    fireEvent.press(view.getByRole('tab', { name: 'High' }));
    fireEvent.press(await view.findByRole('tab', { name: 'Operational' }));
    fireEvent.press(view.getByRole('button', { name: 'Apply filters' }));
    fireEvent.changeText(view.getByLabelText('Search incidents'), 'Perimeter');
    await act(async () => { await jest.advanceTimersByTimeAsync(300); });
    view.api.getAlerts.mockImplementation(() => ok(['new', 'ack', 'closed'].map((status, index) => ({ ...ALERT, status, id: `raw-${status}`, title: `Raw event ${index}` }))));
    fireEvent.press(view.getByRole('button', { name: 'View raw alert events' }));
    await waitFor(() => expect(view!.api.getAlerts).toHaveBeenLastCalledWith(expect.anything(), 'site-a', 1, expect.objectContaining({ status: undefined, severity: 'high', category: 'operational', search: 'Perimeter', from: count.from, to: count.to }), expect.anything()));
    expect(view.getByText(/^All alert events in this time range/)).toBeTruthy();
    for (const index of [0, 1, 2]) expect(await view.findByRole('button', { name: new RegExp(`Raw event ${index}`) })).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'View grouped incidents' }));
    await view.findByRole('header', { name: 'Open incidents today' });
    await waitFor(() => expect(view!.api.listIncidents).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ siteId: 'site-a', from: count.from, to: count.to, status: 'active', severity: 'high', category: 'operational', search: 'Perimeter', page: 1 })));
    fireEvent.press(view.getByRole('button', { name: 'Show older incidents' }));
    await waitFor(() => expect(finishOld).toBeDefined());
    fireEvent.press(view.getByRole('button', { name: /^Filter(?: · narrowed)?$/ }));
    fireEvent.press(view.getByText('Depot'));
    fireEvent.press(view.getByRole('button', { name: 'Apply filters' }));
    const tokyo = siteIncidentDay(new Date(), 'Asia/Tokyo')!;
    await waitFor(() => expect(view!.api.listIncidents).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ siteId: 'site-b', from: tokyo.from, to: tokyo.to, status: 'active', severity: 'high', category: 'operational', search: 'Perimeter', page: 1 })));
    expect(tokyo.from).not.toBe(count.from);
    await act(async () => { finishOld({ ok: true, data: [{ ...incident, id: 'late-old', incidentId: 'late-old', summary: 'Late old site data' }], meta: { total: 999, hasMore: false } }); });
    expect(view.queryByText('Late old site data')).toBeNull();
    expect(view.queryByText('999 grouped incidents match this view')).toBeNull();
    fireEvent.press(view.getByRole('button', { name: 'Go back' }));
    expect((await view.findAllByRole('header', { name: 'Head office' })).length).toBeGreaterThan(0);
    fireEvent.press(await view.findByRole('button', { name: /^Open incidents today:/ }));
    await view.findByRole('header', { name: 'Open incidents today' });
    fireEvent.press(view.getByRole('button', { name: 'View raw alert events' }));
    fireEvent.press(await view.findByRole('button', { name: /^Filter(?: · narrowed)?$/ }));
    fireEvent.press(view.getByText('Depot'));
    fireEvent.press(view.getByRole('button', { name: 'Apply filters' }));
    fireEvent.changeText(view.getByLabelText('Search alerts'), 'Old raw search');
    await act(async () => { await jest.advanceTimersByTimeAsync(300); });
    await waitFor(() => expect(view!.api.getAlerts).toHaveBeenLastCalledWith(expect.anything(), 'site-b', 1, expect.objectContaining({ status: undefined, from: tokyo.from, to: tokyo.to, search: 'Old raw search' }), expect.anything()));
    fireEvent.press(view.getByRole('button', { name: 'View grouped incidents' }));
    await waitFor(() => expect(view!.api.listIncidents).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ siteId: 'site-b', from: tokyo.from, to: tokyo.to, status: 'active', search: 'Old raw search', page: 1 })));
    fireEvent.press(view.getByRole('button', { name: 'View raw alert events' }));
    await waitFor(() => expect(view!.api.getAlerts).toHaveBeenLastCalledWith(expect.anything(), 'site-b', 1, expect.objectContaining({ status: undefined, from: tokyo.from, to: tokyo.to, search: 'Old raw search' }), expect.anything()));
    fireEvent.press(view.getByRole('button', { name: 'Home' }));
    fireEvent.press(await view.findByRole('button', { name: /^Head office\./ }));
    await view.findAllByRole('header', { name: 'Head office' });
    fireEvent.press(await view.findByRole('button', { name: /^Open incidents today:/ }));
    await view.findByRole('header', { name: 'Open incidents today' });
    await waitFor(() => expect(view!.api.listIncidents).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ siteId: 'site-a', from: count.from, to: count.to, status: 'active', severity: undefined, category: undefined, zoneId: undefined, search: undefined, page: 1 })));
    expect(view.getByLabelText('Search incidents').props.value).toBe('');
  } finally { view?.unmount(); jest.useRealTimers(); }
});

it('a custom absolute range stays dated rather than Today when the site changes', async () => {
  const listIncidents = jest.fn(async () => ({ ok: true, data: [], meta: { total: 0, hasMore: false } }));
  const services = { api: { listIncidents }, session: { tenantId: 'tenant', principalId: 'actor' }, activeWorkspaceId: 'tenant', sites: [{ id: 'site-a', name: 'Head office', timezone: 'America/New_York' }, { id: 'site-b', name: 'Depot', timezone: 'Asia/Tokyo' }], names: { camera: new Map(), site: new Map(), zone: new Map() }, workspaces: [], onOpenAccount: jest.fn() };
  const view = render(<ThemeProvider scheme="dark"><ServicesProvider value={services as never}><IncidentListScreen params={{ view: 'incidents', windowIntent: 'absolute', from: 100, to: 200, siteId: 'site-a' }} onOpen={jest.fn()} /></ServicesProvider></ThemeProvider>);
  expect(await view.findByRole('header', { name: 'Incidents in this time range' })).toBeTruthy();
  expect(view.queryByRole('header', { name: 'Incidents today' })).toBeNull();
  fireEvent.press(view.getByRole('button', { name: /^Filter(?: · narrowed)?$/ }));
  fireEvent.press(view.getByText('Depot'));
  fireEvent.press(view.getByRole('button', { name: 'Apply filters' }));
  await waitFor(() => expect(listIncidents).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ siteId: 'site-b', from: 100, to: 200, page: 1 })));
  view.unmount();
});


it.each([
  [{ from: 100, to: 200, windowIntent: 'today', status: 'active' }, 'No open incidents today', 'There are no open incidents today across your sites.'],
  [{ from: 100, to: 200, windowIntent: 'today' }, 'No incidents today', 'There are no incidents today across your sites.'],
  [{ from: 100, to: 200, windowIntent: 'absolute', status: 'active' }, 'No open incidents in this time range', 'There are no open incidents in the selected time range.'],
  [{ from: 100, to: 200, windowIntent: 'absolute' }, 'No incidents in this time range', 'There are no incidents in the selected time range.'],
  [{ status: 'active' }, 'No open incidents', 'There are no open incidents across your sites.'],
  [{}, 'No incidents', 'There are no incidents across your sites.'],
] as const)('a successful empty incident response uses ordinary contextual copy (%j)', async (params, title, body) => {
  const listIncidents = jest.fn(async () => ({ ok: true, data: [], meta: { total: 0, hasMore: false } }));
  const services = { api: { listIncidents }, session: { tenantId: 'tenant', principalId: 'actor' }, activeWorkspaceId: 'tenant', sites: [], names: { camera: new Map(), site: new Map(), zone: new Map() }, workspaces: [], onOpenAccount: jest.fn() };
  const view = render(<ThemeProvider scheme="dark"><ServicesProvider value={services as never}><IncidentListScreen params={{ view: 'incidents', ...params }} onOpen={jest.fn()} /></ServicesProvider></ThemeProvider>);
  expect(await view.findByText(title)).toBeTruthy();
  expect(view.getByText(body)).toBeTruthy();
  expect(view.queryByText(/scope and detection-time window/)).toBeNull();
  view.unmount();
});

it('empty incident copy reflects active filters and does not infer a zero total from missing count metadata', async () => {
  const listIncidents = jest.fn(async () => ({ ok: true, data: [], meta: { hasMore: false } }));
  const services = { api: { listIncidents }, session: { tenantId: 'tenant', principalId: 'actor' }, activeWorkspaceId: 'tenant', sites: [], names: { camera: new Map(), site: new Map(), zone: new Map() }, workspaces: [], onOpenAccount: jest.fn() };
  const view = render(<ThemeProvider scheme="dark"><ServicesProvider value={services as never}><IncidentListScreen params={{ view: 'incidents', windowIntent: 'today', from: 100, to: 200 }} onOpen={jest.fn()} /></ServicesProvider></ThemeProvider>);
  expect(await view.findByText('No incidents to show')).toBeTruthy();
  expect(view.queryByText('There are no incidents today across your sites.')).toBeNull();
  fireEvent.changeText(view.getByLabelText('Search incidents'), 'Perimeter');
  expect(await view.findByText('No incidents match your filters. Try changing or clearing them.')).toBeTruthy();
  view.unmount();
});


it('changing the incident site clears old camera and zone before any new-site list, raw, facet or page query', async () => {
  const bIncident = { ...ALERT, id: 'incident-b', incidentId: 'incident-b', latestEventId: 'event-b', siteId: 'site-b', summary: 'Incident at Depot', category: 'operational', firstSeenAt: 100, lastSeenAt: 200 };
  const api = {
    listIncidents: jest.fn(async (_session: unknown, query: Record<string, unknown>) => ({ ok: true, data: [query.siteId === 'site-b' ? bIncident : { ...bIncident, id: 'incident-a', incidentId: 'incident-a', siteId: 'site-a', summary: 'Incident at Head office' }], meta: { total: 2, hasMore: query.page === 1 } })),
    getAlerts: jest.fn(async (_session: unknown, _siteId: string | undefined, _page: number, _query: Record<string, unknown>, _signal?: AbortSignal) => ({ ok: true, data: Array.from({ length: _page === 1 ? 50 : 1 }, (_, index) => ({ ...ALERT, id: `event-b-${_page}-${index}`, title: index === 0 ? 'Alert at Depot' : `Older alert event ${index}`, siteId: 'site-b' })), meta: { total: 51 } })),
    getAlertAggregate: jest.fn(async (_session: unknown, _siteId: string | undefined, _query: Record<string, unknown>, _signal?: AbortSignal) => ({ ok: true, data: { total: 2, byStatus: [], bySeverity: [], byCategory: [], completeness: 'complete' }, meta: {} })),
  };
  const services = { api, session: { tenantId: 'tenant', principalId: 'actor' }, activeWorkspaceId: 'tenant', sites: [{ id: 'site-a', name: 'Head office' }, { id: 'site-b', name: 'Depot' }], names: { camera: new Map([['camera-a', 'Front door']]), site: new Map(), zone: new Map([['zone-a', 'Loading bay']]) }, workspaces: [], onOpenAccount: jest.fn() };
  const navigation = React.createRef<NavigationContainerRef<ParamListBase>>();
  const view = render(<ThemeProvider scheme="dark"><ServicesProvider value={services as never}><NavigationContainer ref={navigation} initialState={{ routes: [{ name: 'AlertsList', params: { view: 'incidents', entryRevision: 1, siteId: 'site-a', cameraId: 'camera-a', status: 'active', from: 100, to: 200, windowIntent: 'absolute' } }] }}><AlertsNavigator /></NavigationContainer></ServicesProvider></ThemeProvider>);
  await view.findByRole('header', { name: 'Open incidents in this time range' });
  fireEvent.press(view.getByRole('button', { name: /^Filter(?: · narrowed)?$/ }));
  fireEvent.press(view.getByRole('tab', { name: 'High' }));
  fireEvent.press(await view.findByRole('tab', { name: 'Operational' }));
  fireEvent.press(view.getByText('Head office'));
  fireEvent.press(view.getByText('Loading bay'));
  fireEvent.press(view.getByRole('button', { name: 'Apply filters' }));
  await waitFor(() => expect(api.listIncidents).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ siteId: 'site-a', cameraId: 'camera-a', zoneId: 'zone-a', severity: 'high', category: 'operational' })));
  fireEvent.changeText(view.getByLabelText('Search incidents'), 'Perimeter');
  await waitFor(() => expect(api.listIncidents).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ search: 'Perimeter' })));
  fireEvent.press(view.getByRole('button', { name: /^Filter(?: · narrowed)?$/ }));
  fireEvent.press(view.getByText('Depot'));
  fireEvent.press(view.getByRole('button', { name: 'Apply filters' }));
  expect(await view.findByRole('button', { name: /Incident at Depot/ })).toBeTruthy();
  await waitFor(() => expect(api.listIncidents).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ siteId: 'site-b', cameraId: undefined, zoneId: undefined, severity: 'high', category: 'operational', search: 'Perimeter', from: 100, to: 200, page: 1 })));
  fireEvent.press(view.getByRole('button', { name: 'Show older incidents' }));
  await waitFor(() => expect(api.listIncidents).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ siteId: 'site-b', cameraId: undefined, zoneId: undefined, page: 2 })));
  fireEvent.press(view.getByRole('button', { name: 'View raw alert events' }));
  expect(await view.findByRole('button', { name: /Alert at Depot/ })).toBeTruthy();
  await waitFor(() => expect(api.getAlerts).toHaveBeenLastCalledWith(expect.anything(), 'site-b', 1, expect.objectContaining({ cameraId: undefined, zoneId: undefined, status: undefined, severity: 'high', category: 'operational', search: 'Perimeter', from: 100, to: 200 }), expect.anything()));
  await waitFor(() => expect(api.getAlertAggregate.mock.calls.some(call => call[1] === 'site-b')).toBe(true));
  fireEvent.press(view.getByRole('button', { name: 'Show older' }));
  await waitFor(() => expect(api.getAlerts).toHaveBeenLastCalledWith(expect.anything(), 'site-b', 2, expect.objectContaining({ cameraId: undefined, zoneId: undefined, status: undefined, search: 'Perimeter' }), expect.anything()));
  fireEvent.press(view.getByRole('button', { name: 'View grouped incidents' }));
  await view.findByRole('header', { name: 'Open incidents in this time range' });
  for (const call of api.listIncidents.mock.calls.filter(call => call[1].siteId === 'site-b')) expect(call[1]).toEqual(expect.objectContaining({ cameraId: undefined, zoneId: undefined }));
  for (const call of api.getAlerts.mock.calls.filter(call => call[1] === 'site-b')) expect(call[3]).toEqual(expect.objectContaining({ cameraId: undefined, zoneId: undefined }));
  for (const call of api.getAlertAggregate.mock.calls.filter(call => call[1] === 'site-b')) expect(call[2]).toEqual(expect.objectContaining({ cameraId: undefined, zoneId: undefined }));
  fireEvent.press(view.getByRole('button', { name: /^Filter(?: · narrowed)?$/ }));
  fireEvent.press(view.getByText('Head office'));
  fireEvent.press(view.getByRole('button', { name: 'Apply filters' }));
  await waitFor(() => expect(api.listIncidents).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ siteId: 'site-a', cameraId: undefined, zoneId: undefined, severity: 'high', category: 'operational', search: 'Perimeter', page: 1 })));
  fireEvent.press(view.getByRole('button', { name: 'View raw alert events' }));
  await waitFor(() => expect(api.getAlerts).toHaveBeenLastCalledWith(expect.anything(), 'site-a', 1, expect.objectContaining({ cameraId: undefined, zoneId: undefined, search: 'Perimeter' }), expect.anything()));
  await act(async () => { navigation.current!.navigate('AlertsList', { view: 'incidents', entryRevision: 2, siteId: 'site-b', cameraId: 'camera-b', from: 100, to: 200, windowIntent: 'absolute' }); });
  await waitFor(() => expect(api.listIncidents).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ siteId: 'site-b', cameraId: 'camera-b', zoneId: undefined, page: 1 })));
  view.unmount();
});
