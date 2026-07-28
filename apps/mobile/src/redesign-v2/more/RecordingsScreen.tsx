import React from 'react';
import { FlatList, View } from 'react-native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { ResourceBoundary } from '../design-system/components/ResourceBoundary';
import { useTheme } from '../design-system/theme';
import { useScope } from '../state/ScopeContext';
import { RecordingCard } from './components';
import type { MoreStackParamList } from './MoreNavigator';
import { useRecordings } from './useRecordings';
import { useRefreshControl } from '../state/useRefreshControl';

export function RecordingsScreen({
  navigation,
}: {
  navigation: NativeStackNavigationProp<MoreStackParamList, 'Recordings'>;
}) {
  const theme = useTheme();
  const { scope } = useScope();
  const siteId = scope.kind === 'site' ? scope.siteId : undefined;
  const state = useRecordings(siteId);
  const refreshControl = useRefreshControl(state.refreshing, state.reload);

  return (
    <View style={{ flex: 1, backgroundColor: theme.color.bg }}>
      <ResourceBoundary
        emptyBody="Recordings will appear here once cameras have captured footage."
        emptyTitle="No recordings yet"
        onRetry={state.reload}
        state={state}
      >
        {(recordings) => (
          <FlatList
            refreshControl={refreshControl}
            contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.xs }}
            data={recordings}
            ItemSeparatorComponent={() => <View style={{ height: theme.spacing.xs }} />}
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
