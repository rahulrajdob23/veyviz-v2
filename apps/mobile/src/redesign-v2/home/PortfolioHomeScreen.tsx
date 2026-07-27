// apps/mobile/src/redesign-v2/home/PortfolioHomeScreen.tsx
import React from 'react';
import { ScrollView, Text, View } from 'react-native';

import {
  AppShell,
  EmptyState,
  MetricCard,
  ResourceBoundary,
  SectionHeader,
} from '../design-system/components';
import { AttentionCard, SiteCard } from './components';
import { useTheme } from '../design-system/theme';
import type { ResourceState } from '../state/resourceState';
import type { AttentionItem } from './attentionRanking';
import type { HomeModel, SiteSummary } from './homeProjection';

export function PortfolioHomeScreen({
  state,
  greeting,
  onOpenAttention,
  onOpenAttentionCentre,
  onOpenSite,
  onOpenInsights,
  onRetry,
}: {
  state: ResourceState<HomeModel>;
  greeting: string;
  onOpenAttention: (item: AttentionItem) => void;
  onOpenAttentionCentre: () => void;
  onOpenSite: (site: SiteSummary) => void;
  onOpenInsights: () => void;
  onRetry: () => void;
}) {
  const theme = useTheme();

  return (
    <AppShell title="Home">
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
        <ResourceBoundary
          state={state}
          emptyTitle="Nothing to show yet"
          emptyBody="Once your sites report in, their status appears here."
          onRetry={onRetry}
        >
          {(model) => (
            <View style={{ gap: theme.spacing.md }}>
              <View>
                <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.body }}>
                  {greeting}
                </Text>
                <Text
                  style={{
                    color: theme.color.text,
                    fontSize: theme.fontSize.title,
                    fontWeight: theme.fontWeight.bold,
                  }}
                >
                  {model.summary}
                </Text>
              </View>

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

              <SectionHeader
                title="Needs your attention"
                actionLabel="See all"
                onAction={onOpenAttentionCentre}
              />
              {model.attention.length === 0 && model.unavailable.length === 0 ? (
                <EmptyState
                  icon="check-circle"
                  title="Nothing needs your attention right now."
                  body="We will surface anything urgent here as soon as it happens."
                />
              ) : (
                <View style={{ gap: theme.spacing.xs }}>
                  {model.attention.map((item) => (
                    <AttentionCard item={item} key={item.id} onPress={onOpenAttention} />
                  ))}
                </View>
              )}

              <SectionHeader
                title="Portfolio status"
                actionLabel="Insights"
                onAction={onOpenInsights}
              />
              <View style={{ flexDirection: 'row', gap: theme.spacing.xs }}>
                {/* The caption carries the total. When the camera page came back at the
                    server cap it reads "of 50+", because one page of 50 is a floor and
                    not a count of the tenant's cameras. */}
                <MetricCard
                  caption={
                    model.camerasTotal === null
                      ? undefined
                      : `of ${model.camerasTotal}${model.camerasPartial ? '+' : ''}`
                  }
                  label="Cameras online"
                  value={model.camerasOnline}
                />
                <MetricCard label="Open alerts" value={model.openAlerts} />
                {/* null renders as a dash: no site's health being known is not the same
                    as zero sites needing attention. */}
                <MetricCard label="Sites needing attention" value={model.sitesNeedingAttention} />
              </View>

              <SectionHeader title="Your sites" />
              <View style={{ gap: theme.spacing.xs }}>
                {model.sites.map((site) => (
                  <SiteCard key={site.id} onPress={onOpenSite} site={site} />
                ))}
              </View>
            </View>
          )}
        </ResourceBoundary>
      </ScrollView>
    </AppShell>
  );
}
