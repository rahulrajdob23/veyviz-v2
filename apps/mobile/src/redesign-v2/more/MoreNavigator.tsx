import { useTranslation } from 'react-i18next';
import React from 'react';
import { useWindowDimensions } from 'react-native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { useTheme } from '../design-system/theme';
import { IconButton } from '../design-system/components/IconButton';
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
import { RecordingsScreen, returnToRecordingOrigin } from './RecordingsScreen';
import { ReportsScreen } from './ReportsScreen';
import { SettingsScreen } from './SettingsScreen';

// This tab's own pushed-screen param list. routes.ts's REGISTERED_ROUTES.More
// names every one of these screens; it is the only thing linking.ts is
// allowed to point a notification destination at.
//
// Four of the screens this file mounts import this name back (MoreHubScreen,
// NotificationsScreen, RecordingsScreen, RecordingPlayerScreen), which madge
// reports as four circular dependencies. They are erased at build: every one
// of those imports is `import type`, so nothing survives into the bundle and
// the runtime module graph has no cycle (`madge --circular` with
// skipTypeImports over apps/mobile finds none). Keep them `import type`. A
// value import from a screen back to this file would make the cycle real, and
// Metro would evaluate a half-initialised MoreNavigator on the way in.
export type MoreStackParamList = {
  MoreHub: undefined;
  // Opened from a camera, the list holds that camera's recordings. Opened from
  // More it holds everything, as before. The name rides along because this tab
  // cannot resolve it from the id the Live tab addresses a camera by.
  Recordings: { cameraId?: string; cameraName?: string; returnTab?: 'Home' | 'Live' } | undefined;
  RecordingPlayer: { recordingId: string };
  Notifications: undefined;
  Reports: undefined;
  Settings: undefined;
  Help: undefined;
};

const Stack = createNativeStackNavigator<MoreStackParamList>();

export default function MoreNavigator() {
  useServices();
  const { t } = useTranslation('more');
  const theme = useTheme();
  const { width, height } = useWindowDimensions();
  const hasRecordings = useCapability('recordings');
  const hasNotifications = useCapability('notifications');
  const hasReports = useCapability('reports');

  return (
    <Stack.Navigator
      initialRouteName="MoreHub"
      screenOptions={{
        headerStyle: { backgroundColor: theme.color.surface },
        headerTintColor: theme.color.text,
        // Without an explicit fontFamily, RN Navigation's header title falls
        // back to the OS default (Roboto on Android) while every other piece
        // of text on the screen is Inter - the one word telling the owner
        // which screen they're on reads in a different typeface from
        // everything below it. theme.fontSize.section (17) is the design's
        // "font:700 16px Inter" overlay-header size, rounded to the nearest
        // token (prototype lines 917, 936, 958).
        headerTitleStyle: {
          color: theme.color.text,
          fontFamily: theme.fontFamily.bold,
          fontSize: theme.fontSize.section,
        },
      }}
    >
      <Stack.Screen component={MoreHubScreen} name="MoreHub" options={{ title: t('more') }} />
      {hasRecordings ? (
        <Stack.Screen
          component={RecordingsScreen}
          name="Recordings"
          options={({ navigation, route }) => ({
            title: t('recordings'),
            ...(route.params?.returnTab ? {
              headerBackVisible: false,
              gestureEnabled: false,
              headerLeft: () => (
                <IconButton accessibilityLabel={t('back')} icon="back"
                  onPress={() => returnToRecordingOrigin(navigation, route.params!.returnTab!)} />
              ),
            } : {}),
          })}
        />
      ) : null}
      {hasRecordings ? (
        <Stack.Screen
          component={RecordingPlayerScreen}
          name="RecordingPlayer"
          options={{ title: t('recording'), headerShown: width <= height }}
        />
      ) : null}
      {hasNotifications ? (
        <Stack.Screen
          component={NotificationsScreen}
          name="Notifications"
          options={{ title: t('notifications') }}
        />
      ) : null}
      {hasReports ? (
        <Stack.Screen component={ReportsScreen} name="Reports" options={{ title: t('reports') }} />
      ) : null}
      <Stack.Screen component={SettingsScreen} name="Settings" options={{ title: t('settings') }} />
      <Stack.Screen component={HelpScreen} name="Help" options={{ title: t('help') }} />
    </Stack.Navigator>
  );
}
