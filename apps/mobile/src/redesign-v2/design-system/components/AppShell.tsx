// apps/mobile/src/redesign-v2/design-system/components/AppShell.tsx
import React from 'react';
import { View } from 'react-native';

import { useTheme } from '../theme';
import { TopBar } from './TopBar';

export function AppShell({
  title,
  onBack,
  children,
  trailing,
}: {
  title: string;
  onBack?: () => void;
  children: React.ReactNode;
  trailing?: React.ReactNode;
}) {
  const theme = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: theme.color.bg }}>
      {/* `title` is rendered, not accepted and discarded. Fifteen screens passed a
          title into the previous version and none of them ever appeared on screen. */}
      <TopBar title={title} onBack={onBack} trailing={trailing} />
      <View style={{ flex: 1 }}>{children}</View>
    </View>
  );
}
