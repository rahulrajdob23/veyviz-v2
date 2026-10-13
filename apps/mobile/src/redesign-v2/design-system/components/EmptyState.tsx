import React from 'react';
import { Text, View } from 'react-native';

import { useTheme } from '../theme';
import { Icon } from './Icon';

// A good-day empty state is reassurance, not a failure - the icon and colour
// stay in the healthy range, never the warning/danger range used elsewhere.
export function EmptyState({ icon, title, body }: { icon: string; title: string; body: string }) {
  const theme = useTheme();
  return (
    // Read out as one reassuring sentence when it appears; nothing here is
    // interactive, so grouping the title and body together costs no focus stop
    // and stops a screen reader from meeting a silent, apparently blank tab.
    <View
      accessible
      accessibilityLiveRegion="polite"
      accessibilityRole="summary"
      style={{ alignItems: 'center', gap: theme.spacing.xs, padding: theme.spacing.lg }}
    >
      <Icon color={theme.color.healthy} name={icon} size={32} />
      <Text
        style={{
          color: theme.color.text,
          fontSize: theme.fontSize.section,
          fontWeight: theme.fontWeight.bold,
          fontFamily: theme.fontFamily.bold,
          textAlign: 'center',
        }}
      >
        {title}
      </Text>
      <Text
        style={{
          color: theme.color.text2,
          fontSize: theme.fontSize.body,
          fontFamily: theme.fontFamily.regular,
          textAlign: 'center',
        }}
      >
        {body}
      </Text>
    </View>
  );
}
