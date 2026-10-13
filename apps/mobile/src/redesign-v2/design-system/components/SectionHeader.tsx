import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useTheme } from '../theme';

export function SectionHeader({
  title,
  actionLabel,
  onAction,
}: {
  title: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const theme = useTheme();
  return (
    // More space above than below: the heading has to read as belonging to
    // the content under it, not floating evenly between two sections.
    <View style={[styles.row, { paddingTop: theme.spacing.md, paddingBottom: theme.spacing.xxs }]}>
      <Text
        style={{
          color: theme.color.text,
          fontSize: theme.fontSize.section,
          fontWeight: theme.fontWeight.bold,
          fontFamily: theme.fontFamily.bold,
        }}
      >
        {title}
      </Text>
      {actionLabel && onAction ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          hitSlop={theme.touch.minimum / 2}
          style={{ minHeight: theme.touch.minimum, justifyContent: 'center' }}
          onPress={onAction}
        >
          <Text
            style={{
              color: theme.color.primary,
              fontSize: theme.fontSize.label,
              fontFamily: theme.fontFamily.regular,
            }}
          >
            {actionLabel}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
});
