import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { MobileRecordingDetail } from '@veyviz/contracts';
import { colors, dimensions, radii, spacing, typography } from '../theme';

export type RecordingDetailPresentationProps = Readonly<{
  detail: MobileRecordingDetail;
  media: React.ReactNode;
  onBack(): void;
  onOpenAlert?: () => void;
  onOpenCamera: () => void;
}>;

export function RecordingDetailPresentation({
  detail,
  media,
  onBack,
  onOpenAlert,
  onOpenCamera,
}: RecordingDetailPresentationProps) {
  const { width } = useWindowDimensions();
  const wide = width >= 700;
  const status = availability(detail.availability);
  const location = [detail.location.floorName, detail.location.siteName]
    .filter(Boolean)
    .join(' / ');

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        contentContainerStyle={[styles.content, wide && styles.contentWide]}
        style={styles.screen}
      >
        <View style={styles.header}>
          <Pressable
            accessibilityLabel="Back to Recordings"
            accessibilityRole="button"
            onPress={onBack}
            style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
          >
            <MaterialIcons color={colors.primary} name="arrow-back" size={24} />
          </Pressable>
          <View style={styles.headerCopy}>
            <Text style={styles.eyebrow}>RECORDING DETAIL</Text>
            <Text accessibilityRole="header" numberOfLines={2} style={styles.title}>
              {detail.location.cameraName}
            </Text>
          </View>
          <View accessibilityLabel={`Recording status ${status.label}`} style={styles.statusPill}>
            <View style={[styles.statusDot, { backgroundColor: status.color }]} />
            <Text numberOfLines={1} style={[styles.statusText, { color: status.color }]}>
              {status.label}
            </Text>
          </View>
        </View>

        {location ? (
          <View accessibilityLabel={`Recording location ${location}`} style={styles.breadcrumb}>
            <MaterialIcons color={colors.primary} name="corporate-fare" size={18} />
            <Text numberOfLines={2} style={styles.breadcrumbText}>
              {location}
            </Text>
          </View>
        ) : null}

        <View style={styles.mediaFrame}>{media}</View>

        <View style={[styles.layout, wide && styles.layoutWide]}>
          <View style={styles.metadataPanel}>
            <Text accessibilityRole="header" style={styles.sectionTitle}>
              Recording information
            </Text>
            <Info label="Camera" value={detail.location.cameraName} />
            <Info metadata label="Started" value={formatDate(detail.startedAt)} />
            <Info
              metadata
              label="Ended"
              value={detail.endedAt ? formatDate(detail.endedAt) : 'In progress'}
            />
            <Info metadata label="Duration" value={duration(detail)} />
            <Info label="Media" value={status.detail} last />
          </View>

          <View style={styles.actionsPanel}>
            <Text accessibilityRole="header" style={styles.sectionTitle}>
              Related context
            </Text>
            <Text style={styles.contextText}>
              Jump to the camera this clip came from, or to the alert it was captured for.
            </Text>
            <Pressable
              accessibilityLabel={`Open camera ${detail.location.cameraName}`}
              accessibilityRole="button"
              onPress={onOpenCamera}
              style={({ pressed }) => [styles.action, pressed && styles.pressed]}
            >
              <MaterialIcons color={colors.primary} name="videocam" size={21} />
              <Text style={styles.actionText}>Open camera</Text>
              <MaterialIcons color={colors.onSurfaceVariant} name="chevron-right" size={22} />
            </Pressable>
            {onOpenAlert ? (
              <Pressable
                accessibilityLabel="Open related alert"
                accessibilityRole="button"
                onPress={onOpenAlert}
                style={({ pressed }) => [styles.action, pressed && styles.pressed]}
              >
                <MaterialIcons color={colors.warning} name="warning-amber" size={21} />
                <Text style={styles.actionText}>Related alert</Text>
                <MaterialIcons color={colors.onSurfaceVariant} name="chevron-right" size={22} />
              </Pressable>
            ) : null}
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

export function RecordingDetailState({
  kind,
  message,
  onBack,
  onRetry,
}: {
  kind: 'loading' | 'denied' | 'missing' | 'offline' | 'unavailable';
  message: string;
  onBack(): void;
  onRetry?: () => void;
}) {
  const icon = kind === 'denied' ? 'lock' : kind === 'missing' ? 'event-busy' : 'cloud-off';
  const title =
    kind === 'loading'
      ? 'Loading recording'
      : kind === 'denied'
        ? 'Access restricted'
        : kind === 'missing'
          ? 'Recording not found'
          : kind === 'offline'
            ? 'Connection unavailable'
            : 'Recording unavailable';
  return (
    <SafeAreaView
      accessibilityRole={kind === 'loading' ? undefined : 'alert'}
      style={styles.fullState}
    >
      {kind === 'loading' ? (
        <ActivityIndicator color={colors.primary} size="large" />
      ) : (
        <View style={styles.stateIcon}>
          <MaterialIcons
            color={kind === 'denied' ? colors.critical : colors.primary}
            name={icon}
            size={34}
          />
        </View>
      )}
      <Text style={styles.stateTitle}>{title}</Text>
      <Text accessibilityLiveRegion="polite" style={styles.stateBody}>
        {message}
      </Text>
      {onRetry && kind !== 'denied' && kind !== 'missing' ? (
        <Pressable
          accessibilityLabel="Retry recording detail"
          accessibilityRole="button"
          onPress={onRetry}
          style={styles.retryButton}
        >
          <MaterialIcons color={colors.onPrimaryContainer} name="refresh" size={18} />
          <Text style={styles.retryButtonText}>RETRY</Text>
        </Pressable>
      ) : null}
      <Pressable accessibilityRole="button" onPress={onBack} style={styles.backButton}>
        <Text style={styles.backText}>Back to Recordings</Text>
      </Pressable>
    </SafeAreaView>
  );
}

/** `metadata` switches the value to the monospaced face used for times and durations. */
function Info({
  label,
  value,
  last = false,
  metadata = false,
}: {
  label: string;
  value: string;
  last?: boolean;
  metadata?: boolean;
}) {
  return (
    <View style={[styles.info, last && styles.infoLast]}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text numberOfLines={3} style={[styles.infoValue, metadata && styles.infoValueMetadata]}>
        {value}
      </Text>
    </View>
  );
}

function availability(value: MobileRecordingDetail['availability']) {
  if (value === 'available')
    return { label: 'AVAILABLE', detail: 'Available', color: colors.success };
  if (value === 'partial')
    return { label: 'PARTIAL', detail: 'Partial recording', color: colors.warning };
  if (value === 'denied')
    return { label: 'RESTRICTED', detail: 'Access restricted', color: colors.critical };
  if (value === 'stale')
    return { label: 'STALE', detail: 'May be outdated', color: colors.warning };
  return { label: 'UNAVAILABLE', detail: 'Unavailable', color: colors.onSurfaceVariant };
}

function duration(recording: MobileRecordingDetail) {
  if (!recording.endedAt) return 'In progress';
  const millis = Date.parse(recording.endedAt) - Date.parse(recording.startedAt);
  if (!Number.isFinite(millis) || millis < 0) return 'Unavailable';
  const seconds = Math.floor(millis / 1_000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : 'Time unavailable';
}

const styles = StyleSheet.create({
  safeArea: { backgroundColor: colors.surfaceContainerLowest, flex: 1 },
  screen: { backgroundColor: colors.surfaceContainerLowest, flex: 1 },
  content: {
    alignSelf: 'center',
    gap: spacing.md,
    padding: spacing.md,
    paddingBottom: spacing.xl,
    width: '100%',
  },
  contentWide: { maxWidth: 900, paddingHorizontal: spacing.lg },
  header: { alignItems: 'center', flexDirection: 'row', gap: spacing.sm, minHeight: 58 },
  iconButton: {
    alignItems: 'center',
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    height: 48,
    justifyContent: 'center',
    width: 48,
  },
  headerCopy: { flex: 1, minWidth: 0 },
  eyebrow: { ...typography.label, color: colors.primary, fontSize: 10, letterSpacing: 1.3 },
  title: { ...typography.title, color: colors.onSurface },
  statusPill: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.xs,
    maxWidth: 130,
    minHeight: 34,
    paddingHorizontal: spacing.sm,
  },
  statusDot: { borderRadius: 4, height: 8, width: 8 },
  statusText: { ...typography.label, flexShrink: 1, fontSize: 9, fontWeight: '700' },
  breadcrumb: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.xs,
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.sm,
  },
  breadcrumbText: { ...typography.label, color: colors.onSurfaceVariant, flexShrink: 1 },
  mediaFrame: {
    aspectRatio: 16 / 9,
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: 1,
    overflow: 'hidden',
    width: '100%',
  },
  layout: { gap: spacing.md },
  layoutWide: { alignItems: 'flex-start', flexDirection: 'row' },
  metadataPanel: {
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    flex: 1,
    paddingHorizontal: spacing.md,
  },
  actionsPanel: {
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    flex: 1,
    gap: spacing.sm,
    padding: spacing.md,
  },
  sectionTitle: { ...typography.title, color: colors.onSurface, marginVertical: spacing.sm },
  info: {
    alignItems: 'flex-start',
    borderBottomColor: colors.borderMuted,
    borderBottomWidth: 1,
    flexDirection: 'row',
    gap: spacing.md,
    justifyContent: 'space-between',
    minHeight: 52,
    paddingVertical: spacing.sm,
  },
  infoLast: { borderBottomWidth: 0 },
  infoLabel: { ...typography.body, color: colors.onSurfaceVariant },
  infoValueMetadata: { ...typography.metadata, fontWeight: '700' },
  infoValue: {
    ...typography.body,
    color: colors.onSurface,
    flex: 1,
    fontWeight: '700',
    textAlign: 'right',
  },
  contextText: { ...typography.body, color: colors.onSurfaceVariant },
  action: {
    alignItems: 'center',
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.sm,
    minHeight: dimensions.actionHeight,
    paddingHorizontal: spacing.sm,
  },
  actionText: { ...typography.body, color: colors.onSurface, flex: 1, fontWeight: '700' },
  fullState: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerLowest,
    flex: 1,
    gap: spacing.sm,
    justifyContent: 'center',
    padding: spacing.lg,
  },
  stateIcon: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerHigh,
    borderRadius: radii.xl,
    height: 62,
    justifyContent: 'center',
    width: 62,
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
  backButton: {
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.sm,
  },
  backText: { ...typography.body, color: colors.primary, fontWeight: '700' },
  pressed: { opacity: 0.76 },
});
