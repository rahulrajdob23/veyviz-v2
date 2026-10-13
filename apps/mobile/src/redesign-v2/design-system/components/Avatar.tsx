// apps/mobile/src/redesign-v2/design-system/components/Avatar.tsx
import React from 'react';
import { Text, View } from 'react-native';

import { useTheme } from '../theme';

const SIZE = 40;

/** First letter of up to the first two words, uppercased - "Mehta Group" -> "MG". */
export function initialsFromName(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return words
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join('');
}

/** A round initials badge standing in for a workspace's identity where no logo exists. */
export function Avatar({ name }: { name: string }) {
  const theme = useTheme();
  return (
    <View
      accessible={false}
      style={{
        width: SIZE,
        height: SIZE,
        borderRadius: SIZE / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.color.primarySoft,
        alignSelf: 'center',
      }}
    >
      <Text
        style={{
          color: theme.color.primary,
          fontSize: theme.fontSize.label,
          fontWeight: theme.fontWeight.bold,
          fontFamily: theme.fontFamily.bold,
        }}
      >
        {initialsFromName(name)}
      </Text>
    </View>
  );
}
