// apps/mobile/src/redesign-v2/navigation/AppTabs.tsx
import React from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import { useTheme } from '../design-system/theme';
import { TAB_ICONS, TAB_ORDER, type TabParamList } from './routes';
import AlertsTab from './tabs/AlertsTab';
import HomeTab from './tabs/HomeTab';
import InsightsTab from './tabs/InsightsTab';
import LiveTab from './tabs/LiveTab';
import MoreTab from './tabs/MoreTab';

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
  Insights: InsightsTab,
  More: MoreTab,
};

export function AppTabs() {
  const theme = useTheme();
  return (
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
        tabBarIcon: ({ color, size }: { color: string; size: number }) => (
          <MaterialIcons color={color} name={TAB_ICONS[route.name] as never} size={size} />
        ),
      })}
    >
      {TAB_ORDER.map((name) => (
        <Tab.Screen component={TAB_SCREENS[name]} key={name} name={name} />
      ))}
    </Tab.Navigator>
  );
}

export default AppTabs;
