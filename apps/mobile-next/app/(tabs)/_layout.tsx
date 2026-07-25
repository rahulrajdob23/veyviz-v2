import React from 'react';
import { MaterialIcons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { colors, dimensions, typography } from '../../src/ui/theme';

/**
 * Tab order follows the operator design: the surfaces used during live triage
 * sit left of centre with Dashboard as the anchor. Dashboard stays the landing
 * route regardless of where it sits in the bar.
 */
export const unstable_settings = { initialRouteName: 'dashboard' };

type IconName = React.ComponentProps<typeof MaterialIcons>['name'];

function tabIcon(name: IconName) {
  return function TabBarIcon({ color, size }: { readonly color: string; readonly size: number }) {
    return <MaterialIcons color={color} name={name} size={size} />;
  };
}

export default function TabLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: colors.surface },
        tabBarActiveTintColor: colors.primaryContainer,
        tabBarInactiveTintColor: colors.textSecondary,
        tabBarLabelStyle: { ...typography.label, letterSpacing: 0 },
        tabBarStyle: {
          backgroundColor: colors.surfaceContainerLowest,
          borderTopColor: colors.borderMuted,
          borderTopWidth: 1,
          height: dimensions.minimumTouchTarget + 24,
          paddingTop: 6,
        },
      }}
    >
      <Tabs.Screen name="live" options={{ tabBarIcon: tabIcon('videocam'), title: 'Live' }} />
      <Tabs.Screen name="alerts" options={{ tabBarIcon: tabIcon('warning'), title: 'Alerts' }} />
      <Tabs.Screen
        name="dashboard"
        options={{ tabBarIcon: tabIcon('dashboard'), title: 'Dashboard' }}
      />
      <Tabs.Screen
        name="lnpr"
        options={{ tabBarIcon: tabIcon('directions-car'), title: 'Plates' }}
      />
      <Tabs.Screen
        name="recordings"
        options={{ tabBarIcon: tabIcon('history'), title: 'Recordings' }}
      />
    </Tabs>
  );
}
