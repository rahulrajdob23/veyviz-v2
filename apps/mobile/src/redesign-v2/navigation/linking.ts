// apps/mobile/src/redesign-v2/navigation/linking.ts
import { REGISTERED_ROUTES } from './routes';

export type NotificationDestination = {
  tab: keyof typeof REGISTERED_ROUTES;
  screen: string;
  params: Record<string, string>;
};

// Each entry names the tab that owns the screen, because a notification tap
// almost always crosses tabs: a recording opens in More, a vehicle visit in
// Plates. Recording used to resolve to 'RecordingDetail', a screen nothing
// registers - the registered route is 'RecordingPlayer' (R7 Step 3). The
// vehicle visit used to resolve to an 'Insights' tab the design never had.
const NOTIFICATION_ROUTES: Record<
  string,
  { tab: keyof typeof REGISTERED_ROUTES; screen: string; paramName: string }
> = {
  alert: { tab: 'Alerts', screen: 'AlertDetail', paramName: 'alertId' },
  recording: { tab: 'More', screen: 'RecordingPlayer', paramName: 'recordingId' },
  camera: { tab: 'Live', screen: 'CameraDetail', paramName: 'cameraId' },
  lnpr: { tab: 'Plates', screen: 'VehicleVisitDetail', paramName: 'visitId' },
};

export function resolveNotificationRoute(target: {
  type: string;
  id?: string;
}): NotificationDestination | null {
  const route = NOTIFICATION_ROUTES[target.type];
  // Without a target identifier there is no honest destination, so route nowhere.
  if (!route || !target.id) return null;
  return { tab: route.tab, screen: route.screen, params: { [route.paramName]: target.id } };
}

// Every https host the binary claims natively has to be repeated here, or the
// tap is accepted by the OS and then lands nowhere: Android/iOS open the app on
// a link whose host is in app.json, and React Navigation only routes it if the
// same host is in this list. They are two separate registrations of the same
// fact, which is why linking.contract.test.mjs asserts the two lists match
// rather than trusting anyone to remember. Both environments are claimed by one
// binary on purpose - the API address is chosen by EXPO_PUBLIC_API_BASE_URL at
// build time, and a build that could not open its own environment's links would
// be a second place to get that choice wrong.
export const DEEP_LINK_HOSTS = ['staging.veyviz.com', 'hub.veyviz.com'];

export function buildLinkingConfig() {
  return {
    prefixes: ['veyviz://', ...DEEP_LINK_HOSTS.map((host) => `https://${host}`)],
    config: {
      screens: {
        Tabs: {
          screens: {
            Home: 'home',
            Live: 'live',
            Alerts: { screens: { AlertsList: 'alerts', AlertDetail: 'alerts/:alertId' } },
            Plates: {
              screens: { PlatesList: 'plates', VehicleVisitDetail: 'plates/:visitId' },
            },
            More: {
              screens: {
                MoreHub: 'more',
                RecordingPlayer: 'recordings/:recordingId',
              },
            },
          },
        },
      },
    },
  };
}
