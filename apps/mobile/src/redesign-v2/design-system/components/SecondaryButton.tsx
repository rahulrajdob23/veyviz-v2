import React from 'react';
import { Pressable, Text } from 'react-native';

import { useTheme } from '../theme';

export function SecondaryButton({
  label,
  onPress,
  disabled = false,
  disabledHint,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  // Optional: a disabled control must state why; the caller knows the reason.
  disabledHint?: string;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      accessibilityHint={disabled ? disabledHint : undefined}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: theme.touch.minimum + 4,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: theme.spacing.lg,
        borderRadius: theme.radius.md,
        borderWidth: 1,
        borderColor: theme.color.border,
        backgroundColor: 'transparent',
        opacity: disabled ? 0.5 : pressed ? 0.9 : 1,
        transform: [{ scale: pressed && !disabled ? 0.98 : 1 }],
      })}
    >
      <Text
        style={{
          color: theme.color.text,
          fontSize: theme.fontSize.body,
          fontWeight: theme.fontWeight.medium,
          fontFamily: theme.fontFamily.medium,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}
