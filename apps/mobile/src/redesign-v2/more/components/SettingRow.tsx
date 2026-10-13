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
      style={({ pressed }) => ({
        minHeight: theme.touch.minimum + 8,
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.spacing.sm,
        paddingHorizontal: theme.spacing.md,
        paddingVertical: theme.spacing.sm,
        // Matches the two sibling rows on this screen (account card,
        // recording card) that already dim on touch - without this a tap here
        // gives no feedback at all, so a slow screen transition reads as a
        // missed tap and the owner presses again.
        opacity: disabled ? 0.5 : pressed ? 0.8 : 1,
      })}
    >
      {iconTile ? (
        // The More hub draws every row's icon inside a soft tile (prototype
        // 468); Settings draws the bare glyph. Without the tile, Recordings,
        // Reports, Notifications and Settings all read as one undifferentiated
        // grey stripe with nothing to tell the rows apart at a glance.
        <View
          style={{
            width: 36,
            height: 36,
            borderRadius: theme.radius.sm,
            backgroundColor: theme.color.surface2,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {glyph}
        </View>
      ) : (
        glyph
      )}
      <View style={{ flex: 1, gap: 2 }}>
        <Text
          style={{
            color: theme.color.text,
            fontSize: theme.fontSize.body,
            fontFamily: theme.fontFamily.semibold,
          }}
        >
          {label}
        </Text>
        {detail ? (
          <Text
            style={{
              color: theme.color.text3,
              fontSize: theme.fontSize.caption,
              fontFamily: theme.fontFamily.regular,
            }}
          >
            {detail}
          </Text>
        ) : null}
      </View>
      {badge ? (
        // A count the row is worth opening for. It has been spoken to screen
        // readers via accessibilityLabel above since this component existed -
        // this is the sighted half of the same fact, drawn as the design's own
        // solid-fill pill (prototype line 1285) rather than left invisible.
        <View
          style={{
            backgroundColor: theme.color.danger,
            borderRadius: theme.radius.pill,
            paddingHorizontal: theme.spacing.xs,
            paddingVertical: 2,
          }}
        >
          <Text
            style={{
              color: theme.color.surface,
              fontSize: theme.fontSize.caption,
              fontFamily: theme.fontFamily.bold,
              fontWeight: theme.fontWeight.bold,
            }}
          >
            {badge}
          </Text>
        </View>
      ) : null}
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
