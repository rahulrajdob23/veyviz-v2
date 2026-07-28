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
import React from 'react';
import { ScrollView, Text, View } from 'react-native';

import { AppShell, ResourceBoundary } from '../design-system/components';
import { useTheme } from '../design-system/theme';
import { InsightsButton } from '../insights/InsightsOverlay';
import { type ResourceState } from '../state/resourceState';
import { useRefreshControl } from '../state/useRefreshControl';
import { AlertCard } from './components/AlertCard';
import { AlertChipRail, AlertFilterButton } from './components/AlertChipRail';
import { formatAlertsSubtitle, type AlertChip, type AlertSeverityKey } from './alertFilters';
import type { ProjectedAlert } from './alertProjection';

export function AlertsListScreen({
  state,
  categoryChips,
  severityChips,
  criticalCount,
  filterActive,
  onSelectCategory,
  onSelectSeverity,
  onOpenAlert,
  onOpenFilter,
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
  onSelectCategory: (category: string | null) => void;
  onSelectSeverity: (severity: AlertSeverityKey) => void;
  onOpenAlert: (alert: ProjectedAlert) => void;
  onOpenFilter: () => void;
  onRetry: () => void;
}) {
  const theme = useTheme();
  const refreshControl = useRefreshControl(state.refreshing, onRetry);

  return (
    <AppShell
      title="Alerts"
      trailing={
        <View style={{ alignItems: 'center', flexDirection: 'row', gap: theme.spacing.xs }}>
          <InsightsButton />
          <AlertFilterButton active={filterActive} onPress={onOpenFilter} />
        </View>
      }
    >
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
            {(alerts) => (
              <View style={{ gap: theme.spacing.xs }}>
                {alerts.map((alert) => (
                  <AlertCard alert={alert} key={alert.id} onPress={onOpenAlert} />
                ))}
              </View>
            )}
          </ResourceBoundary>
        </View>
      </ScrollView>
    </AppShell>
  );
}
