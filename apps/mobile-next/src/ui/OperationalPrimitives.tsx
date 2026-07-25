import React, { type ReactNode } from 'react';
import { MaterialIcons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, dimensions, radii, spacing, typography } from './theme';

/**
 * The Vigilant Guard component vocabulary: tonal surfaces separated by 1px
 * outlines, semantic colour used only to signal state, and monospaced
 * operational metadata. Screens compose these rather than restyling from
 * scratch, so a change to the design language lands in one place.
 */

export type OperationalTone = 'neutral' | 'info' | 'success' | 'warning' | 'critical';

export const toneColor: Record<OperationalTone, string> = {
  neutral: colors.onSurfaceVariant,
  info: colors.primaryContainer,
  success: colors.success,
  warning: colors.warning,
  critical: colors.critical,
};

/** A 8px semantic dot. The smallest unit of status in the design system. */
export function StatusDot({ tone = 'neutral' }: { readonly tone?: OperationalTone }) {
  return <View style={[styles.dot, { backgroundColor: toneColor[tone] }]} />;
}

/**
 * Dot plus monospaced label — the "LIVE", "MOTION" and "WATCHLIST" tags.
 * `label` is caller-supplied so copy stays with the screen that owns it.
 */
export function StatusBadge({
  label,
  tone = 'neutral',
  solid = false,
}: {
  readonly label: string;
  readonly tone?: OperationalTone;
  readonly solid?: boolean;
}) {
  return (
    <View
      accessibilityLabel={label}
      accessibilityRole="text"
      style={[
        styles.badge,
        solid
          ? { backgroundColor: toneColor[tone] }
          : { backgroundColor: colors.surfaceContainerHigh, borderColor: colors.borderMuted },
      ]}
    >
      {!solid && <StatusDot tone={tone} />}
      <Text
        numberOfLines={1}
        style={[
          typography.label,
          { color: solid ? colors.surfaceContainerLowest : toneColor[tone] },
        ]}
      >
        {label}
      </Text>
    </View>
  );
}

/**
 * The structural card. Every container in the design carries a 1px outline so
 * the layout skeleton survives low display brightness.
 */
export function OutlinedCard({
  children,
  accent,
  onPress,
  accessibilityLabel,
  style,
}: {
  readonly children: ReactNode;
  /** Adds the 4px semantic left border used by alert and hit cards. */
  readonly accent?: OperationalTone;
  readonly onPress?: () => void;
  readonly accessibilityLabel?: string;
  readonly style?: object;
}) {
  const body = (
    <View
      style={[
        styles.card,
        accent ? { borderLeftColor: toneColor[accent], borderLeftWidth: 4 } : null,
        style,
      ]}
    >
      {children}
    </View>
  );
  if (!onPress) return body;
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => (pressed ? styles.pressed : undefined)}
    >
      {body}
    </Pressable>
  );
}

/**
 * Large-format numeral over a caption, for at-a-glance system health. `value`
 * is rendered as given — callers must pass a real number or an explicit
 * unknown marker, never a zero standing in for missing data.
 */
export function MetricTile({
  value,
  caption,
  tone = 'neutral',
  onPress,
}: {
  readonly value: string;
  readonly caption: string;
  readonly tone?: OperationalTone;
  readonly onPress?: () => void;
}) {
  const content = (
    <View style={styles.metricTile}>
      <Text style={[typography.metric, { color: toneColor[tone] }]}>{value}</Text>
      <Text numberOfLines={2} style={[typography.label, styles.metricCaption]}>
        {caption}
      </Text>
    </View>
  );
  if (!onPress) return content;
  return (
    <Pressable
      accessibilityLabel={`${value} ${caption}`}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.metricPressable, pressed ? styles.pressed : null]}
    >
      {content}
    </Pressable>
  );
}

/** Groups metric tiles into the evenly divided strip used on the dashboard. */
export function MetricRow({ children }: { readonly children: ReactNode }) {
  return (
    <View style={styles.metricRow}>
      <OutlinedCard style={styles.metricRowCard}>
        <View style={styles.metricRowInner}>{children}</View>
      </OutlinedCard>
    </View>
  );
}

/**
 * Tracked-out monospace label that opens each block, with an optional trailing
 * action. Replaces ad-hoc bold text so section rhythm is consistent.
 */
export function SectionHeader({
  title,
  actionLabel,
  onPressAction,
}: {
  readonly title: string;
  readonly actionLabel?: string;
  readonly onPressAction?: () => void;
}) {
  return (
    <View style={styles.sectionHeader}>
      <Text accessibilityRole="header" style={[typography.sectionLabel, styles.sectionTitle]}>
        {title}
      </Text>
      {actionLabel && onPressAction ? (
        <Pressable
          accessibilityLabel={actionLabel}
          accessibilityRole="button"
          hitSlop={12}
          onPress={onPressAction}
          style={({ pressed }) => [styles.sectionAction, pressed ? styles.pressed : null]}
        >
          <Text style={[typography.label, styles.sectionActionText]}>{actionLabel}</Text>
          <MaterialIcons color={colors.primaryContainer} name="chevron-right" size={16} />
        </Pressable>
      ) : null}
    </View>
  );
}

/**
 * Ambient status line: an icon, a state, and a trailing detail. Used for the
 * system-health strip under the header.
 */
export function StatusStrip({
  icon,
  label,
  detail,
  tone = 'success',
}: {
  readonly icon: React.ComponentProps<typeof MaterialIcons>['name'];
  readonly label: string;
  readonly detail?: string;
  readonly tone?: OperationalTone;
}) {
  return (
    <View style={styles.statusStrip}>
      <MaterialIcons color={toneColor[tone]} name={icon} size={14} />
      <Text numberOfLines={1} style={[typography.label, { color: toneColor[tone] }, styles.flex]}>
        {label}
      </Text>
      {detail ? (
        <Text numberOfLines={1} style={[typography.label, styles.statusDetail]}>
          {detail}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderRadius: radii.default,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing.xs,
    paddingHorizontal: spacing.xs,
    paddingVertical: 3,
  },
  card: {
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: 1,
    overflow: 'hidden',
    padding: spacing.sm,
  },
  dot: { borderRadius: radii.circle, height: 8, width: 8 },
  flex: { flex: 1 },
  metricCaption: { color: colors.textSecondary, letterSpacing: 0.8, textAlign: 'center' },
  metricPressable: { flex: 1, minHeight: dimensions.minimumTouchTarget },
  metricRow: { width: '100%' },
  metricRowCard: { padding: 0 },
  metricRowInner: { flexDirection: 'row' },
  metricTile: {
    alignItems: 'center',
    flex: 1,
    gap: spacing.xs,
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.sm,
  },
  pressed: { opacity: 0.6 },
  sectionAction: { alignItems: 'center', flexDirection: 'row', gap: 2 },
  sectionActionText: { color: colors.primaryContainer },
  sectionHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 24,
  },
  sectionTitle: { color: colors.textSecondary, flexShrink: 1 },
  statusDetail: { color: colors.textSecondary },
  statusStrip: {
    alignItems: 'center',
    borderBottomColor: colors.borderMuted,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing.xs,
    paddingBottom: spacing.xs,
  },
});
