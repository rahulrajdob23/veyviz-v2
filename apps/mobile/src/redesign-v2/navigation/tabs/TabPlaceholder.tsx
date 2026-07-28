// apps/mobile/src/redesign-v2/navigation/tabs/TabPlaceholder.tsx
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useTheme } from '../../design-system/theme';

// Rendered whenever a tab's feature plan has not replaced its entry file
// yet. It must say plainly that the section is unbuilt - it must never
// imitate an empty data state, or an unbuilt tab is indistinguishable from a
// tenant that genuinely has no data.
export function TabPlaceholder({ name }: { name: string }) {
  const theme = useTheme();
  return (
    <View style={[styles.placeholder, { backgroundColor: theme.color.bg }]}>
      <Text
        style={{
          color: theme.color.text2,
          fontSize: theme.fontSize.body,
          fontFamily: theme.fontFamily.regular,
        }}
      >
        {name} is not built yet
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  placeholder: { alignItems: 'center', flex: 1, justifyContent: 'center' },
});
