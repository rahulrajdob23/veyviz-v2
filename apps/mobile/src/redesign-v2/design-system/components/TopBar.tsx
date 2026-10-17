// apps/mobile/src/redesign-v2/design-system/components/TopBar.tsx
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import { useServices } from '../../state/ServicesContext';
import { useTheme } from '../theme';
import { IconButton } from './IconButton';
import { ScopeSelector } from './ScopeSelector';

export function TopBar({
  title,
  titlePresentation = 'default',
  onBack,
  trailing,
}: {
  title: string;
  titlePresentation?: 'default' | 'identity';
  onBack?: () => void;
  trailing?: React.ReactNode;
}) {
  const theme = useTheme();
  const { t } = useTranslation();
  const { onOpenAccount } = useServices();

  const titleRow = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.xxs }}>
      {onBack ? (
        <IconButton accessibilityLabel={t('goBack')} icon="arrow-back" onPress={onBack} />
      ) : null}
      <Text
        accessibilityRole="header"
        accessibilityLabel={title}
        numberOfLines={titlePresentation === 'identity' ? 1 : 2}
        ellipsizeMode={titlePresentation === 'identity' ? 'middle' : 'tail'}
        style={{
          color: theme.color.text,
          flexShrink: 1,
          // theme.fontSize.title (22/28), one full step above SectionHeader's `section`
          // (17) - without that gap the screen name and a heading inside the screen
          // read as the same rank, and the owner has to read to tell them apart.
          fontSize: theme.fontSize.title,
          lineHeight: theme.lineHeight.title,
          fontWeight: theme.fontWeight.bold,
          fontFamily: theme.fontFamily.bold,
        }}
      >
        {title}
      </Text>
    </View>
  );

  // A pushed screen (onBack set) is looking at one alert, one camera, one site - the
  // scope switcher and account button both act on the whole tenant, so neither applies
  // and both are dropped. Only a tab root gets the second, smaller row that carries them.
  if (onBack) {
    return (
      <View
        style={{
          paddingHorizontal: theme.spacing.md,
          paddingVertical: theme.spacing.xs,
          backgroundColor: theme.color.bg,
          borderBottomWidth: 1,
          borderBottomColor: theme.color.border,
        }}
      >
        {titleRow}
      </View>
    );
  }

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
      {/* Title first, so the eye meets the screen's own name before its plumbing. */}
      {titleRow}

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
            accessibilityLabel={t('accountWorkspace')}
            icon="account-circle"
            onPress={onOpenAccount}
          />
        </View>
      </View>
    </View>
  );
}
