import React, { useEffect } from 'react';
import { BackHandler, FlatList, Text, View } from 'react-native';
import type {
  NativeStackNavigationProp,
  NativeStackScreenProps,
} from '@react-navigation/native-stack';

import { LoadMoreFooter } from '../design-system/components/LoadMoreFooter';
import { ResourceBoundary } from '../design-system/components/ResourceBoundary';
import { SecondaryButton } from '../design-system/components/SecondaryButton';
import { useTheme } from '../design-system/theme';
import { ALL_SITES, useScope } from '../state/ScopeContext';
import { useServices } from '../state/ServicesContext';
import { RecordingCard } from './components';
import type { MoreStackParamList } from './MoreNavigator';
import { useRecordings } from './useRecordings';
import { useRefreshControl } from '../state/useRefreshControl';
import { navigateToTabScreen } from '../navigation/crossTabNavigation';

export function returnToRecordingOrigin(
  navigation: Pick<NativeStackNavigationProp<MoreStackParamList, 'Recordings'>, 'getParent'>,
  tab: 'Home' | 'Live',
) {
  let parent = navigation.getParent?.();
  for (let depth = 0; parent && depth < 4; depth += 1) {
    const origin = parent.getState().routes.find((candidate) => candidate.name === tab);
    const state = origin?.state;
    const destination = state?.routes[state.index ?? 0];
    if (origin) {
      navigateToTabScreen(navigation, tab, destination?.name ?? (tab === 'Home' ? 'PortfolioHome' : 'LiveGrid'), (destination?.params as Record<string, unknown> | undefined) ?? {});
      return;
    }
    parent = parent.getParent();
  }
  navigateToTabScreen(navigation, tab, tab === 'Home' ? 'PortfolioHome' : 'LiveGrid');
}

export function RecordingsScreen({
  navigation,
  route,
}: {
  navigation: NativeStackNavigationProp<MoreStackParamList, 'Recordings'>;
  route: NativeStackScreenProps<MoreStackParamList, 'Recordings'>['route'];
}) {
  const theme = useTheme();
  const services = useServices();
  const { scope, setScope } = useScope();
  const siteId = scope.kind === 'site' ? scope.siteId : undefined;
  const siteName = scope.kind === 'site' ? scope.siteName : undefined;
  const cameraId = route.params?.cameraId?.trim() || undefined;
  const state = useRecordings(siteId, cameraId);
  const refreshControl = useRefreshControl(state.refreshing, state.reload);
  const returnTab = route.params?.returnTab;
  useEffect(() => {
    if (!returnTab) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!navigation.isFocused()) return false;
      returnToRecordingOrigin(navigation, returnTab);
      return true;
    });
    return () => subscription.remove();
  }, [navigation, returnTab]);

  const clearParentIntent = () => {
    // The tab's nested params otherwise replay a cleared camera on remount.
    navigation.getParent?.()?.setParams({ screen: undefined, params: undefined, initial: undefined });
  };
  const clearCamera = () => {
    clearParentIntent();
    navigation.setParams({ cameraId: undefined, cameraName: undefined });
  };
  // A camera the app cannot name is described without one. An empty list under a
  // silent camera filter reads as "this business has no recordings", which is the
  // wrong thing to conclude and the owner has no way to see why.
  //
  // The name that travelled with the jump is preferred over the lookup: this tab's map
  // is keyed by the registry id from /cameras, while the Live tab addresses a camera by
  // the source id its recorder uses, so the lookup alone almost never finds the name.
  const cameraLabel = cameraId
    ? route.params?.cameraName?.trim() || services.names.camera.get(cameraId)
    : undefined;

  return (
    <View style={{ flex: 1, backgroundColor: theme.color.bg }}>
      {siteId || cameraId ? (
        <View
          style={{
            gap: theme.spacing.xs,
            paddingHorizontal: theme.spacing.md,
            paddingTop: theme.spacing.md,
          }}
        >
          {siteName ? (
            <>
              <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.body }}>
                {`Showing recordings at ${siteName} only.`}
              </Text>
              <SecondaryButton label="Show all sites" onPress={() => {
                clearParentIntent();
                setScope(ALL_SITES);
              }} />
            </>
          ) : null}
          {cameraId ? (
            <>
              <Text
                style={{
                  color: theme.color.text2,
                  fontFamily: theme.fontFamily.regular,
                  fontSize: theme.fontSize.body,
                }}
              >
                {cameraLabel
                  ? `Showing recordings from ${cameraLabel} only.`
                  : 'Showing recordings from one camera only.'}
              </Text>
              <SecondaryButton
                label={siteName ? `Show all cameras at ${siteName}` : 'Show all recordings'}
                onPress={clearCamera}
              />
            </>
          ) : null}
        </View>
      ) : null}
      <ResourceBoundary
        emptyBody={
          cameraId && siteName
            ? `No recordings from this camera at ${siteName} match the selected filters.`
            : siteName
              ? `No recordings at ${siteName} match the selected site.`
              : cameraId
                ? 'This camera has no recordings yet.'
                : 'Recordings will appear here once cameras have captured footage.'
        }
        emptyTitle="No recordings yet"
        // `retry` re-asks for the page that failed; `reload` collapses back to page one and
        // is what the pull-down gesture above is for. Now that "Show older" can reach a
        // page two that fails, retrying with `reload` would throw away every older page the
        // owner pulled in to get there.
        onRetry={state.retry}
        onRefresh={state.reload}
        state={state}
        style={{ flex: 1 }}
      >
        {(recordings) => (
          <FlatList
            refreshControl={refreshControl}
            contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.xs }}
            data={recordings}
            // No ItemSeparatorComponent: `contentContainerStyle`'s `gap` above
            // already spaces every row by the design's 8px, and a separator on
            // top of it doubled that - the same leftover Notifications removed
            // (more-notifications-paging.render.test.tsx pins it there).
            // Reaching the end of a full page used to be a dead end - the
            // banner above said more existed with nothing pressable to reach
            // it. Same control, same wording, as Notifications' sibling list.
            ListFooterComponent={
              <LoadMoreFooter
                // The older page did not arrive. Said beside the control that
                // asked for it, and worded for what actually happened: nothing
                // on screen went out of date, an older page is simply missing.
                // Pressing "Show older" again re-asks for that same page.
                failureMessage="Could not load older recordings. The ones already here are still shown."
                hasMore={state.hasMore}
                label="Show older"
                loading={state.refreshing}
                moreFailed={state.moreFailed}
                onPress={state.loadMore}
                style={{ paddingTop: theme.spacing.md }}
              />
            }
            keyExtractor={(item) => item.id}
            renderItem={({ item }) => (
              <RecordingCard
                onPress={() => navigation.navigate('RecordingPlayer', { recordingId: item.id })}
                recording={item}
              />
            )}
          />
        )}
      </ResourceBoundary>
    </View>
  );
}
