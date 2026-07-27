// apps/mobile/src/redesign-v2/navigation/routes.ts
import type { NavigatorScreenParams } from '@react-navigation/native';

export type AuthStackParamList = {
  Discovery: undefined;
  Password: { tenantId: string; tenantLabel: string; email: string };
  Enrollment: undefined;
  Unlock: undefined;
};

export type TabParamList = {
  Home: undefined;
  Live: undefined;
  Alerts: undefined;
  Insights: undefined;
  More: undefined;
};

// R7 Step 2: 'Tabs' carries the nested tab/screen a cross-tab action targets,
// so navigation.getParent()?.navigate('Tabs', { screen, params }) type-checks
// without an `as never` cast. Each tab's own pushed screens (AlertDetail,
// CameraDetail, ...) are typed by the feature plan that owns that stack, not
// here - routes.ts stays free of imports into files those plans have not
// built yet.
export type RootStackParamList = {
  Splash: undefined;
  Auth: undefined;
  Tabs: NavigatorScreenParams<TabParamList> | undefined;
};

export const TAB_ORDER: readonly (keyof TabParamList)[] = [
  'Home',
  'Live',
  'Alerts',
  'Insights',
  'More',
];

export const TAB_ICONS: Record<keyof TabParamList, string> = {
  Home: 'home',
  Live: 'videocam',
  Alerts: 'notifications-active',
  Insights: 'insights',
  More: 'menu',
};

// The screens each tab's own stack navigator really registers. A feature plan
// adds its tab's entry here as part of the same task that replaces its
// <Tab>Tab.tsx placeholder - before that, the tab has no pushed screens and
// nothing should claim to route into it. This table is the only thing a
// notification destination is allowed to point at (linking.ts), so a
// destination can never name a screen nothing mounts.
export const REGISTERED_ROUTES = {
  Alerts: ['AlertsList', 'AlertDetail'],
  Live: ['LiveGrid', 'CameraDetail'],
  Insights: ['InsightsHub', 'VehicleActivity', 'VehicleVisitDetail'],
  More: [
    'MoreHub',
    'Recordings',
    'RecordingPlayer',
    'Notifications',
    'Reports',
    'Settings',
    'Help',
  ],
} as const;
