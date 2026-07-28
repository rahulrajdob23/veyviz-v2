// apps/mobile/src/redesign-v2/home/SiteOverviewScreen.tsx
import React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import {
  AppShell,
  EmptyState,
  MetricCard,
  ResourceBoundary,
  SecondaryButton,
  SectionHeader,
  StatusPill,
  type StatusTone,
} from '../design-system/components';
import { AttentionCard } from './components';
import { useTheme } from '../design-system/theme';
import { useCapability } from '../state/CapabilityContext';
import type { ResourceState } from '../state/resourceState';
import type { AttentionItem } from './attentionRanking';
import type { HomeModel, SiteCamera, SiteSummary } from './homeProjection';

// The camera's own three-state health, in the owner's words. Unknown is its own
// answer: the cameras endpoint really does send "unknown" for a healthy camera, so
// reading it as a fault put "not working properly" on five working cameras.
//
// This wording matches live/cameraDetailProjection.ts's cameraHealthLabel exactly
// (offline/degraded/unknown), because the same camera used to read as four different
// conditions depending which screen you stood on: 'Offline' here but 'Camera
// unavailable' on the camera's own page, for one fact. The one place they still
// differ - 'Online' here vs 'Live · healthy' there - is deliberate: the site page
// is reporting reachability, the camera page is reporting its own stream, and those
// are different claims. A shared table one level up (home/records.ts, beside
// CameraHealth) is the real fix and is out of scope for this file - see
// crossFileRequests.
const HEALTH_PRESENTATION: Record<
  'online' | 'offline' | 'degraded' | 'unknown',
  { tone: StatusTone; icon: string; label: string }
> = {
  online: { tone: 'healthy', icon: 'online', label: 'Online' },
  offline: { tone: 'danger', icon: 'offline', label: 'Camera unavailable' },
  degraded: { tone: 'warning', icon: 'attention', label: 'Camera not working properly' },
  unknown: { tone: 'neutral', icon: 'help', label: 'Status not reported' },
};

// One camera row. The design draws this section as a grid of tiles over the live
// image; there is no working still or stream to put behind a tile yet, so this shows
// what is true - the camera's name and whether it is reachable - and leads to the
// camera's own screen for the picture.
function CameraRow({
  camera,
  onPress,
}: {
  camera: SiteCamera;
  onPress: (cameraId: string) => void;
}) {
  const theme = useTheme();
  const presentation = HEALTH_PRESENTATION[camera.health ?? 'unknown'];

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${camera.name}. ${presentation.label}`}
      onPress={() => onPress(camera.id)}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: theme.spacing.xs,
        padding: theme.spacing.sm,
        minHeight: theme.touch.minimum,
        borderRadius: theme.radius.lg,
        borderWidth: 1,
        borderColor: theme.color.border,
        backgroundColor: theme.color.surface,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Text
        numberOfLines={1}
        style={{
          color: theme.color.text,
          fontSize: theme.fontSize.body,
          fontFamily: theme.fontFamily.semibold,
          flexShrink: 1,
        }}
      >
        {camera.name}
      </Text>
      <StatusPill icon={presentation.icon} label={presentation.label} tone={presentation.tone} />
    </Pressable>
  );
}

export function SiteOverviewScreen({
  site,
  state,
  onOpenAttention,
  onBack,
  onOpenCamera,
  onOpenLive,
  onOpenRecordings,
  onRetry,
}: {
  site: SiteSummary;
  state: ResourceState<HomeModel>;
  onOpenAttention: (item: AttentionItem) => void;
  onBack: () => void;
  onOpenCamera: (cameraId: string) => void;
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
          {/* The denominator is not decoration: "26" alone says nothing, "26 of 27"
              says the site is fine and "26 of 84" says half of it is dark. */}
          <MetricCard
            caption={site.camerasTotal === null ? undefined : `of ${site.camerasTotal}`}
            label="Cameras online"
            value={site.camerasOnline}
          />
          <MetricCard label="Open alerts" value={site.openAlerts} />
        </View>

        {/* Actions appear only when the capability really exists for this site. */}
        {liveEnabled ? (
          <SecondaryButton label="Open live view" onPress={() => onOpenLive(site)} />
        ) : null}
        {recordingsEnabled ? (
          <SecondaryButton label="View recordings" onPress={() => onOpenRecordings(site)} />
        ) : null}

        {/* The design's main content for this screen, and it was simply absent: the
            page named a site and then never said which cameras are at it. The rows
            come from the same camera payload the counts above are read from, so
            nothing extra is fetched. */}
        <View style={{ gap: theme.spacing.xs }}>
          <SectionHeader title="Cameras" />
          {site.cameras.length === 0 ? (
            // Both reasons in one line, because the payload cannot tell them apart: a
            // site with no cameras and a site whose cameras did not fit on the page
            // both arrive as an empty list. Claiming either one would be a guess.
            <EmptyState
              icon="live"
              title="No cameras to show here."
              body="Either this site has none yet, or they could not be read this time."
            />
          ) : (
            site.cameras.map((camera) => (
              <CameraRow camera={camera} key={camera.id} onPress={onOpenCamera} />
            ))
          )}
        </View>

        <ResourceBoundary
          state={state}
          emptyTitle="No recent incidents"
          emptyBody="Nothing has happened at this site recently."
          onRetry={onRetry}
        >
          {(model) => {
            // HomeModel.attention is portfolio-wide. Under this page's title - one
            // site's name - every row of it read as that site's. A row whose payload
            // named no site is dropped rather than attributed here: an incident shown
            // at the wrong place is worse than an incident not shown at all.
            const incidents = model.attention.filter((item) => item.siteId === site.id);
            return (
              <View style={{ gap: theme.spacing.xs }}>
                <SectionHeader title="Recent incidents" />
                {incidents.length === 0 ? (
                  <EmptyState
                    icon="check-circle"
                    title="Nothing has happened here recently."
                    body="Incidents at this site will appear here."
                  />
                ) : (
                  incidents.map((item) => (
                    <AttentionCard item={item} key={item.id} onPress={onOpenAttention} />
                  ))
                )}
              </View>
            );
          }}
        </ResourceBoundary>
      </ScrollView>
    </AppShell>
  );
}
