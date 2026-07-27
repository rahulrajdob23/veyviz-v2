// apps/mobile/src/redesign-v2/alerts/AlertsListScreen.tsx
//
// D1, the Alerts list (design-copy spec "D1 Alerts list"): a severity summary,
// then AlertCard rows, then a single Filter entry point. AlertCard and
// alertProjection.ts are a sibling task's files - only imported here, never
// edited. Filtering itself (AlertFilterSheet, filter state) is out of this
// screen's scope; `onOpenFilter` only opens whatever the caller wires up.
//
// Pure props, no self-fetching, matching PortfolioHomeScreen's contract: the
// owning navigator (a sibling task, same shape as HomeNavigator) fetches
// getAlerts + getAlertAggregate and passes the already-projected result down.
// A capped alerts page is never presented as a total - it is surfaced through
// ResourceBoundary's own `partial`/`truncated` banner, not re-derived here.
import React from 'react';
import { ScrollView, Text, View } from 'react-native';

import {
  AppShell,
  MetricCard,
  ResourceBoundary,
  SecondaryButton,
} from '../design-system/components';
import { useTheme } from '../design-system/theme';
import { formatCountLabel, type ResourceState } from '../state/resourceState';
import { AlertCard } from './components/AlertCard';
import type { ProjectedAlert } from './alertProjection';

// The three severities the summary leads with (design-copy: sevOpts/typeOpts
// pairs of label+count). Each is null, never 0, when the aggregate could not
// be read - unknown is never claimed as "none".
export type AlertSeverityCounts = {
  critical: number | null;
  high: number | null;
  medium: number | null;
};

export function AlertsListScreen({
  state,
  severityCounts,
  onOpenAlert,
  onOpenFilter,
  onRetry,
}: {
  state: ResourceState<ProjectedAlert[]>;
  severityCounts: AlertSeverityCounts;
  onOpenAlert: (alert: ProjectedAlert) => void;
  onOpenFilter: () => void;
  onRetry: () => void;
}) {
  const theme = useTheme();

  return (
    <AppShell title="Alerts">
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
        {/* "Operational & Suspicious" is the design's own fixed section label
            (design-copy spec, D1) - only the critical count is a real, bound
            value, and it reads as a dash rather than an invented number while
            it is unknown. */}
        <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.body }}>
          {`Operational & Suspicious · ${formatCountLabel(severityCounts.critical)} critical now`}
        </Text>

        <View style={{ flexDirection: 'row', gap: theme.spacing.xs }}>
          <MetricCard label="Critical" value={severityCounts.critical} />
          <MetricCard label="High" value={severityCounts.high} />
          <MetricCard label="Medium" value={severityCounts.medium} />
        </View>

        <SecondaryButton label="Filter" onPress={onOpenFilter} />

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
      </ScrollView>
    </AppShell>
  );
}
