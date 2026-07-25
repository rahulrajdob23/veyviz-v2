import React from 'react';
import { MaterialIcons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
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
  const insets = useSafeAreaInsets();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        // The app draws edge to edge, so every tab screen would otherwise start
        // underneath the status bar and the display cutout. Padding the scene
        // here covers all five tabs at once, so no screen has to remember it.
        sceneStyle: { backgroundColor: colors.surface, paddingTop: insets.top },
        tabBarActiveTintColor: colors.primaryContainer,
        tabBarInactiveTintColor: colors.textSecondary,
        tabBarLabelStyle: { ...typography.label, letterSpacing: 0 },
        tabBarStyle: {
          backgroundColor: colors.surfaceContainerLowest,
          borderTopColor: colors.borderMuted,
          borderTopWidth: 1,
          // React Navigation treats this height as the whole bar and then fills
          // the bottom of it with the system navigation-bar inset. A bare 68
          // therefore left a 14dp strip for icons and labels and pushed the rest
          // of the bar behind the navigation bar, which is what made the tabs
          // untappable on a Galaxy F22. The inset has to be added on top.
          height: dimensions.minimumTouchTarget + 24 + insets.bottom,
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
