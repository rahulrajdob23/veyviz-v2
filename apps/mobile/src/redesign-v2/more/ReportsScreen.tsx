import React, { useMemo } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';

import { EmptyState } from '../design-system/components/EmptyState';
import { LoadingSkeleton } from '../design-system/components/LoadingSkeleton';
import { ResourceBoundary } from '../design-system/components/ResourceBoundary';
import { useTheme } from '../design-system/theme';
import { NotificationRow } from './components';
import { useNotifications } from './useNotifications';

// Reports has no dedicated port - a report is a report-delivery notification
// (mobileReportDeliveryPresentation.ts), so this screen reuses the same
// resource as Notifications and filters it down client-side. It never
// re-derives a list count from something other than what actually loaded.
export function ReportsScreen() {
  const theme = useTheme();
  const state = useNotifications();

  const reportItems = useMemo(
    () => state.data?.filter((item) => item.isReportDelivery) ?? null,
    [state.data],
  );

  return (
    <View style={{ flex: 1, backgroundColor: theme.color.bg }}>
      <ResourceBoundary
        emptyBody="Report deliveries will appear here once a report has been requested."
        emptyTitle="No reports yet"
        onRetry={state.reload}
        state={state}
      >
        {() => {
          if (reportItems === null) return <LoadingSkeleton />;
          if (reportItems.length === 0) {
            return (
              <EmptyState
                body="No report deliveries in your recent notifications."
                icon="description"
                title="No reports yet"
              />
            );
          }
          return (
            <FlatList
              contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.xs }}
              data={reportItems}
              ItemSeparatorComponent={() => <View style={{ height: theme.spacing.xs }} />}
              keyExtractor={(item) => item.id}
              refreshControl={
                <RefreshControl onRefresh={state.reload} refreshing={state.refreshing} />
              }
              renderItem={({ item }) => <NotificationRow notification={item} />}
            />
          );
        }}
      </ResourceBoundary>
    </View>
  );
}
