import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { useTheme } from '../design-system/theme';
import { useCapability } from '../state/CapabilityContext';
// useServices is called here (not just imported) so a MoreNavigator mounted
// outside ServicesProvider fails fast, exactly as its own doc comment on
// MoreTab.tsx requires - this file reads its own services rather than
// receiving them as a prop.
import { useServices } from '../state/ServicesContext';
import { HelpScreen } from './HelpScreen';
import { MoreHubScreen } from './MoreHubScreen';
import { NotificationsScreen } from './NotificationsScreen';
import { RecordingPlayerScreen } from './RecordingPlayerScreen';
import { RecordingsScreen } from './RecordingsScreen';
import { ReportsScreen } from './ReportsScreen';
import { SettingsScreen } from './SettingsScreen';

// This tab's own pushed-screen param list. routes.ts's REGISTERED_ROUTES.More
// names every one of these screens; it is the only thing linking.ts is
// allowed to point a notification destination at.
export type MoreStackParamList = {
  MoreHub: undefined;
  Recordings: undefined;
  RecordingPlayer: { recordingId: string };
  Notifications: undefined;
  Reports: undefined;
  Settings: undefined;
  Help: undefined;
};

const Stack = createNativeStackNavigator<MoreStackParamList>();

export default function MoreNavigator() {
  useServices();
  const theme = useTheme();
  const hasRecordings = useCapability('recordings');
  const hasNotifications = useCapability('notifications');
  const hasReports = useCapability('reports');

  return (
    <Stack.Navigator
      screenOptions={{
        headerStyle: { backgroundColor: theme.color.surface },
        headerTintColor: theme.color.text,
        headerTitleStyle: { color: theme.color.text },
      }}
    >
      <Stack.Screen component={MoreHubScreen} name="MoreHub" options={{ title: 'More' }} />
      {hasRecordings ? (
        <Stack.Screen
          component={RecordingsScreen}
          name="Recordings"
          options={{ title: 'Recordings' }}
        />
      ) : null}
      {hasRecordings ? (
        <Stack.Screen
          component={RecordingPlayerScreen}
          name="RecordingPlayer"
          options={{ title: 'Recording' }}
        />
      ) : null}
      {hasNotifications ? (
        <Stack.Screen
          component={NotificationsScreen}
          name="Notifications"
          options={{ title: 'Notifications' }}
        />
      ) : null}
      {hasReports ? (
        <Stack.Screen component={ReportsScreen} name="Reports" options={{ title: 'Reports' }} />
      ) : null}
      <Stack.Screen component={SettingsScreen} name="Settings" options={{ title: 'Settings' }} />
      <Stack.Screen component={HelpScreen} name="Help" options={{ title: 'Help' }} />
    </Stack.Navigator>
  );
}
