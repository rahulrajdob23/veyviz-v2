import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';

import {
  MaterialIcon,
  OperationalNavigation,
  OperatorHeader,
  VeyvizText,
  type OperationalTab,
} from '../components';
import { borders, colors, dimensions, radii, spacing } from '../theme';
import type {
  MobileAnalyticsResponse,
  MobileAnalyticsSection,
  MobileAnalyticsWindow,
} from '../../services/veyvizPorts';
import { ScreenCard, ScreenSectionTitle } from './AdditionalScreenPrimitives';

export type AnalyticsSection = 'Overview' | 'Alerts' | 'Cameras' | 'Occupancy' | 'LNPR';
export type MobileAnalyticsCapabilities = Readonly<{
  overview: boolean;
  alerts: boolean;
  cameras: boolean;
  occupancy: boolean;
  lnpr: boolean;
}>;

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
  /** Owner-backed sections exposed for this tenant and role. Unsupported sections stay absent. */
  readonly enabledSections?: readonly AnalyticsSection[];
  /** Authoritative MobileCapabilities projection. Takes precedence over legacy availability. */
  readonly mobileCapabilities?: MobileAnalyticsCapabilities;
  readonly onBack: () => void;
  readonly onSectionChange: (section: AnalyticsSection) => void;
  readonly onRetry: () => void;
  readonly onCameraPress: (cameraId: string) => void;
  readonly onVisitPress: (visitId: string) => void;
  readonly onTabPress?: (tab: OperationalTab) => void;
  readonly onOpenNotifications?: () => void;
  readonly onChangeScope?: () => void;
  readonly notificationUnreadCount?: number;
}

const sections: readonly AnalyticsSection[] = [
  'Overview',
  'Alerts',
  'Cameras',
  'Occupancy',
  'LNPR',
];
export const ANALYTICS_ACCEPTANCE_IDS = [
  'ANALYTICS-SECTION-SELECTOR',
  'ANALYTICS-SECTION-OVERVIEW',
  'ANALYTICS-SECTION-ALERTS',
  'ANALYTICS-SECTION-CAMERAS',
  'ANALYTICS-SECTION-OCCUPANCY',
  'ANALYTICS-SECTION-LNPR',
] as const;

export function AnalyticsScreen(props: AnalyticsScreenProps) {
  const { width, fontScale } = useWindowDimensions();
  const columns = analyticsColumnCount(width, fontScale);
  const tablet = width >= 768;
  const selectedTab: OperationalTab =
    props.section === 'Alerts' ? 'Alerts' : props.section === 'LNPR' ? 'LNPR' : 'Dashboard';
  const owner = props.analytics ? analyticsSection(props.analytics, props.section) : undefined;
  const enabledSections = analyticsEnabledSections(props);

  return (
    <View style={styles.screen}>
      <OperatorHeader
        title={props.section === 'Overview' ? 'Global Scope' : props.scopeLabel}
        leading={
          <Pressable
            accessibilityLabel="Close analytics"
            accessibilityRole="button"
            onPress={props.onBack}
            style={styles.headerAction}
          >
            <MaterialIcon
              name={props.section === 'Overview' ? 'menu' : 'shield'}
              size={24}
              tone="textSecondary"
            />
          </Pressable>
        }
        actions={
          props.onOpenNotifications ? (
            <Pressable
              accessibilityLabel={
                props.notificationUnreadCount
                  ? `Open notifications, ${props.notificationUnreadCount} unread`
                  : 'Open notifications'
              }
              accessibilityRole="button"
              onPress={props.onOpenNotifications}
              style={styles.headerAction}
            >
              <MaterialIcon name="notifications-none" size={22} tone="textSecondary" />
            </Pressable>
          ) : undefined
        }
      />
      <View style={styles.navigationBody}>
        {tablet && props.onTabPress ? (
          <OperationalNavigation selectedTab={selectedTab} onSelect={props.onTabPress} />
        ) : null}
        <ScrollView
          style={styles.analyticsScroll}
          contentContainerStyle={styles.analyticsContent}
          showsVerticalScrollIndicator
        >
          <View
            style={styles.sectionLayout}
            testID={`analytics.layout.${props.section.toLowerCase()}`}
          >
            <AnalyticsSectionSelector
              enabledSections={enabledSections}
              selected={props.section}
              onSelect={props.onSectionChange}
            />
            <Pressable
              accessibilityLabel={`Change analytics scope from ${props.scopeLabel}`}
              accessibilityRole="button"
              disabled={!props.onChangeScope}
              onPress={props.onChangeScope}
              style={[styles.scopeSelector, !props.onChangeScope && styles.scopeSelectorDisabled]}
            >
              <MaterialIcon name="account-tree" size={20} tone="textSecondary" />
              <VeyvizText
                color="textPrimary"
                weight="700"
                style={styles.scopeText}
                numberOfLines={1}
              >
                {props.scopeLabel}
              </VeyvizText>
              <MaterialIcon name="arrow-drop-down" size={20} tone="textSecondary" />
            </Pressable>
            {(props.section === 'Overview' ||
              props.section === 'Alerts' ||
              props.section === 'LNPR') &&
            props.window &&
            props.onWindowChange ? (
              <AnalyticsWindowTabs value={props.window} onChange={props.onWindowChange} />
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
                message={
                  props.loadMessage || 'The authoritative analytics snapshot could not be loaded.'
                }
                onRetry={props.onRetry}
              />
            ) : null}

            {owner?.status === 'unavailable' ? (
              <UnavailableCard
                icon="analytics"
                title={`${props.section} analytics unavailable`}
                message={analyticsReason(owner.reason)}
                onRetry={props.onRetry}
              />
            ) : null}
            {owner?.status === 'partial' ? (
              <ScreenCard accent="warning">
                <ScreenSectionTitle title="Partial analytics" icon="warning-amber" />
                <VeyvizText color="textSecondary">{analyticsReason(owner.reason)}</VeyvizText>
              </ScreenCard>
            ) : null}
            <DedicatedAnalyticsContent columns={columns} owner={owner} props={props} />
          </View>
        </ScrollView>
      </View>
      {!tablet && props.onTabPress ? (
        <OperationalNavigation selectedTab={selectedTab} onSelect={props.onTabPress} />
      ) : null}
    </View>
  );
}

function AnalyticsSectionSelector(props: {
  readonly enabledSections: readonly AnalyticsSection[];
  readonly selected: AnalyticsSection;
  readonly onSelect: (section: AnalyticsSection) => void;
}) {
  if (props.enabledSections.length < 2) return null;
  return (
    <ScrollView
      accessibilityLabel="Analytics sections"
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.sectionTabs}
      testID="ANALYTICS-SECTION-SELECTOR"
    >
      {props.enabledSections.map((section) => (
        <Pressable
          accessibilityLabel={`Open ${section} analytics`}
          accessibilityRole="tab"
          accessibilityState={{ selected: props.selected === section }}
          key={section}
          onPress={() => props.onSelect(section)}
          style={[styles.sectionTab, props.selected === section && styles.selectedSectionTab]}
          testID={`ANALYTICS-SECTION-${section.toUpperCase()}`}
        >
          <VeyvizText color={props.selected === section ? 'primary' : 'textSecondary'} weight="700">
            {section}
          </VeyvizText>
        </Pressable>
      ))}
    </ScrollView>
  );
}
function AnalyticsWindowTabs(props: {
  readonly value: MobileAnalyticsWindow;
  readonly onChange: (value: MobileAnalyticsWindow) => void;
}) {
  return (
    <View accessibilityRole="tablist" style={styles.windowTabs}>
      {(['24h', '7d', '30d'] as const).map((window) => (
        <Pressable
          accessibilityLabel={`Show ${window} analytics window`}
          accessibilityRole="tab"
          accessibilityState={{ selected: props.value === window }}
          key={window}
          onPress={() => props.onChange(window)}
          style={[styles.windowTab, props.value === window && styles.selectedWindowTab]}
          testID={`analytics.window.${window}`}
        >
          <VeyvizText
            variant="monoLabelLg"
            color={props.value === window ? 'primary' : 'textSecondary'}
            weight="700"
          >
            {window.toUpperCase()}
          </VeyvizText>
        </Pressable>
      ))}
    </View>
  );
}

function DedicatedAnalyticsContent(input: {
  readonly props: AnalyticsScreenProps;
  readonly owner?: MobileAnalyticsSection;
  readonly columns: number;
}) {
  const props = input.props;
  const owner = input.owner;
  const loadedAlertTotal = Object.values(props.alertCounts).reduce((sum, value) => sum + value, 0);
  const watchlistVisits = props.visits.filter((visit) =>
    /watchlist|restricted/i.test(visit.status),
  );
  const onlineCameras = props.cameras.filter((camera) => camera.online).length;

  if (props.section === 'Overview') {
    return (
      <>
        <View style={styles.metricDeck} testID="analytics.overview.kpis">
          <AnalyticsMetricSlot
            label="Total Alerts"
            value={props.availability.alerts ? String(loadedAlertTotal) : undefined}
            detail={props.availability.alerts ? 'Loaded authorized results' : undefined}
            tone="critical"
          />
          <AnalyticsMetricSlot
            label="Avg Response"
            metric={findAnalyticsMetric(props, owner, /avg.*response|response.*time/i)}
          />
          <AnalyticsMetricSlot
            label="Occupancy Peak"
            value={props.occupancy?.peakValue}
            detail={props.occupancy?.capacityLabel}
            tone="warning"
            full
          />
        </View>
        {owner?.points.length ? (
          <AnalyticsPointsCard points={owner.points} title="Alert Frequency" />
        ) : (
          <UnavailableCard
            icon="query-stats"
            title="Alert Frequency"
            message="Historical alert frequency is unavailable for the current authorized scope."
            onRetry={props.onRetry}
          />
        )}
        <CameraStatusCard
          title="Busiest Cameras"
          available={props.availability.cameras}
          cameras={props.cameras}
          onCameraPress={props.onCameraPress}
          onRetry={props.onRetry}
        />
        {watchlistVisits.length ? (
          <RecentPlateActivityCard
            title="Watchlist Hits"
            available
            onRetry={props.onRetry}
            onVisitPress={props.onVisitPress}
            visits={watchlistVisits}
          />
        ) : (
          <UnavailableCard
            icon="directions-car"
            title="Watchlist Hits"
            message="No authoritative watchlist-hit rows were returned for this loaded scope."
            onRetry={props.onRetry}
          />
        )}
      </>
    );
  }

  if (props.section === 'Alerts') {
    return (
      <>
        <VeyvizText variant="headlineLg" color="textPrimary" weight="700">
          Alert Analytics
        </VeyvizText>
        <AnalyticsIntro text="Volume trends and response metrics for active scope." />
        <View style={styles.metricDeck} testID="analytics.alerts.kpis">
          <AnalyticsMetricSlot
            label="Total Alerts"
            value={props.availability.alerts ? String(loadedAlertTotal) : undefined}
            detail={props.availability.alerts ? 'Loaded authorized results' : undefined}
            tone="critical"
          />
          <AnalyticsMetricSlot
            label="Avg Response"
            metric={findAnalyticsMetric(props, owner, /avg.*response/i)}
          />
          <AnalyticsMetricSlot
            label="False Positive Rate"
            metric={findAnalyticsMetric(props, owner, /false.*positive/i)}
          />
          <AnalyticsMetricSlot
            label="Resolution Rate"
            metric={findAnalyticsMetric(props, owner, /resolution.*rate/i)}
          />
        </View>
        {owner?.points.length ? (
          <AnalyticsPointsCard points={owner.points} title="Alert Volume Trend" />
        ) : (
          <UnavailableCard
            icon="show-chart"
            title="Alert Volume Trend"
            message="Volume trends and response metrics are unavailable from the current analytics owner."
            onRetry={props.onRetry}
          />
        )}
        {owner?.buckets.length ? (
          <AnalyticsBucketsCard buckets={owner.buckets} title="Category Breakdown" />
        ) : (
          <AlertDistributionCard
            title="Category Breakdown"
            alertCounts={props.alertCounts}
            available={props.availability.alerts}
            maximum={Math.max(1, ...Object.values(props.alertCounts))}
            onRetry={props.onRetry}
          />
        )}
        <Pressable
          accessibilityLabel="View detailed alert log unavailable"
          accessibilityRole="button"
          accessibilityState={{ disabled: true }}
          disabled
          style={styles.disabledAction}
        >
          <VeyvizText color="textSecondary" weight="700">
            View Detailed Log
          </VeyvizText>
        </Pressable>
      </>
    );
  }

  if (props.section === 'Cameras') {
    const degraded = props.cameras.filter((camera) => !camera.online);
    return (
      <>
        <VeyvizText variant="headlineLg" color="textPrimary" weight="700">
          Analytics
        </VeyvizText>
        <AnalyticsIntro text="System Diagnostics & Device Health" />
        <View accessibilityRole="tablist" style={styles.localTabs}>
          {['Overview', 'Cameras', 'Network'].map((tab) => (
            <View key={tab} style={[styles.localTab, tab === 'Cameras' && styles.selectedTab]}>
              <VeyvizText color={tab === 'Cameras' ? 'primary' : 'textSecondary'} weight="700">
                {tab}
              </VeyvizText>
            </View>
          ))}
        </View>
        <ScreenCard accent={degraded.length ? 'warning' : 'success'}>
          <View style={styles.statusBanner}>
            <MaterialIcon
              name={degraded.length ? 'warning-amber' : 'verified'}
              size={24}
              tone={degraded.length ? 'warning' : 'success'}
            />
            <View style={styles.listCopy}>
              <VeyvizText color="textPrimary" weight="700">
                {degraded.length ? 'Attention required' : 'System Optimal'}
              </VeyvizText>
              <VeyvizText color="textSecondary">
                {onlineCameras} of {props.cameras.length} loaded cameras online
              </VeyvizText>
            </View>
          </View>
        </ScreenCard>
        <View style={styles.metricDeck} testID="analytics.cameras.kpis">
          <AnalyticsMetricSlot
            label="Fleet Availability"
            value={props.cameras.length ? `${onlineCameras}/${props.cameras.length}` : undefined}
            detail={props.cameras.length ? 'Loaded cameras' : undefined}
            tone={degraded.length ? 'warning' : 'success'}
          />
          <AnalyticsMetricSlot
            label="Avg Stream Latency"
            metric={findAnalyticsMetric(props, owner, /latency/i)}
          />
        </View>
        {owner?.points.length ? (
          <AnalyticsPointsCard points={owner.points} title="Latency & Bitrate Trend" />
        ) : (
          <UnavailableCard
            icon="speed"
            title="Latency & Bitrate Trend"
            message="Stream latency and bitrate trend data are unavailable in the current mobile analytics response."
            onRetry={props.onRetry}
          />
        )}
        <ScreenCard>
          <ScreenSectionTitle title="Critical Device Health" icon="videocam" />
          {degraded.length ? (
            degraded.map((camera) => (
              <Pressable
                accessibilityRole="button"
                key={camera.id}
                onPress={() => props.onCameraPress(camera.id)}
                style={({ pressed }) => [styles.listRow, pressed && styles.pressed]}
              >
                <MaterialIcon name="videocam-off" size={22} tone="critical" />
                <View style={styles.listCopy}>
                  <VeyvizText color="textPrimary" weight="700">
                    {camera.label}
                  </VeyvizText>
                  <VeyvizText color="textSecondary">OFFLINE · loaded status</VeyvizText>
                </View>
                <VeyvizText color="primary" variant="monoLabelSm" weight="700">
                  DIAGNOSE
                </VeyvizText>
              </Pressable>
            ))
          ) : (
            <VeyvizText color="success">No critical devices in the loaded camera set.</VeyvizText>
          )}
        </ScreenCard>
      </>
    );
  }

  if (props.section === 'Occupancy') {
    return (
      <>
        <VeyvizText variant="headlineLg" color="textPrimary" weight="700">
          Occupancy Today
        </VeyvizText>
        <AnalyticsIntro text="Analytics" />
        <View style={styles.metricDeck} testID="analytics.occupancy.kpis">
          <AnalyticsMetricSlot
            label="Peak Occupancy"
            value={props.occupancy?.peakValue}
            detail={props.occupancy?.capacityLabel}
          />
          <AnalyticsMetricSlot
            label="Current Active"
            value={props.occupancy?.currentValue}
            metric={
              props.occupancy?.currentValue
                ? undefined
                : findAnalyticsMetric(props, owner, /current.*occupancy|occupancy.*current/i)
            }
            tone="success"
          />
          <AnalyticsMetricSlot
            label="Avg Dwell Time"
            metric={findAnalyticsMetric(props, owner, /avg.*dwell|dwell.*time/i)}
          />
        </View>
        {!props.occupancy ? (
          <UnavailableCard
            icon="groups"
            title="Occupancy unavailable"
            message="Authoritative occupancy, capacity, dwell-time, zone, and peak metrics are unavailable. Camera online status is not occupancy and is never substituted here."
            onRetry={props.onRetry}
          />
        ) : null}
        {owner?.points.length ? (
          <AnalyticsPointsCard points={owner.points} title="Traffic Trend" />
        ) : (
          <UnavailableCard
            icon="show-chart"
            title="Traffic Trend"
            message="Hourly occupancy trend data are unavailable."
            onRetry={props.onRetry}
          />
        )}
        {owner?.buckets.length ? (
          <AnalyticsBucketsCard buckets={owner.buckets} title="Zone Breakdown" />
        ) : (
          <UnavailableCard
            icon="view-list"
            title="Zone Breakdown"
            message="Authoritative zone capacity and utilization rows are unavailable."
            onRetry={props.onRetry}
          />
        )}
      </>
    );
  }

  return (
    <>
      <VeyvizText variant="headlineLg" color="textPrimary" weight="700">
        LNPR Traffic
      </VeyvizText>
      <AnalyticsIntro text={props.scopeLabel} />
      <View style={styles.metricDeck} testID="analytics.lnpr.kpis">
        <AnalyticsMetricSlot
          label="Total Visits"
          value={props.availability.visits ? String(props.visits.length) : undefined}
          detail={props.availability.visits ? 'Loaded visits' : undefined}
        />
        <AnalyticsMetricSlot
          label="Watchlist Hits"
          value={props.availability.visits ? String(watchlistVisits.length) : undefined}
          detail={props.availability.visits ? 'Loaded visits' : undefined}
          tone="critical"
        />
        <AnalyticsMetricSlot
          label="Repeat Vehicles"
          metric={findAnalyticsMetric(props, owner, /repeat.*vehicle/i)}
        />
        <AnalyticsMetricSlot
          label="Avg Confidence"
          metric={findAnalyticsMetric(props, owner, /avg.*confidence|confidence/i)}
        />
      </View>
      {owner?.points.length ? (
        <AnalyticsPointsCard points={owner.points} title="Volume by Hour" />
      ) : (
        <UnavailableCard
          icon="show-chart"
          title="Volume by Hour"
          message="Hourly LNPR volume is unavailable from the current owner."
          onRetry={props.onRetry}
        />
      )}
      <UnavailableCard
        icon="category"
        title="Plate Category Breakdown"
        message="Authoritative plate-category aggregates are unavailable."
        onRetry={props.onRetry}
      />
      <UnavailableCard
        icon="route"
        title="Busiest Traffic Lanes"
        message="Authoritative lane-ranking aggregates are unavailable."
        onRetry={props.onRetry}
      />
      <UnavailableCard
        icon="repeat"
        title="Top Repeat Vehicles"
        message="Repeat-vehicle rankings are unavailable and are not inferred from the loaded page."
        onRetry={props.onRetry}
      />
      <RecentPlateActivityCard
        title="Recent Plate Activity"
        available={props.availability.visits}
        onRetry={props.onRetry}
        onVisitPress={props.onVisitPress}
        visits={props.visits}
      />
      <VeyvizText variant="monoLabelSm" color="textSecondary" uppercase>
        Read only · Powered by Analytics
      </VeyvizText>
    </>
  );
}

function AnalyticsIntro(props: { readonly text: string }) {
  return (
    <VeyvizText color="textSecondary" variant="bodyLg">
      {props.text}
    </VeyvizText>
  );
}

type SlotMetric = { readonly value: string; readonly detail?: string };

function findAnalyticsMetric(
  props: AnalyticsScreenProps,
  owner: MobileAnalyticsSection | undefined,
  pattern: RegExp,
): SlotMetric | undefined {
  const authoritative = owner?.metrics.find((metric) => pattern.test(metric.key));
  if (authoritative) {
    return {
      value: formatMetricValue(authoritative.value, authoritative.unit),
    };
  }
  const legacy = props.metrics.find((metric) => pattern.test(metric.label));
  return legacy ? { value: legacy.value, detail: legacy.detail } : undefined;
}

function AnalyticsMetricSlot(props: {
  readonly label: string;
  readonly metric?: SlotMetric;
  readonly value?: string;
  readonly detail?: string;
  readonly tone?: AnalyticsMetric['tone'];
  readonly full?: boolean;
}) {
  const value = props.metric?.value ?? props.value;
  const detail = props.metric?.detail ?? props.detail;
  return (
    <ScreenCard
      accent={props.tone ?? 'primary'}
      style={[styles.metricHalf, props.full && styles.metricFull]}
    >
      <VeyvizText variant="monoLabelLg" color="textSecondary" uppercase>
        {props.label}
      </VeyvizText>
      <VeyvizText variant="headlineLg" color="textPrimary" weight="700">
        {value ?? '—'}
      </VeyvizText>
      <VeyvizText variant="monoLabelSm" color="textSecondary">
        {detail ?? (value ? 'Authorized scope' : 'UNAVAILABLE')}
      </VeyvizText>
    </ScreenCard>
  );
}

function analyticsSubtitle(section: AnalyticsSection, scopeLabel: string) {
  if (section === 'Cameras') return `${scopeLabel} · System Diagnostics & Device Health`;
  if (section === 'Occupancy') return `${scopeLabel} · Today`;
  if (section === 'LNPR') return `${scopeLabel} · Read only`;
  return scopeLabel;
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

function AnalyticsPointsCard(props: {
  readonly points: MobileAnalyticsSection['points'];
  readonly title?: string;
}) {
  const rows = props.points.slice(0, 24);
  return (
    <ScreenCard>
      <ScreenSectionTitle title={props.title ?? 'Trend'} icon="show-chart" />
      <View accessibilityLabel={`${props.title ?? 'Trend'} chart`} style={styles.trendChart}>
        {rows.map((point) => {
          const total = Object.values(point.values).reduce(
            (sum, value) => sum + Math.max(0, Number(value) || 0),
            0,
          );
          const maximum = Math.max(
            1,
            ...rows.map((row) =>
              Object.values(row.values).reduce(
                (sum, value) => sum + Math.max(0, Number(value) || 0),
                0,
              ),
            ),
          );
          return (
            <View
              accessibilityLabel={`${String(point.key)}: ${Object.entries(point.values)
                .map(([key, value]) => `${metricLabel(key)} ${formatNumber(value)}`)
                .join(', ')}`}
              accessible
              key={String(point.key)}
              style={styles.trendColumn}
            >
              <View
                style={[
                  styles.trendBar,
                  { height: `${Math.max(5, Math.round((total / maximum) * 100))}%` },
                ]}
              />
            </View>
          );
        })}
      </View>
      <View style={styles.trendAxis}>
        <VeyvizText variant="monoLabelSm" color="textSecondary">
          {String(rows[0]?.key ?? '')}
        </VeyvizText>
        <VeyvizText variant="monoLabelSm" color="textSecondary">
          {String(rows.at(-1)?.key ?? '')}
        </VeyvizText>
      </View>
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

function AnalyticsBucketsCard(props: {
  readonly buckets: MobileAnalyticsSection['buckets'];
  readonly title?: string;
}) {
  const maximum = Math.max(1, ...props.buckets.map((bucket) => Math.max(0, bucket.value)));
  return (
    <ScreenCard>
      <ScreenSectionTitle title={props.title ?? 'Breakdown'} icon="bar-chart" />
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

export function analyticsEnabledSections(props: AnalyticsScreenProps): readonly AnalyticsSection[] {
  if (props.mobileCapabilities) {
    const capabilities = props.mobileCapabilities;
    return sections.filter((section) => capabilities[analyticsCapabilityKey(section)]);
  }
  if (props.enabledSections) {
    const allowed = new Set(props.enabledSections);
    return sections.filter((section) => allowed.has(section));
  }
  if (props.analytics) {
    const response = props.analytics;
    return sections.filter(
      (section) => analyticsSection(response, section).status !== 'unavailable',
    );
  }
  return sections.filter((section) =>
    section === 'Alerts'
      ? props.availability.alerts
      : section === 'Cameras'
        ? props.availability.cameras
        : section === 'LNPR'
          ? props.availability.visits
          : section === 'Occupancy'
            ? Boolean(props.occupancy)
            : true,
  );
}
function analyticsCapabilityKey(section: AnalyticsSection): keyof MobileAnalyticsCapabilities {
  return section === 'Overview'
    ? 'overview'
    : section === 'Alerts'
      ? 'alerts'
      : section === 'Cameras'
        ? 'cameras'
        : section === 'Occupancy'
          ? 'occupancy'
          : 'lnpr';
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
  readonly title?: string;
  readonly alertCounts: AnalyticsScreenProps['alertCounts'];
  readonly available: boolean;
  readonly maximum: number;
  readonly onRetry: () => void;
}) {
  return (
    <ScreenCard>
      <ScreenSectionTitle title={props.title ?? 'Alert distribution'} icon="insights" />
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
  readonly title?: string;
  readonly available: boolean;
  readonly cameras: readonly AnalyticsCameraRow[];
  readonly onCameraPress: (cameraId: string) => void;
  readonly onRetry: () => void;
}) {
  const rows = props.cameras.slice(0, 8);
  return (
    <ScreenCard>
      <ScreenSectionTitle title={props.title ?? 'Camera status'} icon="videocam" />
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
  readonly title?: string;
  readonly available: boolean;
  readonly visits: readonly AnalyticsVisitRow[];
  readonly onRetry: () => void;
  readonly onVisitPress: (visitId: string) => void;
}) {
  return (
    <ScreenCard>
      <ScreenSectionTitle title={props.title ?? 'Recent plate activity'} icon="directions-car" />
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
  screen: { backgroundColor: colors.surfaceContainerLowest, flex: 1, overflow: 'hidden' },
  navigationBody: { flex: 1, flexDirection: 'row', minHeight: 0, overflow: 'hidden' },
  analyticsScroll: { flex: 1, minWidth: 0 },
  analyticsContent: { padding: spacing.gutterMobile, paddingBottom: spacing.xl },
  headerAction: {
    alignItems: 'center',
    height: dimensions.minimumTouchTarget,
    justifyContent: 'center',
    width: dimensions.minimumTouchTarget,
  },
  scopeSelector: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    flexDirection: 'row',
    gap: spacing.stackSm,
    minHeight: dimensions.minimumTouchTarget,
    maxWidth: '100%',
    paddingHorizontal: spacing.stackMd,
  },
  scopeSelectorDisabled: { opacity: 0.6 },
  scopeText: { flexShrink: 1 },
  sectionLayout: { gap: spacing.stackMd },
  metricDeck: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.stackSm },
  metricHalf: { flexBasis: '47%', flexGrow: 1, minWidth: 150 },
  metricFull: { flexBasis: '100%' },
  localTabs: { flexDirection: 'row', gap: spacing.stackSm },
  localTab: {
    alignItems: 'center',
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    flex: 1,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
  },
  statusBanner: { alignItems: 'center', flexDirection: 'row', gap: spacing.stackMd },
  sectionTabs: { gap: spacing.stackSm, paddingVertical: spacing.xs },
  sectionTab: {
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    minHeight: dimensions.minimumTouchTarget,
    justifyContent: 'center',
    paddingHorizontal: spacing.gutterMobile,
  },
  selectedSectionTab: { borderColor: colors.primary, backgroundColor: colors.primaryMuted },
  disabledActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.stackSm },
  disabledAction: {
    alignItems: 'center',
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    flex: 1,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    minWidth: 150,
    opacity: 0.55,
    paddingHorizontal: spacing.stackMd,
  },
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
  trendChart: {
    alignItems: 'flex-end',
    borderBottomColor: colors.borderMuted,
    borderBottomWidth: borders.hairline,
    flexDirection: 'row',
    gap: 3,
    height: 132,
    paddingHorizontal: spacing.stackSm,
    paddingTop: spacing.stackMd,
  },
  trendColumn: { flex: 1, height: '100%', justifyContent: 'flex-end', minWidth: 3 },
  trendBar: {
    backgroundColor: colors.primaryContainer,
    borderTopLeftRadius: radii.default,
    borderTopRightRadius: radii.default,
    minHeight: 4,
    width: '100%',
  },
  trendAxis: { flexDirection: 'row', justifyContent: 'space-between', paddingTop: spacing.stackSm },
  analyticsRow: {
    display: 'none',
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
