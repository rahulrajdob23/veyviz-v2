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
import { ScrollView, Text, View, useWindowDimensions } from 'react-native';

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
import type { HomeModel, SiteSummary } from './homeProjection';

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

// The tile's label names what the value counts ("Cameras online"); the
// caption underneath carries "of 42" the way PortfolioHomeScreen and
// SiteOverviewScreen do. A capped camera page is a floor, not a total, so
// it gets a "+". An unknown total omits the caption rather than printing a
// second dash next to the value's own dash.
function camerasOnlineCaption(model: HomeModel): string | undefined {
  if (model.camerasTotal === null) return undefined;
  return `of ${model.camerasTotal}${model.camerasPartial ? '+' : ''}`;
}

export function BusinessOverviewScreen({
  state,
  onOpenSite,
  onBack,
  onRetry,
}: {
  // `refreshing` rides alongside resource state, exactly as it does on Portfolio
  // Home and the two pushed Home screens - without it this screen had no way to
  // spin a pull gesture, and pulling down did nothing at all.
  state: ResourceState<HomeModel> & { refreshing?: boolean };
  onOpenSite: (site: SiteSummary) => void;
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
  const { fontScale } = useWindowDimensions();
  const stackMetrics = fontScale >= METRIC_STACK_FONT_SCALE;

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
                        {`${source[0].toUpperCase()}${source.slice(1)} could not be loaded.`}
                      </Text>
                    ))}
                  </View>
                ) : null}

                <View
                  style={{
                    // The whole point of the threshold above, which was computed
                    // here and then never used: at a large system font size the
                    // three tiles kept competing for one row's width and clipped
                    // "Cameras online" and its number, on the one screen whose
                    // sibling (Portfolio Home) already stacked them.
                    flexDirection: stackMetrics ? 'column' : 'row',
                    gap: theme.spacing.xs,
                  }}
                >
                  {/* Every site the business has, not just the ones listed below.
                      `model.sites` drops any site the app could not put a name to, so
                      counting it told a six-site business it had four - and the caveat
                      above ("Sites could not be loaded") says which of the two this is. */}
                  <MetricCard label="Sites" value={model.siteCount} />
                  {/* The label and the value have to describe the same alerts. This
                      tile said "Open urgent" over the count of every unresolved alert
                      at any severity: 78, of which the server's own breakdown puts 1 at
                      medium. `urgentCount` is the figure that means urgent, and is the
                      one the Home badge already shows - so the two screens now agree.
                      It is null when the rollup cannot establish it, which renders as a
                      dash rather than a reassuring zero. */}
                  <MetricCard label="Urgent" value={model.urgentCount} />
                  <MetricCard
                    label="Cameras online"
                    caption={camerasOnlineCaption(model)}
                    value={model.camerasOnline}
                  />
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
