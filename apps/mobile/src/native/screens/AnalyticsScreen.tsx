import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';

import { MaterialIcon, VeyvizText } from '../components';
import { borders, colors, dimensions, radii, spacing } from '../theme';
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
  const visibleMetrics = metricsForSection(props.metrics, props.section);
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
              {metric.detail ? <VeyvizText color="textSecondary">{metric.detail}</VeyvizText> : null}
            </ScreenCard>
          ))}
        </View>
      ) : null}

      {props.section === 'Overview' || props.section === 'Alerts' ? (
        <AlertDistributionCard
          alertCounts={props.alertCounts}
          available={props.availability.alerts}
          maximum={maximumAlerts}
          onRetry={props.onRetry}
        />
      ) : null}

      {props.section === 'Alerts' ? (
        <UnavailableCard
          icon="query-stats"
          title="Volume trends and response metrics"
          message="Historical alert volume, false-positive rate, response time, and resolution rate are not supplied by the current mobile analytics contract."
          onRetry={props.onRetry}
        />
      ) : null}

      {props.section === 'Overview' || props.section === 'Cameras' ? (
        <CameraStatusCard
          available={props.availability.cameras}
          cameras={props.cameras}
          onCameraPress={props.onCameraPress}
          onRetry={props.onRetry}
        />
      ) : null}

      {props.section === 'Cameras' ? (
        <UnavailableCard
          icon="speed"
          title="Stream latency and bitrate trend"
          message="Authoritative latency, bitrate, downtime, and device diagnostic aggregates are unavailable in the current mobile API response."
          onRetry={props.onRetry}
        />
      ) : null}

      {props.section === 'Overview' || props.section === 'Occupancy' ? (
        <OccupancyCard occupancy={props.occupancy} onRetry={props.onRetry} />
      ) : null}

      {props.section === 'Overview' || props.section === 'LNPR' ? (
        <RecentPlateActivityCard
          available={props.availability.visits}
          onRetry={props.onRetry}
          onVisitPress={props.onVisitPress}
          visits={props.visits}
        />
      ) : null}

      {props.section === 'LNPR' ? (
        <UnavailableCard
          icon="timeline"
          title="Traffic volume and repeat vehicles"
          message="Hourly volume, repeat-vehicle, lane ranking, and confidence aggregates are not supplied by the current mobile analytics contract."
          onRetry={props.onRetry}
        />
      ) : null}
    </AdditionalScreenLayout>
  );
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
