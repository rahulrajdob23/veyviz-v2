import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import type { MobileLiveTarget } from '@veyviz/mobile-runtime';
import { api, liveCoordinator } from '../runtime';
import { useMobileSession } from '../../src/providers/SessionProvider';
import { useSelectedScope } from '../../src/providers/ScopeProvider';
import {
  canOpenLive,
  liveAvailabilityLabel,
  liveFailureMessage,
  liveSourceStatusLabel,
} from '../../src/features/live/livePresentation';
import { LiveVideoSurface } from '../../src/features/live/LiveVideoSurface';
import { observeLiveStream } from '../../src/features/live/liveStreamStore';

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

  if (state.status === 'loading')
    return (
      <View accessibilityLabel="Loading Live camera" style={styles.centered}>
        <ActivityIndicator size="large" />
        <Text style={styles.stateText}>Loading the selected camera.</Text>
      </View>
    );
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
  return (
    <View accessibilityLabel={`Live view ${camera.location.cameraName}`} style={styles.container}>
      <View style={styles.topBar}>
        <Pressable
          accessibilityLabel="Back"
          accessibilityRole="button"
          onPress={() => router.back()}
          style={styles.backButton}
        >
          <Text style={styles.backButtonText}>Back</Text>
        </Pressable>
        <View style={styles.titleBlock}>
          <Text numberOfLines={1} style={styles.title}>
            {camera.location.cameraName}
          </Text>
          {camera.location.zoneName || camera.location.floorName ? (
            <Text numberOfLines={1} style={styles.location}>
              {[camera.location.floorName, camera.location.zoneName].filter(Boolean).join(' · ')}
            </Text>
          ) : null}
        </View>
      </View>
      {canOpenLive(camera) ? (
        <LiveVideoSurface
          cameraName={camera.location.cameraName}
          cameraResourceId={camera.identity.resourceId}
          objectFit="contain"
          style={styles.player}
        />
      ) : (
        <View style={styles.player}>
          <Text style={styles.playerTitle}>{liveSourceStatusLabel(camera)}</Text>
          <Text style={styles.playerState}>{liveAvailabilityLabel(camera)}</Text>
        </View>
      )}
      <View style={styles.statusRow}>
        <Text style={styles.statusLabel}>Live status</Text>
        <Text style={styles.statusValue}>{liveSourceStatusLabel(camera)}</Text>
      </View>
      <View style={styles.statusRow}>
        <Text style={styles.statusLabel}>Availability</Text>
        <Text style={styles.statusValue}>{liveAvailabilityLabel(camera)}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { backgroundColor: '#050a13', flex: 1, padding: 16 },
  centered: {
    alignItems: 'center',
    backgroundColor: '#050a13',
    flex: 1,
    justifyContent: 'center',
    padding: 24,
  },
  stateText: { color: '#94a3b8', marginTop: 10 },
  errorText: { color: '#fca5a5', fontSize: 16, textAlign: 'center' },
  topBar: { alignItems: 'center', flexDirection: 'row', paddingBottom: 16, paddingTop: 8 },
  backButton: {
    borderColor: '#334155',
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  backButtonText: { color: '#e2e8f0', fontWeight: '600' },
  titleBlock: { flex: 1, marginLeft: 14 },
  title: { color: '#f8fafc', fontSize: 19, fontWeight: '700' },
  location: { color: '#94a3b8', marginTop: 2 },
  player: {
    alignItems: 'center',
    aspectRatio: 16 / 9,
    backgroundColor: '#0b1220',
    borderColor: '#1e293b',
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: 'center',
    padding: 24,
  },
  playerTitle: { color: '#f8fafc', fontSize: 20, fontWeight: '700' },
  playerState: { color: '#94a3b8', marginTop: 6 },
  coordinatorNotice: { color: '#64748b', marginTop: 12, textAlign: 'center' },
  statusRow: {
    alignItems: 'center',
    borderBottomColor: '#1e293b',
    borderBottomWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 16,
  },
  statusLabel: { color: '#94a3b8' },
  statusValue: { color: '#e2e8f0', fontWeight: '600' },
  primaryButton: {
    backgroundColor: '#2563eb',
    borderRadius: 9,
    marginTop: 16,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  primaryButtonText: { color: '#fff', fontWeight: '700' },
  secondaryButton: { marginTop: 10, paddingHorizontal: 20, paddingVertical: 10 },
  secondaryButtonText: { color: '#93c5fd', fontWeight: '600' },
});
