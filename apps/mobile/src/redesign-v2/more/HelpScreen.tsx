import React from 'react';
import { ScrollView, Text, View } from 'react-native';

import { SectionHeader } from '../design-system/components/SectionHeader';
import { useTheme } from '../design-system/theme';
import { useServices } from '../state/ServicesContext';
import { useSupportReference } from './supportReference';

export function HelpScreen() {
  const theme = useTheme();
  const services = useServices();
  const requestId = useSupportReference(services.session);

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
            ? `Recent More request reference: ${requestId}`
            : 'No reference is available here for this session. If a failed request shows a support reference, include it when contacting support.'}
        </Text>
      </View>
    </ScrollView>
  );
}
