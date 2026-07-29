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
  const cameraLabel = cameraId ? services.names.camera.get(cameraId) : undefined;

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
            onPress={() => navigation.setParams({ cameraId: undefined })}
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
        onRetry={state.reload}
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
              state.hasMore ? (
                <View style={{ paddingTop: theme.spacing.md }}>
                  <SecondaryButton
                    disabled={state.refreshing}
                    disabledHint="Still loading"
                    label="Show older"
                    onPress={state.loadMore}
                  />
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
