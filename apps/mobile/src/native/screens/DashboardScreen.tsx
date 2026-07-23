import React, { useEffect, useRef, useState } from 'react';
import {
  FlatList,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import type { MobileApiResult } from '../../services/mobileApiClient';
import { MaterialIcon, OperatorHeader } from '../components';
import { colors, dimensions, radii } from '../theme';
import { dashboardCountPresentation } from '../presenters/cameraNavigationPresentation';

export type DashboardTab = 'Live' | 'Alerts' | 'Dashboard' | 'LNPR' | 'Recordings';

export interface DashboardMetric {
  readonly label: string;
  readonly value: number | string;
  readonly tone: 'success' | 'warning' | 'neutral';
}

export interface DashboardIncident {
  readonly id: string;
  readonly title: string;
  readonly location: string;
  readonly elapsedLabel: string;
}

export interface DashboardFeed {
  readonly id: string;
  readonly cameraId: string;
  readonly agentId?: string;
  readonly cameraLabel: string;
  readonly thumbnailUri?: string;
  readonly online: boolean;
  readonly canOpenLive?: boolean;
  readonly playbackState?:
    | 'idle'
    | 'requesting'
    | 'connecting'
    | 'playing'
    | 'recovering'
    | 'paused'
    | 'offline'
    | 'unavailable';
  readonly playbackReason?: string;
}

export interface DashboardPlateHit {
  readonly id: string;
  readonly plate: string;
  readonly ageLabel: string;
  readonly disposition: 'match' | 'watchlist';
}

export interface DashboardScreenProps {
  readonly embedded?: boolean;
  readonly scopeLabel: string;
  readonly systemHealthLabel: string;
  readonly lastSyncLabel: string;
  readonly criticalAlertCount: number;
  readonly criticalTitle?: string;
  readonly criticalTypeLabel?: string;
  readonly criticalSummary?: string;
  readonly criticalTimestamp?: string;
  readonly criticalImageUri?: string;
  readonly metrics: readonly DashboardMetric[];
  readonly feeds: readonly DashboardFeed[];
  readonly feedCount: number;
  readonly feedReturnedCount: number;
  readonly incidentCount: number;
  readonly incidents: readonly DashboardIncident[];
  readonly plateHits: readonly DashboardPlateHit[];
  readonly onReviewCritical?: () => void;
  readonly onAcknowledgeCritical?: () => void;
  readonly onFeedPress?: (feed: DashboardFeed) => void;
  readonly onIncidentPress?: (incident: DashboardIncident) => void;
  readonly onPlatePress?: (hit: DashboardPlateHit) => void;
  readonly onViewAllFeeds?: () => void;
  readonly onAnalyticsOverview?: () => void;
  readonly onAnalyticsAlerts?: () => void;
  readonly onAnalyticsLnpr?: () => void;
  readonly onAnalyticsCameras?: () => void;
  readonly onAnalyticsOccupancy?: () => void;
  readonly onStartFeedPreview?: (
    feed: DashboardFeed,
    onRemoteStreamUrl: (streamUrl: string | undefined) => void,
  ) => Promise<MobileApiResult<{ cameraId: string; status: 'connected' }>>;
  readonly onStopFeedPreview?: (feed: DashboardFeed) => Promise<void> | void;
  readonly previewEnabled?: boolean;
  readonly onTabPress?: (tab: DashboardTab) => void;
}

const colorMap: Readonly<Record<string, string>> = {
  'border-muted': colors.borderMuted,
  'error-container': colors.errorContainer,
  'on-primary-container': colors.onPrimaryContainer,
  'on-surface': colors.onSurface,
  'outline-variant': colors.outlineVariant,
  'surface-container': colors.surfaceContainer,
  'surface-container-highest': colors.surfaceContainerHighest,
  'surface-container-lowest': colors.surfaceContainerLowest,
  'text-primary': colors.textPrimary,
  'text-secondary': colors.textSecondary,
  critical: colors.critical,
  primary: colors.primary,
  success: colors.success,
  warning: colors.warning,
};
const color = (name: string, _fallback?: string) => colorMap[name] ?? colors.transparent;

const tabs: readonly DashboardTab[] = ['Live', 'Alerts', 'Dashboard', 'LNPR', 'Recordings'];

declare const require: (specifier: string) => {
  RTCView?: React.ComponentType<{
    streamURL: string;
    style?: unknown;
    objectFit?: 'contain' | 'cover';
    mirror?: boolean;
    zOrder?: number;
  }>;
};

const DashboardRtcView = resolveNativeRtcView();

function Chrome({
  scopeLabel,
  onTabPress,
}: Pick<DashboardScreenProps, 'scopeLabel' | 'onTabPress'>) {
  return (
    <>
      <OperatorHeader title={scopeLabel} />
      <View style={styles.tabs}>
        {tabs.map((tab) => (
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === 'Dashboard' }}
            accessibilityLabel={`${tab} tab`}
            key={tab}
            onPress={() => onTabPress?.(tab)}
            style={styles.tab}
          >
            <Text style={[styles.tabText, tab === 'Dashboard' && styles.tabActive]}>{tab}</Text>
          </Pressable>
        ))}
      </View>
    </>
  );
}

function DashboardFeedCard({
  feed,
  onPress,
  onStartPreview,
  onStopPreview,
  previewEnabled,
  compact,
}: {
  feed: DashboardFeed;
  onPress?: (feed: DashboardFeed) => void;
  onStartPreview?: DashboardScreenProps['onStartFeedPreview'];
  onStopPreview?: DashboardScreenProps['onStopFeedPreview'];
  previewEnabled: boolean;
  compact: boolean;
}) {
  const [streamUrl, setStreamUrl] = useState<string>();
  const [previewStatus, setPreviewStatus] = useState<
    'idle' | 'connecting' | 'paused' | 'unavailable'
  >('idle');
  const startPreviewRef = useRef(onStartPreview);
  const stopPreviewRef = useRef(onStopPreview);
  startPreviewRef.current = onStartPreview;
  stopPreviewRef.current = onStopPreview;
  const canOpenLive = feed.canOpenLive ?? feed.online;
  const playback = dashboardFeedPlaybackPresentation(feed, previewStatus);

  useEffect(() => {
    const startPreview = startPreviewRef.current;
    if (!previewEnabled || !canOpenLive || !feed.agentId || !startPreview) {
      setStreamUrl(undefined);
      setPreviewStatus(!previewEnabled && canOpenLive ? 'paused' : 'idle');
      return;
    }
    let active = true;
    setPreviewStatus('connecting');
    void startPreview(feed, (next) => {
      if (!active) return;
      setStreamUrl(next);
      if (next) setPreviewStatus('idle');
    })
      .then((result) => {
        if (active && !result.ok) setPreviewStatus('unavailable');
      })
      .catch(() => {
        if (active) setPreviewStatus('unavailable');
      });
    return () => {
      active = false;
      setStreamUrl(undefined);
      void stopPreviewRef.current?.(feed);
    };
  }, [canOpenLive, feed.agentId, feed.cameraId, feed.id, previewEnabled]);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${feed.cameraLabel}`}
      accessibilityState={{ disabled: !canOpenLive }}
      disabled={!canOpenLive}
      onPress={() => onPress?.(feed)}
      style={[styles.feed, compact && styles.feedCompact]}
    >
      <View style={styles.feedMedia} testID={`dashboard.feed.media.${feed.id}`}>
        {streamUrl && DashboardRtcView ? (
          <DashboardRtcView
            mirror={false}
            objectFit="cover"
            streamURL={streamUrl}
            style={styles.feedImage}
            zOrder={1}
          />
        ) : feed.thumbnailUri ? (
          <Image
            source={{ uri: feed.thumbnailUri }}
            accessibilityLabel={`${feed.cameraLabel} live view`}
            style={styles.feedImage}
          />
        ) : (
          <View
            accessibilityLabel={`${feed.cameraLabel} live camera`}
            style={styles.feedPlaceholder}
          >
            <MaterialIcon name={playback.icon} size={40} tone={playback.tone} />
            <Text style={styles.feedHint}>{playback.label}</Text>
          </View>
        )}
      </View>
      <View style={styles.feedLabel} testID={`dashboard.feed.info.${feed.id}`}>
        <View style={[styles.feedStatusDot, !feed.online && styles.feedStatusOffline]} />
        <Text style={styles.feedLabelText} numberOfLines={1}>
          {feed.cameraLabel}
        </Text>
      </View>
    </Pressable>
  );
}

export function dashboardFeedPlaybackPresentation(
  feed: Pick<DashboardFeed, 'online' | 'playbackState' | 'playbackReason'>,
  localState: 'idle' | 'connecting' | 'paused' | 'unavailable' = 'idle',
): { label: string; icon: string; tone: 'primary' | 'warning' | 'critical' } {
  const state = feed.playbackState;
  if (state === 'playing') return { label: 'LIVE', icon: 'play-circle-outline', tone: 'primary' };
  if (state === 'recovering') return { label: 'RECONNECTING', icon: 'refresh', tone: 'warning' };
  if (state === 'requesting' || state === 'connecting' || localState === 'connecting')
    return { label: 'CONNECTING LIVE', icon: 'play-circle-outline', tone: 'primary' };
  if (localState === 'paused') return { label: 'PREVIEW OFF', icon: 'pause', tone: 'warning' };
  if (state === 'paused') return { label: 'PREVIEW PAUSED', icon: 'pause', tone: 'warning' };
  if (state === 'offline')
    return { label: 'CAMERA OFFLINE', icon: 'videocam-off', tone: 'critical' };
  if (state === 'unavailable' || localState === 'unavailable') {
    const permissionDenied = feed.playbackReason === 'permission_denied';
    return {
      label: permissionDenied ? 'LIVE ACCESS UNAVAILABLE' : 'PREVIEW UNAVAILABLE',
      icon: permissionDenied ? 'lock' : 'videocam-off',
      tone: 'critical',
    };
  }
  if (!feed.online) return { label: 'STATUS UNKNOWN', icon: 'help-outline', tone: 'warning' };
  return { label: 'CONNECTING LIVE', icon: 'play-circle-outline', tone: 'primary' };
}

export function DashboardScreen(props: DashboardScreenProps) {
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 350 || fontScale >= 1.5;
  const metricsWrap = dashboardMetricsShouldWrap(width, fontScale, props.metrics.length);
  const metricsStack = fontScale >= 1.5;
  const feedCounts = dashboardCountPresentation({
    total: props.feedCount,
    returned: props.feedReturnedCount,
    displayed: Math.min(2, props.feeds.length),
    noun: 'feeds',
  });
  const incidentCounts = dashboardCountPresentation({
    total: props.incidentCount,
    returned: props.incidents.length,
    displayed: Math.min(2, props.incidents.length),
    noun: 'incidents',
  });
  const sections: readonly string[] = [
    'critical',
    'metrics',
    'feeds',
    'incidents',
    ...(props.onAnalyticsOverview ||
    props.onAnalyticsAlerts ||
    props.onAnalyticsLnpr ||
    props.onAnalyticsCameras ||
    props.onAnalyticsOccupancy
      ? ['analytics']
      : []),
    'plates',
  ];
  const renderSection = ({ item }: { item: string }) => {
    if (item === 'critical')
      return (
        <View>
          <View style={[styles.health, compact && styles.stackColumn]}>
            <View style={styles.labelWithIcon}>
              <MaterialIcon name="sensors" size={18} tone="success" />
              <Text style={styles.healthText}>SYSTEM HEALTH: {props.systemHealthLabel}</Text>
            </View>
            <Text style={styles.muted}>LAST SYNC: {props.lastSyncLabel}</Text>
          </View>
          <View style={styles.sectionRow}>
            <Text style={styles.sectionTitle}>Critical Now</Text>
            <Text style={styles.criticalBadge}>{props.criticalAlertCount} ALERTS</Text>
          </View>
          {props.criticalTitle ? (
            <View style={styles.criticalCard}>
              <View style={[styles.criticalHead, compact && styles.stackRow]}>
                <View style={styles.labelWithIcon}>
                  <MaterialIcon name="warning-amber" size={22} tone="critical" />
                  <Text style={styles.criticalText}>
                    {(props.criticalTypeLabel || 'UNAUTHORIZED ACCESS').toUpperCase()}
                  </Text>
                </View>
                <Text style={styles.muted}>{props.criticalTimestamp}</Text>
              </View>
              <View style={[styles.criticalBody, compact && styles.stackColumn]}>
                {props.criticalImageUri ? (
                  <Image
                    accessibilityLabel="Critical alert camera still"
                    source={{ uri: props.criticalImageUri }}
                    style={[styles.criticalImage, compact && styles.criticalImageCompact]}
                  />
                ) : null}
                <View style={styles.flex}>
                  <Text style={styles.cardTitle}>{props.criticalTitle}</Text>
                  <Text style={styles.body}>{props.criticalSummary}</Text>
                </View>
              </View>
              <View style={[styles.actions, compact && styles.stackColumn]}>
                {props.onReviewCritical ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Review critical alert"
                    onPress={props.onReviewCritical}
                    style={styles.primaryButton}
                  >
                    <Text style={styles.primaryButtonText}>REVIEW FOOTAGE</Text>
                  </Pressable>
                ) : null}
                {props.onAcknowledgeCritical ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Acknowledge critical alert"
                    onPress={props.onAcknowledgeCritical}
                    style={styles.iconButton}
                  >
                    <MaterialIcon name="check" size={28} tone="onSurface" />
                  </Pressable>
                ) : null}
              </View>
            </View>
          ) : null}
        </View>
      );
    if (item === 'metrics')
      return (
        <View
          accessibilityLabel="Dashboard metrics"
          style={[styles.metricRow, metricsWrap && styles.wrapRow]}
          testID="dashboard.metrics"
        >
          {props.metrics.map((metric) => (
            <View
              key={metric.label}
              style={[
                styles.metric,
                metricsWrap && styles.metricWrapped,
                metricsStack && styles.metricStacked,
              ]}
            >
              <Text
                style={[
                  styles.metricValue,
                  metric.tone === 'success'
                    ? styles.success
                    : metric.tone === 'warning'
                      ? styles.warning
                      : undefined,
                ]}
              >
                {metric.value}
              </Text>
              <Text
                style={[
                  styles.mono,
                  metric.tone === 'success'
                    ? styles.success
                    : metric.tone === 'warning'
                      ? styles.warning
                      : styles.metricLabelNeutral,
                ]}
              >
                {metric.label.toUpperCase()}
              </Text>
            </View>
          ))}
        </View>
      );
    if (item === 'feeds')
      return (
        <View>
          <View style={styles.sectionRow}>
            <Text style={styles.sectionTitle}>Active Feeds</Text>
            {props.onViewAllFeeds ? (
              <Pressable
                accessibilityLabel="View all live feeds"
                accessibilityRole="button"
                onPress={props.onViewAllFeeds}
                style={styles.viewAllButton}
              >
                <View style={styles.labelWithIcon}>
                  <Text style={styles.link}>VIEW ALL ({props.feedCount})</Text>
                  <MaterialIcon name="chevron-right" size={18} tone="primary" />
                </View>
              </Pressable>
            ) : (
              <Text style={styles.muted}>{feedCounts.label.toUpperCase()}</Text>
            )}
          </View>
          <View style={[styles.feedRow, compact && styles.stackColumn]}>
            {props.feeds.slice(0, 2).map((feed) => (
              <DashboardFeedCard
                feed={feed}
                key={feed.id}
                onPress={props.onFeedPress}
                onStartPreview={props.onStartFeedPreview}
                onStopPreview={props.onStopFeedPreview}
                previewEnabled={props.previewEnabled !== false}
                compact={compact}
              />
            ))}
          </View>
        </View>
      );
    if (item === 'incidents')
      return (
        <View style={styles.panel}>
          <View style={[styles.panelHeader, compact && styles.stackRow]}>
            <View style={styles.labelWithIcon}>
              <MaterialIcon name="list-alt" size={22} tone="onSurfaceVariant" />
              <Text style={styles.panelTitle}>ACTIVE INCIDENTS</Text>
            </View>
            <Text style={styles.counter}>{incidentCounts.label.toUpperCase()}</Text>
          </View>
          {props.incidents.slice(0, 2).map((incident) => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Update ${incident.title}`}
              key={incident.id}
              onPress={() => props.onIncidentPress?.(incident)}
              style={[styles.incident, compact && styles.incidentCompact]}
            >
              <View>
                <Text style={styles.cardTitle}>{incident.title}</Text>
                <Text style={styles.body}>
                  {incident.location} - {incident.elapsedLabel}
                </Text>
              </View>
              <Text style={styles.link}>UPDATE</Text>
            </Pressable>
          ))}
        </View>
      );
    if (item === 'analytics')
      return (
        <View>
          <Text style={styles.kicker}>OPERATIONAL ANALYTICS</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.analyticsRow}
          >
            {[
              {
                label: 'OVERVIEW',
                detail: 'System-wide trends',
                icon: 'insights',
                onPress: props.onAnalyticsOverview,
              },
              { label: 'ALERTS', icon: 'analytics', onPress: props.onAnalyticsAlerts },
              { label: 'LNPR', icon: 'storage', onPress: props.onAnalyticsLnpr },
              { label: 'CAMERAS', icon: 'videocam', onPress: props.onAnalyticsCameras },
              { label: 'OCCUPANCY', icon: 'groups', onPress: props.onAnalyticsOccupancy },
            ].flatMap((action) =>
              action.onPress ? (
                <Pressable
                  accessibilityLabel={`Open ${action.label.toLowerCase()} analytics`}
                  accessibilityRole="button"
                  key={action.label}
                  onPress={action.onPress}
                  style={styles.analytics}
                >
                  <MaterialIcon name={action.icon} size={26} tone="primary" />
                  <Text style={styles.mono}>{action.label}</Text>
                  {action.detail ? (
                    <Text style={styles.analyticsDetail}>{action.detail}</Text>
                  ) : null}
                </Pressable>
              ) : (
                []
              ),
            )}
          </ScrollView>
        </View>
      );
    return (
      <View>
        <Text style={styles.kicker}>RECENT LNPR HITS</Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.plateRow}
        >
          {props.plateHits.slice(0, 3).map((hit) => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Open plate ${hit.plate}`}
              key={hit.id}
              onPress={() => props.onPlatePress?.(hit)}
              style={[styles.plate, hit.disposition === 'watchlist' && styles.plateCritical]}
            >
              <Text
                style={[styles.cardTitle, hit.disposition === 'watchlist' && styles.criticalText]}
              >
                {hit.plate}
              </Text>
              <Text style={styles.body}>{hit.ageLabel}</Text>
              <View style={styles.labelWithIcon}>
                <MaterialIcon
                  name="directions-car"
                  size={18}
                  tone={hit.disposition === 'watchlist' ? 'critical' : 'success'}
                />
                <Text
                  style={hit.disposition === 'watchlist' ? styles.criticalText : styles.success}
                >
                  {hit.disposition.toUpperCase()}
                </Text>
              </View>
            </Pressable>
          ))}
        </ScrollView>
      </View>
    );
  };

  return (
    <View style={styles.screen}>
      {!props.embedded ? (
        <Chrome scopeLabel={props.scopeLabel} onTabPress={props.onTabPress} />
      ) : null}
      <FlatList
        style={styles.list}
        data={sections}
        keyExtractor={(item) => item}
        renderItem={renderSection}
        contentContainerStyle={styles.content}
      />
    </View>
  );
}

function resolveNativeRtcView() {
  try {
    return require('react-native-webrtc').RTCView;
  } catch {
    return undefined;
  }
}

export function dashboardMetricsShouldWrap(width: number, fontScale: number, metricCount: number) {
  if (metricCount <= 1) return false;
  const usableWidth = Math.max(0, width - 32);
  // C01 keeps its three primary operational metrics on one row at the
  // 360dp Galaxy F22 baseline. Large text and genuinely narrower windows
  // still wrap so values never clip.
  return fontScale >= 1.3 || metricCount * 96 > usableWidth;
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.surfaceContainerLowest,
    minWidth: 0,
    overflow: 'hidden',
    width: '100%',
  },
  list: { flex: 1, minWidth: 0, width: '100%' },
  content: { padding: 16, paddingBottom: 88, gap: 24 },
  header: {
    height: 58,
    paddingHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.surfaceContainer,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderMuted,
  },
  shield: { color: colors.textPrimary, fontSize: 24 },
  scope: { color: colors.textPrimary, fontSize: 16, fontWeight: '700', flex: 1 },
  headerAction: {
    color: colors.textPrimary,
    fontFamily: 'monospace',
    borderWidth: 1,
    borderColor: colors.borderMuted,
    padding: 8,
  },
  bell: { color: colors.textPrimary, fontSize: 22 },
  health: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderMuted,
  },
  healthText: { color: colors.success, flexShrink: 1, fontFamily: 'monospace', fontSize: 12 },
  muted: { color: colors.textSecondary, flexShrink: 1, fontFamily: 'monospace', fontSize: 12 },
  sectionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  sectionTitle: { color: colors.textPrimary, flexShrink: 1, fontSize: 17, minWidth: 0 },
  criticalBadge: {
    color: colors.onErrorContainer,
    backgroundColor: colors.errorContainer,
    fontFamily: 'monospace',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radii.lg,
  },
  criticalCard: {
    backgroundColor: colors.surfaceContainer,
    borderWidth: 1,
    borderLeftWidth: 4,
    borderColor: colors.borderMuted,
    borderLeftColor: colors.critical,
    borderRadius: radii.lg,
    padding: 18,
    gap: 18,
  },
  criticalHead: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  labelWithIcon: { alignItems: 'center', flexDirection: 'row', gap: 8, minWidth: 0 },
  criticalText: { color: colors.critical, fontFamily: 'monospace', fontWeight: '700' },
  criticalBody: { flexDirection: 'row', gap: 18 },
  stackRow: { alignItems: 'flex-start', flexWrap: 'wrap' },
  stackColumn: { flexDirection: 'column' },
  wrapRow: { flexWrap: 'wrap' },
  criticalImage: { width: 132, aspectRatio: 1, borderWidth: 1, borderColor: colors.borderMuted },
  criticalImageCompact: { aspectRatio: 16 / 9, width: '100%' },
  flex: { flex: 1 },
  cardTitle: { color: colors.textPrimary, fontSize: 18, fontWeight: '700' },
  body: { color: colors.textSecondary, fontSize: 14, lineHeight: 22 },
  actions: { flexDirection: 'row', gap: 10 },
  primaryButton: {
    flex: 1,
    backgroundColor: colors.critical,
    borderRadius: radii.lg,
    padding: 16,
    alignItems: 'center',
  },
  primaryButtonText: { color: colors.onErrorContainer, fontWeight: '800' },
  iconButton: {
    minHeight: 48,
    minWidth: 48,
    borderWidth: 1,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  metricRow: {
    flexDirection: 'row',
    borderWidth: 1,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    overflow: 'hidden',
  },
  metric: {
    flex: 1,
    alignItems: 'center',
    minWidth: 0,
    paddingVertical: 20,
    borderRightWidth: 1,
    borderRightColor: colors.borderMuted,
  },
  metricWrapped: { flexBasis: '45%' },
  metricStacked: { flexBasis: '100%' },
  metricValue: { color: colors.textPrimary, fontSize: 28, fontWeight: '700' },
  success: { color: colors.success },
  warning: { color: colors.warning },
  metricLabelNeutral: { color: colors.textSecondary },
  mono: {
    color: colors.textPrimary,
    flexShrink: 1,
    fontFamily: 'monospace',
    fontSize: 10,
    textAlign: 'center',
  },
  link: {
    color: colors.primary,
    flexShrink: 1,
    fontFamily: 'monospace',
    fontWeight: '700',
    textAlign: 'right',
  },
  viewAllButton: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    minWidth: dimensions.minimumTouchTarget,
    paddingHorizontal: 8,
  },
  feedRow: { flexDirection: 'row', gap: 10 },
  feed: {
    flex: 1,
    backgroundColor: colors.surfaceContainer,
    borderRadius: radii.lg,
    minWidth: 0,
    overflow: 'hidden',
  },
  feedCompact: { flex: 0, width: '100%' },
  feedMedia: { aspectRatio: 16 / 9, overflow: 'hidden', width: '100%' },
  feedImage: { width: '100%', height: '100%' },
  feedPlaceholder: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerLow,
    height: '100%',
    justifyContent: 'center',
    width: '100%',
  },
  feedHint: {
    color: colors.textSecondary,
    fontFamily: 'monospace',
    fontSize: 10,
    marginTop: 8,
  },
  feedLabel: {
    alignItems: 'center',
    borderTopColor: colors.borderMuted,
    borderTopWidth: 1,
    flexDirection: 'row',
    gap: 6,
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: 8,
    paddingVertical: 8,
  },
  feedLabelText: {
    color: colors.textPrimary,
    flexShrink: 1,
    fontFamily: 'monospace',
    fontWeight: '700',
  },
  feedStatusDot: { backgroundColor: colors.success, borderRadius: 4, height: 8, width: 8 },
  feedStatusOffline: { backgroundColor: colors.critical },
  panel: {
    borderWidth: 1,
    borderColor: colors.borderMuted,
    backgroundColor: colors.surfaceContainer,
    borderRadius: radii.lg,
    overflow: 'hidden',
  },
  panelHeader: {
    padding: 18,
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
    borderBottomColor: colors.borderMuted,
  },
  panelTitle: { color: colors.textPrimary, flexShrink: 1, fontFamily: 'monospace', fontSize: 14 },
  counter: {
    color: colors.textPrimary,
    backgroundColor: colors.surfaceContainer,
    paddingHorizontal: 10,
    paddingVertical: 4,
    fontFamily: 'monospace',
  },
  incident: {
    padding: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
    borderBottomColor: colors.borderMuted,
  },
  incidentCompact: { alignItems: 'flex-start', flexDirection: 'column', gap: 12 },
  kicker: { color: colors.textPrimary, fontFamily: 'monospace', fontSize: 16, marginBottom: 16 },
  analyticsRow: { flexDirection: 'row', gap: 10, paddingHorizontal: 1, paddingBottom: 4 },
  analytics: {
    minHeight: 112,
    width: 128,
    borderWidth: 1,
    borderColor: colors.borderMuted,
    backgroundColor: colors.surfaceContainer,
    borderRadius: radii.lg,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    padding: 12,
  },
  analyticsDetail: {
    color: colors.textSecondary,
    fontSize: 10,
    lineHeight: 14,
    textAlign: 'center',
    textTransform: 'uppercase',
  },
  plateRow: { gap: 12, paddingRight: 16 },
  plate: {
    borderWidth: 1,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    padding: 16,
    gap: 14,
    width: 176,
  },
  plateCritical: { borderColor: colors.critical },
  tabs: {
    height: 64,
    flexDirection: 'row',
    backgroundColor: colors.surfaceContainer,
    borderTopWidth: 1,
    borderTopColor: colors.borderMuted,
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    zIndex: 2,
  },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  tabText: { color: colors.textPrimary, fontFamily: 'monospace', fontSize: 11 },
  tabActive: { color: colors.textPrimary, fontWeight: '700' },
});
