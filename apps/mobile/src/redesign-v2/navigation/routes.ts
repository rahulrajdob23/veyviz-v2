// apps/mobile/src/redesign-v2/navigation/routes.ts
import type { NavigatorScreenParams } from '@react-navigation/native';

export type AuthStackParamList = {
  Discovery: undefined;
  Password: { tenantId: string; tenantLabel: string; email: string };
  Enrollment: undefined;
  Unlock: undefined;
};

// The five tabs are fixed by the design and defined once, at
// `docs/design/mobile-v2/Veyviz Mobile v2.dc.html` line 1315:
// home, live, alerts, plates, more. There is no Insights tab anywhere in the
// prototype - Insights is a top-bar button that opens an app-wide overlay
// (insights/InsightsOverlay.tsx). Do not add a sixth tab, and do not swap
// Plates back out: `tabPlates` (line 1410) and `goPlates` (line 1431) are how
// the design reaches vehicle plates.
export type TabParamList = {
  Home: undefined;
  Live: undefined;
  Alerts: undefined;
  Plates: undefined;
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
  'Plates',
  'More',
];

// Placeholders. The design draws every one of these as its own SVG path - the
// plate is a rect with three vertical strokes, More is three filled circles -
// and swapping Material Icons out for those paths is its own task
// (CONFORMANCE-GAPS.md item 5). These names are the closest Material shape in
// the meantime, not a decision.
export const TAB_ICONS: Record<keyof TabParamList, string> = {
  Home: 'home',
  Live: 'videocam',
  Alerts: 'notifications-active',
  Plates: 'directions-car',
  More: 'more-horiz',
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
  Plates: ['PlatesList', 'VehicleVisitDetail'],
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
