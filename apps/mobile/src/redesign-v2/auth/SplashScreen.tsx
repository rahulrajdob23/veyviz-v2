import React from 'react';
import { ActivityIndicator, Image, Text, View } from 'react-native';

import { logoMark } from '../design-system/brand';
import { useTheme } from '../design-system/theme';

export function SplashScreen() {
  const theme = useTheme();
  return (
    <View
      style={{
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        gap: theme.spacing.md,
        backgroundColor: theme.color.bg,
      }}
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
        Starting Veyviz
      </Text>
      <ActivityIndicator accessibilityLabel={'Starting Veyviz'} color={theme.color.primary} />
    </View>
  );
}
