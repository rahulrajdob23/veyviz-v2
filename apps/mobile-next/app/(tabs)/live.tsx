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
import { MaterialIcons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import type { MobileLiveTarget } from '@veyviz/mobile-runtime';
import { api, liveCoordinator } from '../runtime';
import { useMobileSession } from '../../src/providers/SessionProvider';
import { useSelectedScope } from '../../src/providers/ScopeProvider';
import {
  canOpenLive,
  groupCamerasByZone,
  liveCameraDestination,
  liveFailureMessage,
  liveRowKey,
  type LiveCameraGroup,
} from '../../src/features/live/livePresentation';
import { LiveVideoSurface } from '../../src/features/live/LiveVideoSurface';
import { observeLiveStream } from '../../src/features/live/liveStreamStore';
import {
  LiveCameraTile,
  LiveGridHeader,
  LiveUnavailableSurface,
  LiveZoneHeader,
} from '../../src/ui/live/LiveGridPresentation';
import { colors, dimensions, radii, spacing, typography } from '../../src/ui/theme';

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
      // Section headers and rows that have just been replaced both arrive here
      // with no camera attached, so the list has to be filtered before anything
      // reads an identity off it.
      visibleCameras.current = viewableItems
        .map((entry) =>
          entry.isViewable ? (entry.item as MobileLiveTarget | undefined) : undefined,
        )
        .filter((camera): camera is MobileLiveTarget => camera !== undefined);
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

  /**
   * Rebuilding this array on every render gives the list a new identity each
   * time, and its viewability bookkeeping then reports positions that no longer
   * match the rows on screen. That is what crashed the Live tab: a viewability
   * pass asked for the key of a row that had just been replaced.
   */
  const sections = React.useMemo(
    () =>
      inventory.status === 'ready'
        ? inventory.groups.map((group) => ({ ...group, data: group.cameras }))
        : [],
    [inventory],
  );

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
      keyExtractor={liveRowKey}
      onViewableItemsChanged={onViewableItemsChanged}
      renderItem={({ item: camera }) => (
        <LiveCameraTile
          camera={camera}
          onOpen={
            canOpenLive(camera)
              ? () => router.push(liveCameraDestination(camera.identity.resourceId))
              : undefined
          }
        >
          {canOpenLive(camera) ? (
            <LiveVideoSurface
              cameraName={camera.location.cameraName}
              cameraResourceId={camera.identity.resourceId}
              style={styles.preview}
            />
          ) : (
            <LiveUnavailableSurface camera={camera} />
          )}
        </LiveCameraTile>
      )}
      renderSectionHeader={({ section }) => (
        <LiveZoneHeader
          cameras={section.cameras}
          floorName={section.floorName}
          zoneName={section.zoneName}
        />
      )}
      sections={sections}
      stickySectionHeadersEnabled={false}
      style={styles.container}
      ListHeaderComponent={<LiveGridHeader onRefresh={() => void loadInventory()} />}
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
      <View style={styles.stateCard}>
        {loading ? (
          <ActivityIndicator color={colors.primaryContainer} size="large" />
        ) : (
          <MaterialIcons
            color={title ? colors.textSecondary : colors.critical}
            name={title ? 'videocam-off' : 'error-outline'}
            size={32}
          />
        )}
        {title ? <Text style={styles.title}>{title}</Text> : null}
        <Text
          accessibilityLiveRegion="polite"
          style={loading || title ? styles.stateText : styles.errorText}
        >
          {message}
        </Text>
        {onRetry ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => void onRetry()}
            style={({ pressed }) => [styles.button, pressed && styles.pressed]}
          >
            <Text style={styles.buttonText}>{retryLabel}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { backgroundColor: colors.surfaceContainerLowest, flex: 1 },
  content: {
    alignSelf: 'center',
    maxWidth: dimensions.contentMaxWidth,
    padding: spacing.md,
    paddingBottom: spacing.xl,
    width: '100%',
  },
  centered: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerLowest,
    flex: 1,
    justifyContent: 'center',
    padding: spacing.lg,
  },
  stateCard: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: 1,
    gap: spacing.sm,
    maxWidth: dimensions.contentMaxWidth,
    padding: spacing.lg,
    width: '100%',
  },
  stateText: { ...typography.body, color: colors.textSecondary, textAlign: 'center' },
  errorText: { ...typography.bodyLarge, color: colors.critical, textAlign: 'center' },
  title: { ...typography.title, color: colors.textPrimary },
  button: {
    alignItems: 'center',
    backgroundColor: colors.primaryContainer,
    borderRadius: radii.lg,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.md,
  },
  buttonText: { ...typography.label, color: colors.onPrimaryContainer },
  pressed: { opacity: 0.72 },
  preview: { flex: 1 },
});
