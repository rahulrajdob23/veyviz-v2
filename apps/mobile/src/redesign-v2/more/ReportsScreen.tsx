import React, { useMemo } from 'react';
import { FlatList, Text, View } from 'react-native';

import { EmptyState } from '../design-system/components/EmptyState';
import { LoadingSkeleton } from '../design-system/components/LoadingSkeleton';
import { ResourceBoundary } from '../design-system/components/ResourceBoundary';
import { useTheme } from '../design-system/theme';
import { ReportRow } from './components';
import { useNotifications } from './useNotifications';
import { useRefreshControl } from '../state/useRefreshControl';

// Reports has no dedicated port - a report is a report-delivery notification
// (mobileReportDeliveryPresentation.ts), so this screen reuses the same
// resource as Notifications and filters it down client-side. It never
// re-derives a list count from something other than what actually loaded.
export function ReportsScreen() {
  const theme = useTheme();
  const state = useNotifications();
  const refreshControl = useRefreshControl(state.refreshing, state.reload);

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
              refreshControl={refreshControl}
              contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.xs }}
              data={reportItems}
              // The design's small uppercase section label (prototype 940). It
              // is doing real work: it says these rows are the recent ones, not
              // every report ever sent, which is all this screen can honestly
              // claim from one page of notifications.
              ListHeaderComponent={
                <Text
                  style={{
                    color: theme.color.text3,
                    fontSize: theme.fontSize.caption,
                    fontWeight: theme.fontWeight.semibold,
                    fontFamily: theme.fontFamily.semibold,
                    letterSpacing: 0.5,
                    marginBottom: theme.spacing.xs,
                  }}
                >
                  RECENT REPORTS
                </Text>
              }
              ItemSeparatorComponent={() => <View style={{ height: theme.spacing.xs }} />}
              keyExtractor={(item) => item.id}
              renderItem={({ item }) => <ReportRow report={item} />}
            />
          );
        }}
      </ResourceBoundary>
    </View>
  );
}
