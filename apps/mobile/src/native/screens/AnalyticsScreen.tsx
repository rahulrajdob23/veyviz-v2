import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';

import { MaterialIcon, VeyvizText } from '../components';
import { borders, colors, dimensions, radii, spacing } from '../theme';
import type {
  MobileAnalyticsResponse,
  MobileAnalyticsSection,
  MobileAnalyticsWindow,
} from '../../services/veyvizPorts';
import {
  AdditionalScreenLayout,
  ScreenCard,
  ScreenSectionTitle,
} from './AdditionalScreenPrimitives';

export type AnalyticsSection = 'Overview' | 'Alerts' | 'Cameras' | 'Occupancy' | 'LNPR';

export interface AnalyticsMetric {
  readonly label: string;
  readonly value: string;
  readonly detail?: string;
  readonly tone: 'primary' | 'critical' | 'warning' | 'success';
}

export interface AnalyticsCameraRow {
  readonly id: string;
  readonly label: string;
  readonly alertCount: number;
  readonly online: boolean;
}

export interface AnalyticsVisitRow {
  readonly id: string;
  readonly plate: string;
  readonly status: string;
  readonly timestamp: string;
}

export interface AnalyticsOccupancySnapshot {
  readonly currentValue: string;
  readonly peakValue?: string;
  readonly capacityLabel?: string;
  readonly detail?: string;
}

export interface AnalyticsScreenProps {
  readonly scopeLabel: string;
  readonly section: AnalyticsSection;
  readonly metrics: readonly AnalyticsMetric[];
  readonly alertCounts: Readonly<Record<'critical' | 'high' | 'medium', number>>;
  readonly cameras: readonly AnalyticsCameraRow[];
  readonly visits: readonly AnalyticsVisitRow[];
  readonly occupancy?: AnalyticsOccupancySnapshot;
  readonly analytics?: MobileAnalyticsResponse;
  readonly loadState?: 'loading' | 'ready' | 'error';
  readonly loadMessage?: string;
  readonly window?: MobileAnalyticsWindow;
  readonly onWindowChange?: (window: MobileAnalyticsWindow) => void;
  readonly availability: {
    readonly alerts: boolean;
    readonly cameras: boolean;
    readonly visits: boolean;
  };
  readonly onBack: () => void;
  readonly onSectionChange: (section: AnalyticsSection) => void;
  readonly onRetry: () => void;
  readonly onCameraPress: (cameraId: string) => void;
  readonly onVisitPress: (visitId: string) => void;
}

const sections: readonly AnalyticsSection[] = [
  'Overview',
  'Alerts',
  'Cameras',
  'Occupancy',
  'LNPR',
];

export function AnalyticsScreen(props: AnalyticsScreenProps) {
  const { width, fontScale } = useWindowDimensions();
  const columns = analyticsColumnCount(width, fontScale);
  const showLegacy = props.loadState === undefined && !props.analytics;
  const visibleMetrics = showLegacy ? metricsForSection(props.metrics, props.section) : [];
  const maximumAlerts = Math.max(1, ...Object.values(props.alertCounts));

  return (
    <AdditionalScreenLayout
      title={analyticsTitle(props.section)}
      subtitle={props.scopeLabel}
      onBack={props.onBack}
    >
      <ScrollView
        horizontal
        accessibilityRole="tablist"
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.tabs}
      >
        {sections.map((item) => (
          <Pressable
            accessibilityLabel={`${item} analytics`}
            accessibilityRole="tab"
            accessibilityState={{ selected: props.section === item }}
            key={item}
            onPress={() => props.onSectionChange(item)}
            style={[styles.tab, props.section === item && styles.selectedTab]}
            testID={`analytics.tab.${item.toLowerCase()}`}
          >
            <VeyvizText
              variant="monoLabelLg"
              color={props.section === item ? 'primary' : 'textSecondary'}
              weight="700"
            >
              {item}
            </VeyvizText>
          </Pressable>
        ))}
      </ScrollView>

      {props.window && props.onWindowChange ? (
        <View accessibilityRole="tablist" style={styles.windowTabs}>
          {(['24h', '7d', '30d'] as const).map((window) => (
            <Pressable
              accessibilityLabel={`Show ${window} analytics window`}
              accessibilityRole="tab"
              accessibilityState={{ selected: props.window === window }}
              key={window}
              onPress={() => props.onWindowChange?.(window)}
              style={[styles.windowTab, props.window === window && styles.selectedWindowTab]}
              testID={`analytics.window.${window}`}
            >
              <VeyvizText
                variant="monoLabelLg"
                color={props.window === window ? 'primary' : 'textSecondary'}
                weight="700"
              >
                {window.toUpperCase()}
              </VeyvizText>
            </Pressable>
          ))}
        </View>
      ) : null}

      {props.loadState === 'loading' ? (
        <ScreenCard>
          <ScreenSectionTitle title="Loading analytics" icon="sync" />
          <VeyvizText color="textSecondary">
            Loading the authoritative analytics snapshot for this site.
          </VeyvizText>
        </ScreenCard>
      ) : null}
      {props.loadState === 'error' ? (
        <UnavailableCard
          icon="cloud-off"
          title="Analytics unavailable"
          message={props.loadMessage || 'The authoritative analytics snapshot could not be loaded.'}
          onRetry={props.onRetry}
        />
      ) : null}
      {props.analytics ? (
        <AuthoritativeAnalyticsContent
          response={props.analytics}
          section={props.section}
          onCameraPress={props.onCameraPress}
          onRetry={props.onRetry}
        />
      ) : null}

      {visibleMetrics.length ? (
        <View style={styles.metricGrid} testID="analytics.metric-grid">
          {visibleMetrics.map((metric) => (
            <ScreenCard
              key={metric.label}
              accent={metric.tone}
              style={[styles.metric, { width: metricWidth(columns) }]}
            >
              <VeyvizText variant="monoLabelLg" color="textSecondary" uppercase>
                {metric.label}
              </VeyvizText>
              <VeyvizText variant="headlineLg" color="textPrimary" weight="700">
                {metric.value}
              </VeyvizText>
              {metric.detail ? (
                <VeyvizText color="textSecondary">{metric.detail}</VeyvizText>
              ) : null}
            </ScreenCard>
          ))}
        </View>
      ) : null}

      {showLegacy && (props.section === 'Overview' || props.section === 'Alerts') ? (
        <AlertDistributionCard
          alertCounts={props.alertCounts}
          available={props.availability.alerts}
          maximum={maximumAlerts}
          onRetry={props.onRetry}
        />
      ) : null}

      {showLegacy && props.section === 'Overview' ? (
        <UnavailableCard
          icon="query-stats"
          title="Alert frequency and response trend"
          message="Historical alert frequency, average response time, and cross-window comparisons require the authoritative analytics aggregate and are not inferred from this loaded page."
          onRetry={props.onRetry}
        />
      ) : null}
      {showLegacy && props.section === 'Alerts' ? (
        <UnavailableCard
          icon="query-stats"
          title="Volume trends and response metrics"
          message="Historical alert volume, false-positive rate, response time, and resolution rate are not supplied by the current mobile analytics contract."
          onRetry={props.onRetry}
        />
      ) : null}

      {showLegacy && (props.section === 'Overview' || props.section === 'Cameras') ? (
        <CameraStatusCard
          available={props.availability.cameras}
          cameras={props.cameras}
          onCameraPress={props.onCameraPress}
          onRetry={props.onRetry}
        />
      ) : null}

      {showLegacy && props.section === 'Cameras' ? (
        <UnavailableCard
          icon="speed"
          title="Stream latency and bitrate trend"
          message="Authoritative latency, bitrate, downtime, and device diagnostic aggregates are unavailable in the current mobile API response."
          onRetry={props.onRetry}
        />
      ) : null}

      {showLegacy && (props.section === 'Overview' || props.section === 'Occupancy') ? (
        <OccupancyCard occupancy={props.occupancy} onRetry={props.onRetry} />
      ) : null}

      {showLegacy && props.section === 'Occupancy' ? (
        <UnavailableCard
          icon="show-chart"
          title="Traffic trend and zone breakdown"
          message="Hourly occupancy, dwell time, capacity utilization, and zone breakdown are not supplied by the current mobile analytics contract."
          onRetry={props.onRetry}
        />
      ) : null}
      {showLegacy && (props.section === 'Overview' || props.section === 'LNPR') ? (
        <RecentPlateActivityCard
          available={props.availability.visits}
          onRetry={props.onRetry}
          onVisitPress={props.onVisitPress}
          visits={props.visits}
        />
      ) : null}

      {showLegacy && props.section === 'LNPR' ? (
        <UnavailableCard
          icon="timeline"
          title="Traffic volume and repeat vehicles"
          message="Hourly volume, repeat-vehicle, lane ranking, and confidence aggregates are not supplied by the current mobile analytics contract."
          onRetry={props.onRetry}
        />
      ) : null}
      {showLegacy && props.section === 'LNPR' ? (
        <UnavailableCard
          icon="leaderboard"
          title="Plate categories and busiest lanes"
          message="Authoritative plate-category and lane-ranking aggregates are unavailable; recent visits remain visible without inventing rankings."
          onRetry={props.onRetry}
        />
      ) : null}
    </AdditionalScreenLayout>
  );
}

function AuthoritativeAnalyticsContent(props: {
  readonly response: MobileAnalyticsResponse;
  readonly section: AnalyticsSection;
  readonly onCameraPress: (cameraId: string) => void;
  readonly onRetry: () => void;
}) {
  const section = analyticsSection(props.response, props.section);
  if (section.status === 'unavailable') {
    return (
      <UnavailableCard
        icon="analytics"
        title={`${props.section} analytics unavailable`}
        message={analyticsReason(section.reason)}
        onRetry={props.onRetry}
      />
    );
  }
  return (
    <>
      {section.status === 'partial' ? (
        <ScreenCard accent="warning">
          <ScreenSectionTitle title="Partial analytics" icon="warning-amber" />
          <VeyvizText color="textSecondary">{analyticsReason(section.reason)}</VeyvizText>
        </ScreenCard>
      ) : null}
      {section.metrics.length ? (
        <View style={styles.metricGrid} testID="analytics.authoritative-metrics">
          {section.metrics.map((metric) => (
            <ScreenCard
              key={metric.key}
              accent={metricTone(metric.key)}
              style={styles.authoritativeMetric}
            >
              <VeyvizText variant="monoLabelLg" color="textSecondary" uppercase>
                {metricLabel(metric.key)}
              </VeyvizText>
              <VeyvizText variant="headlineLg" color="textPrimary" weight="700">
                {formatMetricValue(metric.value, metric.unit)}
              </VeyvizText>
            </ScreenCard>
          ))}
        </View>
      ) : (
        <ScreenCard>
          <VeyvizText color="textSecondary">
            No aggregate metrics were returned for this authorized scope.
          </VeyvizText>
        </ScreenCard>
      )}
      {section.points.length ? <AnalyticsPointsCard points={section.points} /> : null}
      {section.buckets.length ? <AnalyticsBucketsCard buckets={section.buckets} /> : null}
      {section.cameras.length ? (
        <AuthoritativeCameraCard cameras={section.cameras} onCameraPress={props.onCameraPress} />
      ) : null}
      {!section.points.length && !section.buckets.length && !section.cameras.length ? (
        <ScreenCard>
          <ScreenSectionTitle title="Additional breakdown" icon="query-stats" />
          <VeyvizText color="textSecondary">
            This owner returned no trend, breakdown, or camera rows for the selected window. No
            values are inferred from other mobile lists.
          </VeyvizText>
        </ScreenCard>
      ) : null}
      <VeyvizText variant="monoLabelSm" color="textSecondary">
        Generated {new Date(props.response.generatedAt).toLocaleString()} ·{' '}
        {props.response.scope.window.toUpperCase()} authorized scope
      </VeyvizText>
    </>
  );
}

function AnalyticsPointsCard(props: { readonly points: MobileAnalyticsSection['points'] }) {
  const rows = props.points.slice(0, 24);
  return (
    <ScreenCard>
      <ScreenSectionTitle title="Trend" icon="show-chart" />
      {rows.map((point) => (
        <View key={String(point.key)} style={styles.analyticsRow}>
          <VeyvizText color="textPrimary" weight="600">
            {String(point.key)}
          </VeyvizText>
          <VeyvizText variant="monoLabelSm" color="textSecondary" style={styles.analyticsValues}>
            {Object.entries(point.values)
              .map(([key, value]) => `${metricLabel(key)} ${formatNumber(value)}`)
              .join(' · ')}
          </VeyvizText>
        </View>
      ))}
    </ScreenCard>
  );
}

function AnalyticsBucketsCard(props: { readonly buckets: MobileAnalyticsSection['buckets'] }) {
  const maximum = Math.max(1, ...props.buckets.map((bucket) => Math.max(0, bucket.value)));
  return (
    <ScreenCard>
      <ScreenSectionTitle title="Breakdown" icon="bar-chart" />
      {props.buckets.slice(0, 32).map((bucket) => (
        <View key={`${bucket.category || 'bucket'}:${bucket.key}`} style={styles.barRow}>
          <View style={styles.barLabel}>
            <VeyvizText color="textPrimary" weight="600">
              {metricLabel(bucket.key)}
            </VeyvizText>
            <VeyvizText variant="monoLabelLg" color="textSecondary">
              {formatNumber(bucket.value)}
            </VeyvizText>
          </View>
          <View style={styles.barTrack}>
            <View
              style={[
                styles.barFill,
                {
                  backgroundColor: colors.primaryContainer,
                  width: `${Math.round((Math.max(0, bucket.value) / maximum) * 100)}%`,
                },
              ]}
            />
          </View>
        </View>
      ))}
    </ScreenCard>
  );
}

function AuthoritativeCameraCard(props: {
  readonly cameras: MobileAnalyticsSection['cameras'];
  readonly onCameraPress: (cameraId: string) => void;
}) {
  return (
    <ScreenCard>
      <ScreenSectionTitle title="Camera health" icon="videocam" />
      {props.cameras.slice(0, 20).map((camera) => (
        <Pressable
          accessibilityLabel={`Open ${camera.name || camera.id} camera details`}
          accessibilityRole="button"
          key={camera.id}
          onPress={() => props.onCameraPress(camera.id)}
          style={({ pressed }) => [styles.listRow, pressed && styles.pressed]}
        >
          <View
            style={[
              styles.cameraState,
              {
                backgroundColor:
                  camera.status === 'online'
                    ? colors.success
                    : camera.status === 'degraded'
                      ? colors.warning
                      : colors.critical,
              },
            ]}
          />
          <View style={styles.listCopy}>
            <VeyvizText color="textPrimary" weight="600">
              {camera.name || camera.id}
            </VeyvizText>
            <VeyvizText variant="monoLabelSm" color="textSecondary">
              {camera.status.toUpperCase()}
            </VeyvizText>
          </View>
          <MaterialIcon name="chevron-right" size={20} tone="textSecondary" />
        </Pressable>
      ))}
    </ScreenCard>
  );
}

function analyticsSection(response: MobileAnalyticsResponse, section: AnalyticsSection) {
  if (section === 'Overview') return response.sections.overview;
  if (section === 'Alerts') return response.sections.alerts;
  if (section === 'Cameras') return response.sections.cameras;
  if (section === 'Occupancy') return response.sections.occupancy;
  return response.sections.lpr;
}

function analyticsReason(reason?: string) {
  if (reason === 'forbidden')
    return 'Your current role is not authorized to read this analytics section.';
  if (reason === 'disabled') return 'This analytics capability is disabled for the current tenant.';
  if (reason === 'camera_scope_empty') return 'No authorized cameras are available for this site.';
  if (reason === 'owner_unavailable')
    return 'One or more authoritative analytics owners are temporarily unavailable. Retry to refresh the snapshot.';
  return 'The authoritative analytics owner did not provide this section for the selected scope.';
}

function metricLabel(value: string) {
  return value
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/^./, (letter) => letter.toUpperCase());
}

function formatMetricValue(value: number | string, unit?: string) {
  const rendered = typeof value === 'number' ? formatNumber(value) : value;
  return unit ? `${rendered} ${unit}` : rendered;
}

function formatNumber(value: number) {
  return Number.isInteger(value)
    ? value.toLocaleString()
    : value.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function metricTone(key: string): AnalyticsMetric['tone'] {
  return /alert|restricted|offline|critical/i.test(key)
    ? 'critical'
    : /dwell|degraded/i.test(key)
      ? 'warning'
      : 'primary';
}
function AlertDistributionCard(props: {
  readonly alertCounts: AnalyticsScreenProps['alertCounts'];
  readonly available: boolean;
  readonly maximum: number;
  readonly onRetry: () => void;
}) {
  return (
    <ScreenCard>
      <ScreenSectionTitle title="Alert distribution" icon="insights" />
      {!props.available ? (
        <InlineUnavailable
          message="Alert analytics are unavailable for the current authorized site."
          onRetry={props.onRetry}
        />
      ) : (
        (['critical', 'high', 'medium'] as const).map((severity) => {
          const count = props.alertCounts[severity];
          const tone =
            severity === 'critical'
              ? colors.critical
              : severity === 'high'
                ? colors.warning
                : colors.primaryContainer;
          return (
            <View key={severity} style={styles.barRow}>
              <View style={styles.barLabel}>
                <VeyvizText color="textPrimary" weight="600">
                  {titleCase(severity)}
                </VeyvizText>
                <VeyvizText variant="monoLabelLg" color="textSecondary">
                  {count}
                </VeyvizText>
              </View>
              <View style={styles.barTrack}>
                <View
                  style={[
                    styles.barFill,
                    {
                      backgroundColor: tone,
                      width: `${Math.round((count / props.maximum) * 100)}%`,
                    },
                  ]}
                />
              </View>
            </View>
          );
        })
      )}
      {props.available ? (
        <VeyvizText variant="monoLabelSm" color="textSecondary">
          Distribution within the currently loaded alert results. It is not a historical or
          all-pages total.
        </VeyvizText>
      ) : null}
    </ScreenCard>
  );
}

function CameraStatusCard(props: {
  readonly available: boolean;
  readonly cameras: readonly AnalyticsCameraRow[];
  readonly onCameraPress: (cameraId: string) => void;
  readonly onRetry: () => void;
}) {
  const rows = props.cameras.slice(0, 8);
  return (
    <ScreenCard>
      <ScreenSectionTitle title="Camera status" icon="videocam" />
      {!props.available ? (
        <InlineUnavailable
          message="Camera status is unavailable for the current authorized site."
          onRetry={props.onRetry}
        />
      ) : rows.length ? (
        <>
          {rows.map((camera) => (
            <Pressable
              key={camera.id}
              accessibilityLabel={`Open ${camera.label} camera details`}
              accessibilityRole="button"
              onPress={() => props.onCameraPress(camera.id)}
              style={({ pressed }) => [styles.listRow, pressed && styles.pressed]}
            >
              <View
                style={[
                  styles.cameraState,
                  { backgroundColor: camera.online ? colors.success : colors.critical },
                ]}
              />
              <View style={styles.listCopy}>
                <VeyvizText color="textPrimary" weight="600">
                  {camera.label}
                </VeyvizText>
                <VeyvizText variant="monoLabelSm" color="textSecondary">
                  {camera.online ? 'ONLINE' : 'OFFLINE'}
                </VeyvizText>
              </View>
              <VeyvizText variant="monoLabelSm" color="textSecondary" style={styles.trailingCopy}>
                {camera.alertCount} alerts in loaded results
              </VeyvizText>
              <MaterialIcon name="chevron-right" size={20} tone="textSecondary" />
            </Pressable>
          ))}
          <VeyvizText variant="monoLabelSm" color="textSecondary">
            Stable source order. Showing {rows.length} of {props.cameras.length} loaded camera rows;
            no activity ranking is inferred.
          </VeyvizText>
        </>
      ) : (
        <VeyvizText color="textSecondary">No cameras were returned for this scope.</VeyvizText>
      )}
    </ScreenCard>
  );
}

function OccupancyCard(props: {
  readonly occupancy?: AnalyticsOccupancySnapshot;
  readonly analytics?: MobileAnalyticsResponse;
  readonly loadState?: 'loading' | 'ready' | 'error';
  readonly loadMessage?: string;
  readonly window?: MobileAnalyticsWindow;
  readonly onWindowChange?: (window: MobileAnalyticsWindow) => void;
  readonly onRetry: () => void;
}) {
  return (
    <ScreenCard accent={props.occupancy ? 'primary' : undefined}>
      <ScreenSectionTitle title="Occupancy today" icon="groups" />
      {props.occupancy ? (
        <>
          <VeyvizText variant="headlineLg" color="textPrimary" weight="700">
            {props.occupancy.currentValue}
          </VeyvizText>
          {props.occupancy.peakValue ? (
            <VeyvizText color="textSecondary">Peak: {props.occupancy.peakValue}</VeyvizText>
          ) : null}
          {props.occupancy.capacityLabel ? (
            <VeyvizText color="textSecondary">{props.occupancy.capacityLabel}</VeyvizText>
          ) : null}
          {props.occupancy.detail ? (
            <VeyvizText color="textSecondary">{props.occupancy.detail}</VeyvizText>
          ) : null}
        </>
      ) : (
        <InlineUnavailable
          message="Authoritative occupancy, capacity, dwell-time, zone, and peak metrics are unavailable. Camera online status is not occupancy and is never substituted here."
          onRetry={props.onRetry}
        />
      )}
    </ScreenCard>
  );
}

function RecentPlateActivityCard(props: {
  readonly available: boolean;
  readonly visits: readonly AnalyticsVisitRow[];
  readonly onRetry: () => void;
  readonly onVisitPress: (visitId: string) => void;
}) {
  return (
    <ScreenCard>
      <ScreenSectionTitle title="Recent plate activity" icon="directions-car" />
      {!props.available ? (
        <InlineUnavailable
          message="LNPR activity is unavailable for the current authorized site."
          onRetry={props.onRetry}
        />
      ) : props.visits.length ? (
        <>
          {props.visits.slice(0, 8).map((visit) => (
            <Pressable
              key={visit.id}
              accessibilityLabel={`Open plate ${visit.plate}`}
              accessibilityRole="button"
              onPress={() => props.onVisitPress(visit.id)}
              style={({ pressed }) => [styles.listRow, pressed && styles.pressed]}
            >
              <MaterialIcon name="license" size={22} tone="primary" />
              <View style={styles.listCopy}>
                <VeyvizText variant="monoLabelLg" color="textPrimary" weight="700">
                  {visit.plate}
                </VeyvizText>
                <VeyvizText color="textSecondary">
                  {visit.status} · {visit.timestamp}
                </VeyvizText>
              </View>
              <MaterialIcon name="open-in-new" size={19} tone="primary" />
            </Pressable>
          ))}
          <VeyvizText variant="monoLabelSm" color="textSecondary">
            Recent activity from the currently loaded LNPR results. It is not an all-visits total.
          </VeyvizText>
        </>
      ) : (
        <VeyvizText color="textSecondary">No LNPR activity was returned for this scope.</VeyvizText>
      )}
    </ScreenCard>
  );
}

function UnavailableCard(props: {
  readonly icon: string;
  readonly title: string;
  readonly message: string;
  readonly onRetry: () => void;
}) {
  return (
    <ScreenCard>
      <ScreenSectionTitle title={props.title} icon={props.icon} />
      <InlineUnavailable message={props.message} onRetry={props.onRetry} />
    </ScreenCard>
  );
}

function InlineUnavailable(props: { readonly message: string; readonly onRetry: () => void }) {
  return (
    <View accessibilityRole="summary" style={styles.unavailable}>
      <VeyvizText color="textSecondary">{props.message}</VeyvizText>
      <Pressable
        accessibilityLabel="Retry analytics data"
        accessibilityRole="button"
        onPress={props.onRetry}
        style={({ pressed }) => [styles.retry, pressed && styles.pressed]}
      >
        <MaterialIcon name="refresh" size={20} tone="primary" />
        <VeyvizText variant="monoLabelLg" color="primary" weight="700">
          Retry
        </VeyvizText>
      </Pressable>
    </View>
  );
}

export function analyticsColumnCount(width: number, fontScale: number) {
  if (fontScale >= 1.5) return width >= 768 ? 2 : 1;
  return width >= 840 ? 3 : width >= 560 ? 2 : 1;
}

function metricWidth(columns: number): `${number}%` {
  return `${100 / columns - (columns > 1 ? 1.5 : 0)}%`;
}

function metricsForSection(metrics: readonly AnalyticsMetric[], section: AnalyticsSection) {
  if (section === 'Overview') return metrics;
  if (section === 'Alerts') return metrics.filter((metric) => /alert/i.test(metric.label));
  if (section === 'Cameras') return metrics.filter((metric) => /camera/i.test(metric.label));
  if (section === 'LNPR') return metrics.filter((metric) => /lnpr|plate/i.test(metric.label));
  return [];
}

function analyticsTitle(section: AnalyticsSection) {
  if (section === 'Overview') return 'Analytics';
  if (section === 'LNPR') return 'LNPR Traffic';
  return `${section} Analytics`;
}

function titleCase(value: string) {
  return `${value.charAt(0).toUpperCase()}${value.slice(1)}`;
}

const styles = StyleSheet.create({
  tabs: { gap: spacing.stackSm, paddingBottom: spacing.stackSm },
  windowTabs: { flexDirection: 'row', gap: spacing.stackSm },
  windowTab: {
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.stackMd,
  },
  selectedWindowTab: { backgroundColor: colors.primaryMuted, borderColor: colors.primaryContainer },
  tab: {
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.stackMd,
  },
  selectedTab: { backgroundColor: colors.primaryMuted, borderColor: colors.primaryContainer },
  metricGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.stackSm,
    justifyContent: 'space-between',
  },
  metric: { minWidth: 0 },
  authoritativeMetric: { flexBasis: '47%', flexGrow: 1, minWidth: 150 },
  analyticsRow: {
    borderTopColor: colors.borderMuted,
    borderTopWidth: borders.hairline,
    gap: spacing.stackSm,
    paddingVertical: spacing.stackSm,
  },
  analyticsValues: { flexShrink: 1 },
  barRow: { gap: spacing.stackSm },
  barLabel: { flexDirection: 'row', justifyContent: 'space-between' },
  barTrack: { backgroundColor: colors.surfaceContainerHighest, height: 12, overflow: 'hidden' },
  barFill: { height: '100%', minWidth: 2 },
  listRow: {
    alignItems: 'center',
    borderTopColor: colors.borderMuted,
    borderTopWidth: borders.hairline,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.stackSm,
    minHeight: 62,
    paddingVertical: spacing.stackSm,
  },
  listCopy: { flex: 1, minWidth: 160 },
  trailingCopy: { flexShrink: 1, maxWidth: 128, textAlign: 'right' },
  cameraState: { borderRadius: 999, height: 8, width: 8 },
  unavailable: { gap: spacing.stackSm },
  retry: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderColor: colors.primaryContainer,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    flexDirection: 'row',
    gap: spacing.stackSm,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.stackMd,
  },
  pressed: { opacity: 0.72 },
});
