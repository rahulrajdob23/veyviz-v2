import React from 'react';
import { FlatList, Text, View } from 'react-native';
import type {
  NativeStackNavigationProp,
  NativeStackScreenProps,
} from '@react-navigation/native-stack';

import { ResourceBoundary } from '../design-system/components/ResourceBoundary';
import { SecondaryButton } from '../design-system/components/SecondaryButton';
import { useTheme } from '../design-system/theme';
import { useScope } from '../state/ScopeContext';
import { useServices } from '../state/ServicesContext';
import { RecordingCard } from './components';
import type { MoreStackParamList } from './MoreNavigator';
import { useRecordings } from './useRecordings';
import { useRefreshControl } from '../state/useRefreshControl';

export function RecordingsScreen({
  navigation,
  route,
}: {
  navigation: NativeStackNavigationProp<MoreStackParamList, 'Recordings'>;
  route: NativeStackScreenProps<MoreStackParamList, 'Recordings'>['route'];
}) {
  const theme = useTheme();
  const services = useServices();
  const { scope } = useScope();
  const siteId = scope.kind === 'site' ? scope.siteId : undefined;
  const cameraId = route.params?.cameraId?.trim() || undefined;
  const state = useRecordings(siteId, cameraId);
  const refreshControl = useRefreshControl(state.refreshing, state.reload);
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
      {cameraId ? (
        <View
          style={{
            gap: theme.spacing.xs,
            paddingHorizontal: theme.spacing.md,
            paddingTop: theme.spacing.md,
          }}
        >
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
            label="Show all recordings"
            onPress={() => navigation.setParams({ cameraId: undefined, cameraName: undefined })}
          />
        </View>
      ) : null}
      <ResourceBoundary
        emptyBody={
          cameraId
            ? 'This camera has no recordings yet.'
            : 'Recordings will appear here once cameras have captured footage.'
        }
        emptyTitle="No recordings yet"
        // `retry` re-asks for the page that failed; `reload` collapses back to page one and
        // is what the pull-down gesture above is for. Now that "Show older" can reach a
        // page two that fails, retrying with `reload` would throw away every older page the
        // owner pulled in to get there.
        onRetry={state.retry}
        state={state}
        style={{ flex: 1 }}
      >
        {(recordings) => (
          <FlatList
            refreshControl={refreshControl}
            contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.xs }}
            data={recordings}
            ItemSeparatorComponent={() => <View style={{ height: theme.spacing.xs }} />}
            // Reaching the end of a full page used to be a dead end - the
            // banner above said more existed with nothing pressable to reach
            // it. Same control, same wording, as Notifications' sibling list.
            ListFooterComponent={
              state.hasMore || state.moreFailed ? (
                <View style={{ gap: theme.spacing.sm, paddingTop: theme.spacing.md }}>
                  {/* The older page did not arrive. Said beside the control that
                      asked for it, and worded for what actually happened:
                      nothing on screen went out of date, an older page is
                      simply missing. Pressing "Show older" again re-asks for
                      that same page. */}
                  {state.moreFailed ? (
                    <Text
                      accessibilityLiveRegion="polite"
                      style={{
                        color: theme.color.warning,
                        fontFamily: theme.fontFamily.regular,
                        fontSize: theme.fontSize.body,
                      }}
                    >
                      Could not load older recordings. The ones already here are still shown.
                    </Text>
                  ) : null}
                  {state.hasMore ? (
                    <SecondaryButton
                      disabled={state.refreshing}
                      disabledHint="Still loading"
                      label="Show older"
                      onPress={state.loadMore}
                    />
                  ) : null}
                </View>
              ) : null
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
