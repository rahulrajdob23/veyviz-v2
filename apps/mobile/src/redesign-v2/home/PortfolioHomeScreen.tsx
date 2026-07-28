// apps/mobile/src/redesign-v2/home/PortfolioHomeScreen.tsx
//
// The design gives Home no title bar (prototype 207-316): the greeting is the title, and
// the order is deliberate - who am I looking at, then how am I, then what is wrong, then
// the numbers. The greeting is the largest type on the screen and the summary sentence
// sits under it in secondary weight, because the human frame outranks the metrics.
import React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import {
  EmptyState,
  MetricCard,
  ResourceBoundary,
  SecondaryButton,
  SectionHeader,
} from '../design-system/components';
import { AttentionCard, HomeHeader, SiteCard } from './components';
import { useTheme } from '../design-system/theme';
import { useCapability } from '../state/CapabilityContext';
import { formatCountLabel, type ResourceState } from '../state/resourceState';
import { useRefreshControl } from '../state/useRefreshControl';
import { useServices } from '../state/ServicesContext';
import type { AttentionItem } from './attentionRanking';
import type { HomeModel, SiteSummary } from './homeProjection';

// The design shows a short ranked teaser here, not the whole feed (prototype 241,
// `hint-placeholder-count="3"`). Home rendered every open alert instead - fifty cards
// between the greeting and the portfolio numbers, which pushed every other section of
// the screen below the fold. The full list already has its own screen.
const ATTENTION_TEASER = 3;

// "Every number on this screen is a door." A metric that answers "18 cameras online"
// and then refuses to say which two are not is a dead end, so each tile carries the
// question's own follow-up. MetricCard is shared chrome and takes no press handler, so
// the tile is wrapped rather than changed - the wrapper is `accessible`, which groups
// the tile's own text into one screen-reader stop that ends in where the tap leads.
function MetricDoor({
  children,
  label,
  destination,
  value,
  onPress,
}: {
  children: React.ReactNode;
  label: string;
  destination: string;
  value: number | null;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessible
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${formatCountLabel(value)}. ${destination}`}
      onPress={onPress}
      style={({ pressed }) => ({ flex: 1, opacity: pressed ? 0.7 : 1 })}
    >
      {children}
    </Pressable>
  );
}

export function PortfolioHomeScreen({
  state,
  greeting,
  hasUnreadNotifications,
  onOpenAlerts,
  onOpenAttention,
  onOpenAttentionCentre,
  onOpenBusiness,
  onOpenCameras,
  onOpenNotifications,
  onOpenReports,
  onOpenSite,
  onRetry,
}: {
  state: ResourceState<HomeModel> & { refreshing?: boolean };
  greeting: string;
  hasUnreadNotifications: boolean;
  onOpenAlerts: () => void;
  onOpenAttention: (item: AttentionItem) => void;
  onOpenAttentionCentre: () => void;
  onOpenBusiness: () => void;
  onOpenCameras: () => void;
  onOpenNotifications: () => void;
  onOpenReports: () => void;
  onOpenSite: (site: SiteSummary) => void;
  onRetry: () => void;
}) {
  const theme = useTheme();
  const refreshControl = useRefreshControl(state.refreshing, onRetry);
  // Reports is behind a capability, exactly as it is in the More tab's own stack, so
  // the shortcut only appears when the destination actually exists for this tenant.
  const reportsEnabled = useCapability('reports');
  // The design closes the scroll with "Sites in Mehta Group" (prototype 296) so a long
  // page re-confirms whose sites these are at the bottom. `displayLabel` is a human
  // name from tenant discovery; when there is none the header stays generic rather than
  // printing a tenant slug, because "Sites in kgf-studio" breaks the whole page's voice.
  const { workspaces, activeWorkspaceId } = useServices();
  const businessName =
    workspaces?.find((workspace) => workspace.tenantId === activeWorkspaceId)?.displayLabel ?? null;

  return (
    <View style={{ flex: 1, backgroundColor: theme.color.bg }}>
      <HomeHeader
        hasUnreadNotifications={hasUnreadNotifications}
        onOpenBusiness={onOpenBusiness}
        onOpenNotifications={onOpenNotifications}
      />
      <ScrollView
        contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}
        refreshControl={refreshControl}
      >
        <View>
          {/* accessibilityRole="header" replaces the title bar this screen no longer
              has, so a screen reader still lands on a heading. */}
          <Text
            accessibilityRole="header"
            style={{
              color: theme.color.text,
              fontSize: theme.fontSize.title,
              lineHeight: theme.lineHeight.title,
              fontWeight: theme.fontWeight.bold,
              fontFamily: theme.fontFamily.bold,
            }}
          >
            {greeting}
          </Text>
          {/* One sentence answering "do I need to do anything?" - see
              summariseAttention for why reassurance is conditional. Nothing is
              said at all until there is something true to say. */}
          {state.data ? (
            <Text
              style={{
                color: theme.color.text2,
                fontSize: theme.fontSize.body,
                marginTop: theme.spacing.xxs,
              }}
            >
              {state.data.summary}
            </Text>
          ) : null}
        </View>

        <ResourceBoundary
          state={state}
          emptyTitle="Nothing to show yet"
          emptyBody="Once your sites report in, their status appears here."
          onRetry={onRetry}
        >
          {(model) => (
            <View style={{ gap: theme.spacing.md }}>
              {/* Naming what is missing is the difference between "nothing is wrong" and
                  "we could not check". Only one of those is true here. */}
              {model.unavailable.length > 0 ? (
                <View style={{ gap: theme.spacing.xxs }}>
                  {model.unavailable.map((source) => (
                    <Text
                      key={source}
                      style={{ color: theme.color.warning, fontSize: theme.fontSize.label }}
                    >
                      {`${source[0].toUpperCase()}${source.slice(1)} could not be loaded.`}
                    </Text>
                  ))}
                </View>
              ) : null}

              {/* The design's right-hand slot here is a count, not an action
                  (prototype 237-238): it triages the list before the list is read, and
                  it is inert on purpose - there is nowhere better to go than the rows
                  immediately beneath it. */}
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <SectionHeader title="Needs your attention" />
                {/* Null means the count could not be established from the server's rollup.
                    The badge is then omitted rather than shown as 0 - "0 urgent" beside a
                    list of alerts reads as an all-clear over the opposite. */}
                {model.urgentCount !== null && model.urgentCount > 0 ? (
                  <Text
                    style={{
                      color: theme.color.danger,
                      fontSize: theme.fontSize.label,
                      fontWeight: theme.fontWeight.semibold,
                      fontFamily: theme.fontFamily.semibold,
                    }}
                  >
                    {`${model.urgentCount} urgent`}
                  </Text>
                ) : null}
              </View>
              {model.attention.length === 0 && model.unavailable.length === 0 ? (
                <EmptyState
                  icon="check-circle"
                  title="Nothing needs your attention right now."
                  body="We will surface anything urgent here as soon as it happens."
                />
              ) : (
                <View style={{ gap: theme.spacing.xs }}>
                  {model.attention.slice(0, ATTENTION_TEASER).map((item) => (
                    <AttentionCard item={item} key={item.id} onPress={onOpenAttention} />
                  ))}
                  {/* Deliberately no count in this label. The rows in hand are one
                      capped page, so "See all 50" would put the page limit on screen
                      as though it were the portfolio's figure - the exact mistake the
                      summary line above was fixed for. The badge beside the section
                      title already carries the number that is entitled to be there. */}
                  {model.attention.length > ATTENTION_TEASER ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="See everything needing attention"
                      onPress={onOpenAttentionCentre}
                      style={({ pressed }) => ({
                        minHeight: theme.touch.minimum,
                        justifyContent: 'center',
                        opacity: pressed ? 0.7 : 1,
                      })}
                    >
                      <Text
                        style={{
                          color: theme.color.primary,
                          fontSize: theme.fontSize.label,
                          fontWeight: theme.fontWeight.semibold,
                          fontFamily: theme.fontFamily.semibold,
                        }}
                      >
                        See everything needing attention
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              )}

              {/* Insights is a top-bar button in the design, not a section
                  action - see HomeHeader. */}
              <SectionHeader title="Portfolio status" />
              <View style={{ flexDirection: 'row', gap: theme.spacing.xs }}>
                {/* The caption carries the total. When the camera page came back at the
                    server cap it reads "of 50+", because one page of 50 is a floor and
                    not a count of the tenant's cameras. */}
                <MetricDoor
                  destination="Opens live cameras"
                  label="Cameras online"
                  onPress={onOpenCameras}
                  value={model.camerasOnline}
                >
                  <MetricCard
                    caption={
                      model.camerasTotal === null
                        ? undefined
                        : `of ${model.camerasTotal}${model.camerasPartial ? '+' : ''}`
                    }
                    label="Cameras online"
                    value={model.camerasOnline}
                  />
                </MetricDoor>
                <MetricDoor
                  destination="Opens alerts"
                  label="Open alerts"
                  onPress={onOpenAlerts}
                  value={model.openAlerts}
                >
                  <MetricCard label="Open alerts" value={model.openAlerts} />
                </MetricDoor>
                {/* null renders as a dash: no site's health being known is not the same
                    as zero sites needing attention. The follow-up question is "what is
                    wrong at them", which is the attention list, not the alert list. */}
                <MetricDoor
                  destination="Opens everything needing attention"
                  label="Sites needing attention"
                  onPress={onOpenAttentionCentre}
                  value={model.sitesNeedingAttention}
                >
                  <MetricCard label="Sites needing attention" value={model.sitesNeedingAttention} />
                </MetricDoor>
              </View>

              <SectionHeader title={businessName ? `Sites in ${businessName}` : 'Your sites'} />
              <View style={{ gap: theme.spacing.xs }}>
                {model.sites.map((site) => (
                  <SiteCard key={site.id} onPress={onOpenSite} site={site} />
                ))}
              </View>

              {/* The design's last Home section is quick access to Insights and
                  Reports. Insights is the chart button in the header above; Reports
                  had no way in from Home at all, only from the More tab. */}
              {reportsEnabled ? <SecondaryButton label="Reports" onPress={onOpenReports} /> : null}
            </View>
          )}
        </ResourceBoundary>
      </ScrollView>
    </View>
  );
}
