import React from 'react';
import { Pressable, Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import { age } from '../../state/freshness';
import { useTheme } from '../../design-system/theme';
import type { NotificationListItem } from '../notificationProjection';

export function NotificationRow({
  notification,
  onPress,
}: {
  notification: NotificationListItem;
  onPress?: () => void;
}) {
  const theme = useTheme();
  const disabled = !onPress;
  // The dot is filled while unread and hollow once read (prototype 1364), so a
  // read row keeps its severity colour instead of losing the dot altogether.
  const dotColor = {
    danger: theme.color.danger,
    warning: theme.color.warning,
    neutral: theme.color.text3,
  }[notification.tone];
  // The second line answers "which camera do I go and look at". Only a report
  // delivery, which carries no camera scope, falls back to its lifecycle
  // message - that copy is the whole reason that row exists.
  const secondLine = notification.where ?? notification.message;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={notification.title}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: theme.touch.minimum + 8,
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.spacing.sm,
        paddingHorizontal: theme.spacing.md,
        paddingVertical: theme.spacing.sm,
        // Every row is the same fill and gets the same 1px border (prototype
        // 1364's card outline) so a row is delimited from the page whether it
        // is read or not - in the light palette `surface2` sits within a
        // shade of the page background, so a fill-only signal made the
        // unread rows the ones that vanished. Unread is instead carried by
        // the left bar below, the same device Home's attention cards use.
        backgroundColor: theme.color.surface,
        borderWidth: 1,
        borderColor: theme.color.border,
        borderLeftWidth: notification.read ? 1 : 3,
        borderLeftColor: notification.read ? theme.color.border : dotColor,
        opacity: pressed ? 0.75 : 1,
        borderRadius: theme.radius.md,
      })}
    >
      <View
        style={{
          width: 10,
          height: 10,
          borderRadius: 5,
          borderWidth: 1.5,
          borderColor: dotColor,
          backgroundColor: notification.read ? 'transparent' : dotColor,
        }}
      />
      <View style={{ flex: 1, gap: 2 }}>
        <Text
          numberOfLines={1}
          style={{
            color: theme.color.text,
            fontSize: theme.fontSize.body,
            fontFamily: notification.read ? theme.fontFamily.regular : theme.fontFamily.semibold,
            fontWeight: notification.read ? theme.fontWeight.regular : theme.fontWeight.semibold,
          }}
        >
          {notification.title}
        </Text>
        <Text
          numberOfLines={notification.where ? 1 : 2}
          style={{
            color: theme.color.text2,
            fontFamily: theme.fontFamily.regular,
            fontSize: theme.fontSize.label,
          }}
        >
          {secondLine}
        </Text>
      </View>
      {/* The design prints a short stamp ('22m') here, not FreshnessLabel's
          'Last seen 22 minutes ago' - that wording is true only for a camera
          still checking in (design-system/components/FreshnessLabel.tsx),
          and its length was eating the row width the title needed. A fixed
          minWidth keeps the column from reflowing between short and long
          notifications in the same list. */}
      <Text
        numberOfLines={1}
        style={{
          color: theme.color.text3,
          fontFamily: theme.fontFamily.semibold,
          fontSize: theme.fontSize.caption,
          fontVariant: ['tabular-nums'],
          minWidth: 28,
          textAlign: 'right',
        }}
      >
        {age(notification.occurredAt)}
      </Text>
      {onPress ? <MaterialIcons color={theme.color.text3} name="chevron-right" size={20} /> : null}
    </Pressable>
  );
}
