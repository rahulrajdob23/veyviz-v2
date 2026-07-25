import React from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { MaterialIcons } from '@expo/vector-icons';
import type {
  MobileAnalyticsResponse,
  MobileAnalyticsSection,
  MobileAnalyticsWindow,
} from '@veyviz/mobile-runtime';
import { api } from '../runtime';
import { useMobileSession } from '../../src/providers/SessionProvider';
import { useSelectedScope } from '../../src/providers/ScopeProvider';
import {
  ANALYTICS_SECTION_LABEL,
  ANALYTICS_WINDOWS,
  alertBuckets,
  analyticsFailureMessage,
  analyticsSectionMessage,
  assertAnalyticsScope,
  cameraStatusLabel,
  displayMetrics,
  displayNamedCameras,
  readableBucketLabel,
  trendRows,
  visibleAnalyticsSections,
  type AnalyticsSectionId,
} from '../../src/features/analytics/analyticsPolicy';
import {
  MetricTile,
  OutlinedCard,
  SectionHeader,
  StatusBadge,
  type OperationalTone,
} from '../../src/ui/OperationalPrimitives';
import { colors, dimensions, radii, spacing, typography } from '../../src/ui/theme';

type AnalyticsState =
  | { status: 'loading' }
  | { status: 'ready'; data: MobileAnalyticsResponse }
  | { status: 'error'; message: string };

export default function AnalyticsWorkspace() {
  const router = useRouter();
  const session = useMobileSession();
  const scope = useSelectedScope();
  const [window, setWindow] = React.useState<MobileAnalyticsWindow>('24h');
  const [selectedSection, setSelectedSection] = React.useState<AnalyticsSectionId>('overview');
  const [state, setState] = React.useState<AnalyticsState>({ status: 'loading' });
  const requestGeneration = React.useRef(0);

  const load = React.useCallback(async () => {
    const generation = ++requestGeneration.current;
    if (session.status !== 'authenticated' || !scope.siteId) {
      setState({ status: 'error', message: 'Select a site to load Analytics.' });
      return;
    }
    setState({ status: 'loading' });
    const currentSession = session.session;
    const currentSiteId = scope.siteId;
    const currentWindow = window;
    const result = await api.getAnalytics(currentSession, currentSiteId, currentWindow);
    if (generation !== requestGeneration.current) return;
    if (!result.ok) {
      setState({ status: 'error', message: analyticsFailureMessage(result.error) });
      return;
    }
    if (
      !assertAnalyticsScope(result.data, {
        tenantId: currentSession.tenantId,
        siteId: currentSiteId,
        window: currentWindow,
      })
    ) {
      setState({
        status: 'error',
        message: 'Analytics returned data outside the selected site. Refresh and try again.',
      });
      return;
    }
    setState({ status: 'ready', data: result.data });
  }, [scope.siteId, session, window]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const visibleSections = state.status === 'ready' ? visibleAnalyticsSections(state.data) : [];
  const activeSection = visibleSections.includes(selectedSection)
    ? selectedSection
    : visibleSections[0];

  return (
    <View style={styles.container}>
      <View style={styles.workspaceHeader}>
        <Pressable
          accessibilityLabel="Dashboard, selected workspace"
          accessibilityRole="button"
          accessibilityState={{ selected: true }}
          onPress={() => router.replace('/(tabs)/dashboard')}
          style={({ pressed }) => [styles.dashboardContext, pressed && styles.pressed]}
        >
          <MaterialIcons color={colors.primary} name="chevron-left" size={26} />
          <Text style={styles.dashboardContextText}>Dashboard</Text>
        </Pressable>
        <Text accessibilityRole="header" style={styles.headerTitle}>
          Analytics
        </Text>
        <View style={styles.headerSpacer} />
      </View>

      {state.status === 'loading' ? (
        <StateView loading message={`Loading ${window} Analytics for the selected site.`} />
      ) : state.status === 'error' ? (
        <StateView message={state.message} onRetry={load} />
      ) : visibleSections.length === 0 || !activeSection ? (
        <StateView
          message="Analytics is not available for this site or account."
          onRetry={load}
          retryLabel="Refresh"
        />
      ) : (
        <AnalyticsContent
          data={state.data}
          section={activeSection}
          visibleSections={visibleSections}
          window={window}
          onSectionChange={setSelectedSection}
          onWindowChange={setWindow}
          onRefresh={load}
        />
      )}
    </View>
  );
}

function AnalyticsContent({
  data,
  section,
  visibleSections,
  window,
  onSectionChange,
  onWindowChange,
  onRefresh,
}: {
  data: MobileAnalyticsResponse;
  section: AnalyticsSectionId;
  visibleSections: AnalyticsSectionId[];
  window: MobileAnalyticsWindow;
  onSectionChange(section: AnalyticsSectionId): void;
  onWindowChange(window: MobileAnalyticsWindow): void;
  onRefresh(): Promise<void>;
}) {
  const sectionData = data.sections[section];
  return (
    <ScrollView contentContainerStyle={styles.content} style={styles.container}>
      <View style={styles.summaryRow}>
        <View style={styles.summaryCopy}>
          <Text style={styles.eyebrow}>SITE ANALYTICS</Text>
          <Text accessibilityRole="header" style={styles.title}>
            {ANALYTICS_SECTION_LABEL[section]}
          </Text>
          <Text style={styles.freshness}>
            Updated {new Date(data.generatedAt).toLocaleString()}
          </Text>
        </View>
        <Pressable
          accessibilityLabel="Refresh Analytics"
          accessibilityRole="button"
          onPress={() => void onRefresh()}
          style={({ pressed }) => [styles.refresh, pressed && styles.pressed]}
        >
          <MaterialIcons color={colors.primary} name="refresh" size={18} />
          <Text style={styles.refreshText}>REFRESH</Text>
        </Pressable>
      </View>

      <Selector
        accessibilityLabel="Analytics sections"
        items={visibleSections.map((id) => ({ id, label: ANALYTICS_SECTION_LABEL[id] }))}
        selected={section}
        onSelect={(id) => onSectionChange(id as AnalyticsSectionId)}
      />
      <Selector
        accessibilityLabel="Analytics period"
        items={ANALYTICS_WINDOWS.map((id) => ({ id, label: id.toUpperCase() }))}
        selected={window}
        onSelect={(id) => onWindowChange(id as MobileAnalyticsWindow)}
      />

      {sectionData.status === 'partial' ? (
        <View accessibilityLabel="Partial Analytics data" style={styles.notice}>
          <MaterialIcons color={colors.warning} name="info-outline" size={18} />
          <Text style={styles.noticeText}>{analyticsSectionMessage(sectionData)}</Text>
        </View>
      ) : null}
      <SectionContent section={section} sectionData={sectionData} />
    </ScrollView>
  );
}

function Selector({
  accessibilityLabel,
  items,
  selected,
  onSelect,
}: {
  accessibilityLabel: string;
  items: ReadonlyArray<{ id: string; label: string }>;
  selected: string;
  onSelect(id: string): void;
}) {
  return (
    <ScrollView
      accessibilityLabel={accessibilityLabel}
      contentContainerStyle={styles.selector}
      horizontal
      showsHorizontalScrollIndicator={false}
    >
      {items.map((item) => {
        const active = item.id === selected;
        return (
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            key={item.id}
            onPress={() => onSelect(item.id)}
            style={({ pressed }) => [
              styles.selectorItem,
              active ? styles.selectorItemActive : null,
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.selectorText, active ? styles.selectorTextActive : null]}>
              {item.label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

function SectionContent({
  section,
  sectionData,
}: {
  section: AnalyticsSectionId;
  sectionData: MobileAnalyticsSection;
}) {
  const metrics = displayMetrics(section, sectionData.metrics);
  const message = analyticsSectionMessage(sectionData);
  const cameras = section === 'cameras' ? displayNamedCameras(sectionData) : [];
  const trends = trendRows(section, sectionData);
  const buckets = section === 'alerts' ? alertBuckets(sectionData) : [];
  const hasVisibleData =
    metrics.length > 0 || cameras.length > 0 || trends.length > 0 || buckets.length > 0;
  const bucketPeak = buckets.reduce((peak, bucket) => Math.max(peak, bucket.value), 0);

  return (
    <View style={styles.sections}>
      {metrics.length > 0 ? (
        <View style={styles.metricGrid}>
          {metrics.map((metric) => (
            <OutlinedCard key={metric.key} style={styles.metricCard}>
              <MetricTile caption={metric.label.toUpperCase()} value={metric.value} />
            </OutlinedCard>
          ))}
        </View>
      ) : null}

      {trends.length > 0 ? (
        <DataCard title="TREND">
          {trends.map((row) => (
            <View key={row.key} style={styles.dataRow}>
              <Text style={styles.dataKey}>{readableBucketLabel(row.key)}</Text>
              <View style={styles.trendValues}>
                {row.values.map((value) => (
                  <Text key={value.key} style={styles.dataValue}>
                    {value.label} <Text style={styles.dataNumber}>{value.value}</Text>
                  </Text>
                ))}
              </View>
            </View>
          ))}
        </DataCard>
      ) : null}

      {buckets.length > 0 ? (
        <DataCard title="ALERT BREAKDOWN">
          {buckets.map((bucket, index) => (
            <View key={`${bucket.category}-${bucket.key}-${index}`} style={styles.bucketRow}>
              <View style={styles.dataName}>
                <Text numberOfLines={1} style={styles.dataKey}>
                  {readableBucketLabel(bucket.key)}
                </Text>
                <Text style={styles.dataCategory}>
                  {readableBucketLabel(bucket.category ?? '')}
                </Text>
              </View>
              <View style={styles.bucketMeasure}>
                <View style={styles.bucketTrack}>
                  <View
                    style={[
                      styles.bucketFill,
                      {
                        backgroundColor: bucketTone(bucket.key),
                        width: bucketPeak > 0 ? `${(bucket.value / bucketPeak) * 100}%` : '0%',
                      },
                    ]}
                  />
                </View>
                <Text style={styles.dataNumber}>{bucket.value}</Text>
              </View>
            </View>
          ))}
        </DataCard>
      ) : null}

      {cameras.length > 0 ? (
        <DataCard title="CAMERA AVAILABILITY">
          {cameras.map((camera) => (
            <View key={camera.id} style={styles.dataRow}>
              <Text numberOfLines={1} style={styles.dataKey}>
                {camera.name}
              </Text>
              <StatusBadge
                label={cameraStatusLabel(camera.status).toUpperCase()}
                tone={cameraTone(camera.status)}
              />
            </View>
          ))}
        </DataCard>
      ) : null}

      {!hasVisibleData ? (
        <View accessibilityLabel="Analytics data unavailable" style={styles.emptyCard}>
          <MaterialIcons color={colors.outline} name="insights" size={30} />
          <Text style={styles.emptyText}>
            {section === 'cameras' && sectionData.cameras.length > 0
              ? 'Camera analytics is available, but these cameras have no display name yet. Name them in camera settings to see them here.'
              : (message ?? 'No supported analytics data is available for this period.')}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function DataCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <OutlinedCard style={styles.dataCard}>
      <SectionHeader title={title} />
      {children}
    </OutlinedCard>
  );
}

function StateView({
  message,
  loading,
  retryLabel = 'Retry',
  onRetry,
}: {
  message: string;
  loading?: boolean;
  retryLabel?: string;
  onRetry?: () => Promise<void>;
}) {
  return (
    <View
      accessibilityLabel={loading ? 'Loading Analytics' : 'Analytics unavailable'}
      style={styles.centered}
    >
      {loading ? (
        <ActivityIndicator color={colors.primary} size="large" />
      ) : (
        <View style={styles.stateIcon}>
          <MaterialIcons color={colors.warning} name="query-stats" size={30} />
        </View>
      )}
      <Text style={loading ? styles.stateText : styles.errorText}>{message}</Text>
      {onRetry ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => void onRetry()}
          style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}
        >
          <Text style={styles.retryButtonText}>{retryLabel.toUpperCase()}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Severity words earn a semantic bar; everything else stays neutral. */
function bucketTone(key: string) {
  const normalized = key.toLowerCase();
  if (normalized.includes('critical') || normalized.includes('high')) return colors.critical;
  if (normalized.includes('warning') || normalized.includes('medium')) return colors.warning;
  return colors.primaryContainer;
}

function cameraTone(status: string): OperationalTone {
  if (status === 'online') return 'success';
  if (status === 'offline') return 'critical';
  if (status === 'degraded') return 'warning';
  return 'neutral';
}

const styles = StyleSheet.create({
  container: { backgroundColor: colors.surfaceContainerLowest, flex: 1 },
  workspaceHeader: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderBottomColor: colors.borderMuted,
    borderBottomWidth: 1,
    flexDirection: 'row',
    minHeight: 58,
    paddingHorizontal: spacing.sm,
  },
  dashboardContext: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    minHeight: dimensions.minimumTouchTarget,
  },
  dashboardContextText: { ...typography.subtitle, color: colors.primary },
  headerTitle: { ...typography.subtitle, color: colors.onSurface },
  headerSpacer: { flex: 1 },
  content: { gap: spacing.sm, padding: spacing.md, paddingBottom: spacing.xl },
  summaryRow: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: spacing.sm,
    justifyContent: 'space-between',
  },
  summaryCopy: { flex: 1 },
  eyebrow: { ...typography.label, color: colors.primary, fontSize: 10, letterSpacing: 1.3 },
  title: { ...typography.headline, color: colors.onSurface },
  freshness: { ...typography.label, color: colors.textSecondary, marginTop: 2 },
  refresh: {
    alignItems: 'center',
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.xs,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.sm,
  },
  refreshText: { ...typography.label, color: colors.primary, fontWeight: '700' },
  selector: { gap: spacing.xs, paddingVertical: spacing.xs },
  selectorItem: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.sm,
  },
  selectorItemActive: {
    backgroundColor: colors.surfaceContainerHigh,
    borderColor: colors.primaryContainer,
  },
  selectorText: { ...typography.label, color: colors.onSurfaceVariant },
  selectorTextActive: { color: colors.primary, fontWeight: '700' },
  notice: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.warning,
    borderLeftWidth: 4,
    borderRadius: radii.lg,
    flexDirection: 'row',
    gap: spacing.sm,
    padding: spacing.sm,
  },
  noticeText: { ...typography.body, color: colors.onSurfaceVariant, flex: 1 },
  sections: { gap: spacing.sm },
  metricGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  metricCard: { flexGrow: 1, minWidth: '46%', padding: 0 },
  dataCard: { gap: spacing.xs },
  dataRow: {
    alignItems: 'center',
    borderTopColor: colors.borderMuted,
    borderTopWidth: 1,
    flexDirection: 'row',
    gap: spacing.sm,
    justifyContent: 'space-between',
    minHeight: dimensions.minimumTouchTarget,
    paddingVertical: spacing.xs,
  },
  bucketRow: {
    borderTopColor: colors.borderMuted,
    borderTopWidth: 1,
    gap: spacing.xs,
    minHeight: dimensions.minimumTouchTarget,
    paddingVertical: spacing.xs,
  },
  dataName: { flex: 1 },
  dataKey: { ...typography.body, color: colors.onSurface, flexShrink: 1 },
  dataCategory: { ...typography.label, color: colors.textSecondary, fontSize: 10, marginTop: 2 },
  trendValues: { alignItems: 'flex-end', gap: 2 },
  dataValue: { ...typography.label, color: colors.onSurfaceVariant, textAlign: 'right' },
  dataNumber: { ...typography.metadata, color: colors.onSurface, fontWeight: '700' },
  bucketMeasure: { alignItems: 'center', flexDirection: 'row', gap: spacing.sm },
  bucketTrack: {
    backgroundColor: colors.surfaceContainerHigh,
    borderRadius: radii.default,
    flex: 1,
    height: 6,
    overflow: 'hidden',
  },
  bucketFill: { borderRadius: radii.default, height: '100%' },
  emptyCard: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: 1,
    gap: spacing.sm,
    padding: spacing.lg,
  },
  emptyText: { ...typography.body, color: colors.onSurfaceVariant, textAlign: 'center' },
  centered: {
    alignItems: 'center',
    flex: 1,
    gap: spacing.sm,
    justifyContent: 'center',
    padding: spacing.lg,
  },
  stateIcon: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerHigh,
    borderRadius: radii.xl,
    height: 58,
    justifyContent: 'center',
    width: 58,
  },
  stateText: { ...typography.body, color: colors.onSurfaceVariant, textAlign: 'center' },
  errorText: { ...typography.bodyLarge, color: colors.onSurface, textAlign: 'center' },
  retryButton: {
    alignItems: 'center',
    backgroundColor: colors.primaryContainer,
    borderRadius: radii.lg,
    justifyContent: 'center',
    minHeight: dimensions.actionHeight,
    paddingHorizontal: spacing.md,
  },
  retryButtonText: { ...typography.label, color: colors.onPrimaryContainer, fontWeight: '700' },
  pressed: { opacity: 0.76 },
});
