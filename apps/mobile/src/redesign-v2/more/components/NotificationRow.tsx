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
        backgroundColor: pressed ? theme.color.surface2 : theme.color.surface,
        borderRadius: theme.radius.md,
      })}
    >
      <View
        style={{
          width: 8,
          height: 8,
          borderRadius: 4,
          backgroundColor: notification.read ? 'transparent' : theme.color.primary,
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
          numberOfLines={2}
          style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}
        >
          {notification.message}
        </Text>
        <FreshnessLabel observedAt={notification.occurredAt} />
      </View>
      {onPress ? <MaterialIcons color={theme.color.text3} name="chevron-right" size={20} /> : null}
    </Pressable>
  );
}
