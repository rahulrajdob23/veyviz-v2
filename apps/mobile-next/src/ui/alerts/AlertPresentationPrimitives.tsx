import React from 'react';
import { MaterialIcons } from '@expo/vector-icons';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import type { MobileAlertListItem } from '@veyviz/contracts';
import { formatAlertTime, locationLabel } from '../../features/alerts/alertPolicy';
import {
  OutlinedCard,
  SectionHeader,
  StatusBadge,
  StatusDot,
  toneColor,
  type OperationalTone,
} from '../OperationalPrimitives';
import { colors, dimensions, radii, spacing, typography } from '../theme';

/**
 * Vigilant Guard alert surfaces. Depth comes from tonal layers plus a 1px
 * outline; colour is only ever a severity or state signal. Every colour value
 * comes from the shared theme so a palette change lands in one place.
 */

export type AlertSeverity = 'info' | 'low' | 'medium' | 'high' | 'critical';

/**
 * Severity hierarchy, strongest first: red is an active threat, amber a
 * degraded/pending state, blue standard information, grey background noise.
 */
const severityTones: Readonly<Record<string, OperationalTone>> = {
  critical: 'critical',
  high: 'warning',
  medium: 'info',
  low: 'neutral',
  info: 'neutral',
};

export function severityTone(severity: string): OperationalTone {
  return severityTones[severity.toLowerCase()] ?? 'neutral';
}

export function severityColor(severity: string) {
  return toneColor[severityTone(severity)];
}

export function AlertTopBar(props: {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  onFilters?: () => void;
  filtersOpen?: boolean;
}) {
  return (
    <View style={styles.topBar}>
      {props.onBack ? (
        <Pressable
          accessibilityLabel="Back"
          accessibilityRole="button"
          onPress={props.onBack}
          style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
        >
          <MaterialIcons color={colors.primary} name="arrow-back" size={24} />
        </Pressable>
      ) : (
        <View style={styles.shield}>
          <MaterialIcons color={colors.primary} name="shield" size={23} />
        </View>
      )}
      <View style={styles.titleCopy}>
        <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>
          {props.title}
        </Text>
        {props.subtitle ? (
          <Text numberOfLines={1} style={styles.subtitle}>
            {props.subtitle}
          </Text>
        ) : null}
      </View>
      {props.onFilters ? (
        <Pressable
          accessibilityLabel={props.filtersOpen ? 'Close alert filters' : 'Open alert filters'}
          accessibilityRole="button"
          accessibilityState={{ expanded: props.filtersOpen === true }}
          onPress={props.onFilters}
          style={({ pressed }) => [
            styles.iconButton,
            props.filtersOpen && styles.iconButtonActive,
            pressed && styles.pressed,
          ]}
        >
          <MaterialIcons
            color={props.filtersOpen ? colors.primary : colors.textSecondary}
            name="filter-list"
            size={24}
          />
        </Pressable>
      ) : null}
    </View>
  );
}

/**
 * Owner severity facets. Counts are rendered exactly as supplied — a severity
 * the owner did not report shows an explicit unknown marker, never a zero.
 */
export function SeveritySummary(props: {
  rows: ReadonlyArray<{ severity: string; count?: number }>;
  total?: number;
  selected?: string;
  onSelect(severity?: string): void;
}) {
  const ordered = ['critical', 'high', 'medium'] as const;
  return (
    <View accessibilityLabel="Alert severity summary" style={styles.summary}>
      <View style={styles.summaryRow}>
        {ordered.map((severity) => {
          const row = props.rows.find((item) => item.severity.toLowerCase() === severity);
          const selected = props.selected === severity;
          const tint = severityColor(severity);
          return (
            <Pressable
              accessibilityLabel={`${sentenceCase(severity)} alerts${row?.count === undefined ? '' : ` ${row.count}`}`}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              key={severity}
              onPress={() => props.onSelect(selected ? undefined : severity)}
              style={({ pressed }) => [
                styles.summaryCard,
                { borderLeftColor: tint },
                selected && [styles.summaryCardSelected, { borderColor: tint }],
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.summaryLabelRow}>
                {selected ? <StatusDot tone={severityTone(severity)} /> : null}
                <Text numberOfLines={1} style={styles.summaryLabel}>
                  {sentenceCase(severity).toUpperCase()}
                </Text>
              </View>
              <View style={styles.summaryCountRow}>
                <Text style={[styles.summaryCount, { color: tint }]}>{row?.count ?? '—'}</Text>
                <Text style={styles.summaryActive}>ACTIVE</Text>
              </View>
            </Pressable>
          );
        })}
      </View>
      {props.total !== undefined ? (
        <Text accessibilityLabel={`Total alerts ${props.total}`} style={styles.total}>
          {props.total} TOTAL
        </Text>
      ) : null}
    </View>
  );
}

export function AlertSection(props: { title: string; children: React.ReactNode }) {
  return (
    <OutlinedCard style={styles.section}>
      <SectionHeader title={props.title.toUpperCase()} />
      <View style={styles.sectionBody}>{props.children}</View>
    </OutlinedCard>
  );
}

/**
 * The honest stand-in for evidence we cannot show. It never renders an image
 * and never offers an export the client cannot perform.
 */
export function AlertMediaMessage(props: { message: string; tone?: 'normal' | 'error' }) {
  const error = props.tone === 'error';
  return (
    <View accessibilityLabel="Alert evidence state" style={styles.mediaState}>
      <MaterialIcons
        color={error ? colors.critical : colors.textSecondary}
        name={error ? 'report-problem' : 'perm-media'}
        size={34}
      />
      <Text style={error ? styles.mediaError : styles.mediaMessage}>{props.message}</Text>
    </View>
  );
}

export function SeverityBadge({ severity }: { severity: AlertSeverity }) {
  return <StatusBadge label={severity.toUpperCase()} tone={severityTone(severity)} />;
}

/**
 * The Alert Card: 4px semantic left border, square evidence thumbnail on the
 * left, metadata in the centre, and the review action along the bottom. The
 * whole card is the single control — the footer states where it leads rather
 * than duplicating navigation as a second, competing target.
 */
export function AlertCard(props: {
  alert: MobileAlertListItem;
  thumbnail: React.ReactNode;
  onPress(): void;
}) {
  const { alert } = props;
  const scope = locationLabel(alert);
  const occurred = formatAlertTime(alert.occurredAt);
  return (
    <OutlinedCard
      accent={severityTone(alert.severity)}
      accessibilityLabel={[
        `${sentenceCase(alert.severity)} severity alert`,
        alert.title,
        alert.location.cameraName,
        scope,
        sentenceCase(alert.status),
        occurred,
      ]
        .filter(Boolean)
        .join('. ')}
      onPress={props.onPress}
      style={styles.card}
    >
      <View style={styles.cardMain}>
        <View style={styles.thumbnailFrame}>{props.thumbnail}</View>
        <View style={styles.cardCopy}>
          <View style={styles.cardTitleRow}>
            <Text numberOfLines={2} style={styles.cardTitle}>
              {alert.title}
            </Text>
            <SeverityBadge severity={alert.severity} />
          </View>
          <View style={styles.metaRow}>
            <MaterialIcons color={colors.textSecondary} name="videocam" size={14} />
            <Text numberOfLines={1} style={styles.cameraName}>
              {alert.location.cameraName}
            </Text>
          </View>
          {scope ? (
            <View style={styles.metaRow}>
              <MaterialIcons color={colors.textSecondary} name="place" size={14} />
              <Text numberOfLines={1} style={styles.scope}>
                {scope}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
      <View style={styles.cardFooter}>
        <StatusDot tone={alert.status === 'open' ? severityTone(alert.severity) : 'success'} />
        <Text style={styles.status}>{alert.status.toUpperCase()}</Text>
        <Text numberOfLines={1} style={styles.timestamp}>
          {occurred}
        </Text>
        <MaterialIcons color={colors.primary} name="chevron-right" size={20} />
      </View>
    </OutlinedCard>
  );
}

/**
 * Shared loading / empty / failure surface for the alert queue. Copy stays
 * with the screen that owns it; only the shape is defined here.
 */
export function AlertListState(props: {
  kind: 'loading' | 'empty' | 'error';
  title: string;
  message: string;
  retryLabel?: string;
  onRetry?(): void;
}) {
  const icon = props.kind === 'error' ? 'cloud-off' : 'notifications-none';
  return (
    <View accessibilityRole={props.kind === 'error' ? 'alert' : undefined} style={styles.stateCard}>
      <View style={styles.stateIcon}>
        {props.kind === 'loading' ? (
          <ActivityIndicator color={colors.primary} size="large" />
        ) : (
          <MaterialIcons
            color={props.kind === 'error' ? colors.critical : colors.textSecondary}
            name={icon}
            size={32}
          />
        )}
      </View>
      <Text style={styles.stateTitle}>{props.title}</Text>
      <Text style={styles.stateBody}>{props.message}</Text>
      {props.onRetry && props.retryLabel ? (
        <Pressable
          accessibilityLabel={props.retryLabel}
          accessibilityRole="button"
          onPress={props.onRetry}
          style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}
        >
          <MaterialIcons color={colors.onPrimaryContainer} name="refresh" size={18} />
          <Text style={styles.retryButtonText}>{props.retryLabel.toUpperCase()}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Inline amber strip for partial results — the queue is shown, but incomplete. */
export function AlertNotice({ message }: { message: string }) {
  return (
    <View accessibilityRole="alert" style={styles.notice}>
      <MaterialIcons color={colors.warning} name="info-outline" size={18} />
      <Text style={styles.noticeText}>{message}</Text>
    </View>
  );
}

function sentenceCase(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/**
 * Retained for the alert detail and evidence screens, which still address the
 * palette directly. Values are derived from the shared theme, not redeclared.
 */
export const alertPalette = {
  background: colors.surfaceContainerLowest,
  surface: colors.surfaceContainer,
  surfaceLow: colors.surfaceContainerLow,
  surfaceHigh: colors.surfaceContainerHigh,
  border: colors.borderMuted,
  text: colors.textPrimary,
  muted: colors.textSecondary,
  primary: colors.primary,
  critical: colors.critical,
  high: colors.warning,
  warning: colors.warning,
  success: colors.success,
  onPrimary: colors.onPrimaryContainer,
};

const styles = StyleSheet.create({
  cameraName: { ...typography.metadata, color: colors.onSurface, flex: 1 },
  card: { padding: 0 },
  cardCopy: { flex: 1, gap: spacing.xs, minWidth: 0 },
  cardFooter: {
    alignItems: 'center',
    borderTopColor: colors.borderMuted,
    borderTopWidth: 1,
    flexDirection: 'row',
    gap: spacing.xs,
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.sm,
  },
  cardMain: { flexDirection: 'row', gap: spacing.sm, padding: spacing.sm },
  cardTitle: { ...typography.subtitle, color: colors.textPrimary, flex: 1 },
  cardTitleRow: { alignItems: 'flex-start', flexDirection: 'row', gap: spacing.xs },
  iconButton: {
    alignItems: 'center',
    borderRadius: radii.lg,
    height: dimensions.minimumTouchTarget,
    justifyContent: 'center',
    width: dimensions.minimumTouchTarget,
  },
  iconButtonActive: { backgroundColor: colors.surfaceContainerHigh },
  mediaError: { ...typography.body, color: colors.error, textAlign: 'center' },
  mediaMessage: { ...typography.body, color: colors.textSecondary, textAlign: 'center' },
  mediaState: {
    alignItems: 'center',
    aspectRatio: 16 / 9,
    backgroundColor: colors.surfaceContainerLow,
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: 1,
    gap: spacing.sm,
    justifyContent: 'center',
    padding: spacing.md,
  },
  metaRow: { alignItems: 'center', flexDirection: 'row', gap: spacing.xs },
  notice: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.warning,
    borderLeftWidth: 4,
    borderRadius: radii.lg,
    flexDirection: 'row',
    gap: spacing.xs,
    marginBottom: spacing.sm,
    padding: spacing.sm,
  },
  noticeText: { ...typography.body, color: colors.onSurface, flex: 1 },
  pressed: { opacity: 0.76 },
  retryButton: {
    alignItems: 'center',
    backgroundColor: colors.primaryContainer,
    borderRadius: radii.lg,
    flexDirection: 'row',
    gap: spacing.xs,
    justifyContent: 'center',
    minHeight: dimensions.actionHeight,
    paddingHorizontal: spacing.md,
  },
  retryButtonText: { ...typography.label, color: colors.onPrimaryContainer, fontWeight: '700' },
  scope: { ...typography.body, color: colors.textSecondary, flex: 1 },
  section: { gap: spacing.sm },
  sectionBody: { gap: spacing.xs },
  shield: {
    alignItems: 'center',
    height: dimensions.minimumTouchTarget,
    justifyContent: 'center',
    width: 36,
  },
  stateBody: {
    ...typography.body,
    color: colors.onSurfaceVariant,
    maxWidth: 360,
    textAlign: 'center',
  },
  stateCard: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: 1,
    gap: spacing.sm,
    justifyContent: 'center',
    minHeight: 220,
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
  status: { ...typography.label, color: colors.onSurfaceVariant, fontWeight: '700' },
  subtitle: { ...typography.label, color: colors.textSecondary, marginTop: 2 },
  summary: { gap: spacing.xs, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  summaryActive: { ...typography.label, color: colors.textSecondary, fontSize: 10 },
  summaryCard: {
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderLeftWidth: 4,
    borderRadius: radii.xl,
    borderWidth: 1,
    flex: 1,
    gap: spacing.xs,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget + spacing.md,
    minWidth: 96,
    padding: spacing.sm,
  },
  summaryCardSelected: { backgroundColor: colors.surfaceContainerHigh },
  summaryCount: { ...typography.metric, fontSize: 24, lineHeight: 28 },
  summaryCountRow: { alignItems: 'baseline', flexDirection: 'row', gap: spacing.xs },
  summaryLabel: { ...typography.label, color: colors.textSecondary, flexShrink: 1 },
  summaryLabelRow: { alignItems: 'center', flexDirection: 'row', gap: spacing.xs },
  summaryRow: { flexDirection: 'row', gap: spacing.xs },
  thumbnailFrame: {
    backgroundColor: colors.surfaceContainerLowest,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    height: 92,
    overflow: 'hidden',
    width: 92,
  },
  timestamp: { ...typography.label, color: colors.textSecondary, flex: 1, textAlign: 'right' },
  title: { ...typography.title, color: colors.textPrimary },
  titleCopy: { flex: 1, minWidth: 0 },
  topBar: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderBottomColor: colors.borderMuted,
    borderBottomWidth: 1,
    flexDirection: 'row',
    gap: spacing.xs,
    minHeight: 58,
    paddingHorizontal: spacing.sm,
  },
  total: { ...typography.label, color: colors.textSecondary, fontSize: 10 },
});
