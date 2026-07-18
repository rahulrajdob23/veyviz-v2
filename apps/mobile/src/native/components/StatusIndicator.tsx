import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { colors, dimensions, radii, spacing, type ThemeColor } from '../theme';
import { VeyvizText } from './VeyvizText';

export interface StatusIndicatorProps {
  readonly label: string;
  readonly tone?: Extract<ThemeColor, 'primary' | 'success' | 'warning' | 'critical' | 'textSecondary'>;
  readonly icon?: ReactNode;
  readonly uppercase?: boolean;
  readonly style?: StyleProp<ViewStyle>;
}

export function StatusIndicator({
  label,
  tone = 'success',
  icon,
  uppercase = false,
  style,
}: StatusIndicatorProps) {
  return (
    <View accessibilityLabel={label} style={[styles.container, style]}>
      {icon ?? <View style={[styles.dot, { backgroundColor: colors[tone] }]} />}
      <VeyvizText variant="monoLabelSm" color={tone} uppercase={uppercase}>
        {label}
      </VeyvizText>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.stackSm,
    minHeight: 20,
  },
  dot: {
    borderRadius: radii.circle,
    height: dimensions.statusDot,
    width: dimensions.statusDot,
  },
});
