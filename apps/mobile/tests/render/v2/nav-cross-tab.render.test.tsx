// apps/mobile/tests/render/v2/nav-cross-tab.render.test.tsx
//
// Every cross-tab tap in the app goes through one line -
// `getParent()?.navigate('Tabs', { screen, params })` - in five files
// (HomeNavigator, LiveNavigator, AlertDetailScreen, PlatesNavigator,
// NotificationsScreen). Nothing registered a route called 'Tabs', so React
// Navigation dropped all of them and the taps did nothing at all. These tests
// mount the whole app and press the real buttons, so they fail if that route
// ever disappears again - a unit test on any one screen could not, because the
// bug was in how the screens were mounted rather than in any of them.
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

// useConnectivity loads this lazily and there is no native side under jest, so
// it is stubbed to report "online" rather than throwing partway through a fetch.
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  addEventListener: () => () => undefined,
  fetch: () => Promise.resolve({ isConnected: true, isInternetReachable: true }),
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
  cameraId: 'cam-01',
  agentId: 'agent-1',
  name: 'Loading Dock C',
  siteId: 'site-a',
  zoneLabel: 'Loading bay',
  status: 'online',
};

const NOTIFICATION = {
  id: 'notification-1',
  title: 'Someone at the fence',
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

async function launch() {
  const environment = await createEnvironment({ storedSession: true });
  // createApi() only defines what Home needs; the target tabs each fetch their
  // own data, and an undefined port is a TypeError rather than an empty screen.
  const api = environment.api as unknown as Record<string, jest.Mock>;
  api.getAlerts = jest.fn(async () => ok([ALERT]));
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
  api.getAlertDetail = jest.fn(async () =>
    ok({ alert: ALERT, evidence: { previewPath: '', clipPath: '', downloadPath: '' } }),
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
  return view;
}

describe('cross-tab navigation', () => {
  // The grouped incident counts on Home are informational. The Alerts tab is
  // the separate route to the raw alert queue, including its own site scope
  // and filters.
  it('opens the raw Alerts list from Home through the Alerts tab', async () => {
    const view = await launch();

    fireEvent.press(view.getByText('Alerts'));

    expect(await view.findByRole('header', { name: 'Alerts' })).toBeTruthy();
    expect(await view.findByRole('button', { name: /Critical alert\. Perimeter breach/ })).toBeTruthy();
    expect(view.getByLabelText(/^Change scope\. Currently All sites/)).toBeTruthy();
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

  it('opens the alert behind an attention card, and reaches the camera from there', async () => {
    const view = await launch();

    // Two levels of nesting at once: Home -> Alerts tab -> that tab's own
    // AlertDetail screen.
    fireEvent.press(await view.findByRole('button', { name: /Perimeter breach/ }));
    expect(await view.findByRole('header', { name: 'Alert detail' })).toBeTruthy();

    // And back out again to a different tab, which is the second call site.
    fireEvent.press(await view.findByRole('button', { name: 'Open live' }));
    expect(await view.findByRole('button', { name: 'Open live view' })).toBeTruthy();
  });

  it('opens notifications from the bell, and the alert behind a notification', async () => {
    const view = await launch();

    fireEvent.press(await view.findByLabelText(/^Notifications(, new items)?$/));
    expect(await view.findByLabelText('Read all')).toBeTruthy();

    fireEvent.press(await view.findByRole('button', { name: 'Someone at the fence' }));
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
