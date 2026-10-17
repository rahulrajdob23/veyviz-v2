import React from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { useTheme } from '../theme';

export function LoadingSkeleton({ lines = 3 }: { lines?: number }) {
  const theme = useTheme();
  const { t } = useTranslation();
  return (
    <View
      accessible
      accessibilityLabel={t('loading')}
      accessibilityRole="progressbar"
      style={{ gap: theme.spacing.xs, padding: theme.spacing.md }}
    >
      {Array.from({ length: lines }, (_, index) => (
        <View
          key={index}
          style={{
            height: 16,
            borderRadius: theme.radius.sm,
            backgroundColor: theme.color.surface2,
          }}
        />
      ))}
    </View>
  );
}
