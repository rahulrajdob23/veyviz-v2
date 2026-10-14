// apps/mobile/src/redesign-v2/home/BusinessOverviewScreen.tsx
//
// B2 Business overview: the business's own identity, its sites, how many
// cameras are online across them, and its open-urgent count. Two things the
// prototype's copy shows here have no backing field anywhere in the API
// surface (veyvizPorts.ts) or in support.js's sample data - a business
// "kind"/category and a named "Responsible contact" (e.g. "Priya Kulkarni,
// Regional Manager"). Both are omitted rather than shown as a placeholder;
// see this screen's render test for the assertion that neither ever renders.
import React from 'react';
import { Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';

import {
  AppShell,
  Avatar,
  MetricCard,
  ResourceBoundary,
  SectionHeader,
  StatusPill,
  type StatusTone,
} from '../design-system/components';
import { useTheme } from '../design-system/theme';
import type { ResourceState } from '../state/resourceState';
import { useRefreshControl } from '../state/useRefreshControl';
import { useServices } from '../state/ServicesContext';
import { SiteCard } from './components';
import { cameraOnlineMetric, type HomeModel, type SiteSummary } from './homeProjection';

// Same threshold Portfolio Home stacks its metric row at (PortfolioHomeScreen.tsx),
// so the three tiles here stop competing for width at the same font size they do
// there rather than clipping "Cameras online" and its number first on this screen.
const METRIC_STACK_FONT_SCALE = 1.3;

// Mirrors SiteCard's own tone precedence (a fault outranks ignorance, and
// "all clear" is a claim that needs every site's health to be known) rolled
// up to the whole business rather than one site. A site the app could not name
// at all is dropped from `sites` before this ever sees it - so without checking
// `unavailable` too, a business of two named-healthy sites and one unnamed site
// read as "All clear" one line above the caption admitting a site could not be
// loaded at all.
function toneForBusiness(
  sites: SiteSummary[],
  unavailable: readonly string[],
): { tone: StatusTone; icon: string; label: string } {
  if (sites.some((site) => site.tone === 'danger')) {
    return { tone: 'danger', icon: 'error', label: 'Needs attention' };
  }
  if (sites.some((site) => site.tone === 'warning')) {
    return { tone: 'warning', icon: 'warning', label: 'Needs attention' };
  }
  if (
    sites.length > 0 &&
    sites.every((site) => site.tone === 'healthy') &&
    !unavailable.includes('sites')
  ) {
    return { tone: 'healthy', icon: 'check-circle', label: 'All clear' };
  }
  return { tone: 'neutral', icon: 'help-outline', label: 'Status unknown' };
}

export function BusinessOverviewScreen({
  state,
  onOpenSite,
  onOpenCameras,
  onOpenIncidents,
  onBack,
  onRetry,
}: {
  // `refreshing` rides alongside resource state, exactly as it does on Portfolio
  // Home and the two pushed Home screens - without it this screen had no way to
  // spin a pull gesture, and pulling down did nothing at all.
  state: ResourceState<HomeModel> & { refreshing?: boolean };
  onOpenSite: (site: SiteSummary) => void;
  onOpenCameras?: () => void;
  onOpenIncidents?: (openOnly: boolean) => void;
  onBack?: () => void;
  onRetry: () => void;
}) {
  const theme = useTheme();
  // The business's own name comes from tenant discovery (the same source
  // that already names it in the workspace switcher), not from HomeModel -
  // homeProjection.ts only ever projects sites, cameras and alerts.
  const { workspaces, activeWorkspaceId } = useServices();
  const bizName = workspaces.find(
    (workspace) => workspace.tenantId === activeWorkspaceId,
  )?.displayLabel;
  const refreshControl = useRefreshControl(state.refreshing, onRetry);
  const { fontScale, width } = useWindowDimensions();
  const stackMetrics = fontScale >= METRIC_STACK_FONT_SCALE;
  const metricColumns = stackMetrics ? 1 : width >= 600 ? 4 : 2;
  const metricWidth = (width - 2 * theme.spacing.md - (metricColumns - 1) * theme.spacing.xs) / metricColumns;

  return (
    <AppShell title="Business" onBack={onBack}>
      <ScrollView
        contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}
        refreshControl={refreshControl}
      >
        {bizName ? (
          <View style={{ alignItems: 'center', gap: theme.spacing.xs }}>
            <Avatar name={bizName} />
            <Text
              style={{
                color: theme.color.text,
                fontSize: theme.fontSize.title,
                fontWeight: theme.fontWeight.bold,
                fontFamily: theme.fontFamily.bold,
              }}
            >
              {bizName}
            </Text>
          </View>
        ) : null}

        <ResourceBoundary
          state={state}
          emptyTitle="No sites yet"
          emptyBody="Once sites are added to this business, they will appear here."
          onRetry={onRetry}
        >
          {(model) => {
            const tone = toneForBusiness(model.sites, model.unavailable);
            const metrics = [
              { label: 'Sites', value: model.siteCount, onPress: undefined },
              { label: model.incidentsToday === undefined ? 'Urgent' : 'Incidents today', value: model.incidentsToday === undefined ? model.urgentCount : model.incidentsToday, onPress: model.incidentsToday !== undefined && onOpenIncidents ? () => onOpenIncidents(false) : undefined },
              ...(model.incidentsToday === undefined ? [] : [{ label: 'Open incidents today', value: model.openIncidentsToday ?? null, onPress: onOpenIncidents ? () => onOpenIncidents(true) : undefined }]),
              { ...cameraOnlineMetric(model), onPress: onOpenCameras },
            ];
            return (
              <View style={{ gap: theme.spacing.md }}>
                <View style={{ alignItems: 'center' }}>
                  <StatusPill tone={tone.tone} icon={tone.icon} label={tone.label} />
                </View>

                {model.unavailable.length > 0 ? (
                  <View style={{ gap: theme.spacing.xxs }}>
                    {model.unavailable.map((source) => (
                      <Text
                        key={source}
                        style={{
                          color: theme.color.warning,
                          fontSize: theme.fontSize.label,
                          fontFamily: theme.fontFamily.regular,
                        }}
                      >
                        {source === 'incident totals today' ? model.summary : `${source[0].toUpperCase()}${source.slice(1)} could not be loaded.`}
                      </Text>
                    ))}
                  </View>
                ) : null}

                <View
                  testID="business-metrics"
                  style={{
                    // The whole point of the threshold above, which was computed
                    // here and then never used: at a large system font size the
                    // three tiles kept competing for one row's width and clipped
                    // "Cameras online" and its number, on the one screen whose
                    // sibling (Portfolio Home) already stacked them.
                    flexDirection: 'row',
                    flexWrap: 'wrap',
                    gap: theme.spacing.xs,
                  }}
                >
                  {metrics.map((metric, index) => (
                    <Pressable key={metric.label} testID={`business-metric-${index}`} accessible={Boolean(metric.onPress)} accessibilityRole={metric.onPress ? 'button' : undefined} accessibilityLabel={`${metric.label}: ${metric.value === null ? 'Unavailable' : metric.value}${'caption' in metric && metric.caption ? ` ${metric.caption}` : ''}`} onPress={metric.onPress} style={({ pressed }) => ({ width: metricWidth, opacity: pressed && metric.onPress ? 0.7 : 1 })}>
                      <MetricCard stateLabel="Unavailable" {...metric} />
                    </Pressable>
                  ))}
                </View>

                {model.sites.length === 0 && model.unavailable.includes('sites') ? (
                  <Text
                    style={{
                      color: theme.color.text2,
                      fontSize: theme.fontSize.body,
                      lineHeight: theme.lineHeight.body,
                      fontFamily: theme.fontFamily.regular,
                    }}
                  >
                    Sites could not be named.
                  </Text>
                ) : (
                  <React.Fragment>
                    <SectionHeader title="Sites" />
                    <View style={{ gap: theme.spacing.xs }}>
                      {model.sites.map((site) => (
                        <SiteCard key={site.id} onPress={onOpenSite} site={site} />
                      ))}
                    </View>
                  </React.Fragment>
                )}
              </View>
            );
          }}
        </ResourceBoundary>
      </ScrollView>
    </AppShell>
  );
}
