import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import { useTheme } from '../theme';

export type StatusTone = 'healthy' | 'warning' | 'danger' | 'intel' | 'neutral';

export function StatusPill({
  tone,
  icon,
  label,
}: {
  tone: StatusTone;
  icon: string;
  label: string;
}) {
  const theme = useTheme();
  // Explicit maps rather than a template-literal lookup, so `neutral` stays type-safe.
  const foreground = {
    healthy: theme.color.healthy,
    warning: theme.color.warning,
    danger: theme.color.danger,
    intel: theme.color.intel,
    neutral: theme.color.text2,
  }[tone];
  const background = {
    healthy: theme.color.healthySoft,
    warning: theme.color.warningSoft,
    danger: theme.color.dangerSoft,
    intel: theme.color.intelSoft,
    neutral: theme.color.surface2,
  }[tone];

  return (
    <View
      accessible
      accessibilityLabel={label}
      accessibilityRole="text"
      style={[styles.pill, { backgroundColor: background, borderRadius: theme.radius.pill }]}
    >
      <MaterialIcons name={icon as never} size={14} color={foreground} />
      <Text
        style={{
          color: foreground,
          fontSize: theme.fontSize.label,
          fontWeight: theme.fontWeight.medium,
          fontFamily: theme.fontFamily.medium,
        }}
      >
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
});
