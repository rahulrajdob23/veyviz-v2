import React from 'react';
import { ActivityIndicator, Pressable, Text } from 'react-native';

import { useTheme } from '../theme';

export function PrimaryButton({
  label,
  onPress,
  disabled = false,
  busy = false,
  disabledHint,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  // Optional: a disabled control must state why. The button itself cannot
  // invent a reason, so the caller supplies one when disabled is true.
  disabledHint?: string;
}) {
  const theme = useTheme();
  const inert = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: inert, busy }}
      accessibilityHint={inert ? disabledHint : undefined}
      disabled={inert}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: theme.touch.minimum + 4,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: theme.spacing.lg,
        borderRadius: theme.radius.md,
        backgroundColor: theme.color.primary,
        opacity: inert ? 0.5 : pressed ? 0.9 : 1,
        transform: [{ scale: pressed && !inert ? 0.98 : 1 }],
      })}
    >
      {busy ? (
        <ActivityIndicator color={theme.color.surface} />
      ) : (
        <Text
          style={{
            color: theme.color.surface,
            fontSize: theme.fontSize.body,
            fontWeight: theme.fontWeight.semibold,
            fontFamily: theme.fontFamily.semibold,
          }}
        >
          {label}
        </Text>
      )}
    </Pressable>
  );
}
