// apps/mobile/src/redesign-v2/design-system/components/AppShell.tsx
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import { useServices } from '../../state/ServicesContext';
import { useTheme } from '../theme';
import { IconButton } from './IconButton';
import { ScopeSelector } from './ScopeSelector';
import { TopBar } from './TopBar';

// The scope switcher and account button act on the whole tenant, not on the one
// screen underneath them, so the design lets this row scroll away with the list
// instead of eating a fixed strip of it forever. A root-tab screen that wants
// that behaviour drops this into its own FlatList/ScrollView content (as the
// first item of its ListHeaderComponent) and passes `scopeRowInContent` to
// AppShell below so AppShell stops pinning a second copy of it.
export function AppShellScopeRow({ trailing }: { trailing?: React.ReactNode }) {
  const theme = useTheme();
  const { t } = useTranslation();
  const { onOpenAccount } = useServices();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: theme.spacing.md,
        paddingVertical: theme.spacing.xs,
      }}
    >
      <ScopeSelector />
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        {trailing}
        <IconButton
          accessibilityLabel={t('accountWorkspace')}
          icon="account-circle"
          onPress={onOpenAccount}
        />
      </View>
    </View>
  );
}

export function AppShell({
  title,
  titlePresentation = 'default',
  onBack,
  children,
  trailing,
  scopeRowInContent = false,
}: {
  title: string;
  titlePresentation?: 'default' | 'identity';
  onBack?: () => void;
  children: React.ReactNode;
  trailing?: React.ReactNode;
  // A root tab (no onBack) passes this once its own list carries AppShellScopeRow
  // in its ListHeaderComponent. Only the title strip stays pinned then - the
  // scope/account row scrolls with the content, giving back the ~90px the fixed
  // bar held permanently. Defaults to false so a screen that has not moved the
  // row yet keeps rendering it pinned, exactly as before - dropping the row here
  // without a screen picking it up would just delete the control, not fix it.
  scopeRowInContent?: boolean;
}) {
  const theme = useTheme();

  if (!onBack && scopeRowInContent) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.color.bg }}>
        <View
          style={{
            paddingHorizontal: theme.spacing.md,
            paddingVertical: theme.spacing.xs,
            backgroundColor: theme.color.bg,
            borderBottomWidth: 1,
            borderBottomColor: theme.color.border,
          }}
        >
          {/* Same title styling TopBar uses, reproduced here rather than called
              through TopBar: TopBar's only way to drop the scope/account row is
              its onBack branch, which also draws a back arrow this screen does
              not have. A fake back button that goes nowhere is worse than this
              one duplicated Text block. */}
          <Text
            accessibilityRole="header"
            accessibilityLabel={title}
            numberOfLines={titlePresentation === 'identity' ? 1 : 2}
            ellipsizeMode={titlePresentation === 'identity' ? 'middle' : 'tail'}
            style={{
              color: theme.color.text,
              fontSize: theme.fontSize.title,
              lineHeight: theme.lineHeight.title,
              fontWeight: theme.fontWeight.bold,
              fontFamily: theme.fontFamily.bold,
            }}
          >
            {title}
          </Text>
        </View>
        <View style={{ flex: 1 }}>{children}</View>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.color.bg }}>
      {/* `title` is rendered, not accepted and discarded. Fifteen screens passed a
          title into the previous version and none of them ever appeared on screen. */}
      <TopBar title={title} titlePresentation={titlePresentation} onBack={onBack} trailing={trailing} />
      <View style={{ flex: 1 }}>{children}</View>
    </View>
  );
}
