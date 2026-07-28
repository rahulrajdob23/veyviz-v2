import React from 'react';
import { Pressable, Switch, Text, View } from 'react-native';

import { Icon } from '../../design-system/components/Icon';
import { useTheme } from '../../design-system/theme';

// A single row shape covers both a navigation row (onPress) and a toggle row
// (value/onValueChange). Exactly one of the two must be supplied by the
// caller - this is a display primitive, not a place to decide which kind a
// setting is.
export function SettingRow({
  icon,
  label,
  detail,
  badge,
  iconTile = false,
  onPress,
  value,
  onValueChange,
  disabled = false,
}: {
  icon: string;
  label: string;
  detail?: string;
  /** A count the row is worth opening for - the design's unread badge
   * (prototype 1285, 1297). Null or absent renders nothing; a caller must
   * never pass "0", which would be a confident claim that there is nothing
   * new when the count may simply not have loaded. */
  badge?: string | null;
  /** The More hub draws each row's icon in a soft 36dp tile (prototype 468);
   * Settings draws the same icons bare (prototype 964). One flag rather than
   * two components, because everything else about the row is identical. */
  iconTile?: boolean;
  onPress?: () => void;
  value?: boolean;
  onValueChange?: (next: boolean) => void;
  disabled?: boolean;
}) {
  const theme = useTheme();
  const isToggle = typeof value === 'boolean' && Boolean(onValueChange);
  const glyph = <Icon color={theme.color.text2} name={icon} size={iconTile ? 20 : 22} />;

  return (
    <Pressable
      accessibilityRole={isToggle ? undefined : 'button'}
      // The Switch below carries its own accessibilityLabel once this is a
      // toggle row - giving the wrapping Pressable the same label too would
      // leave two elements answering to one accessible name. The badge is read
      // out as part of the row's name, not as a bare number floating beside it.
      accessibilityLabel={isToggle ? undefined : badge ? `${label}, ${badge} unread` : label}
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
      {glyph}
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
        <Icon color={theme.color.text3} name="forward" size={20} />
      ) : null}
    </Pressable>
  );
}
