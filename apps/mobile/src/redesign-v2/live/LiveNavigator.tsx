import { useTranslation } from 'react-i18next';
// apps/mobile/src/redesign-v2/live/LiveNavigator.tsx
//
// The Live tab's stack, plus the fullscreen overlay. LiveGridScreen,
// CameraDetailScreen and FullscreenLiveScreen were each written, tested and
// committed with nothing that mounted them - the Live tab still rendered its
// placeholder. This file is that connection.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  Modal,
  StyleSheet,
  Text,
  View,
  type AppStateStatus,
} from 'react-native';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import type {
  NativeStackNavigationProp,
  NativeStackScreenProps,
} from '@react-navigation/native-stack';

import { RawLiveVideoView } from '../../native/media/NativeLiveVideoSurface';
import { useScreenInsets } from '../design-system/safeArea';
import { ErrorState, SecondaryButton } from '../design-system/components';
import { useTheme } from '../design-system/theme';
import { useCapability } from '../state/CapabilityContext';
import { useModalAnimationType } from '../state/ReduceMotionContext';
import { useScope } from '../state/ScopeContext';
import { useServices } from '../state/ServicesContext';
import { useResource, type LoaderResult } from '../state/useResource';
import { CameraDetailScreen } from './CameraDetailScreen';
import { FullscreenLiveScreen } from './FullscreenLiveScreen';
import { LiveGridScreen } from './LiveGridScreen';
import { projectLiveCameras, UNNAMED_CAMERA_LABEL, type LiveCamera } from './liveProjection';
import { decidePreview } from './previewPolicy';
import { useLiveVideoSession } from './useLiveVideoSession';
import { RetainedLivePreview, supportsRetainedPreview } from './RetainedLivePreview';
import { navigateToTabScreen } from '../navigation/crossTabNavigation';

// Camera detail is reached from a notification tap and from a deep link, both
// of which arrive with a cameraId and no loaded list, so the id travels in the
// route rather than a camera object. These two names are fixed elsewhere:
// navigation/routes.ts declares Live: ['LiveGrid', 'CameraDetail'] and
// navigation/linking.ts routes a `camera` notification to CameraDetail.
//
// FullscreenLive is deliberately NOT a screen here. The design draws it as a
// full-bleed overlay above everything, tab bar included
// ('Veyviz Mobile v2.dc.html' line 714, z-index:30); a pushed stack screen
// leaves the tab bar on screen and breaks that. It is a Modal instead - the
// same shape insights/InsightsOverlay.tsx already uses - which is also why
// nothing was added to REGISTERED_ROUTES: no notification and no deep link
// names a screen that does not exist.
export type LiveStackParamList = {
  LiveGrid: { siteId?: string; cameraHealth?: 'online'; openCameraId?: string; returnTab?: 'Home' | 'Alerts' } | undefined;
  CameraDetail: { cameraId: string; returnTab?: 'Home' | 'Alerts' };
};

const Stack = createNativeStackNavigator<LiveStackParamList>();

type LiveNavigation = NativeStackNavigationProp<LiveStackParamList, 'LiveGrid'>;

// Cross-tab targets live in the root param list, not in this stack, and
// routes.ts deliberately keeps those param lists out of each other - so the
// parent is reached through the same loose shape PlatesNavigator uses.
type NavigatesAcrossTabs = { getParent: () => unknown };

// The name travels with the camera, because the receiving tab cannot work it out. Its
// camera-name map is keyed by the registry id that /cameras returns, while the Live tree
// addresses a camera by the source id its recorder uses - so a lookup on the other side
// finds nothing and the screen can only say "one camera". The Live tab has already
// resolved this camera's real name, so it hands it over rather than making the other tab
// solve the same problem with worse information.
//
// A camera the Live tab itself could not name sends nothing. Better for the other screen
// to say "one camera" than to repeat a placeholder as though it were a name.
function cameraNameParam(camera: LiveCamera): Record<string, string> {
  const name = camera.name?.trim();
  return name && !camera.unnamed && name !== UNNAMED_CAMERA_LABEL ? { cameraName: name } : {};
}

function navigateAcrossTabs(
  navigation: NavigatesAcrossTabs,
  tab: 'Alerts' | 'More',
  screen: string,
  params?: Record<string, string>,
) {
  navigateToTabScreen(navigation, tab, screen, params);
}

// Only a state that really says the app is away pauses the stream. The first
// read can be 'unknown' on Android, and treating that as backgrounded painted
// "Live view paused" over a feed that was running perfectly - a pause the user
// never asked for, reported as though they had.
function isForeground(state: AppStateStatus | undefined): boolean {
  return state !== 'background' && state !== 'inactive';
}

function useLiveCameras() {
  const services = useServices();
  const { scope } = useScope();
  const siteId = scope.kind === 'site' ? scope.siteId : undefined;

  const loader = useCallback(async (): Promise<LoaderResult<LiveCamera[]>> => {
    const result = await services.api.getLiveGroups(
      services.session,
      siteId ? { siteId } : undefined,
    );
    if (!result.ok) return { ok: false, error: result.error };
    // No truncation is claimed: GET /live/cameras accepts siteId only - no
    // page, no limit - so the list is whole. Guessing "more not loaded" from
    // the array length would paint that warning over a workspace that
    // truthfully has exactly fifty cameras, which is the same class of
    // invention as a fabricated zero.
    return { ok: true, data: projectLiveCameras(result.data, services.names) };
  }, [services, siteId]);

  return useResource<LiveCamera[]>(loader, { isEmpty: (cameras) => cameras.length === 0 });
}

// The overlay owns the media session, so opening it starts one socket and
// closing it ends one - there is no background stream for a camera nobody is
// looking at. Every state the user reads comes from that socket or from the
// policy, never from an assumption about it.
function FullscreenLiveOverlay({
  camera,
  onClose,
  onOpenRecordings,
  onOpenAlerts,
  onOpenDetails,
}: {
  camera: LiveCamera;
  onClose: () => void;
  // Absent when this account has no recordings - the More tab does not register
  // its Recordings screen then, so the action must not be drawn at all.
  onOpenRecordings?: () => void;
  onOpenAlerts: () => void;
  onOpenDetails: () => void;
}) {
  const { t } = useTranslation('live');
  const insets = useScreenInsets();
  const [appActive, setAppActive] = useState(() => isForeground(AppState.currentState));
  // Bumped by Try again. The video hook watches it, so a retry tears the failed
  // session down and negotiates a new one rather than re-rendering a dead one.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) =>
      setAppActive(isForeground(next)),
    );
    return () => subscription.remove();
  }, []);

  // Visible and focused are both true by construction: this overlay only
  // exists while it is the thing on screen, and it unmounts when it closes.
  const decision = decidePreview({
    visible: true,
    screenFocused: true,
    appActive,
    liveEnabled: true,
    streamable: camera.streamable,
  });

  // The same short-circuit the grid tiles already had, and the reason the overlay
  // could not previously tell a broken camera from a failed connection of ours: a
  // camera the server reports offline is never dialled for fifteen seconds so it
  // can say "Connecting" and then fail.
  const offline = camera.health === 'offline';
  const session = useLiveVideoSession({
    camera,
    active: decision.active && !offline,
    attempt,
  });

  return (
    <FullscreenLiveScreen
      camera={{ name: camera.unnamed ? t('unnamedCamera') : camera.name, location: camera.location }}
      cameraKnownOffline={offline}
      // Straight from the session. 'idle'/'connecting' read as Connecting,
      // 'stale' as Recovering - so the screen never claims a picture arrived
      // when none did.
      feedStatus={offline ? 'unavailable' : session.status}
      decision={decision}
      onClose={onClose}
      onOpenAlerts={onOpenAlerts}
      onOpenDetails={onOpenDetails}
      onOpenRecordings={onOpenRecordings}
      onRetry={() => setAttempt((previous) => previous + 1)}
      // The raw surface defaults to "Connecting" without a URL. Mount it only
      // for a real connection attempt or a stream; otherwise the screen's own
      // failure and policy copy remains the only status shown.
      videoSurface={
        supportsRetainedPreview ? <RetainedLivePreview camera={camera} session={session} decision={decision} style={StyleSheet.absoluteFill} /> : decision.active && !offline && (session.status === 'connecting' || Boolean(session.streamUrl)) ? (
          <RawLiveVideoView
            objectFit="contain"
            showConnectionBadge={false}
            showStartupSlow
            streamUrl={session.streamUrl}
            connectionMode={session.connectionMode}
            startupSlow={session.startupSlow}
            connectionBadgeInset={{ top: 76 + (insets?.top ?? 0), left: 14 + (insets?.left ?? 0) }}
            style={StyleSheet.absoluteFill}
          />
        ) : undefined
      }
    />
  );
}

// `screenFocused` has to answer "is the owner looking at this grid", and that is a
// different question from "is the fullscreen overlay closed". Leaving the Live tab
// altogether used to answer yes: react-navigation keeps a blurred tab mounted, so every
// tile kept its socket and its relay slot open behind whatever the owner had moved on
// to - paid for, watched by nobody, and still running when they came back.
//
// useIsFocused is read HERE, inside the stack screen, rather than in LiveNavigator: it
// reports true only when this screen is focused in its own stack AND in every navigator
// above it, so one call covers both leaving the tab and pushing Camera detail on top.
// Called in LiveNavigator instead it would run before any Stack.Navigator exists and
// throw for want of a navigation context.
function LiveGridRoute({
  fullscreenOpen,
  route,
  navigation,
  onOpenIntent,
  scopeKey,
  ...rest
}: Omit<React.ComponentProps<typeof LiveGridScreen>, 'screenFocused'> & {
  fullscreenOpen: boolean;
  route: NativeStackScreenProps<LiveStackParamList, 'LiveGrid'>['route'];
  navigation: LiveNavigation;
  onOpenIntent: (cameraId: string, returnTab?: 'Home' | 'Alerts') => void;
  scopeKey: string;
}) {
  const focused = useIsFocused();
  const cameraId = route.params?.openCameraId;
  useEffect(() => {
    rest.onSearchChange('');
  }, [scopeKey, route.params?.siteId, route.params?.cameraHealth, rest.onSearchChange]);
  useEffect(() => {
    if (!focused || !cameraId) return;
    navigation.setParams({ openCameraId: undefined });
    onOpenIntent(cameraId, route.params?.returnTab);
  }, [cameraId, focused, navigation, onOpenIntent, route.params?.returnTab]);
  return <LiveGridScreen {...rest} key={`${scopeKey}:${route.params?.cameraHealth ?? ''}`}
    cameraHealth={route.params?.cameraHealth}
    onClearCameraHealth={() => navigation.setParams({ cameraHealth: undefined })}
    screenFocused={focused && !fullscreenOpen} />;
}

function CameraDetailRoute({ navigation, returnTab, ...props }: Omit<React.ComponentProps<typeof CameraDetailScreen>, 'onBack'> & {
  navigation: NativeStackNavigationProp<LiveStackParamList, 'CameraDetail'>;
  returnTab?: 'Home' | 'Alerts';
}) {
  const onBack = useCallback(() => {
    if (returnTab) navigation.getParent()?.navigate(returnTab);
    else navigation.goBack();
  }, [navigation, returnTab]);
  useFocusEffect(useCallback(() => {
    if (!returnTab) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { onBack(); return true; });
    return () => subscription.remove();
  }, [onBack, returnTab]));
  return <CameraDetailScreen {...props} onBack={onBack} />;
}

function LiveNetworkPreparation({ appActive }: { appActive: boolean }) {
  const { livePool, session: { accessToken } } = useServices();
  useFocusEffect(useCallback(() => {
    if (!appActive) {
      livePool.invalidateNetwork?.();
      return;
    }
    return livePool.beginNetworkPreparation?.();
  }, [livePool, accessToken, appActive]));
  return null;
}

// A DEFAULT export taking no props: everything comes from useServices(), so
// nothing can be threaded in wrong. navigation/tabs/LiveTab.tsx re-exports this
// default, and a named-only export would make that re-export undefined - the
// tab would silently keep its placeholder with every test still green.
export default function LiveNavigator() {
  const services = useServices();
  const { scope } = useScope();
  const authorityKey = JSON.stringify([
    services.session.principalId,
    services.session.tenantId,
    services.activeWorkspaceId,
    scope.kind,
    scope.kind === 'site' ? scope.siteId : null,
  ]);
  const authorityRef = useRef(authorityKey);
  authorityRef.current = authorityKey;
  const recordingsEnabled = useCapability('recordings');
  const state = useLiveCameras();
  const liveRefused = state.status === 'denied' || state.status === 'reauthenticate' || state.status === 'terms';
  const checkingForegroundAccess = services.checkingForegroundAccess === true;
  const liveBlocked = liveRefused || checkingForegroundAccess;
  const liveBlockedRef = useRef(liveBlocked);
  liveBlockedRef.current = liveBlocked;
  const [search, setSearch] = useState('');
  const [fullscreen, setFullscreen] = useState<{ camera: LiveCamera; key: string } | null>(null);
  const visibleFullscreen = !liveBlocked && fullscreen?.key === authorityKey ? fullscreen.camera : null;
  const openKnownCamera = useCallback((camera: LiveCamera) => {
    if (liveBlockedRef.current) return;
    returnTabRef.current = undefined;
    setFullscreen({ camera, key: authorityKey });
  }, [authorityKey]);
  // The overlay is a Modal beside the stack, so it has no navigation of its
  // own. LiveGrid is the stack's first screen and stays mounted underneath
  // everything, so its navigation object is always the current one.
  const navigationRef = useRef<LiveNavigation | null>(null);
  const returnTabRef = useRef<'Home' | 'Alerts' | undefined>(undefined);

  const cameras = state.data ?? [];

  // The grid's tiles stop streaming when the phone is put down and when a camera is
  // opened fullscreen, so watching one camera never leaves four more sockets running
  // behind it. AppState is read here rather than in the screen so the screen stays
  // pure props and testable without a platform module.
  const [appActive, setAppActive] = useState(() => isForeground(AppState.currentState));
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) =>
      setAppActive(isForeground(next)),
    );
    return () => subscription.remove();
  }, []);

  // A camera reached by deep link or notification is not in the loaded list, so it
  // has to be looked up. Never throws and never leaves the caller guessing: null
  // means "we could not find this camera", however that came about.
  const findCamera = useCallback(
    async (cameraId: string): Promise<LiveCamera | null> => {
      try {
        // Ask the live endpoint first: it is the ONLY place the agent id exists, and
        // the agent id is the one thing the video needs. Reading the flat camera row
        // instead - which is all this did before - produced a camera that could never
        // be played, and the overlay then told the owner "Live view not available"
        // about a perfectly streamable camera.
        const live = await services.api.getLiveGroups(services.session, undefined);
        // A live list that FAILED tells us nothing about this camera. Carrying on to
        // the detail row - which never carries an agent id - built a camera the app
        // then declared unstreamable, so a dropped request came out as "Live view not
        // available": a permanent-sounding answer, with nothing to press, about a
        // camera that plays perfectly once the list loads. Stop here instead, which is
        // the one path that offers Try again.
        if (!live.ok) return null;
        const match = projectLiveCameras(live.data, services.names).find(
          (row) => row.cameraId === cameraId || row.id === cameraId,
        );
        if (match) return match;
        // The list answered and this camera is not in it, so live view really is not
        // on offer. Still worth opening: the camera's name and place are honest even
        // when the stream is not, and the overlay says so plainly.
        const result = await services.api.getCameraDetail(services.session, cameraId);
        if (!result.ok) return null;
        return projectLiveCameras([result.data], services.names)[0] ?? null;
      } catch {
        return null;
      }
    },
    [services],
  );

  // What the owner is waiting on when the camera they pressed play on is not in the
  // loaded list. Two network round trips used to run with nothing whatsoever changing
  // on screen - no progress while they ran, and not a word when they came back with
  // nothing - so pressing play on a camera opened from a notification simply looked
  // like a phone that ignored the press.
  const [opening, setOpening] = useState<{ cameraId: string; failed: boolean; key: string } | null>(null);
  // Bumped by Close and by each new request, so a lookup the owner has already given
  // up on cannot throw a camera open on top of them when it finally answers.
  const openToken = useRef(0);
  const previousAuthority = useRef(authorityKey);
  useEffect(() => {
    if (previousAuthority.current === authorityKey && !liveBlocked) return;
    previousAuthority.current = authorityKey;
    openToken.current += 1;
    setOpening(null);
    setFullscreen(null);
  }, [authorityKey, liveBlocked]);

  const openLive = useCallback(
    async (cameraId: string) => {
      if (liveBlockedRef.current) return;
      const known = cameras.find((row) => row.cameraId === cameraId || row.id === cameraId);
      if (known) {
        setFullscreen({ camera: known, key: authorityKey });
        return;
      }
      const token = ++openToken.current;
      setOpening({ cameraId, failed: false, key: authorityKey });
      const found = await findCamera(cameraId);
      if (openToken.current !== token || authorityRef.current !== authorityKey || liveBlockedRef.current) return;
      if (found) {
        setOpening(null);
        setFullscreen({ camera: found, key: authorityKey });
        return;
      }
      setOpening({ cameraId, failed: true, key: authorityKey });
    },
    [authorityKey, cameras, findCamera],
  );

  const cancelOpening = useCallback(() => {
    openToken.current += 1;
    setOpening(null);
    const returnTab = returnTabRef.current;
    returnTabRef.current = undefined;
    if (returnTab) navigationRef.current?.getParent()?.navigate(returnTab);
  }, []);

  const visibleOpening = !liveBlocked && opening?.key === authorityKey ? opening : null;
  const openingCameraId = visibleOpening?.cameraId;
  const retryOpening = useCallback(() => {
    if (openingCameraId) void openLive(openingCameraId);
  }, [openLive, openingCameraId]);

  const closeFullscreen = useCallback(() => {
    setFullscreen(null);
    const returnTab = returnTabRef.current;
    returnTabRef.current = undefined;
    if (returnTab && navigationRef.current) {
      const parent = navigationRef.current.getParent();
      parent?.navigate(returnTab);
    }
  }, []);
  const openIntent = useCallback((cameraId: string, returnTab?: 'Home' | 'Alerts') => {
    returnTabRef.current = returnTab;
    setSearch('');
    void openLive(cameraId);
  }, [openLive]);
  const modalAnimation = useModalAnimationType('fade');

  return (
    <>
      <LiveNetworkPreparation appActive={appActive && !checkingForegroundAccess} />
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        <Stack.Screen name="LiveGrid">
          {({ navigation, route }: NativeStackScreenProps<LiveStackParamList, 'LiveGrid'>) => {
            navigationRef.current = navigation;
            return (
              <LiveGridRoute
                navigation={navigation}
                route={route}
                onOpenIntent={openIntent}
                scopeKey={authorityKey}
                appActive={appActive && !checkingForegroundAccess}
                fullscreenOpen={visibleFullscreen !== null}
                onOpenCamera={openKnownCamera}
                onReauthenticate={services.onRequestReauth}
                onRetry={state.reload}
                onSearchChange={setSearch}
                search={search}
                // Fullscreen is a Modal, not a pushed screen, so navigation focus never
                // changes when it opens - LiveGridRoute combines that with real focus.
                state={state}
              />
            );
          }}
        </Stack.Screen>

        <Stack.Screen name="CameraDetail">
          {({ navigation, route }: NativeStackScreenProps<LiveStackParamList, 'CameraDetail'>) => (
            <CameraDetailRoute
              navigation={navigation}
              returnTab={route.params.returnTab}
              cameraId={route.params.cameraId}
              // The detail endpoint's row carries no agent id, so on its own the
              // screen cannot tell a playable camera from an unplayable one. When
              // the tab's own list already holds this camera, hand it over so the
              // play control is offered only where it can actually lead somewhere.
              liveCamera={cameras.find(
                (row) => row.cameraId === route.params.cameraId || row.id === route.params.cameraId,
              )}
              onOpenLive={openLive}
              onOpenRecording={(recordingId: string) =>
                navigateAcrossTabs(navigation, 'More', 'RecordingPlayer', { recordingId })
              }
              onOpenAlert={(alertId: string) => navigateToTabScreen(navigation, 'Alerts', 'AlertDetail', {
                alertId, cameraOrigin: { cameraId: route.params.cameraId, returnTab: route.params.returnTab },
              })}
              onReauthenticate={services.onRequestReauth}
            />
          )}
        </Stack.Screen>
      </Stack.Navigator>

      {/* onRequestClose is what makes Android's hardware Back leave fullscreen
          instead of leaving the app. The body only mounts while the overlay is
          open, so no socket is opened until a camera is actually being watched. */}
      {!checkingForegroundAccess && <Modal animationType="fade" onRequestClose={closeFullscreen} visible={visibleFullscreen !== null}>
        {visibleFullscreen ? (
          <FullscreenLiveOverlay
            camera={visibleFullscreen}
            onClose={closeFullscreen}
            onOpenAlerts={() => {
              const camera = visibleFullscreen;
              returnTabRef.current = undefined;
              closeFullscreen();
              if (navigationRef.current) {
                // The camera travels with the jump. Without it, "Alerts" from one camera
                // opened the whole business's queue and the owner had no way to tell it
                // was not this camera's.
                navigateAcrossTabs(navigationRef.current, 'Alerts', 'AlertsList', {
                  cameraId: camera.cameraId,
                  ...cameraNameParam(camera),
                });
              }
            }}
            onOpenDetails={() => {
              const camera = visibleFullscreen;
              const returnTab = returnTabRef.current;
              returnTabRef.current = undefined;
              closeFullscreen();
              navigationRef.current?.navigate('CameraDetail', { cameraId: camera.cameraId, returnTab });
            }}
            // Undefined, not a no-op: MoreNavigator only registers the
            // Recordings screen when this account has recordings, so without
            // the capability this jump named a route that does not exist and
            // the button sat there doing nothing. Hidden instead.
            onOpenRecordings={
              recordingsEnabled
                ? () => {
                    const camera = visibleFullscreen;
                    returnTabRef.current = undefined;
                    closeFullscreen();
                    if (navigationRef.current) {
                      navigateAcrossTabs(navigationRef.current, 'More', 'Recordings', {
                        cameraId: camera.cameraId,
                        ...cameraNameParam(camera),
                      });
                    }
                  }
                : undefined
            }
          />
        ) : null}
      </Modal>}

      {/* Only ever on screen while a camera the tab does not already hold is being
          looked up, or after that lookup came back with nothing. */}
      {!checkingForegroundAccess && <Modal
        animationType={modalAnimation}
        onRequestClose={cancelOpening}
        transparent
        visible={visibleOpening !== null}
      >
        <OpeningLiveCard
          failed={visibleOpening?.failed === true}
          onClose={cancelOpening}
          onRetry={retryOpening}
        />
      </Modal>}
    </>
  );
}

function OpeningLiveCard({
  failed,
  onClose,
  onRetry,
}: {
  failed: boolean;
  onClose: () => void;
  onRetry: () => void;
}) {
  const theme = useTheme();
  const { t } = useTranslation('live');
  return (
    <View
      style={[
        styles.openingBackdrop,
        { backgroundColor: theme.color.scrim, padding: theme.spacing.lg },
      ]}
    >
      <View
        style={[
          styles.openingCard,
          {
            backgroundColor: theme.color.surface,
            borderRadius: theme.radius.lg,
            gap: theme.spacing.sm,
            padding: theme.spacing.md,
          },
        ]}
      >
        {failed ? (
          // What went wrong is not knowable from here - the camera may be gone, the
          // request may have failed, the connection may have dropped mid-way. What is
          // knowable is that the live view did not open and that trying again is worth
          // a press, so that is all this says.
          //
          // It does not say we could not reach the CAMERA, which is what it used to
          // say. Every failure on this path is the phone failing to load a list, and
          // an owner reading "we could not reach this camera" hears that their camera
          // is broken - a false alarm raised by the app about hardware that is very
          // likely fine.
          <ErrorState
            body={t('openingFailedBody')}
            onRetry={onRetry}
            title={t('openingFailedTitle')}
          />
        ) : (
          <View
            accessible
            accessibilityLiveRegion="polite"
            accessibilityRole="progressbar"
            style={{ alignItems: 'center', gap: theme.spacing.xs, padding: theme.spacing.lg }}
          >
            <ActivityIndicator color={theme.color.primary} />
            <Text
              style={{
                color: theme.color.text,
                fontFamily: theme.fontFamily.medium,
                fontSize: theme.fontSize.body,
              }}
            >
              {t('opening')}
            </Text>
          </View>
        )}
        <SecondaryButton label={t('close')} onPress={onClose} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  openingBackdrop: { alignItems: 'center', flex: 1, justifyContent: 'center' },
  openingCard: { alignSelf: 'stretch' },
});
