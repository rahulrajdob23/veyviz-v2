// apps/mobile/src/redesign-v2/alerts/AlertsListScreen.tsx
//
// The Alerts triage queue, built from the prototype markup (379-417) rather than
// from the extracted copy list. The design's order is: one header row carrying
// the title, the summary line, the Insights button and a compact Filter pill;
// then the chip rails; then the cards. Nothing else.
//
// What this replaced, and why:
//   * Three read-only MetricCard tiles (Critical / High / Medium). The design
//     puts those counts *inside the tappable severity chips*. As tiles they
//     showed the number and removed the ability to act on it - a control turned
//     into a readout, which is a regression however tidy it looked.
//   * A full-width "Filter" SecondaryButton in the body. The design's Filter is a
//     header pill beside Insights, and it carries an active dot the body button
//     had nowhere to put.
//   * A plain ScrollView holding every card at once. This tenant has 78 alerts,
//     and all 78 cards - icon box, two pills, four lines of text each - were
//     built and kept alive the moment the tab opened, with "Show older" piling
//     more on top. That is the freeze on open and the judder on the first flick.
//     A FlatList mounts only the cards near the viewport instead, so the header,
//     the rails and the "Show older" footer ride along as the list's own header
//     and footer rather than being nested inside a second vertical scroller.
//
// Pure props, no self-fetching, matching PortfolioHomeScreen's contract: the
// owning navigator holds the filter state and hands down already-built chips.
// A capped alerts page is never presented as a total - ResourceBoundary's own
// `partial`/`truncated` banner says so, and it is not re-derived here.
import React, { useCallback, useMemo, useState } from 'react';
import { FlatList, Text, View } from 'react-native';

import {
  AppShell,
  LoadMoreFooter,
  ResourceBoundary,
  SecondaryButton,
  StaleNotice,
  TextField,
} from '../design-system/components';
import { useTheme } from '../design-system/theme';
import { InsightsButton } from '../insights/InsightsOverlay';
import { type ResourceState } from '../state/resourceState';
import { useRefreshControl } from '../state/useRefreshControl';
import { AlertCard } from './components/AlertCard';
import { AlertChipRail, AlertFilterButton } from './components/AlertChipRail';
import {
  formatAlertsSubtitle,
  type AlertChip,
  type AlertSeverityFilterKey,
  type AlertSeverityKey,
} from './alertFilters';
import type { ProjectedAlert } from './alertProjection';

// Search only ever narrows the page already loaded (same rule as F5's
// matchesSearch in LnprListScreen.tsx) - it must never read as a second fetch
// over the estate, and a search that finds nothing must never be confused with
// "no such alert exists". Matched fields are what an owner would actually type:
// the title, the camera's human name, and the location chain - never an
// identifier, and never a raw type key.
function matchesAlertSearch(alert: ProjectedAlert, query: string): boolean {
  if (!query) return true;
  return (
    alert.title.toLowerCase().includes(query) ||
    Boolean(alert.cameraName?.toLowerCase().includes(query)) ||
    alert.location.toLowerCase().includes(query)
  );
}

// One card, with the 16px side margin the cards used to get from a wrapper View.
// It is hoisted and memoised on purpose: every keystroke in the search box
// rebuilds the list's `data`, and without this each of those keystrokes redrew
// every card on screen, which is why typing lagged a character behind the thumb.
// The alert objects themselves are the same references between keystrokes, so
// the memo genuinely holds.
const AlertRow = React.memo(function AlertRow({
  alert,
  onPress,
}: {
  alert: ProjectedAlert;
  onPress: (alert: ProjectedAlert) => void;
}) {
  const theme = useTheme();
  return (
    <View style={{ paddingHorizontal: theme.spacing.md }}>
      <AlertCard alert={alert} onPress={onPress} />
    </View>
  );
});

function alertKey(alert: ProjectedAlert): string {
  return alert.id;
}

export function AlertsListScreen({
  state,
  categoryChips,
  severityChips,
  criticalCount,
  cameraScope,
  filterActive,
  hasMore = false,
  onSelectCategory,
  onSelectSeverity,
  onOpenAlert,
  onOpenFilter,
  onRefresh,
  onLoadMore,
  onRetry,
  onViewIncidents,
  scopeSubtitle,
  searchValue,
  onSearchChange,
  overviewSubtitle,
}: {
  // `refreshing` and `moreFailed` ride along on the object `useResource`
  // already returns, so the navigator passes nothing new. `refreshing` is
  // separate from the loading state on purpose: a pull-to-refresh must never
  // blank the list being read. `moreFailed` says the older alerts the owner
  // pressed for did not arrive - the rows already here are untouched, so it is
  // not the "may be out of date" banner and must not be worded as one.
  state: ResourceState<ProjectedAlert[]> & { refreshing?: boolean; moreFailed?: boolean };
  categoryChips: readonly AlertChip[];
  severityChips: readonly AlertChip<AlertSeverityFilterKey>[];
  // The headline number, read over the whole estate the owner can see - not over
  // the loaded page and not over the chosen category, because it is the number
  // that decides whether this is a scroll or an emergency.
  criticalCount: number | null;
  // Set when the queue was opened from one camera, so it holds that camera's alerts
  // and not the tenant's. Without saying so on screen the owner reads three rows
  // where they know there are hundreds and concludes the tab is broken. `label`
  // carries a camera the app can name and is absent when it cannot - an internal
  // identifier is never shown in its place.
  cameraScope?: { label?: string; onClear: () => void };
  filterActive: boolean;
  // Whether the server still has alerts this screen has not loaded. Optional so
  // the screen renders unchanged for a caller that has no paging to offer.
  hasMore?: boolean;
  onSelectCategory: (category: string | null) => void;
  onSelectSeverity: (severity: AlertSeverityKey) => void;
  onOpenAlert: (alert: ProjectedAlert) => void;
  onOpenFilter: () => void;
  // The pull-down gesture, which deliberately goes back to the newest page.
  // "Try again" (onRetry) must not do that: it re-asks for the page that failed,
  // or every older page the owner pressed "Show older" to reach is thrown away
  // and the place they were reading is lost. Optional, so a caller that has only
  // one of the two behaves exactly as it did before.
  onRefresh?: () => void;
  onLoadMore?: () => void;
  onRetry: () => void;
  onViewIncidents?: () => void;
  scopeSubtitle?: string;
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  overviewSubtitle?: string;
}) {
  const theme = useTheme();
  const refreshControl = useRefreshControl(state.refreshing, onRefresh ?? onRetry);
  const [localSearch, setLocalSearch] = useState('');
  const search = searchValue ?? localSearch;
  const setSearch = onSearchChange ?? setLocalSearch;

  // Narrows the page already loaded - see matchesAlertSearch's own note. Never a
  // second fetch, and the truncation banner below (ResourceBoundary's own
  // partial/truncated state) still describes what the server actually sent, not
  // what search happens to leave on screen.
  const isStale = state.status === 'stale' || state.stale === true;
  const alerts = state.data ?? [];
  const filtered = useMemo(() => {
    if (onSearchChange) return alerts;
    const query = search.trim().toLowerCase();
    return alerts.filter((alert) => matchesAlertSearch(alert, query));
  }, [alerts, search, onSearchChange]);

  // Held stable so FlatList keeps the same component type between renders. An
  // inline arrow here makes a brand new type on every keystroke, which remounts
  // every visible card - the opposite of what AlertRow's memo is for.
  const renderItem = useCallback(
    ({ item }: { item: ProjectedAlert }) => <AlertRow alert={item} onPress={onOpenAlert} />,
    [onOpenAlert],
  );

  const typed = search.trim();
  // A loaded, non-empty page that a search narrows to nothing is not "no alerts"
  // (ResourceBoundary's own empty state, which only fires when the server itself
  // returned none) - it is "no match in what's loaded", worded so it is never
  // mistaken for "no such alert exists". Guarded on there being loaded alerts at
  // all so it can never appear underneath the server's own empty state and
  // contradict it.
  const searchMissed = typed !== '' && alerts.length > 0 && filtered.length === 0;

  return (
    <AppShell title="Alerts">
      {onViewIncidents ? <SecondaryButton label="View grouped incidents" onPress={onViewIncidents} /> : null}
      {/* Pinned above the list rather than inside ResourceBoundary's own place
          in ListHeaderComponent (below): that copy scrolled away the moment
          the owner read into the rows, leaving nothing on screen to say the
          numbers might be old while the cards themselves still looked current.
          This is the one place on the screen that never scrolls. */}
      {isStale ? (
        <View style={{ paddingHorizontal: theme.spacing.md, paddingTop: theme.spacing.xs }}>
          <StaleNotice state={state} />
        </View>
      ) : null}
      <FlatList
        contentContainerStyle={{ gap: theme.spacing.xs, paddingVertical: theme.spacing.md }}
        data={filtered}
        // Eight cards is a little more than one screenful on the F22, which is
        // all the tab needs to draw before it can be read. The default window of
        // twenty-one screenfuls would keep most of a 78-alert queue alive at
        // once, so it is cut to three screens either side of the one being read.
        // Android enables clipping by default. Keep loaded rows attached so a
        // native frame change cannot leave a populated list blank or untappable.
        removeClippedSubviews={false}
        initialNumToRender={8}
        windowSize={7}
        // With the keyboard up, the first tap on a card used to be swallowed
        // closing the keyboard, so the alert the owner was looking for needed
        // tapping twice. "handled" lets the card take that tap. Dragging still
        // puts the keyboard away, so it stops covering the results being read.
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        keyExtractor={alertKey}
        refreshControl={refreshControl}
        renderItem={renderItem}
        // An element, never a function: a function component defined inline is a
        // new type on every render, and React would remount the search box under
        // it - losing focus and closing the keyboard after each letter typed.
        ListHeaderComponent={
          <View style={{ gap: theme.spacing.sm }}>
            {/* Names the categories that exist, then the one number that matters.
                Both come from the server: the sentence can never announce a group
                this tenant does not have, and an unknown count reads as a dash.
                It is the first sentence on the tab, so it is set in the same
                typeface as everything around it rather than falling back to the
                system font. */}
            <Text
              style={{
                color: theme.color.text2,
                fontFamily: theme.fontFamily.medium,
                fontSize: theme.fontSize.body,
                fontWeight: theme.fontWeight.medium,
                paddingHorizontal: theme.spacing.md,
              }}
            >
              {overviewSubtitle ?? formatAlertsSubtitle(categoryChips, criticalCount)}
            </Text>
            <Text
              style={{ color: theme.color.text2, fontFamily: theme.fontFamily.regular, fontSize: theme.fontSize.caption, paddingHorizontal: theme.spacing.md }}
            >
              {scopeSubtitle ?? 'Active alert events · All time'}
            </Text>

            {cameraScope ? (
              <View style={{ gap: theme.spacing.xs, paddingHorizontal: theme.spacing.md }}>
                <Text
                  style={{
                    color: theme.color.text2,
                    fontFamily: theme.fontFamily.regular,
                    fontSize: theme.fontSize.body,
                  }}
                >
                  {cameraScope.label
                    ? `Showing alerts from ${cameraScope.label} only.`
                    : 'Showing alerts from one camera only.'}
                </Text>
                <SecondaryButton label="Show all alerts" onPress={cameraScope.onClear} />
              </View>
            ) : null}

            {/* Search, then Insights, then Filter, in one row - the same trio the
                design draws on Live and Plates (prototype line 437, copied in
                LnprListScreen.tsx). Filter already has a screen here (unlike
                Plates), so it rides along in the same row rather than sitting
                apart in the header. */}
            <View
              style={{
                alignItems: 'center',
                flexDirection: 'row',
                gap: theme.spacing.xs,
                paddingHorizontal: theme.spacing.md,
              }}
            >
              <View style={{ flex: 1 }}>
                <TextField label="Search alerts" onChangeText={setSearch} value={search} />
              </View>
              <InsightsButton />
              <AlertFilterButton active={filterActive} onPress={onOpenFilter} />
            </View>

            <AlertChipRail
              accessibilityLabel="Filter alerts by kind"
              chips={categoryChips}
              onSelect={onSelectCategory}
            />
            <AlertChipRail
              accessibilityLabel="Filter alerts by urgency"
              chips={severityChips}
              onSelect={(key) => onSelectSeverity(key ?? 'all')}
              showCounts
            />

            {/* The boundary sits above the cards, exactly where it did before: it
                is what draws the loading skeleton, the honest empty state, the
                "sign in again" way back, and the "more not loaded" banner. The
                cards themselves are the list's own data now, which is safe
                because `state.data` is null in every state the boundary takes
                over (useResource keeps the last good rows under a *stale* status,
                never under an error one). */}
            <View style={{ paddingHorizontal: theme.spacing.md }}>
              <ResourceBoundary
                state={state}
                emptyTitle={onSearchChange ? 'No matching alert events' : 'No alerts right now'}
                emptyBody={onSearchChange ? 'No alert events match this scope, time range and filters.' : 'Nothing needs reviewing for the places you can see.'}
                onRetry={onRetry}
                // Said once already, pinned above the list - see the render
                // just below AppShell's opening tag.
                hideStaleNotice
              >
                {() => null}
              </ResourceBoundary>
            </View>
          </View>
        }
        // The queue stopped at whatever fitted in one page and the banner above
        // said so without offering any way past it, so this tenant's twenty-eight
        // oldest alerts could not be reached by any gesture. Same footer control
        // the Notifications list already uses for the same reason.
        ListFooterComponent={
          <LoadMoreFooter
            // The older page did not arrive. Said here, beside the control that
            // asked for it, rather than at the top of the screen the owner has
            // already scrolled away from - and worded for what actually
            // happened: nothing on screen went out of date, fifty more are
            // simply missing. Pressing "Show older" again asks for the same
            // page, so no second control is needed.
            failureMessage="Could not load older alerts. The ones already here are still shown."
            hasMore={hasMore}
            label="Show older"
            loading={state.refreshing === true}
            moreFailed={state.moreFailed === true}
            onPress={onLoadMore}
            style={{ paddingHorizontal: theme.spacing.md }}
          >
            {searchMissed ? (
              <Text
                style={{
                  color: theme.color.text2,
                  fontFamily: theme.fontFamily.regular,
                  fontSize: theme.fontSize.body,
                }}
              >
                {`No loaded alerts match "${typed}".`}
              </Text>
            ) : null}
          </LoadMoreFooter>
        }
      />
    </AppShell>
  );
}
