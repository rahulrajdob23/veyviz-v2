import React, { useRef, useState } from 'react';
import { View } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { AuthNavigator } from '../auth/AuthNavigator';
import { SplashScreen } from '../auth/SplashScreen';
import type { AuthController } from '../auth/useAuthController';
import { AppTabs } from './AppTabs';
import { buildLinkingConfig } from './linking';
import type { RootStackParamList } from './routes';

const RootStack = createNativeStackNavigator<RootStackParamList>();

function observeFrame(kind: string, frame: View | null, layoutHeight: number) {
  frame?.measureInWindow?.((_x, y, _width, height) => {
    console.info('Veyviz navigation frame', { kind, layoutHeight, y, height, bottom: y + height });
  });
}

function TabsContentFrame({ height }: { height: number | undefined }) {
  const frame = useRef<View>(null);
  return (
    <View
      collapsable={false}
      ref={frame}
      testID={'tabs-content-frame'}
      style={height === undefined ? { flex: 1 } : { height, flexGrow: 0, flexShrink: 0 }}
      onLayout={({ nativeEvent }) => observeFrame('tabs', frame.current, nativeEvent.layout.height)}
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
export function RootNavigator({ controller }: { controller: AuthController }) {
  const [availableHeight, setAvailableHeight] = useState<number>();
  const viewport = useRef<View>(null);
  const destination = controller.destination;
  const authScreen = () => <AuthNavigator controller={controller} key={destination?.route} />;
  const splashScreen = () => <SplashScreen />;
  const tabsScreen = () => <TabsContentFrame height={availableHeight} />;

  return (
    <View
      testID={'navigation-viewport'}
      collapsable={false}
      ref={viewport}
      style={{ flex: 1 }}
      onLayout={({ nativeEvent }) => {
        if (nativeEvent.layout.height > 0) setAvailableHeight(nativeEvent.layout.height);
        observeFrame('viewport', viewport.current, nativeEvent.layout.height);
      }}
    >
      <NavigationContainer<RootStackParamList> linking={buildLinkingConfig()}>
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
