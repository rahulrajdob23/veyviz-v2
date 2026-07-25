import React from 'react';
import { MaterialIcons } from '@expo/vector-icons';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { CameraHealthRow } from '../../features/camera/cameraDetailPolicy';
import type {
  CameraRecentAlert,
  CameraRecentRecording,
} from '../../features/camera/cameraRelatedItems';
import { StatusDot } from '../OperationalPrimitives';
import { colors, dimensions, radii, spacing, typography } from '../theme';

export type CameraRelatedState<T> =
  | { status: 'available'; rows: T[] }
  | { status: 'empty' | 'denied' | 'unavailable'; rows: [] };

export type CameraDetailPresentationProps = {
  cameraName: string;
  locationLabels: Array<string | undefined>;
  liveState: string;
  liveTone: CameraHealthRow['tone'];
  canOpenLive: boolean;
  openLiveLabel: React.ReactNode;
  healthRows: CameraHealthRow[];
  alerts: CameraRelatedState<CameraRecentAlert>;
  recordings?: CameraRelatedState<CameraRecentRecording>;
  onBack(): void;
  onOpenLive(): void;
  onOpenAlert(alertId: string): void;
  onOpenRecording(recordingId: string): void;
  onViewAlerts(): void;
  onViewRecordings?(): void;
};

export function CameraDetailPresentation({
  cameraName,
  locationLabels,
  liveState,
  liveTone,
  canOpenLive,
  openLiveLabel,
  healthRows,
  alerts,
  recordings,
  onBack,
  onOpenLive,
  onOpenAlert,
  onOpenRecording,
  onViewAlerts,
  onViewRecordings,
}: CameraDetailPresentationProps) {
  const { width } = useWindowDimensions();
  const wide = width >= 700;
  const location = locationLabels.filter(isPresent).join(' > ');

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        contentContainerStyle={[styles.content, wide && styles.contentWide]}
        style={styles.screen}
      >
        <View style={styles.header}>
          <Pressable
            accessibilityLabel="Back"
            accessibilityRole="button"
            onPress={onBack}
            style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
          >
            <MaterialIcons color={colors.primary} name="arrow-back" size={24} />
          </Pressable>
          <View style={styles.headerTitle}>
            <Text style={styles.eyebrow}>CAMERA DETAIL</Text>
            <Text accessibilityRole="header" numberOfLines={2} style={styles.title}>
              {cameraName}
            </Text>
          </View>
          <StatusPill label={liveState} tone={liveTone} />
        </View>

        {location ? (
          <View accessibilityLabel={`Camera location ${location}`} style={styles.breadcrumb}>
            <MaterialIcons color={colors.primary} name="domain" size={18} />
            <Text numberOfLines={2} style={styles.breadcrumbText}>
              {location}
            </Text>
          </View>
        ) : null}

        <View style={[styles.hero, wide && styles.heroWide]}>
          <View style={styles.heroIdentity}>
            <View style={styles.cameraGlyph}>
              <MaterialIcons color={colors.primary} name="videocam" size={34} />
            </View>
            <View style={styles.heroCopy}>
              <Text style={styles.heroLabel}>SECURE LIVE VIEW</Text>
              <Text style={styles.heroTitle}>{cameraName}</Text>
              <Text style={styles.heroDescription}>
                {canOpenLive
                  ? 'Open the authorized stream for the current camera.'
                  : 'Live viewing is unavailable for this camera.'}
              </Text>
            </View>
          </View>
          {canOpenLive ? (
            <Pressable
              accessibilityLabel={`Open Live for ${cameraName}`}
              accessibilityRole="button"
              onPress={onOpenLive}
              style={({ pressed }) => [styles.liveButton, pressed && styles.pressed]}
            >
              <MaterialIcons color={colors.onPrimaryContainer} name="fullscreen" size={22} />
              <Text style={styles.liveButtonText}>{openLiveLabel}</Text>
            </Pressable>
          ) : null}
        </View>

        <View accessibilityLabel="Camera related views" style={styles.contextActions}>
          <ContextAction icon="warning-amber" label="Alerts" onPress={onViewAlerts} />
          {recordings && onViewRecordings ? (
            <ContextAction icon="history" label="Recordings" onPress={onViewRecordings} />
          ) : null}
        </View>

        <Section title="Camera health" icon="sensors">
          <View style={styles.healthCard}>
            {healthRows.map((row, index) => (
              <View
                key={row.label}
                style={[styles.healthRow, index === healthRows.length - 1 && styles.lastRow]}
              >
                <Text style={styles.rowLabel}>{row.label}</Text>
                <Text style={row.tone === 'warning' ? styles.warningValue : styles.rowValue}>
                  {row.value}
                </Text>
              </View>
            ))}
          </View>
        </Section>

        <Section
          actionLabel="View all"
          icon="warning-amber"
          onAction={onViewAlerts}
          title="Recent alerts"
        >
          <RelatedAlerts onOpen={onOpenAlert} state={alerts} />
        </Section>

        {recordings ? (
          <Section
            actionLabel={onViewRecordings ? 'View all' : undefined}
            icon="history"
            onAction={onViewRecordings}
            title="Recent recordings"
          >
            <RelatedRecordings onOpen={onOpenRecording} state={recordings} />
          </Section>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

export function CameraDetailStateView({
  kind,
  message,
  onBack,
  onRetry,
}: {
  kind: 'loading' | 'error';
  message: string;
  onBack?: () => void;
  onRetry?: () => void;
}) {
  return (
    <SafeAreaView
      accessibilityLabel={
        kind === 'loading' ? 'Loading camera details' : 'Camera details unavailable'
      }
      style={styles.stateView}
    >
      {kind === 'loading' ? (
        <ActivityIndicator color={colors.primary} size="large" />
      ) : (
        <MaterialIcons color={colors.warning} name="videocam-off" size={34} />
      )}
      <Text
        accessibilityLiveRegion="polite"
        style={kind === 'error' ? styles.stateError : styles.stateMessage}
      >
        {message}
      </Text>
      {onRetry ? (
        <Pressable accessibilityRole="button" onPress={onRetry} style={styles.liveButton}>
          <Text style={styles.liveButtonText}>Retry</Text>
        </Pressable>
      ) : null}
      {onBack ? (
        <Pressable accessibilityRole="button" onPress={onBack} style={styles.stateBack}>
          <Text style={styles.stateBackText}>Back</Text>
        </Pressable>
      ) : null}
    </SafeAreaView>
  );
}

function StatusPill({ label, tone }: { label: string; tone: CameraHealthRow['tone'] }) {
  const warning = tone === 'warning';
  return (
    <View accessibilityLabel={`Camera status ${label}`} style={styles.statusPill}>
      <StatusDot tone={warning ? 'warning' : 'success'} />
      <Text numberOfLines={1} style={warning ? styles.statusWarning : styles.statusText}>
        {label.toUpperCase()}
      </Text>
    </View>
  );
}

function ContextAction({
  icon,
  label,
  onPress,
}: {
  icon: React.ComponentProps<typeof MaterialIcons>['name'];
  label: string;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityLabel={`View camera ${label.toLowerCase()}`}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.contextAction, pressed && styles.pressed]}
    >
      <MaterialIcons color={colors.primary} name={icon} size={20} />
      <Text style={styles.contextActionText}>{label}</Text>
    </Pressable>
  );
}

function Section({
  title,
  icon,
  actionLabel,
  onAction,
  children,
}: {
  title: string;
  icon: React.ComponentProps<typeof MaterialIcons>['name'];
  actionLabel?: string;
  onAction?: () => void;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <View style={styles.sectionTitleRow}>
          <MaterialIcons color={colors.textSecondary} name={icon} size={16} />
          <Text accessibilityRole="header" style={styles.sectionTitle}>
            {title}
          </Text>
        </View>
        {actionLabel && onAction ? (
          <Pressable accessibilityRole="button" onPress={onAction} style={styles.sectionAction}>
            <Text style={styles.sectionActionText}>{actionLabel}</Text>
            <MaterialIcons color={colors.primaryContainer} name="chevron-right" size={16} />
          </Pressable>
        ) : null}
      </View>
      {children}
    </View>
  );
}

function RelatedAlerts({
  state,
  onOpen,
}: {
  state: CameraRelatedState<CameraRecentAlert>;
  onOpen(alertId: string): void;
}) {
  if (state.status !== 'available') return <RelatedMessage kind={state.status} noun="alerts" />;
  return (
    <View style={styles.relatedList}>
      {state.rows.slice(0, 5).map((alert) => (
        <Pressable
          accessibilityLabel={`Open alert ${alert.title}`}
          accessibilityRole="button"
          key={alert.alertId}
          onPress={() => onOpen(alert.alertId)}
          style={({ pressed }) => [
            styles.relatedCard,
            { borderLeftColor: severityColor(alert.severity) },
            pressed && styles.pressed,
          ]}
        >
          <View style={styles.relatedIcon}>
            <MaterialIcons color={severityColor(alert.severity)} name="warning-amber" size={23} />
          </View>
          <View style={styles.relatedCopy}>
            <Text numberOfLines={2} style={styles.relatedTitle}>
              {alert.title}
            </Text>
            <Text style={styles.relatedMeta}>{formatTime(alert.occurredAt)}</Text>
          </View>
          <Text style={[styles.relatedBadge, { color: severityColor(alert.severity) }]}>
            {alert.severity.toUpperCase()}
          </Text>
          <MaterialIcons color={colors.textSecondary} name="chevron-right" size={22} />
        </Pressable>
      ))}
    </View>
  );
}

function RelatedRecordings({
  state,
  onOpen,
}: {
  state: CameraRelatedState<CameraRecentRecording>;
  onOpen(recordingId: string): void;
}) {
  if (state.status !== 'available') return <RelatedMessage kind={state.status} noun="recordings" />;
  return (
    <View style={styles.relatedList}>
      {state.rows.slice(0, 5).map((recording) => (
        <Pressable
          accessibilityLabel={`Open recording from ${formatTime(recording.startedAt)}`}
          accessibilityRole="button"
          key={recording.recordingId}
          onPress={() => onOpen(recording.recordingId)}
          style={({ pressed }) => [styles.recordingCard, pressed && styles.pressed]}
        >
          <View style={styles.relatedIcon}>
            <MaterialIcons color={colors.primary} name="movie" size={23} />
          </View>
          <View style={styles.relatedCopy}>
            <Text style={styles.relatedTitle}>Camera recording</Text>
            <Text style={styles.relatedMeta}>{formatTime(recording.startedAt)}</Text>
          </View>
          <Text style={styles.recordingAvailability}>
            {recording.availability === 'available' ? 'AVAILABLE' : 'PROCESSING'}
          </Text>
          <MaterialIcons color={colors.textSecondary} name="chevron-right" size={22} />
        </Pressable>
      ))}
    </View>
  );
}

function RelatedMessage({
  kind,
  noun,
}: {
  kind: 'empty' | 'denied' | 'unavailable';
  noun: string;
}) {
  const message =
    kind === 'empty'
      ? `No recent ${noun}.`
      : kind === 'denied'
        ? `${sentenceCase(noun)} are not available for this account.`
        : `${sentenceCase(noun)} are temporarily unavailable.`;
  return <Text style={styles.relatedMessage}>{message}</Text>;
}

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : 'Time unavailable';
}

function sentenceCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function severityColor(severity: string): string {
  const normalized = severity.toLowerCase();
  if (normalized === 'critical') return colors.critical;
  if (normalized === 'high') return colors.tertiary;
  if (normalized === 'medium') return colors.warning;
  return colors.primaryContainer;
}

function isPresent(value: string | undefined): value is string {
  return Boolean(value?.trim());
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
  contentWide: { maxWidth: 760, paddingHorizontal: spacing.lg },
  header: { alignItems: 'center', flexDirection: 'row', gap: spacing.sm, minHeight: 58 },
  iconButton: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    height: dimensions.minimumTouchTarget,
    justifyContent: 'center',
    width: dimensions.minimumTouchTarget,
  },
  headerTitle: { flex: 1 },
  eyebrow: { ...typography.sectionLabel, color: colors.primary },
  title: { ...typography.headline, color: colors.textPrimary, marginTop: 2 },
  statusPill: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerHigh,
    borderColor: colors.borderMuted,
    borderRadius: radii.default,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.xs,
    maxWidth: 132,
    minHeight: 28,
    paddingHorizontal: spacing.xs,
  },
  statusText: { ...typography.label, color: colors.success, flexShrink: 1 },
  statusWarning: { ...typography.label, color: colors.warning, flexShrink: 1 },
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
  hero: {
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: 1,
    gap: spacing.md,
    padding: spacing.md,
  },
  heroWide: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  heroIdentity: { alignItems: 'center', flexDirection: 'row', flex: 1, gap: spacing.md },
  cameraGlyph: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerHigh,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    height: 72,
    justifyContent: 'center',
    width: 72,
  },
  heroCopy: { flex: 1 },
  heroLabel: { ...typography.sectionLabel, color: colors.primary },
  heroTitle: { ...typography.title, color: colors.textPrimary, marginTop: 4 },
  heroDescription: { ...typography.body, color: colors.textSecondary, marginTop: 6 },
  liveButton: {
    alignItems: 'center',
    alignSelf: 'stretch',
    backgroundColor: colors.primaryContainer,
    borderRadius: radii.lg,
    flexDirection: 'row',
    gap: spacing.xs,
    justifyContent: 'center',
    minHeight: dimensions.actionHeight,
    paddingHorizontal: spacing.md,
  },
  liveButtonText: { ...typography.subtitle, color: colors.onPrimaryContainer },
  contextActions: { flexDirection: 'row', gap: spacing.sm },
  contextAction: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    flex: 1,
    flexDirection: 'row',
    gap: spacing.xs,
    justifyContent: 'center',
    minHeight: dimensions.actionHeight,
    paddingHorizontal: spacing.sm,
  },
  contextActionText: { ...typography.subtitle, color: colors.textPrimary },
  section: { gap: spacing.sm },
  sectionHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 24,
  },
  sectionTitleRow: { alignItems: 'center', flexDirection: 'row', gap: spacing.xs },
  sectionTitle: { ...typography.sectionLabel, color: colors.textSecondary },
  sectionAction: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.xs,
  },
  sectionActionText: { ...typography.label, color: colors.primaryContainer },
  healthCard: {
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: 1,
    paddingHorizontal: spacing.sm,
  },
  healthRow: {
    alignItems: 'center',
    borderBottomColor: colors.borderMuted,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 48,
  },
  lastRow: { borderBottomWidth: 0 },
  rowLabel: { ...typography.body, color: colors.textSecondary },
  rowValue: { ...typography.metadata, color: colors.textPrimary },
  warningValue: { ...typography.metadata, color: colors.warning },
  relatedList: { gap: spacing.sm },
  relatedCard: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderLeftWidth: 4,
    borderRadius: radii.xl,
    borderWidth: 1,
    flexDirection: 'row',
    minHeight: 72,
    padding: spacing.sm,
  },
  recordingCard: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: 1,
    flexDirection: 'row',
    minHeight: 72,
    padding: spacing.sm,
  },
  relatedIcon: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerHigh,
    borderRadius: radii.lg,
    height: dimensions.minimumTouchTarget,
    justifyContent: 'center',
    width: dimensions.minimumTouchTarget,
  },
  relatedCopy: { flex: 1, paddingHorizontal: spacing.sm },
  relatedTitle: { ...typography.subtitle, color: colors.textPrimary },
  relatedMeta: { ...typography.label, color: colors.textSecondary, marginTop: 4 },
  relatedBadge: { ...typography.label, fontSize: 10 },
  recordingAvailability: { ...typography.label, color: colors.primaryContainer, fontSize: 10 },
  relatedMessage: {
    ...typography.body,
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: 1,
    color: colors.textSecondary,
    padding: spacing.md,
  },
  pressed: { opacity: 0.76 },
  stateView: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerLowest,
    flex: 1,
    gap: spacing.sm,
    justifyContent: 'center',
    padding: spacing.lg,
  },
  stateMessage: { ...typography.body, color: colors.textSecondary, textAlign: 'center' },
  stateError: { ...typography.body, color: colors.error, textAlign: 'center' },
  stateBack: {
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.md,
  },
  stateBackText: { ...typography.subtitle, color: colors.primary },
});
