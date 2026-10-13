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
  // Fading the whole control to half opacity is what made a disabled "Show
  // older" unreadable: the label washed out below the contrast floor and the
  // owner could not tell what the button they could not press even said. It is
  // dimmed with a real token instead, which stays legible, and the fact that it
  // cannot be pressed is carried by accessibilityState and the hint.
  const labelColour = disabled ? theme.color.text3 : theme.color.text;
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
        opacity: pressed && !disabled ? 0.9 : 1,
        transform: [{ scale: pressed && !disabled ? 0.98 : 1 }],
      })}
    >
      <Text
        style={{
          color: labelColour,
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
