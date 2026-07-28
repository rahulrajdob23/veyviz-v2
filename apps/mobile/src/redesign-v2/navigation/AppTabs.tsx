// apps/mobile/src/redesign-v2/navigation/AppTabs.tsx
import React from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';

import { Icon } from '../design-system/components';
import { useTheme } from '../design-system/theme';
import { InsightsOverlayProvider } from '../insights/InsightsOverlay';
import { TAB_ORDER, type TabParamList } from './routes';
import AlertsTab from './tabs/AlertsTab';
import HomeTab from './tabs/HomeTab';
import LiveTab from './tabs/LiveTab';
import MoreTab from './tabs/MoreTab';
import PlatesTab from './tabs/PlatesTab';

const Tab = createBottomTabNavigator<TabParamList>();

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
  const theme = useTheme();
  return (
    // One Insights overlay for the whole app, mounted above the tabs. Home,
    // Live, Alerts and Plates each show the button; all four open this.
    <InsightsOverlayProvider>
      <Tab.Navigator
        screenOptions={({ route }: { route: { name: keyof TabParamList } }) => ({
          headerShown: false,
          tabBarActiveTintColor: theme.color.primary,
          tabBarInactiveTintColor: theme.color.text3,
          tabBarStyle: {
            backgroundColor: theme.color.surface,
            borderTopColor: theme.color.border,
            minHeight: theme.touch.minimum + theme.spacing.md,
          },
          // The tab labels were the one strip of text on every screen still
          // set in the phone's system font at a size the type scale doesn't
          // define (Roboto 10px) - this is what makes them Inter, at the
          // design's caption size, like everything else the owner reads.
          tabBarLabelStyle: {
            fontFamily: theme.fontFamily.semibold,
            fontSize: theme.fontSize.caption,
            lineHeight: theme.lineHeight.caption,
          },
          // Route names double as icon names one-for-one (Home -> 'home',
          // Live -> 'live', ...) so the bottom bar draws the design's own
          // shapes instead of Material's - see design-system/icons.ts.
          tabBarIcon: ({ color, size }: { color: string; size: number }) => (
            <Icon color={color} name={route.name.toLowerCase()} size={size} />
          ),
        })}
      >
        {TAB_ORDER.map((name) => (
          <Tab.Screen component={TAB_SCREENS[name]} key={name} name={name} />
        ))}
      </Tab.Navigator>
    </InsightsOverlayProvider>
  );
}

export default AppTabs;
