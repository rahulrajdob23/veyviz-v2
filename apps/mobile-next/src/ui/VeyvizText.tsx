import type { ReactNode } from 'react';
import { Text, type StyleProp, type TextProps, type TextStyle } from 'react-native';
import { colors, typography } from './theme';

type TextVariant = keyof typeof typography;
type TextTone = 'primary' | 'secondary' | 'accent' | 'critical' | 'success' | 'warning';

const toneColor: Record<TextTone, string> = {
  primary: colors.onSurface,
  secondary: colors.onSurfaceVariant,
  accent: colors.primary,
  critical: colors.critical,
  success: colors.success,
  warning: colors.warning,
};

export function VeyvizText({
  children,
  variant = 'body',
  tone = 'primary',
  style,
  ...props
}: Omit<TextProps, 'style'> & {
  readonly children?: ReactNode;
  readonly variant?: TextVariant;
  readonly tone?: TextTone;
  readonly style?: StyleProp<TextStyle>;
}) {
  return (
    <Text {...props} style={[typography[variant], { color: toneColor[tone] }, style]}>
      {children}
    </Text>
  );
}
