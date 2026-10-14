import React, { useState } from 'react';
import { View } from 'react-native';
import { NavigationContainer, type NavigationState, type NavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { AuthNavigator } from '../auth/AuthNavigator';
import { SplashScreen } from '../auth/SplashScreen';
import type { AuthController } from '../auth/useAuthController';
import { AppTabs } from './AppTabs';
import { buildLinkingConfig } from './linking';
import type { RootStackParamList } from './routes';

const RootStack = createNativeStackNavigator<RootStackParamList>();

function TabsContentFrame({ height }: { height: number | undefined }) {
  return (
    <View
      collapsable={false}
      testID={'tabs-content-frame'}
      style={height === undefined ? { flex: 1 } : { height, flexGrow: 0, flexShrink: 0 }}
    >
      <AppTabs />
    </View>
  );
}

// AppTabs used to be rendered here as a bare element, so the bottom-tab
// navigator was the root and had no parent. Every cross-tab action in the app
// is `getParent()?.navigate('Tabs', { screen, params })`; the tab router has no
// route called 'Tabs' and, with no parent to bubble to, React Navigation
// discarded the action (core's useOnAction returns false when `onActionParent`
// is undefined). That silently killed the attention cards, "View all alerts",
// the notification bell, "Open live view", "Related alert" and every
// notification row - and every deep link too, because linking.ts nests all of
// them under a 'Tabs' screen. Mounting AppTabs inside a stack under that exact
// name gives the tabs a parent whose router does recognise 'Tabs', so all of
// them resolve without a single call site changing.
// The key stays on the AuthNavigator element, never on the Stack.Screen around
// it: React Navigation builds its route config from a Screen's props and never
// reads its React key, so moving the key up would silently stop the remount
// that re-picks initialRouteName when the destination flips between Discovery
// and Unlock - which is what makes unlocking cost one fingerprint prompt.
export function RootNavigator({
  controller,
  initialState,
  onStateChange,
  navigationRef,
  onReady,
}: {
  controller: AuthController;
  initialState?: NavigationState;
  onStateChange?: (state: NavigationState | undefined) => void;
  navigationRef?: React.Ref<NavigationContainerRef<RootStackParamList>>;
  onReady?: () => void;
}) {
  const [availableHeight, setAvailableHeight] = useState<number>();
  const destination = controller.destination;
  const authScreen = () => <AuthNavigator controller={controller} key={destination?.route} />;
  const splashScreen = () => <SplashScreen />;
  const tabsScreen = () => <TabsContentFrame height={availableHeight} />;

  return (
    <View
      testID={'navigation-viewport'}
      collapsable={false}
      style={{ flex: 1 }}
      onLayout={({ nativeEvent }) => {
        if (nativeEvent.layout.height > 0) setAvailableHeight(nativeEvent.layout.height);
      }}
    >
      <NavigationContainer<RootStackParamList>
        ref={navigationRef}
        initialState={initialState}
        linking={buildLinkingConfig()}
        onStateChange={onStateChange}
        onReady={onReady}
      >
        {/* headerShown is not polish: native-stack would otherwise draw a title
            bar above the tab bar and above all five tabs, which today render
            with no chrome above them at all. */}
        <RootStack.Navigator screenOptions={{ headerShown: false }}>
          {destination === null ? (
            <RootStack.Screen name={'Splash'}>{splashScreen}</RootStack.Screen>
          ) : destination.route === 'Tabs' ? (
            <RootStack.Screen name={'Tabs'}>{tabsScreen}</RootStack.Screen>
          ) : (
            <RootStack.Screen name={'Auth'}>{authScreen}</RootStack.Screen>
          )}
        </RootStack.Navigator>
      </NavigationContainer>
    </View>
  );
}
