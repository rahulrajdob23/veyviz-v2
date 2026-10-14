// apps/mobile/src/redesign-v2/home/SiteOverviewScreen.tsx
import React from 'react';
import { Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';

import {
  AppShell,
  EmptyState,
  ErrorState,
  MetricCard,
  ResourceBoundary,
  SecondaryButton,
  SectionHeader,
  Icon,
  type StatusTone,
} from '../design-system/components';
import { AttentionCard } from './components';
import { useTheme } from '../design-system/theme';
import { useCapability } from '../state/CapabilityContext';
import type { ResourceState } from '../state/resourceState';
import { useRefreshControl } from '../state/useRefreshControl';
import type { AttentionItem } from './attentionRanking';
import { cameraOnlineMetric, type HomeModel, type SiteCamera, type SiteSummary } from './homeProjection';

// The camera's own three-state health, in the owner's words. Unknown is its own
// answer: the cameras endpoint really does send "unknown" for a healthy camera, so
// reading it as a fault put "not working properly" on five working cameras.
//
const HEALTH_PRESENTATION: Record<
  'online' | 'offline' | 'degraded' | 'unknown',
  { tone: StatusTone; icon: string; label: string }
> = {
  online: { tone: 'healthy', icon: 'online', label: 'Online' },
  offline: { tone: 'danger', icon: 'offline', label: 'Camera offline' },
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
  const statusColor = presentation.tone === 'healthy' ? theme.color.healthy : presentation.tone === 'danger' ? theme.color.danger : presentation.tone === 'warning' ? theme.color.warning : theme.color.text2;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${camera.name}. ${presentation.label}`}
      onPress={() => onPress(camera.id)}
      style={({ pressed }) => ({
        alignItems: 'stretch',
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
        style={{
          color: theme.color.text,
          fontSize: theme.fontSize.body,
          fontFamily: theme.fontFamily.semibold,
          flexShrink: 1,
        }}
      >
        {camera.name}
      </Text>
      {/* This label needs its own wrapping line; the shared pill is single-line. */}
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: theme.spacing.xxs }}>
        <Icon name={presentation.icon} color={statusColor} size={14} />
        <Text style={{ color: statusColor, flexShrink: 1, fontSize: theme.fontSize.label, fontWeight: theme.fontWeight.medium, fontFamily: theme.fontFamily.medium }}>
          {presentation.label}
        </Text>
      </View>
    </Pressable>
  );
}

export function SiteOverviewScreen({
  site,
  state,
  incidentsState,
  onOpenAttention,
  onBack,
  onOpenCamera,
  onOpenLive,
  onOpenOnlineCameras,
  onOpenIncidents,
  onOpenRecordings,
  onRetry,
  onRetryIncidents,
}: {
  // The site tapped to get here. Only used before the first load answers, and as
  // the fallback if this site has since dropped out of the model entirely - once
  // real data exists, the numbers below are read from it instead, so a pull-to-
  // refresh (or the alert list finishing behind it) actually changes what this
  // screen shows rather than being frozen at the moment of the tap.
  site: SiteSummary;
  state: ResourceState<HomeModel> & { refreshing?: boolean };
  incidentsState?: ResourceState<{ total: number | null; openTotal: number | null; countState?: 'incomplete' }>;
  onOpenAttention: (item: AttentionItem) => void;
  onBack: () => void;
  onOpenCamera: (cameraId: string) => void;
  onOpenLive: (site: SiteSummary) => void;
  onOpenOnlineCameras?: (site: SiteSummary) => void;
  onOpenIncidents?: (openOnly: boolean) => void;
  onOpenRecordings: (site: SiteSummary) => void;
  onRetry: () => void;
  onRetryIncidents?: () => void;
}) {
  const theme = useTheme();
  const liveEnabled = useCapability('live');
  const recordingsEnabled = useCapability('recordings');
  const { fontScale, width } = useWindowDimensions();
  const metricColumns = fontScale >= 1.3 ? 1 : width >= 600 ? 3 : 2;
  const metricWidth = (width - 2 * theme.spacing.md - (metricColumns - 1) * theme.spacing.xs) / metricColumns;
  const refreshControl = useRefreshControl(state.refreshing, onRetry);
  // A ready model is the current truth; the route param is only what the tap
  // carried at the moment it was pressed, which the design already treats as
  // stale everywhere else. A site removed from the model since (rare, but the
  // same caution SiteCard and Business apply) keeps showing the last snapshot
  // rather than losing its name.
  const current = state.data?.sites.find((candidate) => candidate.id === site.id) ?? site;
  const incidentCounts = incidentsState && ['ready', 'partial', 'stale'].includes(incidentsState.status)
    ? incidentsState.data : null;
  const canOpenIncidents = Boolean(onOpenIncidents) && !['denied', 'reauthenticate', 'terms'].includes(incidentsState?.status ?? 'ready');
  const incidentStateLabel = incidentsState?.status === 'loading' ? 'Loading' : 'Unavailable';
  const metrics = [
    { ...cameraOnlineMetric(current), onPress: liveEnabled && onOpenOnlineCameras ? () => onOpenOnlineCameras(current) : undefined },
    ...(incidentsState ? [
      { stateLabel: incidentStateLabel, label: 'Incidents today', value: incidentCounts?.total ?? null, onPress: canOpenIncidents ? () => onOpenIncidents?.(false) : undefined },
      { stateLabel: incidentStateLabel, label: 'Open incidents today', value: incidentCounts?.openTotal ?? null, onPress: canOpenIncidents ? () => onOpenIncidents?.(true) : undefined },
    ] : [{ label: 'Open alerts', value: current.openAlerts, onPress: undefined }]),
  ];

  return (
    <AppShell title={current.name} onBack={onBack}>
      <ScrollView
        contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}
        refreshControl={refreshControl}
      >
        <Text accessibilityRole="header" style={{ color: theme.color.text, fontSize: theme.fontSize.section, lineHeight: theme.lineHeight.section, fontFamily: theme.fontFamily.bold }}>
          {current.name}
        </Text>
        <View testID="site-metrics" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.xs }}>
          {metrics.map((metric) => (
            <Pressable key={metric.label} accessible={Boolean(metric.onPress)} accessibilityRole={metric.onPress ? 'button' : undefined} accessibilityLabel={`${metric.label}: ${metric.value === null ? ('stateLabel' in metric ? metric.stateLabel : 'Unavailable') : metric.value}${'caption' in metric && metric.caption ? ` ${metric.caption}` : ''}`} onPress={metric.onPress} style={({ pressed }) => ({ width: metricWidth, opacity: pressed && metric.onPress ? 0.7 : 1 })}>
              <MetricCard stateLabel="Unavailable" {...metric} />
            </Pressable>
          ))}
        </View>
        {incidentsState?.status === 'error' ? (
          <ErrorState title="We couldn’t load today’s incident count" body="This site’s incident count is unavailable." onRetry={incidentsState.error?.retryable ? onRetryIncidents ?? onRetry : undefined} />
        ) : incidentCounts?.countState === 'incomplete' ? (
          <EmptyState icon="help" title="Today’s incident count is incomplete" body="You can check the incidents available for this site." />
        ) : incidentCounts?.total === 0 ? (
          <EmptyState icon="check-circle" title="No incidents today" body="" />
        ) : incidentsState ? (
          <ResourceBoundary state={incidentsState} emptyTitle="No incidents today" emptyBody="" onRetry={onRetryIncidents ?? onRetry}>
            {() => null}
          </ResourceBoundary>
        ) : null}

        {onOpenIncidents && incidentsState && !['denied', 'reauthenticate', 'terms'].includes(incidentsState.status) && (incidentCounts?.countState === 'incomplete' || incidentsState.status === 'error') ? (
          <SecondaryButton label="View incidents" onPress={() => onOpenIncidents(false)} />
        ) : null}

        {/* Actions appear only when the capability really exists for this site. */}
        {liveEnabled ? (
          <SecondaryButton label="Open live view" onPress={() => onOpenLive(current)} />
        ) : null}
        {recordingsEnabled ? (
          <SecondaryButton label="View recordings" onPress={() => onOpenRecordings(current)} />
        ) : null}

        {/* The design's main content for this screen, and it was simply absent: the
            page named a site and then never said which cameras are at it. The rows
            come from the same camera payload the counts above are read from, so
            nothing extra is fetched. */}
        <View style={{ gap: theme.spacing.xs }}>
          <SectionHeader title="Cameras" />
          {current.cameras.length === 0 ? (
            <EmptyState
              icon="live"
              title={current.camerasTotal === 0 ? 'No cameras in your scope at this site.' : 'Camera details are unavailable'}
              body={current.camerasTotal === 0 ? 'Live view and recordings will show cameras when they are available to your account.' : 'Camera details could not be confirmed for this site.'}
            />
          ) : (
            current.cameras.map((camera) => (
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
            const incidents = model.attention.filter((item) => item.siteId === current.id);
            // current.openAlerts is null whenever this site's alert count could not be
            // established - the alerts fetch failed, or the page was capped before
            // every open alert was read (homeProjection.ts:199). An empty incident
            // list from either of those is "we did not look", not "all clear", and
            // an all-clear this screen cannot stand behind is the one thing worse
            // than saying nothing at all.
            // A scoped total does not make the bounded portfolio incident preview complete.
            const alertsUnknown = current.openAlerts === null;
            return (
              <View style={{ gap: theme.spacing.xs }}>
                <SectionHeader title={incidentsState ? 'Recent alerts and camera issues' : 'Recent incidents'} />
                {incidents.length === 0 && alertsUnknown ? (
                  <EmptyState
                    icon="help"
                    title="Recent alerts and camera issues are incomplete"
                    body="This preview does not include every alert for this site."
                  />
                ) : incidents.length === 0 ? (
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
