import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import type { MobileLiveTarget } from '@veyviz/mobile-runtime';
import { api, liveCoordinator } from '../runtime';
import { useMobileSession } from '../../src/providers/SessionProvider';
import { useSelectedScope } from '../../src/providers/ScopeProvider';
import { canOpenLive, liveFailureMessage } from '../../src/features/live/livePresentation';
import { LiveVideoSurface } from '../../src/features/live/LiveVideoSurface';
import { observeLiveStream } from '../../src/features/live/liveStreamStore';
import {
  LiveFullscreenPresentation,
  LiveFullscreenUnavailable,
} from '../../src/ui/live/LiveFullscreenPresentation';
import { liveRecordingDestination } from '../../src/ui/live/liveControlPolicy';

type FullscreenState =
  | { status: 'loading' }
  | { status: 'ready'; camera: MobileLiveTarget }
  | { status: 'error'; message: string };

export default function LiveCameraScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ cameraResourceId?: string | string[] }>();
  const session = useMobileSession();
  const scope = useSelectedScope();
  const cameraResourceId = Array.isArray(params.cameraResourceId)
    ? params.cameraResourceId[0]
    : params.cameraResourceId;
  const [state, setState] = React.useState<FullscreenState>({ status: 'loading' });

  const load = React.useCallback(async () => {
    if (session.status !== 'authenticated' || !scope.siteId || !cameraResourceId) {
      setState({ status: 'error', message: 'This Live camera could not be opened.' });
      return;
    }
    setState({ status: 'loading' });
    const result = await api.getLiveGroups(session.session, { siteId: scope.siteId });
    if (!result.ok) {
      setState({ status: 'error', message: liveFailureMessage(result.error) });
      return;
    }
    const camera = result.data.find((item) => item.identity.resourceId === cameraResourceId);
    setState(
      camera
        ? { status: 'ready', camera }
        : { status: 'error', message: 'This camera is not available in the selected site.' },
    );
  }, [cameraResourceId, scope.siteId, session]);

  React.useEffect(() => {
    void load();
  }, [load]);

  React.useEffect(() => {
    if (state.status !== 'ready' || !canOpenLive(state.camera)) {
      void liveCoordinator.setVisibleCameras('fullscreen', []);
      return;
    }
    const camera = state.camera;
    void liveCoordinator.setVisibleCameras('fullscreen', [
      {
        camera: {
          resourceId: camera.identity.resourceId,
          cameraId: camera.identity.cameraId,
          agentId: camera.identity.agentId,
        },
        onRemoteStreamUrl: observeLiveStream(camera.identity.resourceId),
      },
    ]);
    return () => {
      void liveCoordinator.setVisibleCameras('fullscreen', []);
    };
  }, [state]);

  if (state.status === 'loading') {
    return (
      <View accessibilityLabel="Loading Live camera" style={styles.centered}>
        <ActivityIndicator size="large" />
        <Text style={styles.stateText}>Loading the selected camera.</Text>
      </View>
    );
  }
  if (state.status === 'error') {
    return (
      <View accessibilityLabel="Live camera unavailable" style={styles.centered}>
        <Text style={styles.errorText}>{state.message}</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => void load()}
          style={styles.primaryButton}
        >
          <Text style={styles.primaryButtonText}>Retry</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.back()}
          style={styles.secondaryButton}
        >
          <Text style={styles.secondaryButtonText}>Back</Text>
        </Pressable>
      </View>
    );
  }

  const camera = state.camera;
  const recordingsDestination = liveRecordingDestination(camera);
  return (
    <LiveFullscreenPresentation
      camera={camera}
      onBack={() => router.back()}
      onOpenRecordings={
        recordingsDestination ? () => router.push(recordingsDestination) : undefined
      }
    >
      {canOpenLive(camera) ? (
        <LiveVideoSurface
          cameraName={camera.location.cameraName}
          cameraResourceId={camera.identity.resourceId}
          objectFit="contain"
          style={styles.player}
        />
      ) : (
        <LiveFullscreenUnavailable camera={camera} />
      )}
    </LiveFullscreenPresentation>
  );
}

const styles = StyleSheet.create({
  centered: {
    alignItems: 'center',
    backgroundColor: '#0b0e11',
    flex: 1,
    justifyContent: 'center',
    padding: 24,
  },
  stateText: { color: '#c0c7d4', marginTop: 10 },
  errorText: { color: '#f85149', fontSize: 16, textAlign: 'center' },
  player: { flex: 1 },
  primaryButton: {
    backgroundColor: '#58a6ff',
    borderRadius: 8,
    marginTop: 16,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  primaryButtonText: { color: '#003a6b', fontWeight: '700' },
  secondaryButton: { marginTop: 10, paddingHorizontal: 20, paddingVertical: 10 },
  secondaryButtonText: { color: '#a2c9ff', fontWeight: '600' },
});
