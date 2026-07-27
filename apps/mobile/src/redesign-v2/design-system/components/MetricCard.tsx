import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { formatCountLabel } from '../../state/resourceState';
import { useTheme } from '../theme';

export function MetricCard({
  label,
  value,
  caption,
}: {
  label: string;
  value: number | null;
  caption?: string;
}) {
  const theme = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${formatCountLabel(value)}`}
      style={[
        styles.card,
        {
          backgroundColor: theme.color.surface,
          borderColor: theme.color.border,
          borderRadius: theme.radius.lg,
          padding: theme.spacing.md,
        },
      ]}
    >
      <Text
        style={{
          color: theme.color.text,
          fontSize: theme.fontSize.display,
          lineHeight: theme.lineHeight.display,
          fontWeight: theme.fontWeight.heavy,
          fontVariant: ['tabular-nums'],
        }}
      >
        {formatCountLabel(value)}
      </Text>
      <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}>{label}</Text>
      {caption ? (
        <Text style={{ color: theme.color.text3, fontSize: theme.fontSize.caption }}>
          {caption}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({ card: { borderWidth: 1, flex: 1, gap: 4 } });
