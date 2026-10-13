import React from 'react';
import { ScrollView, Text, View } from 'react-native';

import { SectionHeader } from '../design-system/components/SectionHeader';
import { useTheme } from '../design-system/theme';
import { getLastRequestId } from './supportReference';

export function HelpScreen() {
  const theme = useTheme();
  const requestId = getLastRequestId();

  return (
    <ScrollView
      contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}
      style={{ backgroundColor: theme.color.bg }}
    >
      <View>
        <SectionHeader title="Support" />
        <Text
          style={{
            color: theme.color.text2,
            fontSize: theme.fontSize.body,
            fontFamily: theme.fontFamily.regular,
          }}
        >
          If something is not working, contact your site administrator or Veyviz support.
        </Text>
      </View>

      <View>
        <SectionHeader title="Support reference" />
        <Text
          style={{
            color: theme.color.text2,
            fontSize: theme.fontSize.body,
            fontFamily: theme.fontFamily.regular,
          }}
        >
          {requestId
            ? `Last request reference: ${requestId}`
            : 'No request reference yet. This appears after something fails to load.'}
        </Text>
      </View>
    </ScrollView>
  );
}
