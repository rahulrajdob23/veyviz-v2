// apps/mobile/src/redesign-v2/design-system/components/TopBar.tsx
import React from 'react';
import { Text, View } from 'react-native';

import { useServices } from '../../state/ServicesContext';
import { useTheme } from '../theme';
import { IconButton } from './IconButton';
import { ScopeSelector } from './ScopeSelector';

export function TopBar({
  title,
  onBack,
  trailing,
}: {
  title: string;
  onBack?: () => void;
  trailing?: React.ReactNode;
}) {
  const theme = useTheme();
  const { onOpenAccount } = useServices();
  return (
    <View
      style={{
        paddingHorizontal: theme.spacing.md,
        paddingVertical: theme.spacing.xs,
        backgroundColor: theme.color.bg,
        borderBottomWidth: 1,
        borderBottomColor: theme.color.border,
        gap: theme.spacing.xxs,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <ScopeSelector />
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          {trailing}
          <IconButton
            accessibilityLabel="Account and workspace"
            icon="account-circle"
            onPress={onOpenAccount}
          />
        </View>
      </View>

      {/* A pushed screen must have a visible way back; a root tab must not pretend to. */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.xxs }}>
        {onBack ? (
          <IconButton accessibilityLabel="Go back" icon="arrow-back" onPress={onBack} />
        ) : null}
        <Text
          accessibilityRole="header"
          numberOfLines={2}
          style={{
            color: theme.color.text,
            flexShrink: 1,
            fontSize: theme.fontSize.section,
            fontWeight: theme.fontWeight.bold,
            fontFamily: theme.fontFamily.bold,
          }}
        >
          {title}
        </Text>
      </View>
    </View>
  );
}
