import React from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import type {
  MobileAnalyticsResponse,
  MobileAnalyticsSection,
  MobileAnalyticsWindow,
} from '@veyviz/mobile-runtime';
import { api } from '../runtime';
import { useMobileSession } from '../../src/providers/SessionProvider';
import { useSelectedScope } from '../../src/providers/ScopeProvider';
import {
  ANALYTICS_OWNER_SOURCE,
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
          style={styles.dashboardContext}
        >
          <Text style={styles.backMark}>‹</Text>
          <Text style={styles.dashboardContextText}>Dashboard</Text>
        </Pressable>
        <Text style={styles.headerTitle}>Analytics</Text>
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
  const owner = data.sections[section];
  return (
    <ScrollView contentContainerStyle={styles.content} style={styles.container}>
      <View style={styles.summaryRow}>
        <View>
          <Text style={styles.title}>{ANALYTICS_SECTION_LABEL[section]}</Text>
          <Text style={styles.freshness}>
            Updated {new Date(data.generatedAt).toLocaleString()}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={() => void onRefresh()}
          style={styles.refresh}
        >
          <Text style={styles.refreshText}>Refresh</Text>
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
        items={ANALYTICS_WINDOWS.map((id) => ({ id, label: id }))}
        selected={window}
        onSelect={(id) => onWindowChange(id as MobileAnalyticsWindow)}
      />

      <Text style={styles.owner}>Source: {ANALYTICS_OWNER_SOURCE[section]}</Text>
      {owner.status === 'partial' ? (
        <View accessibilityLabel="Partial Analytics data" style={styles.notice}>
          <Text style={styles.noticeText}>{analyticsSectionMessage(owner)}</Text>
        </View>
      ) : null}
      <SectionContent owner={owner} section={section} />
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
            style={[styles.selectorItem, active ? styles.selectorItemActive : null]}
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
  owner,
  section,
}: {
  owner: MobileAnalyticsSection;
  section: AnalyticsSectionId;
}) {
  const metrics = displayMetrics(section, owner.metrics);
  const message = analyticsSectionMessage(owner);
  const cameras = section === 'cameras' ? displayNamedCameras(owner) : [];
  const trends = trendRows(section, owner);
  const buckets = section === 'alerts' ? alertBuckets(owner) : [];
  const hasVisibleData =
    metrics.length > 0 || cameras.length > 0 || trends.length > 0 || buckets.length > 0;

  return (
    <View>
      {metrics.length > 0 ? (
        <View style={styles.metricGrid}>
          {metrics.map((metric) => (
            <View key={metric.key} style={styles.metricCard}>
              <Text style={styles.metricValue}>{metric.value}</Text>
              <Text style={styles.metricLabel}>{metric.label}</Text>
            </View>
          ))}
        </View>
      ) : null}

      {trends.length > 0 ? (
        <DataCard title="Trend">
          {trends.map((row) => (
            <View key={row.key} style={styles.dataRow}>
              <Text style={styles.dataKey}>{readableBucketLabel(row.key)}</Text>
              <Text style={styles.dataValue}>
                {row.values.map((value) => `${value.label} ${value.value}`).join('  ·  ')}
              </Text>
            </View>
          ))}
        </DataCard>
      ) : null}

      {buckets.length > 0 ? (
        <DataCard title="Alert breakdown">
          {buckets.map((bucket, index) => (
            <View key={`${bucket.category}-${bucket.key}-${index}`} style={styles.dataRow}>
              <View style={styles.dataName}>
                <Text style={styles.dataKey}>{readableBucketLabel(bucket.key)}</Text>
                <Text style={styles.dataCategory}>
                  {readableBucketLabel(bucket.category ?? '')}
                </Text>
              </View>
              <Text style={styles.dataNumber}>{bucket.value}</Text>
            </View>
          ))}
        </DataCard>
      ) : null}

      {cameras.length > 0 ? (
        <DataCard title="Camera availability">
          {cameras.map((camera) => (
            <View key={camera.id} style={styles.dataRow}>
              <Text numberOfLines={1} style={styles.dataKey}>
                {camera.name}
              </Text>
              <Text style={camera.status === 'online' ? styles.online : styles.dataValue}>
                {cameraStatusLabel(camera.status)}
              </Text>
            </View>
          ))}
        </DataCard>
      ) : null}

      {!hasVisibleData ? (
        <View accessibilityLabel="Analytics data unavailable" style={styles.emptyCard}>
          <Text style={styles.emptyText}>
            {section === 'cameras' && owner.cameras.length > 0
              ? 'Camera analytics is available, but camera display names were not provided.'
              : (message ?? 'No supported analytics data is available for this period.')}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function DataCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.dataCard}>
      <Text style={styles.cardTitle}>{title}</Text>
      {children}
    </View>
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
      {loading ? <ActivityIndicator size="large" /> : null}
      <Text style={loading ? styles.stateText : styles.errorText}>{message}</Text>
      {onRetry ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => void onRetry()}
          style={styles.retryButton}
        >
          <Text style={styles.retryButtonText}>{retryLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { backgroundColor: '#0b1220', flex: 1 },
  workspaceHeader: {
    alignItems: 'center',
    backgroundColor: '#0b1220',
    borderBottomColor: '#1e293b',
    borderBottomWidth: 1,
    flexDirection: 'row',
    minHeight: 58,
    paddingHorizontal: 14,
  },
  dashboardContext: { alignItems: 'center', flex: 1, flexDirection: 'row' },
  dashboardContextText: { color: '#60a5fa', fontSize: 15, fontWeight: '700' },
  backMark: { color: '#60a5fa', fontSize: 30, lineHeight: 30, marginRight: 5 },
  headerTitle: { color: '#f8fafc', fontSize: 17, fontWeight: '700' },
  headerSpacer: { flex: 1 },
  content: { padding: 16, paddingBottom: 36 },
  summaryRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  title: { color: '#f8fafc', fontSize: 27, fontWeight: '800' },
  freshness: { color: '#94a3b8', fontSize: 12, marginTop: 3 },
  refresh: {
    borderColor: '#3b82f6',
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  refreshText: { color: '#93c5fd', fontWeight: '700' },
  selector: { gap: 8, paddingBottom: 12 },
  selectorItem: {
    backgroundColor: '#111c2f',
    borderColor: '#334155',
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  selectorItemActive: { backgroundColor: '#2563eb', borderColor: '#60a5fa' },
  selectorText: { color: '#cbd5e1', fontSize: 13, fontWeight: '600' },
  selectorTextActive: { color: '#ffffff' },
  owner: { color: '#64748b', fontSize: 12, marginBottom: 14 },
  notice: { backgroundColor: '#172554', borderRadius: 10, marginBottom: 12, padding: 12 },
  noticeText: { color: '#bfdbfe', lineHeight: 19 },
  metricGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 4 },
  metricCard: {
    backgroundColor: '#111c2f',
    borderColor: '#23314b',
    borderRadius: 13,
    borderWidth: 1,
    minWidth: '46%',
    padding: 15,
  },
  metricValue: { color: '#f8fafc', fontSize: 25, fontWeight: '800' },
  metricLabel: { color: '#94a3b8', fontSize: 13, marginTop: 5 },
  dataCard: {
    backgroundColor: '#111c2f',
    borderColor: '#23314b',
    borderRadius: 13,
    borderWidth: 1,
    marginTop: 12,
    padding: 15,
  },
  cardTitle: { color: '#e2e8f0', fontSize: 16, fontWeight: '700', marginBottom: 6 },
  dataRow: {
    alignItems: 'center',
    borderBottomColor: '#1e293b',
    borderBottomWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 46,
  },
  dataName: { flex: 1 },
  dataKey: { color: '#e2e8f0', flex: 1, marginRight: 12 },
  dataCategory: { color: '#64748b', fontSize: 11, marginTop: 2 },
  dataValue: { color: '#cbd5e1', fontSize: 12, textAlign: 'right' },
  dataNumber: { color: '#f8fafc', fontSize: 17, fontWeight: '700' },
  online: { color: '#86efac', fontSize: 12, fontWeight: '700' },
  emptyCard: { backgroundColor: '#111c2f', borderRadius: 13, marginTop: 12, padding: 18 },
  emptyText: { color: '#94a3b8', lineHeight: 20, textAlign: 'center' },
  centered: { alignItems: 'center', flex: 1, justifyContent: 'center', padding: 24 },
  stateText: { color: '#94a3b8', marginTop: 12, textAlign: 'center' },
  errorText: { color: '#fca5a5', fontSize: 16, textAlign: 'center' },
  retryButton: {
    backgroundColor: '#2563eb',
    borderRadius: 9,
    marginTop: 16,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  retryButtonText: { color: '#ffffff', fontWeight: '700' },
});
