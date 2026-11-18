import { useTranslation } from 'react-i18next';
import React from 'react';
import { ActivityIndicator, Image, StyleSheet, Text, View } from 'react-native';

import type { AppLanguage } from '../i18n/language';
import { logoMark } from '../design-system/brand';
import { useTheme } from '../design-system/theme';

export function SplashScreen({ overlay = false, topAction, language }: { overlay?: boolean; topAction?: React.ReactNode; language?: AppLanguage } = {}) {
  const { t } = useTranslation('auth');
  const theme = useTheme();
  const label = t('starting', { lng: language });
  return (
    <View
      testID={overlay ? 'auth-progress' : 'startup-progress'}
      accessibilityViewIsModal={overlay}
      accessibilityLiveRegion="polite"
      style={[{
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        gap: theme.spacing.md,
        backgroundColor: theme.color.bg,
      }, overlay ? { ...StyleSheet.absoluteFillObject, zIndex: 1 } : undefined]}
    >
      {topAction ? (
        <View style={{ position: 'absolute', top: theme.spacing.md, width: '100%', maxWidth: 480, paddingHorizontal: theme.spacing.md }}>
          {topAction}
        </View>
      ) : null}
      <Image
        accessibilityLabel={'Veyviz'}
        source={logoMark(theme.scheme)}
        style={{ width: theme.spacing.xxxl, height: theme.spacing.xxxl }}
      />
      <Text
        style={{
          color: theme.color.text,
          fontSize: theme.fontSize.section,
          fontWeight: theme.fontWeight.bold,
          fontFamily: theme.fontFamily.bold,
          textAlign: 'center',
        }}
      >
        {label}
      </Text>
      <ActivityIndicator accessibilityLabel={label} color={theme.color.primary} />
    </View>
  );
}
