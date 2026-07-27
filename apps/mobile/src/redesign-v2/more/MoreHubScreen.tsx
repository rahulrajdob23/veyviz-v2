import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { SectionHeader } from '../design-system/components/SectionHeader';
import { useTheme } from '../design-system/theme';
import { useCapability } from '../state/CapabilityContext';
import { useServices } from '../state/ServicesContext';
import { SettingRow } from './components';
import type { MoreStackParamList } from './MoreNavigator';

export function MoreHubScreen({
  navigation,
}: {
  navigation: NativeStackNavigationProp<MoreStackParamList, 'MoreHub'>;
}) {
  const theme = useTheme();
  const services = useServices();
  const hasRecordings = useCapability('recordings');
  const hasNotifications = useCapability('notifications');
  const hasReports = useCapability('reports');

  return (
    <ScrollView
      contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}
      style={{ backgroundColor: theme.color.bg }}
    >
      <View>
        <SectionHeader title="Account" />
        <Text style={{ color: theme.color.text, fontSize: theme.fontSize.body }}>
          {services.accountLabel}
        </Text>
        {services.workspaces.length > 1 ? (
          <SettingRow icon="swap-horiz" label="Switch workspace" onPress={services.onOpenAccount} />
        ) : null}
      </View>

      <View>
        <SectionHeader title="Evidence" />
        {hasRecordings ? (
          <SettingRow
            icon="video-library"
            label="Recordings"
            onPress={() => navigation.navigate('Recordings')}
          />
        ) : null}
        {hasNotifications ? (
          <SettingRow
            icon="notifications"
            label="Notifications"
            onPress={() => navigation.navigate('Notifications')}
          />
        ) : null}
        {hasReports ? (
          <SettingRow
            icon="description"
            label="Reports"
            onPress={() => navigation.navigate('Reports')}
          />
        ) : null}
      </View>

      <View>
        <SectionHeader title="App" />
        <SettingRow
          icon="settings"
          label="Settings"
          onPress={() => navigation.navigate('Settings')}
        />
        <SettingRow icon="help-outline" label="Help" onPress={() => navigation.navigate('Help')} />
      </View>
    </ScrollView>
  );
}
