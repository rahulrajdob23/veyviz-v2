import React from 'react';
import { Text } from 'react-native';

import { formatFreshness } from '../../state/freshness';
import { useTheme } from '../theme';

export function FreshnessLabel({ observedAt, now }: { observedAt: string | null; now?: Date }) {
  const theme = useTheme();
  return (
    <Text
      style={{
        color: theme.color.text3,
        fontSize: theme.fontSize.caption,
        fontFamily: theme.fontFamily.regular,
      }}
    >
      {formatFreshness(observedAt, now)}
    </Text>
  );
}
