import React from 'react';
import { Pressable } from 'react-native';

import { useTheme } from '../theme';
import { Icon } from './Icon';

// accessibilityLabel is required, never optional - every icon must announce a name.
export function IconButton({
  icon,
  accessibilityLabel,
  onPress,
  variant = 'plain',
  minimumSize,
}: {
  icon: string;
  accessibilityLabel: string;
  onPress: () => void;
  minimumSize?: number;
  // 'plain' is the bare glyph this component always drew, kept as the default
  // so every existing call site is unaffected.
  // 'tile' draws the bordered surface the design uses for the app's one
  // analytics door (Insights) and the Live/Plates filter buttons - without it
  // the same button reads as a real control on Home and as faint decoration
  // everywhere else.
  // 'surface' draws the filled circle the design puts behind a TopBar back
  // arrow or account glyph, so it reads as a button on a light page instead
  // of a bare chevron floating on the background.
  variant?: 'plain' | 'tile' | 'surface';
}) {
  const theme = useTheme();
  const size = Math.max(theme.touch.minimum, minimumSize ?? 0);
  const variantStyle =
    variant === 'tile'
      ? {
          backgroundColor: theme.color.surface,
          borderWidth: 1,
          borderColor: theme.color.border,
          borderRadius: theme.radius.md,
        }
      : variant === 'surface'
        ? { backgroundColor: theme.color.surface2, borderRadius: theme.radius.md }
        : { borderRadius: theme.radius.pill };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={({ pressed }) => ({
        width: size,
        height: size,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.7 : 1,
        ...variantStyle,
      })}
    >
      <Icon
        color={variant === 'tile' ? theme.color.text : theme.color.text2}
        name={icon}
        size={22}
      />
    </Pressable>
  );
}
