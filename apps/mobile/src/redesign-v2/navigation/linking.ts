// apps/mobile/src/redesign-v2/navigation/linking.ts
import { REGISTERED_ROUTES } from './routes';

export type NotificationDestination = {
  tab: keyof typeof REGISTERED_ROUTES;
  screen: string;
  params: Record<string, string>;
};

// Each entry names the tab that owns the screen, because a notification tap
// almost always crosses tabs: a recording opens in More, a vehicle visit in
// Insights. Recording used to resolve to 'RecordingDetail', a screen nothing
// registers - the registered route is 'RecordingPlayer' (R7 Step 3).
const NOTIFICATION_ROUTES: Record<
  string,
  { tab: keyof typeof REGISTERED_ROUTES; screen: string; paramName: string }
> = {
  alert: { tab: 'Alerts', screen: 'AlertDetail', paramName: 'alertId' },
  recording: { tab: 'More', screen: 'RecordingPlayer', paramName: 'recordingId' },
  camera: { tab: 'Live', screen: 'CameraDetail', paramName: 'cameraId' },
  lnpr: { tab: 'Insights', screen: 'VehicleVisitDetail', paramName: 'visitId' },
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

export function buildLinkingConfig() {
  return {
    prefixes: ['veyviz://', 'https://app.veyviz.com'],
    config: {
      screens: {
        Tabs: {
          screens: {
            Home: 'home',
            Live: 'live',
            Alerts: { screens: { AlertsList: 'alerts', AlertDetail: 'alerts/:alertId' } },
            Insights: 'insights',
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
