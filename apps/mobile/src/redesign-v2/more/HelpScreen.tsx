import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import { SecondaryButton, SectionHeader } from '../design-system/components';
import { useTheme } from '../design-system/theme';
import { useCapability } from '../state/CapabilityContext';
import { useServices } from '../state/ServicesContext';
import { useSupportReference } from './supportReference';
import type { MoreStackParamList } from './MoreNavigator';

export function HelpScreen({ navigation }: NativeStackScreenProps<MoreStackParamList, 'Help'>) {
  const theme = useTheme();
  const hasNotifications = useCapability('notifications');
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
          If something is not working, review recent notifications for request errors and support references when available, or check your account settings. You can also contact your site administrator.
        </Text>
        <SecondaryButton
          label={hasNotifications ? 'Review notifications' : 'Open Settings'}
          onPress={() => {
            if (hasNotifications) navigation.navigate('Notifications');
            else navigation.navigate('Settings');
          }}
        />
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
