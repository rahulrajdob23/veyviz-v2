// apps/mobile/src/redesign-v2/live/LiveNavigator.tsx
//
// The Live tab's stack, plus the fullscreen overlay. LiveGridScreen,
// CameraDetailScreen and FullscreenLiveScreen were each written, tested and
// committed with nothing that mounted them - the Live tab still rendered its
// placeholder. This file is that connection.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Image, Modal, StyleSheet, type AppStateStatus } from 'react-native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import type {
  NativeStackNavigationProp,
  NativeStackScreenProps,
} from '@react-navigation/native-stack';

import { useNativeSdPreview } from '../../native/hooks/useNativeSdPreview';
import { useScope } from '../state/ScopeContext';
import { useServices } from '../state/ServicesContext';
import { useResource, type LoaderResult } from '../state/useResource';
import { CameraDetailScreen } from './CameraDetailScreen';
import { FullscreenLiveScreen } from './FullscreenLiveScreen';
import { LiveGridScreen } from './LiveGridScreen';
import { projectLiveCameras, type LiveCamera } from './liveProjection';
import { decidePreview } from './previewPolicy';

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
  LiveGrid: undefined;
  CameraDetail: { cameraId: string };
};

const Stack = createNativeStackNavigator<LiveStackParamList>();

type LiveNavigation = NativeStackNavigationProp<LiveStackParamList, 'LiveGrid'>;

// Cross-tab targets live in the root param list, not in this stack, and
// routes.ts deliberately keeps those param lists out of each other - so the
// parent is reached through the same loose shape PlatesNavigator uses.
type NavigatesAcrossTabs = { getParent: () => unknown };

function navigateAcrossTabs(
  navigation: NavigatesAcrossTabs,
  tab: 'Alerts' | 'More',
  screen: string,
  params?: Record<string, string>,
) {
  const parent = navigation.getParent() as
    | { navigate: (name: string, params?: unknown) => void }
    | undefined;
  parent?.navigate('Tabs', { screen: tab, params: { screen, params } });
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
  onOpenRecordings: () => void;
  onOpenAlerts: () => void;
  onOpenDetails: () => void;
}) {
  const services = useServices();
  const [appActive, setAppActive] = useState(() => isForeground(AppState.currentState));
  // Bumped by Try again. It is a dependency of requestTicket, which the preview
  // hook watches, so a retry tears the failed socket down and builds a new one
  // rather than re-rendering the same dead session.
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

  const requestTicket = useCallback(
    () =>
      services.api.requestSdPreviewTicket(services.session, {
        agentId: camera.agentId ?? '',
        cameraId: camera.cameraId,
      }),
    // `attempt` is never read in the body. It is a dependency so that Try
    // again produces a new callback identity, which is what makes the preview
    // hook tear the failed socket down and build a fresh one instead of
    // re-rendering a session that is already dead.
    [services, camera.agentId, camera.cameraId, attempt],
  );

  const preview = useNativeSdPreview({
    active: decision.active,
    agentId: camera.agentId ?? undefined,
    apiBaseUrl: process.env.EXPO_PUBLIC_API_BASE_URL,
    cameraId: camera.cameraId,
    requestTicket,
  });

  return (
    <FullscreenLiveScreen
      camera={{ name: camera.name, location: camera.location }}
      // Straight from the socket. 'idle'/'connecting' read as Connecting,
      // 'stale' as Recovering, 'unavailable' as Camera unavailable - so the
      // screen never claims a frame arrived when none did.
      feedStatus={preview.status}
      decision={decision}
      onClose={onClose}
      onOpenAlerts={onOpenAlerts}
      onOpenDetails={onOpenDetails}
      onOpenRecordings={onOpenRecordings}
      onRetry={() => setAttempt((previous) => previous + 1)}
      // Only a frame that actually arrived is drawn. With none, the screen
      // falls through to its own status pill rather than a blank black card.
      videoSurface={
        preview.imageUri ? (
          <Image
            accessibilityIgnoresInvertColors
            resizeMode="contain"
            source={{ uri: preview.imageUri }}
            style={StyleSheet.absoluteFill}
          />
        ) : undefined
      }
    />
  );
}

// A DEFAULT export taking no props: everything comes from useServices(), so
// nothing can be threaded in wrong. navigation/tabs/LiveTab.tsx re-exports this
// default, and a named-only export would make that re-export undefined - the
// tab would silently keep its placeholder with every test still green.
export default function LiveNavigator() {
  const services = useServices();
  const state = useLiveCameras();
  const [search, setSearch] = useState('');
  const [fullscreen, setFullscreen] = useState<LiveCamera | null>(null);
  // The overlay is a Modal beside the stack, so it has no navigation of its
  // own. LiveGrid is the stack's first screen and stays mounted underneath
  // everything, so its navigation object is always the current one.
  const navigationRef = useRef<LiveNavigation | null>(null);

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

  // Memoised so a tile's own useMemo over it keeps a stable identity; a new function
  // each render would tear down and rebuild every preview socket on every render.
  const requestTicket = useCallback(
    (camera: LiveCamera) =>
      services.api.requestSdPreviewTicket(services.session, {
        agentId: camera.agentId ?? '',
        cameraId: camera.cameraId,
      }),
    [services],
  );

  const openLive = useCallback(
    async (cameraId: string) => {
      const known = cameras.find((row) => row.cameraId === cameraId || row.id === cameraId);
      if (known) {
        setFullscreen(known);
        return;
      }
      // A camera reached by deep link or notification is not in the loaded
      // list, so its agent id - the thing the stream needs - has to be
      // fetched before the overlay can be honest about whether it can stream.
      const result = await services.api.getCameraDetail(services.session, cameraId);
      if (result.ok) setFullscreen(projectLiveCameras([result.data], services.names)[0] ?? null);
    },
    [cameras, services],
  );

  const closeFullscreen = useCallback(() => setFullscreen(null), []);

  return (
    <>
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        <Stack.Screen name="LiveGrid">
          {({ navigation }: NativeStackScreenProps<LiveStackParamList, 'LiveGrid'>) => {
            navigationRef.current = navigation;
            return (
              <LiveGridScreen
                apiBaseUrl={process.env.EXPO_PUBLIC_API_BASE_URL}
                appActive={appActive}
                filterActive={false}
                onOpenCamera={setFullscreen}
                // The filter sheet is screen D4, which the design marks as a
                // later batch and no plan has built. Opening an empty sheet
                // would be worse than not opening one, so the entry point is
                // inert here and filterActive stays false rather than
                // claiming a filter is applied.
                onOpenFilter={() => undefined}
                onReauthenticate={services.onRequestReauth}
                onRetry={state.reload}
                onSearchChange={setSearch}
                requestTicket={requestTicket}
                search={search}
                // Fullscreen is a Modal, not a pushed screen, so navigation focus never
                // changes when it opens. Saying so here is what stops the tiles behind
                // it from holding sockets nobody is watching.
                screenFocused={fullscreen === null}
                state={state}
              />
            );
          }}
        </Stack.Screen>

        <Stack.Screen name="CameraDetail">
          {({ navigation, route }: NativeStackScreenProps<LiveStackParamList, 'CameraDetail'>) => (
            <CameraDetailScreen
              cameraId={route.params.cameraId}
              onBack={() => navigation.goBack()}
              onOpenLive={openLive}
              onOpenRecording={(recordingId: string) =>
                navigateAcrossTabs(navigation, 'More', 'RecordingPlayer', { recordingId })
              }
              onReauthenticate={services.onRequestReauth}
            />
          )}
        </Stack.Screen>
      </Stack.Navigator>

      {/* onRequestClose is what makes Android's hardware Back leave fullscreen
          instead of leaving the app. The body only mounts while the overlay is
          open, so no socket is opened until a camera is actually being watched. */}
      <Modal animationType="fade" onRequestClose={closeFullscreen} visible={fullscreen !== null}>
        {fullscreen ? (
          <FullscreenLiveOverlay
            camera={fullscreen}
            onClose={closeFullscreen}
            onOpenAlerts={() => {
              closeFullscreen();
              if (navigationRef.current) {
                navigateAcrossTabs(navigationRef.current, 'Alerts', 'AlertsList');
              }
            }}
            onOpenDetails={() => {
              const camera = fullscreen;
              closeFullscreen();
              navigationRef.current?.navigate('CameraDetail', { cameraId: camera.cameraId });
            }}
            onOpenRecordings={() => {
              closeFullscreen();
              if (navigationRef.current) {
                navigateAcrossTabs(navigationRef.current, 'More', 'Recordings');
              }
            }}
          />
        ) : null}
      </Modal>
    </>
  );
}
