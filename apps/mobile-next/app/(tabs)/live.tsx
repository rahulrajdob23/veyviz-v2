import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  SectionList,
  StyleSheet,
  Text,
  View,
  type ViewToken,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import type { MobileLiveTarget } from '@veyviz/mobile-runtime';
import { api, liveCoordinator } from '../runtime';
import { useMobileSession } from '../../src/providers/SessionProvider';
import { useSelectedScope } from '../../src/providers/ScopeProvider';
import {
  canOpenLive,
  groupCamerasByZone,
  liveAvailabilityLabel,
  liveCameraDestination,
  liveFailureMessage,
  liveSourceStatusLabel,
  type LiveCameraGroup,
} from '../../src/features/live/livePresentation';
import { LiveVideoSurface } from '../../src/features/live/LiveVideoSurface';
import { observeLiveStream } from '../../src/features/live/liveStreamStore';

type LiveInventoryState =
  | { status: 'loading' }
  | { status: 'ready'; groups: LiveCameraGroup[] }
  | { status: 'error'; message: string };

export default function LiveTab() {
  const router = useRouter();
  const session = useMobileSession();
  const scope = useSelectedScope();
  const [inventory, setInventory] = React.useState<LiveInventoryState>({ status: 'loading' });
  const visibleCameras = React.useRef<MobileLiveTarget[]>([]);
  const focused = React.useRef(false);

  const publishVisible = React.useCallback((cameras: readonly MobileLiveTarget[]) => {
    void liveCoordinator.setVisibleCameras(
      'live_grid',
      cameras.map((camera) => ({
        camera: {
          resourceId: camera.identity.resourceId,
          cameraId: camera.identity.cameraId,
          agentId: camera.identity.agentId,
        },
        onRemoteStreamUrl: observeLiveStream(camera.identity.resourceId),
      })),
    );
  }, []);

  const onViewableItemsChanged = React.useRef(
    ({ viewableItems }: { viewableItems: Array<ViewToken<MobileLiveTarget>> }) => {
      visibleCameras.current = viewableItems
        .filter((entry) => entry.isViewable)
        .map((entry) => entry.item);
      if (focused.current) publishVisible(visibleCameras.current);
    },
  ).current;

  useFocusEffect(
    React.useCallback(() => {
      focused.current = true;
      publishVisible(visibleCameras.current);
      return () => {
        focused.current = false;
        void liveCoordinator.setVisibleCameras('live_grid', []);
      };
    }, [publishVisible]),
  );
  React.useEffect(() => {
    if (inventory.status === 'ready') return;
    visibleCameras.current = [];
    if (focused.current) publishVisible([]);
  }, [inventory.status, publishVisible]);

  const loadInventory = React.useCallback(async () => {
    if (session.status !== 'authenticated' || !scope.siteId) {
      setInventory({ status: 'error', message: 'Select a site to load Live cameras.' });
      return;
    }
    setInventory({ status: 'loading' });
    const result = await api.getLiveGroups(session.session, { siteId: scope.siteId });
    if (!result.ok) {
      setInventory({ status: 'error', message: liveFailureMessage(result.error) });
      return;
    }
    setInventory({ status: 'ready', groups: groupCamerasByZone(result.data) });
  }, [scope.siteId, session]);

  React.useEffect(() => {
    void loadInventory();
  }, [loadInventory]);

  if (inventory.status === 'loading') {
    return (
      <StateView
        label="Loading Live cameras"
        message="Loading Live cameras for the selected site."
        loading
      />
    );
  }
  if (inventory.status === 'error') {
    return (
      <StateView
        label="Live cameras unavailable"
        message={inventory.message}
        onRetry={loadInventory}
      />
    );
  }
  if (inventory.groups.length === 0) {
    return (
      <StateView
        label="No Live cameras"
        title="No Live cameras"
        message="No cameras are available for the selected site."
        retryLabel="Refresh"
        onRetry={loadInventory}
      />
    );
  }

  return (
    <SectionList
      contentContainerStyle={styles.content}
      keyExtractor={(camera) => camera.identity.resourceId}
      onViewableItemsChanged={onViewableItemsChanged}
      renderItem={({ item: camera }) => (
        <LiveCameraCard
          camera={camera}
          onOpen={() => router.push(liveCameraDestination(camera.identity.resourceId))}
        />
      )}
      renderSectionHeader={({ section }) =>
        section.zoneName || section.floorName ? (
          <View style={styles.groupHeading}>
            {section.zoneName ? <Text style={styles.groupTitle}>{section.zoneName}</Text> : null}
            {section.floorName ? (
              <Text style={styles.groupSubtitle}>{section.floorName}</Text>
            ) : null}
          </View>
        ) : null
      }
      sections={inventory.groups.map((group) => ({ ...group, data: group.cameras }))}
      stickySectionHeadersEnabled={false}
      style={styles.container}
      ListHeaderComponent={
        <View style={styles.headingRow}>
          <View>
            <Text style={styles.header}>Live</Text>
            <Text style={styles.subtitle}>Cameras for the selected site</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => void loadInventory()}
            style={styles.refresh}
          >
            <Text style={styles.refreshText}>Refresh</Text>
          </Pressable>
        </View>
      }
    />
  );
}

function StateView({
  label,
  title,
  message,
  loading,
  retryLabel = 'Retry',
  onRetry,
}: {
  label: string;
  title?: string;
  message: string;
  loading?: boolean;
  retryLabel?: string;
  onRetry?: () => Promise<void>;
}) {
  return (
    <View accessibilityLabel={label} style={styles.centered}>
      {loading ? <ActivityIndicator size="large" /> : null}
      {title ? <Text style={styles.title}>{title}</Text> : null}
      <Text style={loading || title ? styles.stateText : styles.errorText}>{message}</Text>
      {onRetry ? (
        <Pressable accessibilityRole="button" onPress={() => void onRetry()} style={styles.button}>
          <Text style={styles.buttonText}>{retryLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function LiveCameraCard({ camera, onOpen }: { camera: MobileLiveTarget; onOpen(): void }) {
  const openable = canOpenLive(camera);
  return (
    <View accessibilityLabel={`Live camera ${camera.location.cameraName}`} style={styles.card}>
      {openable ? (
        <LiveVideoSurface
          cameraName={camera.location.cameraName}
          cameraResourceId={camera.identity.resourceId}
          style={styles.preview}
        />
      ) : (
        <View style={styles.preview}>
          <Text style={styles.previewText}>{liveAvailabilityLabel(camera)}</Text>
        </View>
      )}
      <View style={styles.cardBody}>
        <View style={styles.cardHeading}>
          <Text numberOfLines={1} style={styles.cameraName}>
            {camera.location.cameraName}
          </Text>
          <Text style={camera.sourceStatus === 'online' ? styles.online : styles.status}>
            {liveSourceStatusLabel(camera)}
          </Text>
        </View>
        {camera.location.floorName || camera.location.zoneName ? (
          <Text numberOfLines={1} style={styles.location}>
            {[camera.location.floorName, camera.location.zoneName].filter(Boolean).join(' · ')}
          </Text>
        ) : null}
        <Text style={styles.availability}>{liveAvailabilityLabel(camera)}</Text>
        {openable ? (
          <Pressable accessibilityRole="button" onPress={onOpen} style={styles.openButton}>
            <Text style={styles.openButtonText}>Open Live</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { backgroundColor: '#0b1220', flex: 1 },
  content: { padding: 16, paddingBottom: 32 },
  centered: {
    alignItems: 'center',
    backgroundColor: '#0b1220',
    flex: 1,
    justifyContent: 'center',
    padding: 24,
  },
  stateText: { color: '#94a3b8', marginTop: 10, textAlign: 'center' },
  errorText: { color: '#fca5a5', fontSize: 16, textAlign: 'center' },
  title: { color: '#f8fafc', fontSize: 20, fontWeight: '700' },
  headingRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 18,
  },
  header: { color: '#f8fafc', fontSize: 28, fontWeight: '700' },
  subtitle: { color: '#94a3b8', marginTop: 3 },
  refresh: {
    borderColor: '#3b82f6',
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  refreshText: { color: '#93c5fd', fontWeight: '600' },
  button: {
    backgroundColor: '#2563eb',
    borderRadius: 9,
    marginTop: 16,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  buttonText: { color: '#fff', fontWeight: '700' },
  group: { marginBottom: 18 },
  groupHeading: { marginBottom: 8 },
  groupTitle: { color: '#f8fafc', fontSize: 18, fontWeight: '700' },
  groupSubtitle: { color: '#94a3b8', marginTop: 2 },
  card: {
    backgroundColor: '#111c2f',
    borderColor: '#23314b',
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 12,
    overflow: 'hidden',
  },
  preview: {
    alignItems: 'center',
    aspectRatio: 16 / 9,
    backgroundColor: '#050a13',
    justifyContent: 'center',
    padding: 16,
  },
  previewText: { color: '#64748b', textAlign: 'center' },
  cardBody: { padding: 14 },
  cardHeading: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  cameraName: { color: '#f8fafc', flex: 1, fontSize: 17, fontWeight: '700', marginRight: 12 },
  online: { color: '#86efac', fontSize: 12, fontWeight: '700' },
  status: { color: '#cbd5e1', fontSize: 12, fontWeight: '600' },
  location: { color: '#94a3b8', marginTop: 5 },
  availability: { color: '#cbd5e1', fontSize: 12, marginTop: 8 },
  openButton: {
    alignItems: 'center',
    backgroundColor: '#2563eb',
    borderRadius: 9,
    marginTop: 12,
    paddingVertical: 11,
  },
  openButtonText: { color: '#fff', fontWeight: '700' },
});
