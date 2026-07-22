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
  const location = locationLabels.filter(isPresent).join('  ?  ');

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
            <MaterialIcons color={palette.primary} name="arrow-back" size={24} />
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
            <MaterialIcons color={palette.primary} name="domain" size={18} />
            <Text numberOfLines={2} style={styles.breadcrumbText}>
              {location}
            </Text>
          </View>
        ) : null}

        <View style={[styles.hero, wide && styles.heroWide]}>
          <View style={styles.heroIdentity}>
            <View style={styles.cameraGlyph}>
              <MaterialIcons color={palette.primary} name="videocam" size={34} />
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
              <MaterialIcons color={palette.onPrimary} name="fullscreen" size={22} />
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
        <ActivityIndicator color={palette.primary} size="large" />
      ) : (
        <MaterialIcons color={palette.warning} name="videocam-off" size={34} />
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
  return (
    <View accessibilityLabel={`Camera status ${label}`} style={styles.statusPill}>
      <View style={[styles.statusDot, tone === 'warning' && styles.statusDotWarning]} />
      <Text numberOfLines={1} style={tone === 'warning' ? styles.statusWarning : styles.statusText}>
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
      <MaterialIcons color={palette.primary} name={icon} size={20} />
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
          <MaterialIcons color={palette.primary} name={icon} size={20} />
          <Text accessibilityRole="header" style={styles.sectionTitle}>
            {title}
          </Text>
        </View>
        {actionLabel && onAction ? (
          <Pressable accessibilityRole="button" onPress={onAction} style={styles.sectionAction}>
            <Text style={styles.sectionActionText}>{actionLabel}</Text>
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
          <MaterialIcons color={palette.muted} name="chevron-right" size={22} />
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
            <MaterialIcons color={palette.primary} name="movie" size={23} />
          </View>
          <View style={styles.relatedCopy}>
            <Text style={styles.relatedTitle}>Camera recording</Text>
            <Text style={styles.relatedMeta}>{formatTime(recording.startedAt)}</Text>
          </View>
          <Text style={styles.recordingAvailability}>
            {recording.availability === 'available' ? 'AVAILABLE' : 'PROCESSING'}
          </Text>
          <MaterialIcons color={palette.muted} name="chevron-right" size={22} />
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
  if (normalized === 'critical') return palette.critical;
  if (normalized === 'high') return palette.high;
  if (normalized === 'medium') return palette.warning;
  return palette.primary;
}

function isPresent(value: string | undefined): value is string {
  return Boolean(value?.trim());
}

const palette = {
  background: '#080C10',
  surface: '#121820',
  surfaceHigh: '#18212B',
  border: '#273440',
  primary: '#77B5FF',
  onPrimary: '#07111D',
  text: '#F1F5F9',
  muted: '#94A3B8',
  success: '#45E08D',
  warning: '#F9B44D',
  high: '#FB923C',
  critical: '#F87171',
};

const styles = StyleSheet.create({
  safeArea: { backgroundColor: palette.background, flex: 1 },
  screen: { backgroundColor: palette.background, flex: 1 },
  content: { alignSelf: 'center', gap: 16, padding: 16, paddingBottom: 40, width: '100%' },
  contentWide: { maxWidth: 760, paddingHorizontal: 24 },
  header: { alignItems: 'center', flexDirection: 'row', gap: 12, minHeight: 58 },
  iconButton: {
    alignItems: 'center',
    borderColor: palette.border,
    borderRadius: 24,
    borderWidth: 1,
    height: 48,
    justifyContent: 'center',
    width: 48,
  },
  headerTitle: { flex: 1 },
  eyebrow: { color: palette.primary, fontSize: 10, fontWeight: '800', letterSpacing: 1.4 },
  title: { color: palette.text, fontSize: 24, fontWeight: '800', lineHeight: 30, marginTop: 2 },
  statusPill: {
    alignItems: 'center',
    backgroundColor: palette.surfaceHigh,
    borderColor: palette.border,
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 7,
    maxWidth: 132,
    minHeight: 32,
    paddingHorizontal: 10,
  },
  statusDot: { backgroundColor: palette.success, borderRadius: 4, height: 8, width: 8 },
  statusDotWarning: { backgroundColor: palette.warning },
  statusText: { color: palette.success, flexShrink: 1, fontSize: 9, fontWeight: '800' },
  statusWarning: { color: palette.warning, flexShrink: 1, fontSize: 9, fontWeight: '800' },
  breadcrumb: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: palette.surface,
    borderColor: palette.border,
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 12,
  },
  breadcrumbText: { color: palette.muted, flexShrink: 1, fontSize: 12, fontWeight: '700' },
  hero: {
    backgroundColor: palette.surface,
    borderColor: palette.border,
    borderRadius: 16,
    borderWidth: 1,
    gap: 18,
    minHeight: 190,
    padding: 18,
  },
  heroWide: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  heroIdentity: { alignItems: 'center', flexDirection: 'row', flex: 1, gap: 16 },
  cameraGlyph: {
    alignItems: 'center',
    backgroundColor: '#10243A',
    borderColor: '#244A70',
    borderRadius: 38,
    borderWidth: 1,
    height: 76,
    justifyContent: 'center',
    width: 76,
  },
  heroCopy: { flex: 1 },
  heroLabel: { color: palette.primary, fontSize: 10, fontWeight: '800', letterSpacing: 1.2 },
  heroTitle: { color: palette.text, fontSize: 20, fontWeight: '800', marginTop: 5 },
  heroDescription: { color: palette.muted, fontSize: 13, lineHeight: 19, marginTop: 6 },
  liveButton: {
    alignItems: 'center',
    alignSelf: 'stretch',
    backgroundColor: palette.primary,
    borderRadius: 12,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    minHeight: 50,
    paddingHorizontal: 18,
  },
  liveButtonText: { color: palette.onPrimary, fontSize: 15, fontWeight: '800' },
  contextActions: { flexDirection: 'row', gap: 10 },
  contextAction: {
    alignItems: 'center',
    backgroundColor: palette.surface,
    borderColor: palette.border,
    borderRadius: 12,
    borderWidth: 1,
    flex: 1,
    flexDirection: 'row',
    gap: 9,
    justifyContent: 'center',
    minHeight: 50,
    paddingHorizontal: 12,
  },
  contextActionText: { color: palette.text, fontSize: 13, fontWeight: '800' },
  section: { gap: 10 },
  sectionHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  sectionTitleRow: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  sectionTitle: { color: palette.text, fontSize: 16, fontWeight: '800' },
  sectionAction: { justifyContent: 'center', minHeight: 44, paddingHorizontal: 8 },
  sectionActionText: { color: palette.primary, fontSize: 13, fontWeight: '800' },
  healthCard: {
    backgroundColor: palette.surface,
    borderColor: palette.border,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 15,
  },
  healthRow: {
    alignItems: 'center',
    borderBottomColor: palette.border,
    borderBottomWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 50,
  },
  lastRow: { borderBottomWidth: 0 },
  rowLabel: { color: palette.muted, fontSize: 13 },
  rowValue: { color: palette.text, fontSize: 13, fontWeight: '800' },
  warningValue: { color: palette.warning, fontSize: 13, fontWeight: '800' },
  relatedList: { gap: 10 },
  relatedCard: {
    alignItems: 'center',
    backgroundColor: palette.surface,
    borderColor: palette.border,
    borderLeftWidth: 4,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    minHeight: 72,
    padding: 12,
  },
  recordingCard: {
    alignItems: 'center',
    backgroundColor: palette.surface,
    borderColor: palette.border,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    minHeight: 72,
    padding: 12,
  },
  relatedIcon: {
    alignItems: 'center',
    backgroundColor: palette.surfaceHigh,
    borderRadius: 9,
    height: 44,
    justifyContent: 'center',
    width: 44,
  },
  relatedCopy: { flex: 1, paddingHorizontal: 11 },
  relatedTitle: { color: palette.text, fontSize: 14, fontWeight: '800' },
  relatedMeta: { color: palette.muted, fontSize: 11, marginTop: 5 },
  relatedBadge: { fontSize: 9, fontWeight: '900' },
  recordingAvailability: { color: palette.primary, fontSize: 9, fontWeight: '900' },
  relatedMessage: {
    backgroundColor: palette.surface,
    borderColor: palette.border,
    borderRadius: 12,
    borderWidth: 1,
    color: palette.muted,
    lineHeight: 20,
    padding: 16,
  },
  pressed: { opacity: 0.76 },
  stateView: {
    alignItems: 'center',
    backgroundColor: palette.background,
    flex: 1,
    gap: 14,
    justifyContent: 'center',
    padding: 28,
  },
  stateMessage: { color: palette.muted, lineHeight: 22, textAlign: 'center' },
  stateError: { color: '#FCA5A5', lineHeight: 22, textAlign: 'center' },
  stateBack: { justifyContent: 'center', minHeight: 48, paddingHorizontal: 20 },
  stateBackText: { color: palette.primary, fontWeight: '800' },
});
