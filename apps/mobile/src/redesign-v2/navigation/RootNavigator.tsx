// apps/mobile/src/redesign-v2/navigation/RootNavigator.tsx
import React from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { AppTabs } from './AppTabs';
import { buildLinkingConfig } from './linking';
import type { RootStackParamList } from './routes';

const Stack = createNativeStackNavigator<RootStackParamList>();

// The Auth stack (Tasks 12-16 in the batch-2 plans) is not built yet, so only
// 'Tabs' is registered. Task 8 adds 'Splash' and 'Auth' screens to this same
// Stack.Navigator when that work lands; it does not touch AppTabs.tsx.
export function RootNavigator({
  initialRouteName = 'Tabs',
}: {
  initialRouteName?: keyof RootStackParamList;
}) {
  return (
    <NavigationContainer<RootStackParamList> linking={buildLinkingConfig()}>
      <Stack.Navigator initialRouteName={initialRouteName} screenOptions={{ headerShown: false }}>
        <Stack.Screen name="Tabs" component={AppTabs} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
