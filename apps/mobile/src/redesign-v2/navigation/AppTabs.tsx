// apps/mobile/src/redesign-v2/navigation/AppTabs.tsx
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, useWindowDimensions } from 'react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { CommonActions, getFocusedRouteNameFromRoute, TabActions } from '@react-navigation/native';

import { Icon } from '../design-system/components';
import { useTheme } from '../design-system/theme';
import { useScreenInsets } from '../design-system/safeArea';
import { InsightsOverlayProvider } from '../insights/InsightsOverlay';
import { TAB_ORDER, type TabParamList } from './routes';
import AlertsTab from './tabs/AlertsTab';
import HomeTab from './tabs/HomeTab';
import LiveTab from './tabs/LiveTab';
import MoreTab from './tabs/MoreTab';
import PlatesTab from './tabs/PlatesTab';

const Tab = createBottomTabNavigator<TabParamList>();
const TAB_LANDINGS = { Home: 'PortfolioHome', Live: 'LiveGrid', Alerts: 'AlertsList', Plates: 'PlatesList', More: 'MoreHub' } as const;

// This is the tab registry (R6). Each entry is a file its own feature plan
// alone writes - see navigation/tabs/*.tsx. AppTabs.tsx is written once, here,
// and must never be edited again by a feature plan: that is what makes the
// five feature plans safe to build in parallel instead of all five converging
// on this one file.
const TAB_SCREENS: Record<keyof TabParamList, React.ComponentType> = {
  Home: HomeTab,
  Live: LiveTab,
  Alerts: AlertsTab,
  Plates: PlatesTab,
  More: MoreTab,
};

export function AppTabs() {
  const { t } = useTranslation('shell');
  const theme = useTheme();
  // An owner who turned their phone's text size up did it because they cannot
  // read the small one. The bar has to grow with that text or the five labels
  // they navigate by are clipped on every screen. Capped at double so a very
  // large setting cannot leave the bar eating half the phone. Past that cap the
  // bar stops growing while the label carries on scaling, so the two or three
  // largest settings on Android can still crop a word - the icon and the full
  // tap target stay, which is what the owner navigates by.
  const { fontScale, width, height } = useWindowDimensions();
  const { bottom } = useScreenInsets();
  const tabBarHeight =
    (theme.touch.minimum + theme.spacing.md) * Math.min(Math.max(fontScale, 1), 2) + bottom;
  return (
    // One Insights overlay for the whole app, mounted above the tabs. Home,
    // Live, Alerts and Plates each show the button; all four open this.
    <InsightsOverlayProvider>
      <Tab.Navigator
        backBehavior="firstRoute"
        detachInactiveScreens={Platform.OS !== 'android'}
        screenOptions={({ route }: { route: { name: keyof TabParamList } }) => {
          const child = getFocusedRouteNameFromRoute(route);
          // The landscape recording uses the existing screen as its player
          // window. Its Close action provides an exit while the tabs return
          // when the phone is upright or another screen is selected.
          const landscapeRecording = width > height && route.name === 'More' &&
            child === 'RecordingPlayer';
          return ({
          headerShown: false,
          freezeOnBlur: (route.name === 'Home' || route.name === 'More') && (!child || child === TAB_LANDINGS[route.name]),
          tabBarLabel: t(`tabs.${route.name}`),
          tabBarAccessibilityLabel: t(`tabs.${route.name}`),
          tabBarActiveTintColor: theme.color.primary,
          tabBarInactiveTintColor: theme.color.text3,
          tabBarStyle: {
            backgroundColor: theme.color.surface,
            borderTopColor: theme.color.border,
            // Navigation reserves space from height; minHeight alone is ignored.
            // Its own bottom padding consumes the inset, leaving the content above it.
            height: landscapeRecording ? 0 : tabBarHeight,
            minHeight: landscapeRecording ? 0 : tabBarHeight,
            display: landscapeRecording ? 'none' : 'flex',
          },
          // The tab labels were the one strip of text on every screen still
          // set in the phone's system font at a size the type scale doesn't
          // define (Roboto 10px) - this is what makes them Inter, at the
          // design's caption size, like everything else the owner reads.
          //
          // No lineHeight here on purpose. A fixed 16dp line box does not grow
          // with the phone's text setting, so at a larger size the label was
          // drawn taller than the box holding it and came out clipped or
          // sitting on top of its own icon. Left off, the platform lays the
          // scaled text out itself and it stays whole.
          tabBarLabelStyle: {
            fontFamily: theme.fontFamily.semibold,
            fontSize: theme.fontSize.caption,
          },
          // Route names double as icon names one-for-one (Home -> 'home',
          // Live -> 'live', ...) so the bottom bar draws the design's own
          // shapes instead of Material's - see design-system/icons.ts.
          tabBarIcon: ({ color, size }: { color: string; size: number }) => (
            <Icon color={color} name={route.name.toLowerCase()} size={size} />
          ),
          });
        }}
      >
        {TAB_ORDER.map((name) => (
          <Tab.Screen component={TAB_SCREENS[name]} key={name} name={name}
            listeners={({ navigation, route }) => ({
              tabPress: (event) => {
                const landing = TAB_LANDINGS[name];
                const state = navigation.getState();
                const index = state.routes.findIndex((tab) => tab.key === route.key);
                const selectedTab = state.routes[index];
                const child = selectedTab.state;
                // Let the tab router mount a clean first visit in one navigation action.
                if (!child && !Object.keys(selectedTab.params ?? {}).length) return;
                event.preventDefault();
                const landingRoute = child?.routes.find((screen) => screen.name === landing);
                const heldParams = landingRoute?.params;
                const params = name === 'Alerts'
                  ? { view: 'incidents', siteId: undefined, cameraId: undefined, from: undefined, to: undefined, timeBasis: undefined, status: undefined, returnTab: undefined }
                  : heldParams;
                const tabParams: Record<string, unknown> = { ...(selectedTab.params as Record<string, unknown> | undefined) };
                const routeCommandKeys = ['state', 'screen', 'params', 'initial', 'pop', 'merge', 'path'];
                if (child?.index === 0 && child.routes[0]?.name === landing &&
                    !routeCommandKeys.some((key) => key in tabParams)) {
                  const alertParams = heldParams as Record<string, unknown> | undefined;
                  const defaultAlerts = Object.entries(alertParams ?? {}).every(([key, value]) =>
                    value === undefined || (key === 'view' && value === 'incidents'));
                  if (name !== 'Alerts' || defaultAlerts) {
                    if (state.index !== index) navigation.dispatch({ ...TabActions.jumpTo(name), target: state.key });
                    return;
                  }
                }
                for (const key of routeCommandKeys) delete tabParams[key];
                // Reset actual state; a command stored in params would replay after session restoration.
                navigation.dispatch({
                  ...CommonActions.reset({
                    ...state,
                    index,
                    history: index === 0
                      ? [{ type: 'route', key: selectedTab.key }]
                      : [{ type: 'route', key: state.routes[0].key }, { type: 'route', key: selectedTab.key }],
                    routes: state.routes.map((tab) => tab.key === selectedTab.key ? {
                      ...tab,
                      params: tabParams,
                      state: landingRoute
                        ? { ...child, index: 0, routes: [{ ...landingRoute, name: landing, params }] }
                        : { index: 0, routes: [{ name: landing, params }] },
                    } : tab),
                  }),
                  target: state.key,
                });
              },
            })}
          />
        ))}
      </Tab.Navigator>
    </InsightsOverlayProvider>
  );
}

export default AppTabs;
