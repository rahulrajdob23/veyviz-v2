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
//
// Pure props, no self-fetching, matching PortfolioHomeScreen's contract: the
// owning navigator holds the filter state and hands down already-built chips.
// A capped alerts page is never presented as a total - ResourceBoundary's own
// `partial`/`truncated` banner says so, and it is not re-derived here.
import React, { useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';

import {
  AppShell,
  ResourceBoundary,
  SecondaryButton,
  TextField,
} from '../design-system/components';
import { useTheme } from '../design-system/theme';
import { InsightsButton } from '../insights/InsightsOverlay';
import { type ResourceState } from '../state/resourceState';
import { useRefreshControl } from '../state/useRefreshControl';
import { AlertCard } from './components/AlertCard';
import { AlertChipRail, AlertFilterButton } from './components/AlertChipRail';
import { formatAlertsSubtitle, type AlertChip, type AlertSeverityKey } from './alertFilters';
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

export function AlertsListScreen({
  state,
  categoryChips,
  severityChips,
  criticalCount,
  filterActive,
  hasMore = false,
  onSelectCategory,
  onSelectSeverity,
  onOpenAlert,
  onOpenFilter,
  onLoadMore,
  onRetry,
}: {
  // `refreshing` rides along on the object `useResource` already returns, so the
  // navigator passes nothing new. It is separate from the loading state on
  // purpose: a pull-to-refresh must never blank the list being read.
  state: ResourceState<ProjectedAlert[]> & { refreshing?: boolean };
  categoryChips: readonly AlertChip[];
  severityChips: readonly AlertChip[];
  // The headline number, read over the whole estate the owner can see - not over
  // the loaded page and not over the chosen category, because it is the number
  // that decides whether this is a scroll or an emergency.
  criticalCount: number | null;
  filterActive: boolean;
  // Whether the server still has alerts this screen has not loaded. Optional so
  // the screen renders unchanged for a caller that has no paging to offer.
  hasMore?: boolean;
  onSelectCategory: (category: string | null) => void;
  onSelectSeverity: (severity: AlertSeverityKey) => void;
  onOpenAlert: (alert: ProjectedAlert) => void;
  onOpenFilter: () => void;
  onLoadMore?: () => void;
  onRetry: () => void;
}) {
  const theme = useTheme();
  const refreshControl = useRefreshControl(state.refreshing, onRetry);
  const [search, setSearch] = useState('');

  // Narrows the page already loaded - see matchesAlertSearch's own note. Never a
  // second fetch, and the truncation banner below (ResourceBoundary's own
  // partial/truncated state) still describes what the server actually sent, not
  // what search happens to leave on screen.
  const alerts = state.data ?? [];
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return alerts.filter((alert) => matchesAlertSearch(alert, query));
  }, [alerts, search]);

  return (
    <AppShell title="Alerts">
      <ScrollView
        contentContainerStyle={{ gap: theme.spacing.sm, paddingVertical: theme.spacing.md }}
        refreshControl={refreshControl}
      >
        {/* Names the categories that exist, then the one number that matters.
            Both come from the server: the sentence can never announce a group
            this tenant does not have, and an unknown count reads as a dash. */}
        <Text
          style={{
            color: theme.color.text2,
            fontSize: theme.fontSize.body,
            paddingHorizontal: theme.spacing.md,
          }}
        >
          {formatAlertsSubtitle(categoryChips, criticalCount)}
        </Text>

        {/* Search, then Insights, then Filter, in one row - the same trio the
            design draws on Live and Plates (prototype line 437, copied in
            LnprListScreen.tsx). Filter already has a screen here (unlike
            Plates), so it rides along in the same row rather than sitting apart
            in the header. */}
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
          onSelect={(key) => onSelectSeverity((key ?? 'all') as AlertSeverityKey)}
          showCounts
        />

        <View style={{ paddingHorizontal: theme.spacing.md }}>
          <ResourceBoundary
            state={state}
            emptyTitle="No alerts right now"
            emptyBody="Nothing needs reviewing for the places you can see."
            onRetry={onRetry}
          >
            {() => (
              <View style={{ gap: theme.spacing.xs }}>
                {filtered.map((alert) => (
                  <AlertCard alert={alert} key={alert.id} onPress={onOpenAlert} />
                ))}
                {/* A loaded, non-empty page that a search narrows to nothing is
                    not "no alerts" (ResourceBoundary's own empty state, which
                    only fires when the server itself returned none) - it is "no
                    match in what's loaded", worded so it is never mistaken for
                    "no such alert exists". */}
                {search.trim() && filtered.length === 0 ? (
                  <Text
                    style={{
                      color: theme.color.text2,
                      fontFamily: theme.fontFamily.regular,
                      fontSize: theme.fontSize.body,
                    }}
                  >
                    {`No loaded alerts match "${search.trim()}".`}
                  </Text>
                ) : null}
                {/* The queue stopped at whatever fitted in one page and the
                    banner above said so without offering any way past it, so
                    this tenant's twenty-eight oldest alerts could not be
                    reached by any gesture. Same footer control the
                    Notifications list already uses for the same reason. */}
                {hasMore && onLoadMore ? (
                  <View style={{ paddingTop: theme.spacing.sm }}>
                    <SecondaryButton
                      disabled={state.refreshing}
                      disabledHint="Still loading"
                      label="Show older"
                      onPress={onLoadMore}
                    />
                  </View>
                ) : null}
              </View>
            )}
          </ResourceBoundary>
        </View>
      </ScrollView>
    </AppShell>
  );
}
