import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AccessibilityInfo,
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ViewProps,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useNavigationContainerRef, type NavigationContainerRefWithCurrent, type NavigationState } from '@react-navigation/native';
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  Inter_800ExtraBold,
  useFonts,
} from '@expo-google-fonts/inter';

import { NativeLiveGridPlaybackPool } from '../native/media/nativeLiveGridPlaybackPool';
import { NativeMobileAlertAcknowledgementRuntime } from '../services/mobileAlertAcknowledgementRuntime';
import { createExpoAlertEvidenceRuntimeFromEnv } from '../services/mobileAlertEvidenceRuntime';
import { NativeMobileLnprTriageRuntime } from '../services/mobileLnprTriageRuntime';
import { hasPendingMobileAuthorityCleanup, purgeMobileAuthorityIntents, registerMobileServerSessionClear } from '../services/mobileServerEndpoints';
import type { AuthSession, MobileNotificationResolution } from '../services/veyvizPorts';
import { createBiometricFlagStorage } from './auth/protectedStorage';
import { signOutConsequence } from './auth/signOutCopy';
import { SplashScreen } from './auth/SplashScreen';
import {
  useAuthController,
  type AuthController,
  type AuthControllerDependencies,
} from './auth/useAuthController';
import {
  Avatar,
  ErrorState,
  LoadingSkeleton,
  PrimaryButton,
  SecondaryButton,
} from './design-system/components';
import { useScreenInsets } from './design-system/safeArea';
import { ThemeProvider, useTheme, type ThemeScheme } from './design-system/theme';
import { isolateData } from './i18n/instance';
import { LanguagePicker } from './more/LanguagePicker';
import {
  DEFAULT_UNLOCK_DELAY,
  isThemeScheme,
  readUnlockDelay,
  THEME_KEY,
  unlockDelayMs,
  type UnlockDelayOption,
} from './more/settingsModel';
import { RootNavigator } from './navigation/RootNavigator';
import { navigateFromRootToTabScreen } from './navigation/crossTabNavigation';
import { resolveNotificationRoute } from './navigation/linking';
import type { RootStackParamList } from './navigation/routes';
import { validSiteTimezone } from './home/homeProjection';
import { useNativePushListeners } from './push/nativePushListeners';
import { resolveAccess } from './state/accessResolution';
import { CapabilityProvider } from './state/CapabilityContext';
import { ReduceMotionProvider, useModalAnimationType } from './state/ReduceMotionContext';
import { ServicesProvider, useServices, type ServiceNameMaps, type Services } from './state/ServicesContext';
import { primeStoredScope, ScopeProvider, useScope } from './state/ScopeContext';

const GestureRootView = GestureHandlerRootView as React.ComponentType<
  React.PropsWithChildren<ViewProps>
>;

export type RedesignV2AppProps = {
  auth?: AuthControllerDependencies;
  scheme?: ThemeScheme;
};

type NamedRow = { id: string; name?: string; timezone?: unknown };
type ServiceRows = {
  sites: NamedRow[];
  cameras: NamedRow[];
  zones: NamedRow[];
};
type ServiceLoad =
  | { status: 'loading' }
  | { status: 'denied' }
  | { status: 'error' }
  | {
      status: 'ready';
      session: AuthSession;
      access: ReturnType<typeof resolveAccess>;
      displayName: string;
      rows: ServiceRows;
      // Whether `rows.sites` is the owner's whole list of sites. A failed
      // request looks exactly like a business with no sites once it has been
      // turned into an empty array, and the server sends at most this many, so
      // the app has to remember which it was rather than infer it later.
      sitesComplete: boolean;
      cameraInventory: NonNullable<Services['cameraInventory']>;
    };

function navigationAuthority(session: AuthSession): string | null {
  const principal = session.principalId?.trim();
  const tenant = session.tenantId?.trim();
  const sessionId = session.sessionId?.trim();
  if (!principal || !tenant || !sessionId) return null;
  return JSON.stringify([principal, tenant, sessionId, session.deviceId?.trim() || null]);
}

const ROUTE_CAPABILITY: Record<string, string | null> = {
  Tabs: null,
  Home: null, PortfolioHome: null, BusinessOverview: 'analytics', SiteOverview: 'analytics',
  AttentionCentre: 'notifications',
  Live: 'live', LiveGrid: 'live', CameraDetail: 'live',
  Alerts: 'notifications', AlertsList: 'notifications', AlertDetail: 'notifications',
  EvidenceViewer: 'notifications',
  Plates: 'lnpr', PlatesList: 'lnpr', VehicleVisitDetail: 'lnpr', VehicleVisitEvidence: 'lnpr',
  More: null, MoreHub: null, Recordings: 'recordings', RecordingPlayer: 'recordings',
  Notifications: 'notifications', Reports: 'reports', Settings: null, Help: null,
};

function routesRemainGranted(state: unknown, granted: ReadonlySet<string>): boolean {
  if (!state || typeof state !== 'object' || !('routes' in state) || !Array.isArray(state.routes)) {
    return false;
  }
  const activeIndex = 'index' in state && typeof state.index === 'number' ? state.index : 0;
  if (activeIndex < 0 || activeIndex >= state.routes.length) return false;
  for (let index = 0; index < state.routes.length; index += 1) {
    const route = (state.routes as unknown[])[index];
    if (!route || typeof route !== 'object' || !('name' in route) || typeof route.name !== 'string') {
      return false;
    }
    if (!Object.prototype.hasOwnProperty.call(ROUTE_CAPABILITY, route.name)) return false;
    const needed = ROUTE_CAPABILITY[route.name];
    // Unvisited tabs are registered in navigation state even before their
    // screens mount. Only active or previously mounted routes carry content.
    if (needed && (index === activeIndex || ('state' in route && route.state != null)) &&
        !granted.has(needed)) return false;
    if ('state' in route && route.state != null && !routesRemainGranted(route.state, granted)) {
      return false;
    }
  }
  return true;
}

function mayRestoreNavigation(state: NavigationState, granted: readonly string[]): boolean {
  return state.routes.length === 1 && state.routes[0]?.name === 'Tabs' &&
    routesRemainGranted(state, new Set(granted));
}

// The site list the server returns is capped, so a business at or past the cap
// may have more sites than arrived. Matches the slice in the mobile-experience
// service's sites handler.
const SERVER_SITE_LIMIT = 100;

function nameMap(rows: NamedRow[]): ReadonlyMap<string, string> {
  return new Map(
    rows
      .map((row) => [row.id.trim(), row.name?.trim()] as const)
      .filter((row): row is readonly [string, string] => Boolean(row[0] && row[1])),
  );
}

function buildServiceNames(rows: ServiceRows): ServiceNameMaps {
  return {
    camera: nameMap(rows.cameras),
    site: nameMap(rows.sites),
    zone: nameMap(rows.zones),
  };
}

function statusOf(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const status = (error as { status?: unknown }).status;
  return typeof status === 'number' ? status : undefined;
}

// The account circle in the top bar used to be a sign-out button with no warning on it: one
// tap ended the session and took the fingerprint enrolment with it, with nothing asked and
// nothing to undo. This is what it opens instead - who is signed in, the other businesses if
// there are any, and a sign out that has to be meant twice.
//
// The confirmation is in the sheet rather than a system alert so it is part of what the owner
// is already looking at, and so it can be read back in a test the way they would see it.
function AccountSheet({
  visible,
  personName,
  email,
  businessName,
  workspaces,
  activeWorkspaceId,
  onClose,
  onSelectWorkspace,
  onSignOut,
  isFingerprintEnrolled,
}: {
  visible: boolean;
  // The person, when the gateway has told us their name. Never a login address and never a
  // tenant identifier - with neither a name nor an address there is simply nothing to show.
  personName: string | null;
  email: string;
  businessName: string | null;
  workspaces: Array<{ tenantId: string; displayLabel: string }>;
  activeWorkspaceId: string | null;
  onClose: () => void;
  onSelectWorkspace: (workspace: { tenantId: string; displayLabel: string }) => void;
  onSignOut: () => void;
  /** Asked at the moment the owner taps Sign out, never once when the sheet opened:
   * fingerprint unlock is turned on and off in Settings, and a sheet holding a stale
   * answer would owe them a sentence it never says. */
  isFingerprintEnrolled: () => Promise<boolean>;
}) {
  const { t } = useTranslation('shell');
  const { t: authT } = useTranslation('auth');
  const theme = useTheme();
  const [confirmingSignOut, setConfirmingSignOut] = useState(false);
  // Signing out also removes the fingerprint enrolment, because the entry behind it holds a
  // refresh token and leaving that on the handset after an explicit sign-out would leave a
  // working way back into the account. That is right, but it was never said out loud.
  const [fingerprintEnrolled, setFingerprintEnrolled] = useState(false);
  // Counts the visits, so an answer about the fingerprint that arrives after the owner has
  // already shut the sheet is dropped instead of applied. Without it, closing the sheet in the
  // moment between the tap and the answer left the question armed: the next time they opened
  // the sheet - from the top bar, from Home's business selector, from anywhere - it opened on
  // "Yes, sign out" for a question nobody had asked on that visit.
  const visit = useRef(0);
  const title = personName ?? email;
  const others = workspaces.filter((workspace) => workspace.tenantId !== activeWorkspaceId);
  // A Modal draws in its own native window, outside the SafeAreaView the rest of
  // the app sits in, so it gets none of that padding - and "Sign out", the last
  // thing in this sheet, landed inside the Android gesture strip where a press
  // either misses or triggers a system swipe.
  const insetBottom = useScreenInsets().bottom;
  // An owner who asked Android to remove animations gets no slide here either.
  const animationType = useModalAnimationType();
  // The live region on the question below is an Android-only property, and iOS
  // gives the "alert" role no VoiceOver trait - so on an iPhone one button
  // silently became two and nothing was said. Spoken explicitly there, and only
  // there, or TalkBack reads the question twice.
  const consequence = signOutConsequence(fingerprintEnrolled, authT);
  useEffect(() => {
    if (confirmingSignOut && Platform.OS === 'ios') {
      AccessibilityInfo.announceForAccessibility(consequence);
    }
  }, [confirmingSignOut, consequence]);

  function close() {
    visit.current += 1;
    setConfirmingSignOut(false);
    onClose();
  }

  return (
    <Modal animationType={animationType} transparent visible={visible} onRequestClose={close}>
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        {/* The dimmed area is a sibling of the sheet, not its parent. As a parent it
            was a labelled Pressable, and a labelled Pressable groups everything
            inside it into one element - so a screen-reader owner heard the whole
            sheet as a single button called "Close account" and could reach neither
            "Switch business" nor "Sign out". */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('account.close')}
          onPress={close}
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: theme.color.scrim,
          }}
        />
        {/* Drawn over the scrim, so a tap that misses a control stops here instead
            of shutting the sheet. maxHeight caps it against the full-height parent:
            at a large text setting the sheet grew off the top of the phone, taking
            the owner's own name and every business above the fold with it and
            leaving nothing to scroll. */}
        {/* No accessibilityViewIsModal: on iOS it hides everything outside this
            panel from VoiceOver, and the only thing outside it is the tap target
            that closes the sheet. The Modal already keeps the rest of the app out
            of reach. */}
        <View
          testID="account-sheet"
          style={{
            backgroundColor: theme.color.surface,
            borderTopLeftRadius: theme.radius.xl,
            borderTopRightRadius: theme.radius.xl,
            maxHeight: '85%',
            paddingBottom: theme.spacing.md + insetBottom,
            paddingHorizontal: theme.spacing.md,
            paddingTop: theme.spacing.md,
          }}
        >
          <ScrollView
            contentContainerStyle={{ gap: theme.spacing.sm }}
            style={{ flexShrink: 1 }}
            testID="account-sheet-scroll"
          >
            <View
              style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm }}
              accessible
              accessibilityLabel={t('account.signedInAs', { name: isolateData(title) })}
            >
              <Avatar name={title} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text
                  numberOfLines={1}
                  style={{
                    color: theme.color.text,
                    fontSize: theme.fontSize.section,
                    fontWeight: theme.fontWeight.bold,
                    fontFamily: theme.fontFamily.bold,
                  }}
                >
                  {title}
                </Text>
                {/* No business name arrived, so the line is left out rather than filled with
                    the tenant's own identifier. */}
                {businessName ? (
                  <Text
                    numberOfLines={1}
                    style={{
                      color: theme.color.text2,
                      fontSize: theme.fontSize.label,
                      fontFamily: theme.fontFamily.regular,
                    }}
                  >
                    {businessName}
                  </Text>
                ) : null}
              </View>
            </View>

            {others.length > 0 ? (
              <View style={{ gap: theme.spacing.xxs }}>
                <Text
                  style={{
                    color: theme.color.text2,
                    fontSize: theme.fontSize.label,
                    fontFamily: theme.fontFamily.semibold,
                  }}
                >
                  {t('account.switchBusiness')}
                </Text>
                {others.map((workspace) => (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={workspace.displayLabel}
                    key={workspace.tenantId}
                    onPress={() => {
                      close();
                      onSelectWorkspace(workspace);
                    }}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: theme.spacing.sm,
                      minHeight: theme.touch.minimum,
                    }}
                  >
                    <Avatar name={workspace.displayLabel} />
                    <Text
                      numberOfLines={1}
                      style={{
                        flex: 1,
                        color: theme.color.text,
                        fontSize: theme.fontSize.body,
                        fontFamily: theme.fontFamily.regular,
                      }}
                    >
                      {workspace.displayLabel}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </ScrollView>

          {/* Outside the list on purpose: whatever else this sheet has to show,
              the way out of the account stays where the thumb already is. It
              scrolls in its own right all the same - at the phone's largest text
              setting the sign-out question alone is taller than the sheet, and
              it was pushing "Stay signed in" past the bottom edge with nothing
              to drag, so the only way to answer was to agree. */}
          <ScrollView
            contentContainerStyle={{ gap: theme.spacing.xs, paddingTop: theme.spacing.sm }}
            style={{ flexShrink: 1 }}
            testID="account-sheet-actions"
          >
            {confirmingSignOut ? (
              <View style={{ gap: theme.spacing.xs }}>
                {/* The question replaces the button that was just pressed, with no
                    navigation and no new screen, so a screen reader said nothing at
                    all - the owner was left holding a Sign out button that had
                    silently become two different buttons. */}
                <Text
                  accessibilityLiveRegion="assertive"
                  accessibilityRole="alert"
                  style={{
                    color: theme.color.text2,
                    fontSize: theme.fontSize.body,
                    fontFamily: theme.fontFamily.regular,
                  }}
                >
                  {consequence}
                </Text>
                <PrimaryButton
                  label={t('account.confirmSignOut')}
                  onPress={() => {
                    close();
                    onSignOut();
                  }}
                />
                <SecondaryButton
                  label={t('account.staySignedIn')}
                  onPress={() => setConfirmingSignOut(false)}
                />
              </View>
            ) : (
              <SecondaryButton
                label={t('account.signOut')}
                onPress={() => {
                  // The question waits for the answer rather than opening on the short
                  // sentence and correcting itself a frame later.
                  const asked = visit.current;
                  void isFingerprintEnrolled().then((enrolled) => {
                    if (visit.current !== asked) return;
                    setFingerprintEnrolled(enrolled);
                    setConfirmingSignOut(true);
                  });
                }}
              />
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function AuthenticatedPushBridge({ navigationRef, ready, navigationRevision }: {
  navigationRef: NavigationContainerRefWithCurrent<RootStackParamList>;
  ready: boolean;
  navigationRevision: number;
}) {
  const { t } = useTranslation('shell');
  const services = useServices();
  const { scope, setScope } = useScope();
  const latest = useRef(services);
  latest.current = services;
  const [pending, setPending] = useState<{ resolution: MobileNotificationResolution; session: AuthSession; siteApproved?: boolean } | null>(null);
  const askingFor = useRef<typeof pending>(null);
  const lastAttempt = useRef<{ pending: typeof pending; navigationRevision: number } | null>(null);
  useNativePushListeners({ session: services.session, api: services.api,
    onResolved: (resolution) => setPending({ resolution, session: services.session }) });
  useEffect(() => {
    if (!pending) return;
    const discard = () => setPending((current) => current === pending ? null : current);
    if (pending.session !== services.session) { discard(); return; }
    if (!ready || !navigationRef.isReady()) return;
    const resolution = pending.resolution;
    if (resolution.notification.expiresAt &&
        (!Number.isFinite(Date.parse(resolution.notification.expiresAt)) || Date.parse(resolution.notification.expiresAt) <= Date.now())) { discard(); return; }
    const target = resolution.target;
    if (!target || !services.session.tenantId ||
        (resolution.notification.tenantId && resolution.notification.tenantId !== services.session.tenantId)) { discard(); return; }
    const destination = resolveNotificationRoute({ type: target.resourceType, id: target.resourceId });
    if (!destination) { discard(); return; }
    const needed = ROUTE_CAPABILITY[destination.screen];
    if (needed === undefined || (needed && !services.access.granted.some((grant) => grant === needed))) { discard(); return; }
    const held = services.session;
    const siteId = resolution.notification.scope.siteId;
    const site = siteId ? services.sites.find((candidate) => candidate.id === siteId) : undefined;
    if (siteId && !site) { discard(); return; }
    if (site && (scope.kind !== 'site' || scope.siteId !== site.id) && !pending.siteApproved) {
      if (askingFor.current === pending) return;
      askingFor.current = pending;
      Alert.alert(t('push.openSite', { name: isolateData(site.name) }), t('push.differentSite'), [
        { text: t('push.cancel'), style: 'cancel', onPress: discard },
        { text: t('push.open'), onPress: () => {
          if (latest.current.session !== held) { discard(); return; }
          setPending((current) => current === pending ? { ...current, siteApproved: true } : current);
        } },
      ]);
      return;
    }
    // One attempt per real router revision. A container can be ready before its tab state exists.
    if (lastAttempt.current?.pending === pending && lastAttempt.current.navigationRevision === navigationRevision) return;
    lastAttempt.current = { pending, navigationRevision };
    if (navigateFromRootToTabScreen(navigationRef, destination.tab, destination.screen, destination.params)) {
      if (site && (scope.kind !== 'site' || scope.siteId !== site.id)) setScope({ kind: 'site', siteId: site.id, siteName: site.name });
      discard();
    }
  }, [pending, ready, navigationRevision, navigationRef, services, scope, setScope, t]);
  return null;
}

function AuthenticatedApp({
  controller,
  session,
  onCleanupBlocked,
}: {
  controller: AuthController;
  session: AuthSession;
  onCleanupBlocked: () => void;
}) {
  const { t } = useTranslation('shell');
  const { t: authT } = useTranslation('auth');
  const theme = useTheme();
  const navigationRef = useNavigationContainerRef<RootStackParamList>();
  const [navigationReady, setNavigationReady] = useState(false);
  const [navigationRevision, setNavigationRevision] = useState(0);
  const [revision, setRevision] = useState(0);
  const [accountSheetOpen, setAccountSheetOpen] = useState(false);
  const [loaded, setLoaded] = useState<ServiceLoad>({ status: 'loading' });
  const navigationSnapshot = useRef<{ authority: string; state: NavigationState } | null>(null);
  const currentAuthority = navigationAuthority(session);
  if (navigationSnapshot.current?.authority !== currentAuthority) navigationSnapshot.current = null;
  // One renewal per session, so a token the server keeps refusing cannot put the app in a
  // renew-retry-renew loop.
  const renewedFor = useRef<AuthSession | null>(null);
  // The live pool is built once and kept for the life of the tab, but it must always start a
  // camera on the session in hand right now - which is this one, not the one in the secure
  // store. A fingerprint-enrolled owner has nothing in the store to read.
  const sessionRef = useRef<AuthSession | null>(session);
  sessionRef.current = session;
  const runtimes = useMemo(
    () => ({
      evidenceRuntime: createExpoAlertEvidenceRuntimeFromEnv(),
      livePool: new NativeLiveGridPlaybackPool({
        api: controller.api,
        // The six-stream budget is the pool's own default. Repeating the number here
        // let it drift away from the one the Live grid now hands out in reading
        // order, which would have the grid promising a stream the pool refuses.
        session: () => sessionRef.current,
      }),
      triageRuntime: new NativeMobileLnprTriageRuntime({
        api: controller.api,
        secureStorage: controller.secureStorage,
      }),
      acknowledgement: new NativeMobileAlertAcknowledgementRuntime({
        api: controller.api,
        secureStorage: controller.secureStorage,
      }),
    }),
    [controller.api, controller.secureStorage],
  );

  // An identity remount must stop old media even if no account-switch callback ran.
  useEffect(() => () => {
    sessionRef.current = null;
    void runtimes.livePool.stopAll().catch(() => undefined);
  }, [runtimes]);

  // Deleting the stored copies of the session is not enough: this tree is holding one in
  // memory, and the API client resolves its address per request (createVeyvizApiFromEnv
  // reads the resolver from a getter), so after a switch the pool would renew a lease at
  // the NEW host carrying the OLD server's token. Nulling the ref is the synchronous half -
  // the pool's renewal runs on a timer and a React state update lands a tick later, which
  // is long enough. stopAll drops the streams already up.
  //
  // The media factories do NOT re-resolve: createExpoAlertEvidenceRuntimeFromEnv and its
  // siblings call resolveMobileApiBaseUrl once and keep the string. What saves
  // them is not per-request resolution, it is that signOut below sends the app to the
  // sign-in screen, which unmounts AuthenticatedApp - so this useMemo, and every address
  // captured inside it, is rebuilt from scratch on the way back in. Anything that ever
  // keeps these runtimes alive across a sign-out has to re-resolve them itself.
  //
  // All of this is awaited by mobileServerEndpoints before the new address is visible.
  //
  // Only while this tree is mounted, though, and that is not a gap being hidden. The other
  // way the address changes is loadMobileServerEndpoints at launch - an app update that
  // repoints the cloud host - which runs above the sign-in screen, before AuthenticatedApp
  // exists, so the revoke below does not run for it and cannot be made to: on a first run
  // the address being left was never written down, so there is no old server to send a
  // revoke to. What still runs at launch are the two holders that matter for the phone in
  // the owner's hand - the session runtime's and the biometric store's - so both copies of
  // the old server's tokens are destroyed locally before the new address is visible. What
  // survives is a session record on a server the phone will never speak to again, which
  // expires on its own. Revoking it would need the old address kept alongside the session.
  useEffect(
    () =>
      registerMobileServerSessionClear(async () => {
        const leaving = sessionRef.current;
        sessionRef.current = null;
        await runtimes.livePool.stopAll();
        // Revoked here, holding the session, while the resolver still answers with the old
        // address - not left to signOut. signOut asks the session runtime to log out, and
        // that reads the session back out of the phone's storage first; for a
        // fingerprint-enrolled owner there is nothing there to read (enable() deletes the
        // unprotected copy on purpose) and the runtime's own registered clear may have
        // taken it already anyway, so it found null, called nothing, and the old server
        // kept the session live until it expired on its own.
        //
        // A revoke that cannot be delivered does NOT stop the switch. Someone moving to a
        // box is usually doing it because the cloud cannot be reached, and refusing to
        // change server until the unreachable server answers would strand them on it.
        // revokeCapturedSession reports failure rather than throwing, so the failure is
        // absorbed on purpose and the local copies below are destroyed either way.
        if (leaving) await controller.sessions.revokeCapturedSession(leaving);
        // Queued acknowledgement and plate-triage intents carry an idempotency key minted
        // for the server being left. Left on the phone they would replay against the box
        // under the cloud's key, so they go with the session rather than after it.
        try {
          await purgeMobileAuthorityIntents(controller.secureStorage, [
            () => runtimes.acknowledgement.purgeAllAuthorities(),
            () => runtimes.triageRuntime.purgeAllAuthorities(),
          ]);
        } catch (error) {
          onCleanupBlocked();
          throw error;
        } finally {
          await controller.signOut();
        }
      }),
    [controller.sessions, controller.signOut, controller.secureStorage, onCleanupBlocked, runtimes],
  );

  async function changeAuthority(action: () => Promise<void>) {
    try {
      await purgeMobileAuthorityIntents(controller.secureStorage, [
        () => runtimes.acknowledgement.purgeAllAuthorities(),
        () => runtimes.triageRuntime.purgeAllAuthorities(),
      ]);
      await action();
    } catch (error) {
      onCleanupBlocked();
      sessionRef.current = null;
      try { await runtimes.livePool.stopAll(); }
      finally { await controller.signOut(); }
      Alert.alert(t('account.changeUnavailable'), t('account.retryChange'));
    }
  }
  const authorityController: AuthController = {
    ...controller,
    signOut: () => changeAuthority(controller.signOut),
    switchAccount: () => changeAuthority(controller.switchAccount),
    switchWorkspace: (workspace) => changeAuthority(() => controller.switchWorkspace(workspace)),
  };

  function confirmSwitchAccount() {
    void controller.biometric.isEnabledOrAssumed().then((enrolled) => {
      if (sessionRef.current !== session) return;
      Alert.alert(t('account.switchTitle'), signOutConsequence(enrolled, authT), [
        { text: t('account.cancel'), style: 'cancel' },
        { text: t('account.switch'), onPress: () => {
          if (sessionRef.current === session) void authorityController.switchAccount();
        } },
      ]);
    });
  }

  useEffect(() => {
    let cancelled = false;
    setLoaded((current) => (current.status === 'ready' ? current : { status: 'loading' }));
    void (async () => {
      const [access, sites, cameras, zones] = await Promise.all([
        controller.api.me(session),
        controller.api.listSites(session),
        controller.api.getCameras(session),
        controller.api.listZones(session),
        // Read the site the owner last chose while they are already waiting on
        // the four requests above, so the first screen they see is filtered to
        // it. Read after the tabs had mounted, it showed the whole business's
        // figures for a moment first.
        primeStoredScope(session.tenantId?.trim() || null, session.principalId?.trim() || null),
      ]);
      if (cancelled) return;
      const results = [access, sites, cameras, zones];
      if (results.some((result) => !result.ok && statusOf(result.error) === 401)) {
        // Renew once, then let the refreshed session re-run this effect and reissue the same
        // four requests. Reaching straight for a sign-in prompt was the dead end: the refresh
        // token in hand was never spent, so a session that only needed renewing cost the
        // owner their password.
        if (renewedFor.current !== session) {
          renewedFor.current = session;
          const refreshed = await controller.refreshSession();
          if (cancelled || sessionRef.current !== session || refreshed) return;
        }
        // Not awaited: the promise it returns stays open until a password is actually
        // accepted, and this effect has nothing left to do either way.
        void controller.requestReauth();
        return;
      }
      if (!access.ok) {
        setLoaded({ status: statusOf(access.error) === 403 ? 'denied' : 'error' });
        return;
      }
      const resolved = resolveAccess(access.data);
      if (resolved.granted.length === 0) {
        setLoaded({ status: 'denied' });
        return;
      }
      setLoaded({
        status: 'ready',
        session,
        access: resolved,
        displayName: access.data.displayName?.trim() ?? '',
        rows: {
          sites: sites.ok ? sites.data : [],
          cameras: cameras.ok ? cameras.data : [],
          zones: zones.ok ? zones.data : [],
        },
        sitesComplete: sites.ok && sites.data.length < SERVER_SITE_LIMIT,
        cameraInventory: {
          status: !cameras.ok || cameras.meta.completeness === 'unavailable' ? 'unavailable'
            : cameras.meta.completeness === 'complete' ? 'complete' : 'partial',
          total: cameras.ok && Number.isSafeInteger(cameras.meta.total) && Number(cameras.meta.total) >= 0
            ? Number(cameras.meta.total) : undefined,
          liveStatusUnavailable: !cameras.ok || cameras.meta.liveStatusUnavailable === true,
        },
      });
    })().catch(() => {
      if (!cancelled) setLoaded({ status: 'error' });
    });
    return () => {
      cancelled = true;
    };
    // Deliberately the three stable pieces of the controller this uses, not the controller
    // itself. The hook returns a fresh object on every render, so depending on the whole thing
    // meant any unrelated change inside it - the stored theme landing, the stored unlock delay
    // landing - emptied Home, Live and Alerts back to a loading skeleton and re-asked the
    // server for the account, the sites, the cameras and the zones.
  }, [controller.api, controller.refreshSession, controller.requestReauth, revision, session]);

  // Previous rows and grants cannot accompany a replacement token before its /me settles.
  if (loaded.status === 'loading' || (loaded.status === 'ready' && loaded.session !== session)) {
    return (
      <View style={[styles.app, { backgroundColor: theme.color.bg }]}>
        <LoadingSkeleton lines={4} />
      </View>
    );
  }

  if (loaded.status === 'denied') {
    navigationSnapshot.current = null;
    return (
      <View style={[styles.app, { backgroundColor: theme.color.bg }]}>
        <ErrorState
          title={t('account.noAccess')}
          body={
            t('account.noAccessBody')
          }
        />
        <SecondaryButton label={t('account.checkAccess')} onPress={() => setRevision((value) => value + 1)} />
        <SecondaryButton label={t('account.switchAccount')} onPress={confirmSwitchAccount} />
      </View>
    );
  }

  if (loaded.status === 'error') {
    return (
      <View style={[styles.app, { backgroundColor: theme.color.bg }]}>
        <ErrorState
          title={t('account.loadFailed')}
          body={t('account.connectionRetry')}
          onRetry={() => setRevision((value) => value + 1)}
        />
        <SecondaryButton label={t('account.switchAccount')} onPress={confirmSwitchAccount} />
      </View>
    );
  }

  const sites = loaded.rows.sites
    .map((site) => ({ id: site.id.trim(), name: site.name?.trim() ?? '', timezone: validSiteTimezone(site.timezone) }))
    .filter((site) => site.id && site.name);
  // A site we cannot name is never shown, but it is still one of the owner's -
  // so once one has been dropped this list no longer proves what they do and do
  // not have. Combined with a failed or capped request above, this is what stops
  // the app deciding a saved site is gone when it simply never arrived.
  const sitesComplete = loaded.sitesComplete && sites.length === loaded.rows.sites.length;
  const activeWorkspaceId = session.tenantId?.trim() || null;
  // A login address is not a person's name. When the gateway sends one as the display name -
  // and it does, for accounts created from an email - the sheet leads with the address itself
  // rather than presenting it as who they are.
  const personName =
    loaded.displayName && !loaded.displayName.includes('@') ? loaded.displayName : null;
  const businessName =
    controller.workspaces.find((workspace) => workspace.tenantId === activeWorkspaceId)
      ?.displayLabel ?? null;
  // Moving to another business is not signing out, and the owner does not think it is - they
  // think they are changing which business they are looking at. It no longer costs them the
  // fingerprint (see switchWorkspace), so nothing is said about one. What it does still cost
  // is a password, because each business has its own login, and a tap landing here by accident
  // should not spend that silently.
  //
  // Both ways in - this sheet's own business list and the switcher in the More tab - are
  // wired from here, so one question covers both.
  function confirmSwitchWorkspace(workspace: { tenantId: string; displayLabel: string }) {
    Alert.alert(
      t('account.switchBusinessTitle', { name: isolateData(workspace.displayLabel) }),
      t('account.switchBusinessBody', { name: isolateData(workspace.displayLabel) }),
      [
        { text: t('account.cancel'), style: 'cancel' },
        { text: t('account.switch'), onPress: () => void authorityController.switchWorkspace(workspace) },
      ],
    );
  }

  const services: Services = {
    api: controller.api,
    session,
    sessions: controller.sessions,
    evidenceRuntime: runtimes.evidenceRuntime,
    livePool: runtimes.livePool,
    triageRuntime: runtimes.triageRuntime,
    acknowledgement: runtimes.acknowledgement,
    biometric: controller.biometric,
    access: loaded.access,
    names: buildServiceNames(loaded.rows),
    sites,
    cameraInventory: loaded.cameraInventory,
    workspaces: controller.workspaces,
    activeWorkspaceId,
    accountLabel: loaded.displayName || controller.account?.email || '',
    onOpenAccount: () => setAccountSheetOpen(true),
    onSelectWorkspace: confirmSwitchWorkspace,
    onRequestReauth: controller.requestReauth,
    onSignOut: () => void authorityController.signOut(),
  };

  if (navigationSnapshot.current &&
      !mayRestoreNavigation(navigationSnapshot.current.state, loaded.access.granted)) {
    navigationSnapshot.current = null;
  }

  return (
    <ServicesProvider value={services}>
      <CapabilityProvider granted={services.access.granted}>
        <ScopeProvider sitesComplete={sitesComplete}>
          <AuthenticatedPushBridge navigationRef={navigationRef} ready={navigationReady} navigationRevision={navigationRevision} />
          <RootNavigator
            controller={authorityController}
            navigationRef={navigationRef}
            onReady={() => setNavigationReady(true)}
            initialState={navigationSnapshot.current?.state}
            onStateChange={(state) => {
              setNavigationRevision((current) => current + 1);
              if (state && currentAuthority && mayRestoreNavigation(state, loaded.access.granted)) {
                navigationSnapshot.current = { authority: currentAuthority, state };
              }
            }}
          />
        </ScopeProvider>
      </CapabilityProvider>
      <AccountSheet
        activeWorkspaceId={activeWorkspaceId}
        businessName={businessName}
        email={controller.account?.email ?? ''}
        isFingerprintEnrolled={() => controller.biometric.isEnabledOrAssumed()}
        onClose={() => setAccountSheetOpen(false)}
        onSelectWorkspace={confirmSwitchWorkspace}
        onSignOut={() => void authorityController.signOut()}
        personName={personName}
        visible={accountSheetOpen}
        workspaces={controller.workspaces}
      />
    </ServicesProvider>
  );
}

function ResolvedApp({ controller }: { controller: AuthController }) {
  const { t } = useTranslation('shell');
  const [cleanupBlocked, setCleanupBlocked] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    void hasPendingMobileAuthorityCleanup(controller.secureStorage).then((blocked) => {
      if (!cancelled) setCleanupBlocked(blocked);
    });
    return () => { cancelled = true; };
  }, [controller.secureStorage]);
  if (cleanupBlocked === null) return <LoadingSkeleton />;
  if (cleanupBlocked) return <ErrorState
    title={t('account.finishSignOut')}
    body={t('account.cleanupFailed')}
    onRetry={() => {
      const acknowledgement = new NativeMobileAlertAcknowledgementRuntime({ api: controller.api, secureStorage: controller.secureStorage });
      const triage = new NativeMobileLnprTriageRuntime({ api: controller.api, secureStorage: controller.secureStorage });
      void purgeMobileAuthorityIntents(controller.secureStorage, [
        () => acknowledgement.purgeAllAuthorities(), () => triage.purgeAllAuthorities(),
      ]).then(() => setCleanupBlocked(false)).catch(() => setCleanupBlocked(true));
    }}
  />;
  if (controller.destination?.route === 'Tabs' && controller.session) {
    return <AuthenticatedApp key={navigationAuthority(controller.session) ?? 'unverified-authority'} controller={controller} session={controller.session} onCleanupBlocked={() => setCleanupBlocked(true)} />;
  }
  return <View style={styles.app}><LanguagePicker compact /><RootNavigator controller={controller} /></View>;
}

// The design's default is light and the owner changes it in Settings, so the
// only thing that overrides the default here is that stored choice. The phone's
// own colour scheme is deliberately not consulted - reading useColorScheme() is
// what made the app dark whenever the phone was.
function useStoredScheme(): ThemeScheme | undefined {
  const [stored, setStored] = useState<ThemeScheme | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    void createBiometricFlagStorage()
      .getItemAsync(THEME_KEY)
      .then((value) => {
        if (!cancelled && isThemeScheme(value)) setStored(value);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  return stored;
}

// "Require unlock after" was a stored choice nothing ever read: the chips painted the owner's
// answer back to them and the app went on waiting five minutes regardless. The controller has
// to be handed the value before it can honour it, so it is read here beside the theme, from
// the same store the Settings screen writes it to. Until it arrives - and when nothing was
// ever chosen - the answer is the one Settings shows as selected, "1 min", because painting
// one answer and acting on another is the defect this fixes.
function useStoredUnlockDelay(): number {
  const [stored, setStored] = useState<UnlockDelayOption | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    void readUnlockDelay(createBiometricFlagStorage()).then(({ option }) => {
      if (!cancelled) setStored(option);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  // readUnlockDelay is the same reader the Settings screen uses, so the chip drawn as
  // selected and the delay actually applied are the same value - and a store that cannot
  // be read fails closed to 'Immediately' there rather than silently granting a minute of
  // open access here. Until the read settles, the value shown as selected applies.
  return unlockDelayMs(stored ?? DEFAULT_UNLOCK_DELAY);
}

export function RedesignV2App({ auth, scheme }: RedesignV2AppProps = {}) {
  const storedScheme = useStoredScheme();
  const activeScheme = scheme ?? storedScheme;
  const storedUnlockDelayMs = useStoredUnlockDelay();
  const controller = useAuthController({
    ...auth,
    gracePeriodMs: auth?.gracePeriodMs ?? storedUnlockDelayMs,
  });
  // A font pop on first paint is worse than a slightly longer splash: every
  // screen renders Inter, so nothing else in the tree renders until it is
  // loaded, not just the top-level app shell.
  //
  // But a font that fails to load never becomes loaded, and the splash it was
  // holding back has no way out - the owner sat on "Starting Veyviz" for ever,
  // with nothing said and nothing to press. An app in the phone's own font is a
  // worse-looking app; an app that never opens is no app at all. So a failure
  // opens it anyway and the platform substitutes its own typeface.
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    Inter_800ExtraBold,
  });
  const fontsSettled = fontsLoaded || fontError !== null;

  return (
    <GestureRootView style={styles.app}>
      <ThemeProvider scheme={activeScheme}>
        <ReduceMotionProvider>
          {fontsSettled ? <ResolvedApp controller={controller} /> : <SplashScreen />}
        </ReduceMotionProvider>
      </ThemeProvider>
    </GestureRootView>
  );
}

const styles = StyleSheet.create({
  app: { flex: 1 },
});

export default RedesignV2App;
