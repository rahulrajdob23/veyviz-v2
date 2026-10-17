import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { NavigationContainer, type NavigationState, type NavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { NativeNotificationTapRuntime } from '../../services/mobileNotificationTapRuntime';
import { registerMobileServerSessionClear } from '../../services/mobileServerEndpoints';
import { useOptionalServices } from '../state/ServicesContext';
import { useScope } from '../state/ScopeContext';
import { useAppLanguage } from '../i18n';
import { navigateFromRootToTabScreen } from './crossTabNavigation';
import { navigationActionForTapResult, startNotificationTapListener, type NotificationNavigationAction, type NotificationResponseSource } from './notificationTapListener';

import { AuthNavigator } from '../auth/AuthNavigator';
import { SplashScreen } from '../auth/SplashScreen';
import type { AuthController } from '../auth/useAuthController';
import { AppTabs } from './AppTabs';
import { buildLinkingConfig } from './linking';
import type { RootStackParamList } from './routes';

declare const require: (specifier: string) => unknown;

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
  const { isRTL } = useAppLanguage();
  const destination = controller.destination;
  const containerRef = useRef<NavigationContainerRef<RootStackParamList> | null>(null);
  const pendingNavigation = useRef<{ action: NotificationNavigationAction; authority: object } | null>(null);
  const services = useOptionalServices();
  const { scope, setScope } = useScope();
  const destinationRef = useRef(destination?.route);
  const servicesRef = useRef(services);
  const sessionRef = useRef(controller.session);
  const activeSiteId = useRef<string | undefined>(undefined);
  destinationRef.current = destination?.route;
  servicesRef.current = services;
  sessionRef.current = controller.session;
  activeSiteId.current = scope.kind === 'site' ? scope.siteId : undefined;
  const actorKey = JSON.stringify([destination?.route, controller.session?.tenantId, controller.session?.principalId, controller.session?.sessionId, services?.activeWorkspaceId]);
  const authorityRef = useRef({ actorKey, api: controller.api });
  if (authorityRef.current.actorKey !== actorKey || authorityRef.current.api !== controller.api) {
    authorityRef.current = { actorKey, api: controller.api };
    pendingNavigation.current = null;
  }
  const authority = authorityRef.current;
  const tapRuntime = useMemo(() => new NativeNotificationTapRuntime({
    api: controller.api,
    // A held biometric session must not authorize navigation before unlock.
    sessionRuntime: { loadSession: async () => destinationRef.current === 'Tabs' && (!servicesRef.current?.activeWorkspaceId || servicesRef.current.activeWorkspaceId === sessionRef.current?.tenantId) ? sessionRef.current : null },
    currentSiteId: () => activeSiteId.current,
  }), [controller.api]);
  const setNavigationRef = useCallback((value: NavigationContainerRef<RootStackParamList> | null) => {
    containerRef.current = value;
    if (typeof navigationRef === 'function') navigationRef(value);
    else if (navigationRef) navigationRef.current = value;
  }, [navigationRef]);
  const flushNavigation = useCallback(() => {
    const pending = pendingNavigation.current;
    const navigation = containerRef.current;
    if (!pending || pending.authority !== authorityRef.current) { pendingNavigation.current = null; return; }
    if (destinationRef.current !== 'Tabs' || !sessionRef.current || !navigation?.isReady() || (servicesRef.current?.activeWorkspaceId && servicesRef.current.activeWorkspaceId !== sessionRef.current.tenantId)) return;
    const { screen: tab, params: target } = pending.action.params;
    pendingNavigation.current = null;
    if (!navigateFromRootToTabScreen(navigation, tab, target.screen, target.params) && pending.authority === authorityRef.current) pendingNavigation.current = pending;
  }, []);
  const handleTapResult = useCallback(async (result: Awaited<ReturnType<NativeNotificationTapRuntime['handleWarmTap']>>) => {
    if (authority !== authorityRef.current || destinationRef.current !== 'Tabs' || !sessionRef.current || (servicesRef.current?.activeWorkspaceId && servicesRef.current.activeWorkspaceId !== sessionRef.current.tenantId)) return;
    let current = result;
    if (result.status === 'site-switch-required') {
      const session = sessionRef.current;
      const site = servicesRef.current?.sites.find(candidate => candidate.id === result.target.siteId);
      if (!site || result.target.tenantId !== session.tenantId) return;
      setScope({ kind: 'site', siteId: site.id, siteName: site.name });
      current = await tapRuntime.resumeDeferredTapAfterSiteSwitch(session, site.id);
    }
    if (authority !== authorityRef.current || destinationRef.current !== 'Tabs') return;
    const action = navigationActionForTapResult(current);
    if (!action) return;
    pendingNavigation.current = { action, authority };
    flushNavigation();
  }, [authority, flushNavigation, setScope, tapRuntime]);
  useEffect(() => {
    let notifications: NotificationResponseSource;
    try { notifications = require('expo-notifications') as NotificationResponseSource; } catch { return; }
    return startNotificationTapListener({ notifications, runtime: tapRuntime, onResult: handleTapResult });
  }, [handleTapResult, tapRuntime]);
  useEffect(() => registerMobileServerSessionClear(() => {
    authorityRef.current = { ...authorityRef.current };
    pendingNavigation.current = null;
    return tapRuntime.clearDeferredTap();
  }), [tapRuntime]);
  const previousActor = useRef({ session: controller.session, api: controller.api, route: destination?.route, workspaceId: services?.activeWorkspaceId });
  useEffect(() => {
    const previous = previousActor.current;
    previousActor.current = { session: controller.session, api: controller.api, route: destination?.route, workspaceId: services?.activeWorkspaceId };
    if (previous.session && (previous.session.tenantId !== controller.session?.tenantId || previous.session.principalId !== controller.session?.principalId || previous.session.sessionId !== controller.session?.sessionId || previous.api !== controller.api || previous.workspaceId !== services?.activeWorkspaceId || (previous.route === 'Tabs' && destination?.route !== 'Tabs'))) {
      void tapRuntime.clearDeferredTap();
    }
    if (controller.session && destination?.route === 'Tabs' && (!services?.activeWorkspaceId || services.activeWorkspaceId === controller.session.tenantId)) {
      void tapRuntime.resumeDeferredTapAfterAuthentication(controller.session).then(handleTapResult).catch(() => undefined);
    }
  }, [controller.session, controller.api, destination?.route, services?.activeWorkspaceId, handleTapResult, tapRuntime]);
  useEffect(flushNavigation, [destination?.route, flushNavigation]);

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
        direction={isRTL ? 'rtl' : 'ltr'}
        ref={setNavigationRef}
        initialState={initialState}
        linking={buildLinkingConfig()}
        onStateChange={(state) => { onStateChange?.(state); flushNavigation(); }}
        onReady={() => { onReady?.(); flushNavigation(); }}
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
            <RootStack.Screen name={'Auth'} navigationKey={destination.route}>{authScreen}</RootStack.Screen>
          )}
        </RootStack.Navigator>
      </NavigationContainer>
    </View>
  );
}
