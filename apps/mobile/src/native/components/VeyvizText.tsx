import type { ReactNode } from 'react';
import { StyleSheet, Text, type StyleProp, type TextProps, type TextStyle } from 'react-native';

import { colors, typography, type ThemeColor, type TypographyVariant } from '../theme';
import { useAppLanguage } from '../../redesign-v2/i18n';

export interface VeyvizTextProps extends Omit<TextProps, 'style'> {
  readonly children?: ReactNode;
  readonly variant?: TypographyVariant;
  readonly color?: ThemeColor;
  readonly weight?: TextStyle['fontWeight'];
  readonly uppercase?: boolean;
  readonly style?: StyleProp<TextStyle>;
}

export function VeyvizText({
  children,
  variant = 'bodyMd',
  color = 'onSurface',
  weight,
  uppercase = false,
  style,
  ...textProps
}: VeyvizTextProps) {
  const { isRTL } = useAppLanguage();
  return (
    <Text
      {...textProps}
      style={[
        styles.base,
        typography[variant],
        isRTL ? { fontFamily: undefined, writingDirection: 'rtl', textAlign: 'right' } : undefined,
        { color: colors[color] },
        weight ? { fontWeight: weight } : undefined,
        uppercase ? styles.uppercase : undefined,
        style,
      ]}
    >
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  base: {
    letterSpacing: 0,
  },
  uppercase: {
    textTransform: 'uppercase',
  },
});
