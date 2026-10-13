import React from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { CompositeNavigationProp } from '@react-navigation/native';

import { LoadMoreFooter } from '../design-system/components/LoadMoreFooter';
import { ResourceBoundary } from '../design-system/components/ResourceBoundary';
import { useTheme } from '../design-system/theme';
import type { RootStackParamList } from '../navigation/routes';
import { NotificationRow } from './components';
import type { MoreStackParamList } from './MoreNavigator';
import { useNotifications } from './useNotifications';
import { useRefreshControl } from '../state/useRefreshControl';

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
  const refreshControl = useRefreshControl(state.refreshing, state.reload);
  const canReadAll = state.hasMore || state.data?.some((item) => !item.read);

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
      {/* "Read all" is a small text action at the top right (prototype 918), not
          a full-width button. Clearing the unread marks is a tidy-up, not the
          reason the owner opened this screen, and it should not outrank the
          notifications themselves. */}
      {canReadAll ? <View style={{ alignItems: 'flex-end', paddingHorizontal: theme.spacing.md }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Read all"
          hitSlop={theme.spacing.sm}
          onPress={() => void state.markAllRead()}
          style={{ minHeight: theme.touch.minimum, justifyContent: 'center' }}
        >
          <Text
            style={{
              color: theme.color.primary,
              fontSize: theme.fontSize.label,
              fontWeight: theme.fontWeight.semibold,
              fontFamily: theme.fontFamily.semibold,
            }}
          >
            Read all
          </Text>
        </Pressable>
      </View> : null}
      <ResourceBoundary
        emptyBody="You are caught up. New notifications will show up here."
        emptyTitle="No notifications"
        // "Try again" re-asks for the page that failed. Pointing it at the
        // pull-to-refresh instead sent the owner back to page one and lost every
        // older page they had pressed "Show older" to reach.
        onRetry={state.retry}
        onRefresh={state.reload}
        state={state}
        style={{ flex: 1 }}
      >
        {(notifications) => (
          <FlatList
            refreshControl={refreshControl}
            contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.xs }}
            data={notifications}
            // The list stopped at whatever fitted in the newest page, and
            // ResourceBoundary's banner said so without offering a way past it.
            ListFooterComponent={
              <LoadMoreFooter
                // The older page did not arrive. The rows already here are kept -
                // that is the point of keeping them - but keeping them and saying
                // nothing made the press look as though it had done nothing at all.
                // Worded for what actually happened: nothing on screen went out of
                // date, an older page is simply missing, and pressing "Show older"
                // again re-asks for that same page.
                failureMessage="Could not load older notifications. The ones already here are still shown."
                hasMore={state.hasMore}
                label="Show older"
                loading={state.refreshing}
                moreFailed={state.moreFailed}
                onPress={state.loadMore}
                style={{ paddingTop: theme.spacing.md }}
              />
            }
            // ponytail: contentContainerStyle's `gap` above already spaces every
            // row - an ItemSeparatorComponent used to add a second gap on top,
            // doubling the row spacing the design calls for (see the linked
            // finding for the design's 8px number).
            keyExtractor={(item) => item.id}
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
