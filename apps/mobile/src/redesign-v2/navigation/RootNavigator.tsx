import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
import type { AuthSession } from '../../services/veyvizPorts';
import { AppTabs } from './AppTabs';
import { buildLinkingConfig, resolveNotificationRoute } from './linking';
import type { RootStackParamList } from './routes';

declare const require: (specifier: string) => unknown;

const RootStack = createNativeStackNavigator<RootStackParamList>();

type TapSink = {
  authority: () => object;
  invalidate: () => void;
  loadSession: () => Promise<AuthSession | null>;
  currentSiteId: () => string | undefined;
  onResult: Parameters<typeof startNotificationTapListener>[0]['onResult'];
};

export function useRootNotificationIntake(api: AuthController['api'], enabled = true) {
  const sink = useRef<TapSink | null>(null);
  const listenerRef = useRef<ReturnType<typeof startNotificationTapListener> | null>(null);
  const runtime = useMemo(() => new NativeNotificationTapRuntime({
    api,
    sessionRuntime: { loadSession: () => sink.current?.loadSession() ?? Promise.resolve(null) },
    currentSiteId: () => sink.current?.currentSiteId(),
  }), [api]);

  useEffect(() => {
    if (!enabled) return;
    let notifications: NotificationResponseSource;
    try { notifications = require('expo-notifications') as NotificationResponseSource; } catch { return; }
    const listener = startNotificationTapListener({
      notifications,
      runtime,
      authority: () => sink.current?.authority() ?? runtime,
      onResult: (result) => sink.current?.onResult(result),
    });
    listenerRef.current = listener;
    return () => {
      if (listenerRef.current === listener) listenerRef.current = null;
      listener();
    };
  }, [enabled, runtime]);

  useEffect(() => {
    if (!enabled) return;
    return registerMobileServerSessionClear(() => {
      sink.current?.invalidate();
      return runtime.clearDeferredTap(true);
    });
  }, [enabled, runtime]);
  return useMemo(() => ({ sink, listenerRef, runtime }), [runtime]);
}

export type RootNotificationIntake = ReturnType<typeof useRootNotificationIntake>;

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
  canOpenNotification,
  notificationAccessRevision,
  confirmNotificationSite,
  notificationIntake,
}: {
  controller: AuthController;
  initialState?: NavigationState;
  onStateChange?: (state: NavigationState | undefined) => void;
  navigationRef?: React.Ref<NavigationContainerRef<RootStackParamList>>;
  onReady?: () => void;
  canOpenNotification?: (screen: string) => boolean;
  notificationAccessRevision?: string;
  confirmNotificationSite?: (name: string) => Promise<boolean>;
  notificationIntake?: RootNotificationIntake;
}) {
  const [availableHeight, setAvailableHeight] = useState<number>();
  const { isRTL } = useAppLanguage();
  const destination = controller.destination;
  const containerRef = useRef<NavigationContainerRef<RootStackParamList> | null>(null);
  const pendingNavigation = useRef<{ action: NotificationNavigationAction; authority: object; notificationId: string; completionGeneration: number; expiresAt?: string; siteId?: string; scopeGeneration?: number } | null>(null);
  const localIntake = useRootNotificationIntake(controller.api, !notificationIntake);
  const { runtime: tapRuntime, listenerRef: tapListener, sink: tapSink } = notificationIntake ?? localIntake;
  const services = useOptionalServices();
  const { scope, scopeReady, scopeGeneration: ownerScopeGeneration, setScope } = useScope();
  const destinationRef = useRef(destination?.route);
  const servicesRef = useRef(services);
  const sessionRef = useRef(controller.session);
  const activeSiteId = useRef<string | undefined>(undefined);
  const scopeIdentity = JSON.stringify([scope.kind, scope.kind === 'site' ? scope.siteId : null, ownerScopeGeneration]);
  const scopeGeneration = useRef(ownerScopeGeneration); scopeGeneration.current = ownerScopeGeneration;
  const scopeReadyRef = useRef(scopeReady); scopeReadyRef.current = scopeReady;
  const canOpenRef = useRef(canOpenNotification); canOpenRef.current = canOpenNotification;
  const accessRevisionRef = useRef(notificationAccessRevision); accessRevisionRef.current = notificationAccessRevision;
  const hasCurrentAccess = useCallback((screen: string) => Boolean(accessRevisionRef.current && /^[a-f0-9]{64}$/.test(accessRevisionRef.current) && canOpenRef.current?.(screen)), []);
  const confirmSiteRef = useRef(confirmNotificationSite); confirmSiteRef.current = confirmNotificationSite;
  destinationRef.current = destination?.route;
  servicesRef.current = services;
  sessionRef.current = controller.session;
  activeSiteId.current = scope.kind === 'site' ? scope.siteId : undefined;
  const actorKey = JSON.stringify([destination?.route, controller.session?.tenantId, controller.session?.principalId, controller.session?.sessionId, services?.activeWorkspaceId, notificationAccessRevision]);
  const authorityRef = useRef({ actorKey, api: controller.api });
  if (authorityRef.current.actorKey !== actorKey || authorityRef.current.api !== controller.api) {
    authorityRef.current = { actorKey, api: controller.api };
    pendingNavigation.current = null;
  }
  const authority = authorityRef.current;
  const setNavigationRef = useCallback((value: NavigationContainerRef<RootStackParamList> | null) => {
    containerRef.current = value;
    if (typeof navigationRef === 'function') navigationRef(value);
    else if (navigationRef) navigationRef.current = value;
  }, [navigationRef]);
  const flushNavigation = useCallback(() => {
    const pending = pendingNavigation.current;
    const navigation = containerRef.current;
    const discard = () => { if (pending) tapListener.current?.release(pending.notificationId); pendingNavigation.current = null; };
    if (!pending || pending.authority !== authorityRef.current || !tapRuntime.isResolvedIntentCurrent(pending.notificationId, pending.completionGeneration)) { discard(); return; }
    if (pending.expiresAt !== undefined && (!Number.isFinite(Date.parse(pending.expiresAt)) || Date.parse(pending.expiresAt) <= Date.now())) { discard(); return; }
    if (pending.siteId && pending.scopeGeneration !== undefined) {
      if (scopeGeneration.current > pending.scopeGeneration + 1 || (scopeGeneration.current > pending.scopeGeneration && activeSiteId.current !== pending.siteId)) { discard(); return; }
      if (activeSiteId.current !== pending.siteId) return;
    } else if (pending.scopeGeneration !== undefined && scopeGeneration.current !== pending.scopeGeneration) { discard(); return; }
    if (destinationRef.current !== 'Tabs' || !scopeReadyRef.current || !sessionRef.current || !navigation?.isReady() || (servicesRef.current?.activeWorkspaceId && servicesRef.current.activeWorkspaceId !== sessionRef.current.tenantId)) return;
    const { screen: tab, params: target } = pending.action.params;
    if (!hasCurrentAccess(target.screen)) { discard(); return; }
    pendingNavigation.current = null;
    if (navigateFromRootToTabScreen(navigation, tab, target.screen, target.params)) {
      tapListener.current?.markConsumed(pending.notificationId);
      void tapRuntime.acknowledgeNavigation(pending.notificationId, pending.completionGeneration);
    }
    else if (pending.authority === authorityRef.current) pendingNavigation.current = pending;
  }, [hasCurrentAccess, tapRuntime]);
  const handleTapResult = useCallback(async (result: Awaited<ReturnType<NativeNotificationTapRuntime['handleWarmTap']>>) => {
    if (authority !== authorityRef.current || destinationRef.current !== 'Tabs' || !scopeReadyRef.current || !sessionRef.current || (servicesRef.current?.activeWorkspaceId && servicesRef.current.activeWorkspaceId !== sessionRef.current.tenantId)) return;
    if (result.status === 'resolved' || result.status === 'site-switch-required') {
      if (result.target.tenantId !== sessionRef.current.tenantId) return;
      const destination = resolveNotificationRoute({ type: result.target.resourceType, id: result.target.resourceId });
      if (!destination || !hasCurrentAccess(destination.screen) || (result.target.expiresAt !== undefined && (!Number.isFinite(Date.parse(result.target.expiresAt)) || Date.parse(result.target.expiresAt) <= Date.now()))) {
        if (result.status === 'site-switch-required') await tapRuntime.discardDeferredTap(sessionRef.current!, { notificationId: result.notificationId, generation: result.intentGeneration });
        return;
      }
      if (result.status === 'resolved' && result.target.siteId && activeSiteId.current !== result.target.siteId) return;
    }
    let current = result; let confirmedSiteId: string | undefined; let confirmedScopeGeneration: number | undefined;
    if (result.status === 'site-switch-required') {
      const session = sessionRef.current;
      const siteBeforeConfirmation = activeSiteId.current;
      const generationBeforeConfirmation = scopeGeneration.current;
      const site = servicesRef.current?.sites.find(candidate => candidate.id === result.target.siteId);
      const intent = { notificationId: result.notificationId, generation: result.intentGeneration };
      if (!site || result.target.tenantId !== session.tenantId) { await tapRuntime.discardDeferredTap(session, intent); return; }
      if (!await confirmSiteRef.current?.(site.name)) { await tapRuntime.discardDeferredTap(session, intent); return; }
      const destination = resolveNotificationRoute({ type: result.target.resourceType, id: result.target.resourceId });
      if (authority !== authorityRef.current || sessionRef.current !== session || destinationRef.current !== 'Tabs' || !scopeReadyRef.current || activeSiteId.current !== siteBeforeConfirmation || scopeGeneration.current !== generationBeforeConfirmation || !destination || !hasCurrentAccess(destination.screen) || !servicesRef.current?.sites.some(candidate => candidate.id === site.id) || !tapRuntime.isPendingIntentCurrent(session, intent)) { await tapRuntime.discardDeferredTap(session, intent); return; }
      if (result.target.expiresAt !== undefined && (!Number.isFinite(Date.parse(result.target.expiresAt)) || Date.parse(result.target.expiresAt) <= Date.now())) { await tapRuntime.discardDeferredTap(session, intent); return; }
      current = await tapRuntime.resumeDeferredTapAfterSiteSwitch(session, site.id, intent);
      if (authority !== authorityRef.current || sessionRef.current !== session || destinationRef.current !== 'Tabs' || !scopeReadyRef.current || activeSiteId.current !== siteBeforeConfirmation || scopeGeneration.current !== generationBeforeConfirmation || !hasCurrentAccess(destination.screen) || !servicesRef.current?.sites.some(candidate => candidate.id === site.id)) { await tapRuntime.discardDeferredTap(session, intent); return; }
      if (current.status !== 'resolved' || !tapRuntime.isResolvedIntentCurrent(current.notificationId, current.completionGeneration) || current.notificationId !== result.notificationId || current.target.tenantId !== session.tenantId || current.target.siteId !== site.id || current.target.resourceType !== result.target.resourceType || current.target.resourceId !== result.target.resourceId) return;
      if (current.target.expiresAt !== undefined && (!Number.isFinite(Date.parse(current.target.expiresAt)) || Date.parse(current.target.expiresAt) <= Date.now())) return;
      confirmedScopeGeneration = scopeGeneration.current;
      setScope({ kind: 'site', siteId: site.id, siteName: site.name });
      confirmedSiteId = site.id;
    }
    if (authority !== authorityRef.current || destinationRef.current !== 'Tabs' || !scopeReadyRef.current || (confirmedSiteId && confirmedScopeGeneration !== undefined && (scopeGeneration.current > confirmedScopeGeneration + 1 || (scopeGeneration.current > confirmedScopeGeneration && activeSiteId.current !== confirmedSiteId)))) return;
    const action = navigationActionForTapResult(current);
    if (!action || !hasCurrentAccess(action.params.params.screen)) return;
    if (current.status !== 'resolved' || !tapRuntime.isResolvedIntentCurrent(current.notificationId, current.completionGeneration)) return;
    if (pendingNavigation.current && pendingNavigation.current.notificationId !== current.notificationId) tapListener.current?.release(pendingNavigation.current.notificationId);
    pendingNavigation.current = { action, authority, notificationId: current.notificationId, completionGeneration: current.completionGeneration, expiresAt: current.target.expiresAt, scopeGeneration: confirmedScopeGeneration ?? scopeGeneration.current, ...(confirmedSiteId ? { siteId: confirmedSiteId } : {}) };
    flushNavigation();
    if (pendingNavigation.current?.notificationId === current.notificationId) return 'pending-navigation' as const;
  }, [authority, flushNavigation, hasCurrentAccess, setScope, tapRuntime]);
  useLayoutEffect(() => {
    const owner: TapSink = {
      authority: () => authorityRef.current,
      invalidate: () => {
        authorityRef.current = { ...authorityRef.current };
        pendingNavigation.current = null;
      },
      loadSession: async () =>
        destinationRef.current === 'Tabs' &&
        scopeReadyRef.current &&
        /^[a-f0-9]{64}$/.test(accessRevisionRef.current ?? '') &&
        (!servicesRef.current?.activeWorkspaceId || servicesRef.current.activeWorkspaceId === sessionRef.current?.tenantId)
          ? sessionRef.current
          : null,
      currentSiteId: () => activeSiteId.current,
      onResult: handleTapResult,
    };
    tapSink.current = owner;
    return () => {
      if (tapSink.current === owner) tapSink.current = null;
    };
  }, [handleTapResult, tapSink]);
  const previousActor = useRef({
    tenantId: controller.account?.tenantId,
    workspaceId: services?.activeWorkspaceId,
    session: controller.session,
    api: controller.api,
    accessRevision: notificationAccessRevision,
  });
  useEffect(() => {
    const previous = previousActor.current;
    const session = controller.session;
    const tenantId = controller.account?.tenantId;
    const workspaceId = services?.activeWorkspaceId;
    const accountChanged = Boolean(previous.tenantId && previous.tenantId !== tenantId);
    const workspaceChanged = Boolean(previous.workspaceId && workspaceId && previous.workspaceId !== workspaceId);
    const sessionChanged = Boolean(previous.session && session && (
      previous.session.tenantId !== session.tenantId ||
      previous.session.principalId !== session.principalId ||
      previous.session.sessionId !== session.sessionId
    ));
    const accessChanged = Boolean(previous.accessRevision && notificationAccessRevision &&
      previous.accessRevision !== notificationAccessRevision);
    previousActor.current = { tenantId, workspaceId, session, api: controller.api, accessRevision: notificationAccessRevision };
    if (accountChanged || workspaceChanged || sessionChanged || accessChanged || previous.api !== controller.api ||
        (previous.session && !session && destination?.route !== 'Unlock')) {
      void tapRuntime.clearDeferredTap(true);
    }
    // Cold start and device unlock can expose the session before permissions have loaded.
    // Resolve the kept notification only after both are available.
    if (session && destination?.route === 'Tabs' && scopeReady &&
        /^[a-f0-9]{64}$/.test(notificationAccessRevision ?? '') &&
        (!services?.activeWorkspaceId || services.activeWorkspaceId === session.tenantId)) {
      void tapRuntime.resumeDeferredTapAfterAuthentication(session).then(handleTapResult).catch(() => undefined);
    }
  }, [controller.account?.tenantId, controller.session, controller.api, destination?.route, scopeReady, services?.activeWorkspaceId, notificationAccessRevision, handleTapResult, tapRuntime]);
  useEffect(flushNavigation, [destination?.route, scopeIdentity, flushNavigation]);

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
