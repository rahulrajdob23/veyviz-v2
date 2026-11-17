import { useTranslation } from 'react-i18next';
import React from 'react';
import { ActivityIndicator, Image, StyleSheet, Text, View } from 'react-native';

import { logoMark } from '../design-system/brand';
import { useTheme } from '../design-system/theme';

export function SplashScreen({ overlay = false }: { overlay?: boolean } = {}) {
  const { t } = useTranslation('auth');
  const theme = useTheme();
  return (
    <View
      testID={overlay ? 'auth-progress' : undefined}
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
        }}
      >
        {t('starting')}
      </Text>
      <ActivityIndicator accessibilityLabel={t('starting')} color={theme.color.primary} />
    </View>
  );
}
