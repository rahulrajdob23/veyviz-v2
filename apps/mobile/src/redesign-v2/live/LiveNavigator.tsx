// apps/mobile/src/redesign-v2/live/LiveNavigator.tsx
//
// The Live tab's stack, plus the fullscreen overlay. LiveGridScreen,
// CameraDetailScreen and FullscreenLiveScreen were each written, tested and
// committed with nothing that mounted them - the Live tab still rendered its
// placeholder. This file is that connection.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Modal, StyleSheet, type AppStateStatus } from 'react-native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import type {
  NativeStackNavigationProp,
  NativeStackScreenProps,
} from '@react-navigation/native-stack';

import { RawLiveVideoView } from '../../native/media/NativeLiveVideoSurface';
import { useScope } from '../state/ScopeContext';
import { useServices } from '../state/ServicesContext';
import { useResource, type LoaderResult } from '../state/useResource';
import { CameraDetailScreen } from './CameraDetailScreen';
import { FullscreenLiveScreen } from './FullscreenLiveScreen';
import { LiveGridScreen } from './LiveGridScreen';
import { projectLiveCameras, UNNAMED_CAMERA_LABEL, type LiveCamera } from './liveProjection';
import { decidePreview } from './previewPolicy';
import { useLiveVideoSession } from './useLiveVideoSession';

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
  return name && name !== UNNAMED_CAMERA_LABEL ? { cameraName: name } : {};
}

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
      camera={{ name: camera.name, location: camera.location }}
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
      // Only a stream that actually arrived is drawn. With none, the screen falls
      // through to its own status pill rather than a blank black card.
      videoSurface={
        session.streamUrl ? (
          <RawLiveVideoView
            objectFit="contain"
            streamUrl={session.streamUrl}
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

  const openLive = useCallback(
    async (cameraId: string) => {
      const known = cameras.find((row) => row.cameraId === cameraId || row.id === cameraId);
      if (known) {
        setFullscreen(known);
        return;
      }
      // A camera reached by deep link or notification is not in the loaded list, so
      // it has to be looked up. Ask the live endpoint first: it is the ONLY place the
      // agent id exists, and the agent id is the one thing the video needs. Reading
      // the flat camera row instead - which is all this did before - produced a camera
      // that could never be played, and the overlay then told the owner "Live view not
      // available" about a perfectly streamable camera.
      const live = await services.api.getLiveGroups(services.session, undefined);
      if (live.ok) {
        const match = projectLiveCameras(live.data, services.names).find(
          (row) => row.cameraId === cameraId || row.id === cameraId,
        );
        if (match) {
          setFullscreen(match);
          return;
        }
      }
      // Still worth opening: the camera's name and place are honest even when the
      // stream is not on offer, and the overlay says so plainly.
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
                appActive={appActive}
                onOpenCamera={setFullscreen}
                onReauthenticate={services.onRequestReauth}
                onRetry={state.reload}
                onSearchChange={setSearch}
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
              // The detail endpoint's row carries no agent id, so on its own the
              // screen cannot tell a playable camera from an unplayable one. When
              // the tab's own list already holds this camera, hand it over so the
              // play control is offered only where it can actually lead somewhere.
              liveCamera={cameras.find(
                (row) => row.cameraId === route.params.cameraId || row.id === route.params.cameraId,
              )}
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
              const camera = fullscreen;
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
              const camera = fullscreen;
              closeFullscreen();
              navigationRef.current?.navigate('CameraDetail', { cameraId: camera.cameraId });
            }}
            onOpenRecordings={() => {
              const camera = fullscreen;
              closeFullscreen();
              if (navigationRef.current) {
                navigateAcrossTabs(navigationRef.current, 'More', 'Recordings', {
                  cameraId: camera.cameraId,
                  ...cameraNameParam(camera),
                });
              }
            }}
          />
        ) : null}
      </Modal>
    </>
  );
}
