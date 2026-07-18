import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { borders, colors, radii, spacing, type ThemeColor } from '../theme';
import { VeyvizText } from './VeyvizText';

export interface MetricTileProps {
  readonly label: string;
  readonly value: string | number;
  readonly tone?: Extract<ThemeColor, 'primary' | 'success' | 'warning' | 'critical' | 'textPrimary'>;
  readonly icon?: ReactNode;
  readonly detail?: string;
  readonly style?: StyleProp<ViewStyle>;
}

export function MetricTile({
  label,
  value,
  tone = 'textPrimary',
  icon,
  detail,
  style,
}: MetricTileProps) {
  return (
    <View accessible accessibilityLabel={`${label}: ${value}${detail ? `. ${detail}` : ""}`} style={[styles.container, style]}>
      <View style={styles.labelRow}>
        {icon}
        <VeyvizText variant="monoLabelSm" color="textSecondary" numberOfLines={2}>
          {label}
        </VeyvizText>
      </View>
      <VeyvizText variant="headlineLg" color={tone} numberOfLines={2}>
        {value}
      </VeyvizText>
      {detail ? (
        <VeyvizText variant="monoLabelSm" color="textSecondary" numberOfLines={2}>
          {detail}
        </VeyvizText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: colors.surfaceContainerLow,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    gap: spacing.unit,
    minHeight: 88,
    minWidth: 0,
    padding: spacing.sm,
  },
  labelRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.stackSm,
  },
});
