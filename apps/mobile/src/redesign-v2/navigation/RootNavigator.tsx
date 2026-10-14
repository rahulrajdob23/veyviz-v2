import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { NavigationContainer, useNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { NativeNotificationTapRuntime } from '../../services/mobileNotificationTapRuntime';
import { registerMobileServerSessionClear } from '../../services/mobileServerEndpoints';
import { AuthNavigator } from '../auth/AuthNavigator';
import { SplashScreen } from '../auth/SplashScreen';
import type { AuthController } from '../auth/useAuthController';
import { useOptionalServices } from '../state/ServicesContext';
import { useScope } from '../state/ScopeContext';
import { AppTabs } from './AppTabs';
import { buildLinkingConfig } from './linking';
import {
  navigationActionForTapResult,
  startNotificationTapListener,
  type NotificationNavigationAction,
  type NotificationResponseSource,
} from './notificationTapListener';
import type { RootStackParamList } from './routes';

declare const require: (specifier: string) => unknown;

const RootStack = createNativeStackNavigator<RootStackParamList>();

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
  const destination = controller.destination;
  const navigationRef = useNavigationContainerRef<RootStackParamList>();
  const pendingNavigation = useRef<NotificationNavigationAction | null>(null);
  const services = useOptionalServices();
  const { scope, setScope } = useScope();
  const destinationRef = useRef(destination?.route);
  const servicesRef = useRef(services);
  const sessionRef = useRef(controller.session);
  const activeSiteId = useRef<string | undefined>();
  destinationRef.current = destination?.route;
  servicesRef.current = services;
  sessionRef.current = controller.session;
  activeSiteId.current = scope.kind === 'site' ? scope.siteId : undefined;
  const tapRuntime = useMemo(
    () =>
      new NativeNotificationTapRuntime({
        api: controller.api,
        // The controller is the launch authority. Reading SecureStore independently here can
        // resolve and clear a cold tap while the splash navigator is still mounted, then lose
        // the queued navigation when the authenticated navigator replaces it.
        sessionRuntime: { loadSession: async () => sessionRef.current },
        currentSiteId: () => activeSiteId.current,
      }),
    [controller.api],
  );

  const flushNavigation = useCallback(() => {
    const action = pendingNavigation.current;
    if (destinationRef.current !== 'Tabs' || !navigationRef.isReady() || !action) return;
    pendingNavigation.current = null;
    navigationRef.navigate(action.name, action.params);
  }, [navigationRef]);

  const handleTapResult = useCallback(
    async (result: Awaited<ReturnType<NativeNotificationTapRuntime['handleWarmTap']>>) => {
      let current = result;
      if (result.status === 'site-switch-required') {
        const session = sessionRef.current;
        const site = servicesRef.current?.sites.find(
          (candidate) => candidate.id === result.target.siteId,
        );
        if (!session || !site) return;
        setScope({ kind: 'site', siteId: site.id, siteName: site.name });
        current = await tapRuntime.resumeDeferredTapAfterSiteSwitch(session, site.id);
      }
      const action = navigationActionForTapResult(current);
      if (!action) return;
      pendingNavigation.current = action;
      flushNavigation();
    },
    [flushNavigation, setScope, tapRuntime],
  );

  useEffect(() => {
    let notifications: NotificationResponseSource;
    try {
      notifications = require('expo-notifications') as NotificationResponseSource;
    } catch {
      return undefined;
    }
    return startNotificationTapListener({
      notifications,
      runtime: tapRuntime,
      onResult: handleTapResult,
    });
  }, [handleTapResult, tapRuntime]);

  useEffect(
    () => registerMobileServerSessionClear(() => tapRuntime.clearDeferredTap()),
    [tapRuntime],
  );

  useEffect(() => {
    if (controller.session) {
      void tapRuntime
        .resumeDeferredTapAfterAuthentication(controller.session)
        .then(handleTapResult)
        .catch(() => undefined);
    }
  }, [controller.session, handleTapResult, tapRuntime]);

  useEffect(flushNavigation, [destination?.route, flushNavigation]);
  const authScreen = () => <AuthNavigator controller={controller} key={destination?.route} />;
  const splashScreen = () => <SplashScreen />;

  return (
    <NavigationContainer<RootStackParamList>
      linking={buildLinkingConfig()}
      onReady={flushNavigation}
      ref={navigationRef}
    >
      {/* headerShown is not polish: native-stack would otherwise draw a title
          bar above the tab bar and above all five tabs, which today render
          with no chrome above them at all. */}
      <RootStack.Navigator screenOptions={{ headerShown: false }}>
        {destination === null ? (
          <RootStack.Screen name={'Splash'}>{splashScreen}</RootStack.Screen>
        ) : destination.route === 'Tabs' ? (
          <RootStack.Screen component={AppTabs} name={'Tabs'} />
        ) : (
          <RootStack.Screen name={'Auth'}>{authScreen}</RootStack.Screen>
        )}
      </RootStack.Navigator>
    </NavigationContainer>
  );
}
