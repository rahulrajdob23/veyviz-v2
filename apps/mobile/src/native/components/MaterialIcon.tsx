import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { StyleSheet } from 'react-native';

import { colors, type ThemeColor } from '../theme';

export interface MaterialIconProps {
  readonly name: string;
  readonly size?: number;
  readonly color?: string;
  readonly tone?: ThemeColor;
  readonly filled?: boolean;
  readonly accessibilityLabel?: string;
}

export function MaterialIcon({
  name,
  size = 24,
  color,
  tone = 'onSurfaceVariant',
  filled = false,
  accessibilityLabel,
}: MaterialIconProps) {
  return (
    <MaterialIcons
      accessibilityLabel={accessibilityLabel}
      accessibilityRole={accessibilityLabel ? 'image' : undefined}
      accessible={Boolean(accessibilityLabel)}
      color={color ?? colors[tone]}
      name={name as keyof typeof MaterialIcons.glyphMap}
      size={size}
      style={[styles.base, filled ? styles.filled : undefined]}
    />
  );
}

const styles = StyleSheet.create({
  base: {
    letterSpacing: 0,
    textAlign: 'center',
  },
  filled: {
    opacity: 1,
  },
});

export const Icon = MaterialIcon;
