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
        // A translucent disabled state (opacity 0.5 over the blue fill) blends
        // with whatever sits behind the button and drops to ~2.25:1 -
        // unreadable outdoors, which is the resting state of both sign-in
        // screens until the owner types something. Solid inert colours fix
        // that; opacity is then only ever the momentary pressed feedback.
        backgroundColor: inert ? theme.color.surface2 : theme.color.primary,
        opacity: pressed && !inert ? 0.9 : 1,
        transform: [{ scale: pressed && !inert ? 0.98 : 1 }],
      })}
    >
      {busy ? (
        <ActivityIndicator color={inert ? theme.color.text3 : theme.color.surface} />
      ) : (
        <Text
          style={{
            color: inert ? theme.color.text3 : theme.color.surface,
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
