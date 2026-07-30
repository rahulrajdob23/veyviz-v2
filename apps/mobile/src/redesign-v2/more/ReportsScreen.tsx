import React, { useMemo } from 'react';
import { FlatList, Text, View } from 'react-native';

import { EmptyState } from '../design-system/components/EmptyState';
import { LoadingSkeleton } from '../design-system/components/LoadingSkeleton';
import { ResourceBoundary } from '../design-system/components/ResourceBoundary';
import { SecondaryButton } from '../design-system/components/SecondaryButton';
import { useTheme } from '../design-system/theme';
import { ReportRow } from './components';
import { useNotifications } from './useNotifications';
import { useRefreshControl } from '../state/useRefreshControl';

// Reports has no dedicated port - a report is a report-delivery notification
// (mobileReportDeliveryPresentation.ts), so this screen reuses the same
// resource as Notifications and filters it down client-side. It never
// re-derives a list count from something other than what actually loaded.
//
// There is also no way to ask for a report from the phone: the gateway has no
// mobile report-request route, so the design's "Send a report" button has
// nothing to call and is deliberately not drawn. The copy below therefore has
// to name where a report is actually set up instead of implying an action here.
export function ReportsScreen() {
  const theme = useTheme();
  const state = useNotifications();
  const refreshControl = useRefreshControl(state.refreshing, state.reload);

  const reportItems = useMemo(
    () => state.data?.filter((item) => item.isReportDelivery) ?? null,
    [state.data],
  );

  // ResourceBoundary's truncation banner counts notifications, not reports.
  // Above a list of two reports, "Showing 25 · more not loaded" reads as a
  // count of reports, so this screen suppresses it and says the same thing in
  // its own words at the foot of the list instead.
  const boundaryState = {
    ...state,
    status: state.status === 'partial' ? ('ready' as const) : state.status,
    truncated: null,
  };

  // The page further back did not arrive. The reports already found are kept - that is
  // the point of keeping them - but keeping them and saying nothing made the press look
  // as though it had done nothing at all. Nothing on screen went out of date; a page of
  // notifications is simply missing, and pressing again re-asks for that same page.
  // Written once because this screen offers the control twice: once under an empty
  // result, once at the foot of a list.
  const olderPageFailed = state.moreFailed ? (
    <Text
      accessibilityLiveRegion="polite"
      style={{
        color: theme.color.warning,
        fontFamily: theme.fontFamily.regular,
        fontSize: theme.fontSize.body,
      }}
    >
      Could not look further back. The reports already here are still shown.
    </Text>
  ) : null;

  return (
    <View style={{ flex: 1, backgroundColor: theme.color.bg }}>
      <ResourceBoundary
        emptyBody="Reports are set up on the Veyviz website. Ones sent to you will show up here."
        emptyTitle="No reports yet"
        // "Try again" re-asks for the page that failed, so a failure while
        // looking further back does not throw away the pages already walked.
        onRetry={state.retry}
        state={boundaryState}
        style={{ flex: 1 }}
      >
        {() => {
          if (reportItems === null) return <LoadingSkeleton />;
          if (reportItems.length === 0) {
            return (
              <View style={{ gap: theme.spacing.md, padding: theme.spacing.md }}>
                {/* A report scrolls out of the newest notifications long before
                    it stops mattering, so "no reports" would be a claim this
                    screen cannot make while older pages are still unread. */}
                <EmptyState
                  body={
                    state.hasMore
                      ? 'None in your recent notifications. There are older ones this screen has not looked at yet.'
                      : 'None in your notifications. Reports are set up on the Veyviz website.'
                  }
                  icon="reports"
                  title={state.hasMore ? 'No reports found yet' : 'No reports'}
                />
                {olderPageFailed}
                {state.hasMore ? (
                  <SecondaryButton
                    disabled={state.refreshing}
                    disabledHint="Still loading"
                    label="Look further back"
                    onPress={state.loadMore}
                  />
                ) : null}
              </View>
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
              // claim from the notifications it has loaded so far.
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
              // Pulling the next page of notifications is the only way an older
              // report can be reached at all. It is a button rather than an
              // onEndReached: a short list of reports sits inside one screen, so
              // an automatic trigger would walk the whole notification history
              // page after page without the owner asking for any of it.
              ListFooterComponent={
                state.hasMore || state.moreFailed ? (
                  <View style={{ gap: theme.spacing.sm, paddingTop: theme.spacing.md }}>
                    {olderPageFailed}
                    {state.hasMore ? (
                      <SecondaryButton
                        disabled={state.refreshing}
                        disabledHint="Still loading"
                        label="Look further back"
                        onPress={state.loadMore}
                      />
                    ) : null}
                  </View>
                ) : null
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
