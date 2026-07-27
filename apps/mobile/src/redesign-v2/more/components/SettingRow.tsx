import React from 'react';
import { Pressable, Switch, Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import { useTheme } from '../../design-system/theme';

// A single row shape covers both a navigation row (onPress) and a toggle row
// (value/onValueChange). Exactly one of the two must be supplied by the
// caller - this is a display primitive, not a place to decide which kind a
// setting is.
export function SettingRow({
  icon,
  label,
  detail,
  onPress,
  value,
  onValueChange,
  disabled = false,
}: {
  icon: string;
  label: string;
  detail?: string;
  onPress?: () => void;
  value?: boolean;
  onValueChange?: (next: boolean) => void;
  disabled?: boolean;
}) {
  const theme = useTheme();
  const isToggle = typeof value === 'boolean' && Boolean(onValueChange);

  return (
    <Pressable
      accessibilityRole={isToggle ? undefined : 'button'}
      // The Switch below carries its own accessibilityLabel once this is a
      // toggle row - giving the wrapping Pressable the same label too would
      // leave two elements answering to one accessible name.
      accessibilityLabel={isToggle ? undefined : label}
      accessibilityState={{ disabled }}
      disabled={disabled || isToggle}
      onPress={onPress}
      style={{
        minHeight: theme.touch.minimum + 8,
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.spacing.sm,
        paddingHorizontal: theme.spacing.md,
        paddingVertical: theme.spacing.sm,
      }}
    >
      <MaterialIcons color={theme.color.text2} name={icon as never} size={22} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: theme.color.text, fontSize: theme.fontSize.body }}>{label}</Text>
        {detail ? (
          <Text style={{ color: theme.color.text3, fontSize: theme.fontSize.caption }}>
            {detail}
          </Text>
        ) : null}
      </View>
      {isToggle ? (
        <Switch
          accessibilityLabel={label}
          disabled={disabled}
          onValueChange={onValueChange}
          thumbColor={theme.color.surface}
          trackColor={{ false: theme.color.border, true: theme.color.primary }}
          value={value}
        />
      ) : onPress ? (
        <MaterialIcons color={theme.color.text3} name="chevron-right" size={20} />
      ) : null}
    </Pressable>
  );
}
