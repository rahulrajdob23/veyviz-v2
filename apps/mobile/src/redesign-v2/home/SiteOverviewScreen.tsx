// apps/mobile/src/redesign-v2/home/SiteOverviewScreen.tsx
import React from 'react';
import { ScrollView, View } from 'react-native';

import {
  AppShell,
  MetricCard,
  ResourceBoundary,
  SecondaryButton,
  SectionHeader,
} from '../design-system/components';
import { AttentionCard } from './components';
import { useTheme } from '../design-system/theme';
import { useCapability } from '../state/CapabilityContext';
import type { ResourceState } from '../state/resourceState';
import type { AttentionItem } from './attentionRanking';
import type { HomeModel, SiteSummary } from './homeProjection';

export function SiteOverviewScreen({
  site,
  state,
  onOpenAttention,
  onBack,
  onOpenLive,
  onOpenRecordings,
  onRetry,
}: {
  site: SiteSummary;
  state: ResourceState<HomeModel>;
  onOpenAttention: (item: AttentionItem) => void;
  onBack: () => void;
  onOpenLive: (site: SiteSummary) => void;
  onOpenRecordings: (site: SiteSummary) => void;
  onRetry: () => void;
}) {
  const theme = useTheme();
  const liveEnabled = useCapability('live');
  const recordingsEnabled = useCapability('recordings');

  return (
    <AppShell title={site.name} onBack={onBack}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
        <View style={{ flexDirection: 'row', gap: theme.spacing.xs }}>
          <MetricCard label="Cameras online" value={site.camerasOnline} />
          <MetricCard label="Open alerts" value={site.openAlerts} />
        </View>

        {/* Actions appear only when the capability really exists for this site. */}
        {liveEnabled ? (
          <SecondaryButton label="Open live view" onPress={() => onOpenLive(site)} />
        ) : null}
        {recordingsEnabled ? (
          <SecondaryButton label="View recordings" onPress={() => onOpenRecordings(site)} />
        ) : null}

        <ResourceBoundary
          state={state}
          emptyTitle="No recent incidents"
          emptyBody="Nothing has happened at this site recently."
          onRetry={onRetry}
        >
          {(model) => (
            <View style={{ gap: theme.spacing.xs }}>
              <SectionHeader title="Recent incidents" />
              {model.attention.map((item) => (
                <AttentionCard item={item} key={item.id} onPress={onOpenAttention} />
              ))}
            </View>
          )}
        </ResourceBoundary>
      </ScrollView>
    </AppShell>
  );
}
