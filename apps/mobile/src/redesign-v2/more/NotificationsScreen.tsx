import React from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { CompositeNavigationProp } from '@react-navigation/native';

import { ResourceBoundary } from '../design-system/components/ResourceBoundary';
import { SecondaryButton } from '../design-system/components/SecondaryButton';
import { useTheme } from '../design-system/theme';
import type { RootStackParamList } from '../navigation/routes';
import { NotificationRow } from './components';
import type { MoreStackParamList } from './MoreNavigator';
import { useNotifications } from './useNotifications';

export function NotificationsScreen({
  navigation,
}: {
  navigation: CompositeNavigationProp<
    NativeStackNavigationProp<MoreStackParamList, 'Notifications'>,
    NativeStackNavigationProp<RootStackParamList>
  >;
}) {
  const theme = useTheme();
  const state = useNotifications();

  const openDestination = (destination: {
    tab: string;
    screen: string;
    params: Record<string, string>;
  }) => {
    // ponytail: a notification's destination tab/screen is chosen at runtime
    // from data, not from a literal route name this stack knows about, so a
    // typed call is not possible here - see routes.ts's own comment on this
    // exact cross-tab shape (R7 Step 2).
    const parent = navigation.getParent() as
      | { navigate: (name: string, params?: unknown) => void }
      | undefined;
    parent?.navigate('Tabs', {
      screen: destination.tab,
      params: { screen: destination.screen, params: destination.params },
    });
  };

  return (
    <View style={{ flex: 1, backgroundColor: theme.color.bg }}>
      <View style={{ padding: theme.spacing.md, paddingBottom: 0 }}>
        <SecondaryButton label="Mark all as read" onPress={() => void state.markAllRead()} />
      </View>
      <ResourceBoundary
        emptyBody="You are caught up. New notifications will show up here."
        emptyTitle="No notifications"
        onRetry={state.reload}
        state={state}
      >
        {(notifications) => (
          <FlatList
            contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.xs }}
            data={notifications}
            ItemSeparatorComponent={() => <View style={{ height: theme.spacing.xs }} />}
            keyExtractor={(item) => item.id}
            refreshControl={
              <RefreshControl onRefresh={state.reload} refreshing={state.refreshing} />
            }
            renderItem={({ item }) => {
              const destination = item.destination;
              return (
                <NotificationRow
                  notification={item}
                  onPress={
                    destination
                      ? () => {
                          void state.markRead(item.id);
                          openDestination(destination);
                        }
                      : undefined
                  }
                />
              );
            }}
          />
        )}
      </ResourceBoundary>
    </View>
  );
}
