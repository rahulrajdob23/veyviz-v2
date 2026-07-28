import React from 'react';
import { Pressable, Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import { FreshnessLabel } from '../../design-system/components/FreshnessLabel';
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
        // Unread rows sit on a lifted surface (prototype 1364) so an owner sees
        // what is new before reading a word. Press feedback moves opacity, not
        // the background, so the two signals cannot mask each other.
        backgroundColor: notification.read ? theme.color.surface : theme.color.surface2,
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
            fontWeight: notification.read ? theme.fontWeight.regular : theme.fontWeight.semibold,
          }}
        >
          {notification.title}
        </Text>
        <Text
          numberOfLines={notification.where ? 1 : 2}
          style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}
        >
          {secondLine}
        </Text>
      </View>
      <FreshnessLabel observedAt={notification.occurredAt} />
      {onPress ? <MaterialIcons color={theme.color.text3} name="chevron-right" size={20} /> : null}
    </Pressable>
  );
}
