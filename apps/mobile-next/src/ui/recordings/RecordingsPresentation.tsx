import React from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import type { MobileRecordingSummary } from '@veyviz/contracts';
import type { RecordingWindow } from '../../features/recordings/recordingPresentation';
import { colors, dimensions, radii, spacing, typography } from '../theme';

export type RecordingFailureKind = 'denied' | 'offline' | 'unavailable';

export type RecordingCameraOption = Readonly<{ resourceId: string; name: string }>;

export type RecordingsPresentationProps = Readonly<{
  rows: readonly MobileRecordingSummary[];
  siteLabel: string;
  window: RecordingWindow;
  cameraResourceId: string | null;
  cameraOptions: readonly RecordingCameraOption[];
  refreshing: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  failure?: { kind: RecordingFailureKind; message: string };
  onWindowChange(value: RecordingWindow): void;
  onCameraChange(resourceId: string | null): void;
  onOpenRecording(recordingId: string): void;
  onRefresh(): void;
  onRetry(): void;
  onLoadMore(): void;
  renderThumbnail(recording: MobileRecordingSummary): React.ReactNode;
}>;

export function RecordingsPresentation(props: RecordingsPresentationProps) {
  const { width } = useWindowDimensions();
  const columns = width >= 760 ? 2 : 1;

  // These screens are tab scenes. The tab layout pads for the status bar and the
  // tab bar covers the bottom, so a safe-area wrapper here only double-inset the
  // header and left a 48dp dead band above the tab bar.
  return (
    <View style={styles.safeArea}>
      <FlatList
        key={`recordings-${columns}`}
        accessibilityLabel="Recordings browser"
        contentContainerStyle={[styles.content, width >= 760 && styles.contentWide]}
        columnWrapperStyle={columns > 1 ? styles.columns : undefined}
        data={[...props.rows]}
        keyExtractor={(item) => item.recordingId}
        numColumns={columns}
        refreshControl={
          <RefreshControl
            refreshing={props.refreshing}
            tintColor={colors.primary}
            onRefresh={props.onRefresh}
          />
        }
        ListHeaderComponent={<RecordingsHeader {...props} />}
        renderItem={({ item }) => (
          <RecordingCard
            item={item}
            wide={columns > 1}
            onPress={() => props.onOpenRecording(item.recordingId)}
            thumbnail={props.renderThumbnail(item)}
          />
        )}
        ListEmptyComponent={
          props.failure ? (
            <RecordingState
              kind={props.failure.kind}
              message={props.failure.message}
              onRetry={props.onRetry}
            />
          ) : (
            <RecordingState
              kind="empty"
              message="No recordings match this camera and time range."
            />
          )
        }
        ListFooterComponent={
          props.hasMore ? (
            <Pressable
              accessibilityLabel="Load more recordings"
              accessibilityRole="button"
              disabled={props.loadingMore}
              onPress={props.onLoadMore}
              style={({ pressed }) => [
                styles.loadMore,
                pressed && styles.pressed,
                props.loadingMore && styles.disabled,
              ]}
            >
              {props.loadingMore ? (
                <ActivityIndicator color={colors.primary} />
              ) : (
                <MaterialIcons color={colors.primary} name="expand-more" size={20} />
              )}
              <Text style={styles.loadMoreText}>
                {props.loadingMore ? 'LOADING' : 'LOAD MORE RECORDINGS'}
              </Text>
            </Pressable>
          ) : null
        }
      />
    </View>
  );
}

function RecordingsHeader(props: RecordingsPresentationProps) {
  return (
    <View style={styles.header}>
      <View style={styles.headingRow}>
        <View style={styles.headingCopy}>
          <Text style={styles.eyebrow}>RECORDED VIDEO</Text>
          <Text accessibilityRole="header" style={styles.heading}>
            Recordings
          </Text>
          <Text numberOfLines={2} style={styles.siteLabel}>
            {props.siteLabel}
          </Text>
        </View>
        <View accessibilityLabel="Private authorized footage" style={styles.privatePill}>
          <MaterialIcons color={colors.success} name="lock" size={16} />
          <Text style={styles.privateText}>PRIVATE</Text>
        </View>
      </View>

      <Text style={styles.filterLabel}>TIME RANGE</Text>
      <ScrollView
        contentContainerStyle={styles.chips}
        horizontal
        showsHorizontalScrollIndicator={false}
      >
        {(['24h', '7d', 'all'] as const).map((value) => (
          <FilterChip
            key={value}
            label={value === '24h' ? 'Last 24h' : value === '7d' ? 'Last 7 days' : 'All time'}
            selected={props.window === value}
            onPress={() => props.onWindowChange(value)}
          />
        ))}
      </ScrollView>

      {props.cameraOptions.length > 0 || props.cameraResourceId ? (
        <>
          <Text style={styles.filterLabel}>CAMERA</Text>
          <ScrollView
            contentContainerStyle={styles.chips}
            horizontal
            showsHorizontalScrollIndicator={false}
          >
            <FilterChip
              label="All cameras"
              selected={!props.cameraResourceId}
              onPress={() => props.onCameraChange(null)}
            />
            {props.cameraOptions.map((camera) => (
              <FilterChip
                key={camera.resourceId}
                label={camera.name}
                selected={props.cameraResourceId === camera.resourceId}
                onPress={() => props.onCameraChange(camera.resourceId)}
              />
            ))}
            {props.cameraResourceId &&
            !props.cameraOptions.some((camera) => camera.resourceId === props.cameraResourceId) ? (
              <FilterChip label="Selected camera" selected onPress={() => undefined} />
            ) : null}
          </ScrollView>
        </>
      ) : null}

      {props.failure && props.rows.length > 0 ? (
        <View accessibilityRole="alert" style={styles.inlineFailure}>
          <MaterialIcons color={colors.warning} name="cloud-off" size={20} />
          <Text style={styles.inlineFailureText}>{props.failure.message}</Text>
          <Pressable accessibilityRole="button" onPress={props.onRetry} style={styles.retryLink}>
            <Text style={styles.retryLinkText}>RETRY</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

function FilterChip({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityLabel={`${label} recording filter`}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        selected && styles.chipSelected,
        pressed && styles.pressed,
      ]}
    >
      <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{label}</Text>
    </Pressable>
  );
}

function RecordingCard({
  item,
  wide,
  thumbnail,
  onPress,
}: {
  item: MobileRecordingSummary;
  wide: boolean;
  thumbnail: React.ReactNode;
  onPress(): void;
}) {
  const location = [item.location.floorName, item.location.siteName].filter(Boolean).join(' / ');
  const state = availability(item.availability);
  return (
    <Pressable
      accessibilityLabel={`Open ${item.location.cameraName} recording from ${formatDate(item.startedAt)}`}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        wide && styles.cardWide,
        { borderLeftColor: state.color },
        pressed && styles.pressed,
      ]}
    >
      <View style={styles.thumbnailFrame}>{thumbnail}</View>
      <View style={styles.cardCopy}>
        <View style={styles.cardTitleRow}>
          <Text numberOfLines={2} style={styles.cameraName}>
            {item.location.cameraName}
          </Text>
          <MaterialIcons color={colors.onSurfaceVariant} name="chevron-right" size={22} />
        </View>
        {location ? (
          <Text numberOfLines={2} style={styles.location}>
            {location}
          </Text>
        ) : null}
        <Text style={styles.timestamp}>{formatDate(item.startedAt)}</Text>
        <View style={styles.cardFooter}>
          <View style={[styles.statusDot, { backgroundColor: state.color }]} />
          <Text style={[styles.statusText, { color: state.color }]}>{state.label}</Text>
          <Text style={styles.duration}>{duration(item)}</Text>
        </View>
      </View>
    </Pressable>
  );
}

export function RecordingsLoadingState() {
  return (
    <View accessibilityLabel="Loading recordings" style={styles.fullState}>
      <ActivityIndicator color={colors.primary} size="large" />
      <Text style={styles.stateBody}>Loading authorized recordings...</Text>
    </View>
  );
}

export function RecordingsScopeState({ message }: { message: string }) {
  return (
    <View accessibilityRole="alert" style={styles.fullState}>
      <MaterialIcons color={colors.warning} name="location-off" size={36} />
      <Text style={styles.stateTitle}>Select a site</Text>
      <Text style={styles.stateBody}>{message}</Text>
    </View>
  );
}

function RecordingState({
  kind,
  message,
  onRetry,
}: {
  kind: RecordingFailureKind | 'empty';
  message: string;
  onRetry?: () => void;
}) {
  const icon = kind === 'denied' ? 'lock' : kind === 'empty' ? 'video-library' : 'cloud-off';
  const title =
    kind === 'denied'
      ? 'Access restricted'
      : kind === 'empty'
        ? 'No recordings found'
        : kind === 'offline'
          ? 'Connection unavailable'
          : 'Recordings unavailable';
  return (
    <View accessibilityRole={kind === 'empty' ? undefined : 'alert'} style={styles.stateCard}>
      <View style={styles.stateIcon}>
        <MaterialIcons
          color={kind === 'denied' ? colors.critical : colors.primary}
          name={icon}
          size={32}
        />
      </View>
      <Text style={styles.stateTitle}>{title}</Text>
      <Text style={styles.stateBody}>{message}</Text>
      {onRetry && kind !== 'denied' ? (
        <Pressable
          accessibilityLabel="Retry recordings"
          accessibilityRole="button"
          onPress={onRetry}
          style={styles.retryButton}
        >
          <MaterialIcons color={colors.onPrimaryContainer} name="refresh" size={18} />
          <Text style={styles.retryButtonText}>RETRY</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function availability(value: MobileRecordingSummary['availability']) {
  if (value === 'available') return { label: 'AVAILABLE', color: colors.success };
  if (value === 'partial') return { label: 'PARTIAL', color: colors.warning };
  if (value === 'denied') return { label: 'ACCESS RESTRICTED', color: colors.critical };
  if (value === 'stale') return { label: 'MAY BE OUTDATED', color: colors.warning };
  return { label: 'UNAVAILABLE', color: colors.onSurfaceVariant };
}

function duration(recording: MobileRecordingSummary) {
  if (!recording.endedAt) return 'In progress';
  const millis = Date.parse(recording.endedAt) - Date.parse(recording.startedAt);
  if (!Number.isFinite(millis) || millis < 0) return 'Duration unavailable';
  const seconds = Math.floor(millis / 1_000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : 'Time unavailable';
}

const styles = StyleSheet.create({
  safeArea: { backgroundColor: colors.surfaceContainerLowest, flex: 1 },
  content: {
    alignSelf: 'center',
    gap: spacing.md,
    padding: spacing.md,
    paddingBottom: spacing.xl,
    width: '100%',
  },
  contentWide: { maxWidth: 980, paddingHorizontal: spacing.lg },
  columns: { gap: spacing.md },
  header: { gap: spacing.sm, marginBottom: spacing.xs },
  headingRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
    justifyContent: 'space-between',
  },
  headingCopy: { flex: 1 },
  eyebrow: { ...typography.label, color: colors.primary, fontSize: 10, letterSpacing: 1.3 },
  heading: { ...typography.headline, color: colors.onSurface },
  siteLabel: { ...typography.body, color: colors.onSurfaceVariant, marginTop: 2 },
  privatePill: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.xs,
    minHeight: 36,
    paddingHorizontal: spacing.sm,
  },
  privateText: { ...typography.label, color: colors.success, fontSize: 10, fontWeight: '700' },
  filterLabel: {
    ...typography.label,
    color: colors.onSurfaceVariant,
    fontSize: 10,
    marginTop: spacing.xs,
  },
  chips: { gap: spacing.xs, paddingRight: spacing.sm },
  chip: {
    alignItems: 'center',
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.sm,
  },
  chipSelected: { backgroundColor: colors.surfaceContainerHigh, borderColor: colors.primary },
  chipText: { ...typography.label, color: colors.onSurfaceVariant },
  chipTextSelected: { color: colors.primary, fontWeight: '700' },
  inlineFailure: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.warning,
    borderLeftWidth: 3,
    flexDirection: 'row',
    gap: spacing.sm,
    padding: spacing.sm,
  },
  inlineFailureText: { ...typography.body, color: colors.onSurface, flex: 1 },
  retryLink: {
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.xs,
  },
  retryLinkText: { ...typography.label, color: colors.primary, fontWeight: '700' },
  card: {
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderLeftWidth: 4,
    borderRadius: radii.lg,
    borderWidth: 1,
    flex: 1,
    marginBottom: spacing.md,
    minWidth: 0,
    overflow: 'hidden',
  },
  cardWide: { maxWidth: '50%' },
  thumbnailFrame: {
    aspectRatio: 16 / 9,
    backgroundColor: colors.surfaceContainerLowest,
    overflow: 'hidden',
    width: '100%',
  },
  cardCopy: { gap: spacing.xs, padding: spacing.sm },
  cardTitleRow: { alignItems: 'center', flexDirection: 'row', gap: spacing.xs },
  cameraName: { ...typography.title, color: colors.onSurface, flex: 1 },
  location: { ...typography.body, color: colors.onSurfaceVariant },
  timestamp: { ...typography.label, color: colors.onSurfaceVariant, fontSize: 10 },
  cardFooter: {
    alignItems: 'center',
    borderTopColor: colors.borderMuted,
    borderTopWidth: 1,
    flexDirection: 'row',
    gap: spacing.xs,
    marginTop: spacing.xs,
    paddingTop: spacing.sm,
  },
  statusDot: { borderRadius: 4, height: 8, width: 8 },
  statusText: { ...typography.label, flex: 1, fontSize: 10, fontWeight: '700' },
  duration: { ...typography.label, color: colors.onSurface },
  loadMore: {
    alignItems: 'center',
    alignSelf: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
    justifyContent: 'center',
    minHeight: dimensions.actionHeight,
    paddingHorizontal: spacing.md,
  },
  loadMoreText: { ...typography.label, color: colors.primary, fontWeight: '700' },
  fullState: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerLowest,
    flex: 1,
    gap: spacing.sm,
    justifyContent: 'center',
    padding: spacing.lg,
  },
  stateCard: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    gap: spacing.sm,
    justifyContent: 'center',
    marginTop: spacing.sm,
    minHeight: 250,
    padding: spacing.lg,
  },
  stateIcon: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerHigh,
    borderRadius: radii.xl,
    height: 58,
    justifyContent: 'center',
    width: 58,
  },
  stateTitle: { ...typography.title, color: colors.onSurface, textAlign: 'center' },
  stateBody: {
    ...typography.body,
    color: colors.onSurfaceVariant,
    maxWidth: 360,
    textAlign: 'center',
  },
  retryButton: {
    alignItems: 'center',
    backgroundColor: colors.primary,
    borderRadius: radii.lg,
    flexDirection: 'row',
    gap: spacing.xs,
    justifyContent: 'center',
    minHeight: dimensions.actionHeight,
    paddingHorizontal: spacing.md,
  },
  retryButtonText: { ...typography.label, color: colors.onPrimaryContainer, fontWeight: '700' },
  pressed: { opacity: 0.76 },
  disabled: { opacity: 0.55 },
});
