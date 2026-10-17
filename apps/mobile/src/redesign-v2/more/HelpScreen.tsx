import { useTranslation } from 'react-i18next';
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
  const { t } = useTranslation('more');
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
        <SectionHeader title={t('support')} />
        <Text
          style={{
            color: theme.color.text2,
            fontSize: theme.fontSize.body,
            fontFamily: theme.fontFamily.regular,
          }}
        >
          {t('supportBody')}
        </Text>
        <SecondaryButton
          label={hasNotifications ? t('reviewNotifications') : t('openSettings')}
          onPress={() => {
            if (hasNotifications) navigation.navigate('Notifications');
            else navigation.navigate('Settings');
          }}
        />
      </View>

      <View>
        <SectionHeader title={t('supportReference')} />
        <Text
          style={{
            color: theme.color.text2,
            fontSize: theme.fontSize.body,
            fontFamily: theme.fontFamily.regular,
          }}
        >
          {requestId
            ? t('recentReference', { reference: '\u2066' + requestId + '\u2069' })
            : t('noReference')}
        </Text>
      </View>
    </ScrollView>
  );
}
