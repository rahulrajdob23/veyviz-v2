import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { formatCountLabel } from '../../state/resourceState';
import { useTheme } from '../theme';
import { Icon } from './Icon';
import type { StatusTone } from './StatusPill';

export function MetricCard({
  label,
  value,
  caption,
  icon,
  tone,
}: {
  label: string;
  value: number | null;
  caption?: string;
  // Both optional and only meaningful together: a tile with no icon (three
  // callers outside Home still pass none) just skips the swatch below and
  // keeps the plain layout it always had.
  icon?: string;
  tone?: StatusTone;
}) {
  const theme = useTheme();
  // Explicit map, not a template-literal lookup, so an unlisted tone is a
  // type error instead of a silently missing colour (same shape as StatusPill).
  const accent = tone
    ? {
        healthy: theme.color.healthy,
        warning: theme.color.warning,
        danger: theme.color.danger,
        dangerHigh: theme.color.dangerHigh,
        intel: theme.color.intel,
        neutral: theme.color.text2,
      }[tone]
    : undefined;
  const soft = tone
    ? {
        healthy: theme.color.healthySoft,
        warning: theme.color.warningSoft,
        danger: theme.color.dangerSoft,
        dangerHigh: theme.color.dangerHighSoft,
        intel: theme.color.intelSoft,
        neutral: theme.color.surface2,
      }[tone]
    : undefined;
  return (
    <View
      accessible
      // A screen reader has to hear the same three things a sighted owner
      // reads: what the number is, the number itself (or that it is not
      // known - silence there reads as zero), and the caption that scopes
      // it ("of 27", "today"). Without the caption a reader hears an
      // unscoped count; without naming the gap a missing figure sounds like
      // a real zero.
      accessibilityLabel={[label, value === null ? 'not available' : String(value), caption]
        .filter(Boolean)
        .join('. ')}
      style={[
        styles.card,
        {
          backgroundColor: theme.color.surface,
          borderColor: theme.color.border,
          borderRadius: theme.radius.lg,
          padding: theme.spacing.md,
        },
      ]}
    >
      {icon && accent && soft ? (
        <View style={[styles.iconTile, { backgroundColor: soft, borderRadius: theme.radius.sm }]}>
          <Icon color={accent} name={icon} size={18} />
        </View>
      ) : null}
      {/* Value and caption share one baseline so the caption reads as the
          same number's other half ("4 of 27"), not a second fact wedged
          between the value and its label - that ordering is what let "4"
          get read as a standalone total. */}
      <View style={styles.valueRow} testID="metric-value-row">
        <Text
          style={{
            color: theme.color.text,
            fontSize: theme.fontSize.display,
            lineHeight: theme.lineHeight.display,
            fontWeight: theme.fontWeight.heavy,
            fontFamily: theme.fontFamily.heavy,
            fontVariant: ['tabular-nums'],
          }}
        >
          {formatCountLabel(value)}
        </Text>
        {caption ? (
          <Text
            style={{
              color: theme.color.text3,
              // "198" alone says every camera is online; "198 of 210" says
              // twelve are not. Losing the caption at the tile edge reverses
              // what the tile means, so it shrinks and wraps under the number
              // rather than being pushed outside the card.
              flexShrink: 1,
              fontSize: theme.fontSize.caption,
              fontFamily: theme.fontFamily.regular,
            }}
          >
            {caption}
          </Text>
        ) : null}
      </View>
      <Text
        style={{
          color: theme.color.text2,
          fontSize: theme.fontSize.label,
          fontFamily: theme.fontFamily.regular,
        }}
      >
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, flex: 1, gap: 4 },
  iconTile: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center' },
  valueRow: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: 3 },
});
