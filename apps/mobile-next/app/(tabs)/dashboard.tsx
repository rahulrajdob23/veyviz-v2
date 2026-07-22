import React from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import type { MobileDashboardResponse, MobileLiveTarget } from '@veyviz/mobile-runtime';
import { api, liveCoordinator } from '../runtime';
import { useMobileSession } from '../../src/providers/SessionProvider';
import { useSelectedScope } from '../../src/providers/ScopeProvider';
import {
  dashboardDestination,
  dashboardFailureMessage,
  dashboardSectionSummary,
  dashboardTotalLabel,
} from '../../src/features/dashboard/dashboardPolicy';
import { DashboardLivePreview } from '../../src/features/dashboard/live/DashboardLivePreview';
import { selectDashboardLivePreview } from '../../src/features/dashboard/live/dashboardLivePreviewPolicy';
import { liveCameraDestination } from '../../src/features/live/livePresentation';
import { observeLiveStream } from '../../src/features/live/liveStreamStore';

type DashboardState =
  | { status: 'loading' }
  | { status: 'ready'; data: MobileDashboardResponse; preview?: MobileLiveTarget }
  | { status: 'error'; message: string };

export default function DashboardScreen() {
  const router = useRouter();
  const session = useMobileSession();
  const scope = useSelectedScope();
  const [state, setState] = React.useState<DashboardState>({ status: 'loading' });
  const focused = React.useRef(false);
  const previewRef = React.useRef<MobileLiveTarget | undefined>(undefined);
  const requestGeneration = React.useRef(0);

  const publishPreview = React.useCallback((preview?: MobileLiveTarget) => {
    void liveCoordinator.setVisibleCameras(
      'dashboard',
      preview
        ? [
            {
              camera: {
                resourceId: preview.identity.resourceId,
                cameraId: preview.identity.cameraId,
                agentId: preview.identity.agentId,
              },
              onRemoteStreamUrl: observeLiveStream(preview.identity.resourceId),
            },
          ]
        : [],
    );
  }, []);

  const load = React.useCallback(async () => {
    const generation = ++requestGeneration.current;
    previewRef.current = undefined;
    if (focused.current) publishPreview();
    if (session.status !== 'authenticated' || !scope.siteId) {
      setState({ status: 'error', message: 'Select a site to load Dashboard data.' });
      return;
    }
    setState({ status: 'loading' });
    const currentSession = session.session;
    const currentSiteId = scope.siteId;
    const [dashboardResult, liveResult] = await Promise.all([
      api.getDashboard(currentSession, currentSiteId),
      api.getLiveGroups(currentSession, { siteId: currentSiteId }),
    ]);
    if (generation !== requestGeneration.current) return;
    if (!dashboardResult.ok) {
      setState({ status: 'error', message: dashboardFailureMessage(dashboardResult.error) });
      if (focused.current) publishPreview();
      return;
    }
    const preview = liveResult.ok ? selectDashboardLivePreview(liveResult.data) : undefined;
    previewRef.current = preview;
    setState({ status: 'ready', data: dashboardResult.data, ...(preview ? { preview } : {}) });
    if (focused.current) publishPreview(preview);
  }, [publishPreview, scope.siteId, session]);

  React.useEffect(() => {
    void load();
  }, [load]);

  useFocusEffect(
    React.useCallback(() => {
      focused.current = true;
      publishPreview(previewRef.current);
      return () => {
        focused.current = false;
        publishPreview();
      };
    }, [publishPreview]),
  );

  if (state.status === 'loading') {
    return (
      <View accessibilityLabel="Loading Dashboard" style={styles.centered}>
        <ActivityIndicator size="large" />
        <Text style={styles.stateText}>Loading current Dashboard data.</Text>
      </View>
    );
  }

  if (state.status === 'error') {
    return (
      <View accessibilityLabel="Dashboard unavailable" style={styles.centered}>
        <Text style={styles.errorText}>{state.message}</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => void load()}
          style={styles.primaryButton}
        >
          <Text style={styles.primaryButtonText}>Retry</Text>
        </Pressable>
      </View>
    );
  }

  const data = state.data;
  return (
    <ScrollView contentContainerStyle={styles.content} style={styles.container}>
      <View style={styles.headingRow}>
        <View>
          <Text style={styles.header}>Dashboard</Text>
          <Text style={styles.freshness}>
            Updated {new Date(data.generatedAt).toLocaleString()}
          </Text>
        </View>
        <View style={styles.headerActions}>
          <Pressable
            accessibilityLabel="Open Analytics"
            accessibilityRole="button"
            onPress={() => router.push(dashboardDestination('analytics'))}
            style={styles.headerAction}
          >
            <Text style={styles.headerActionText}>📊</Text>
          </Pressable>
          <Pressable
            accessibilityLabel="Open notifications"
            accessibilityRole="button"
            onPress={() => router.push('/notifications')}
            style={styles.headerAction}
          >
            <Text style={styles.headerActionText}>🔔</Text>
          </Pressable>
          <Pressable
            accessibilityLabel="Open Settings"
            accessibilityRole="button"
            onPress={() => router.push('/settings')}
            style={styles.headerAction}
          >
            <Text style={styles.headerActionText}>⚙</Text>
          </Pressable>
        </View>
      </View>

      {state.preview ? (
        <DashboardLivePreview
          camera={state.preview}
          onOpen={() => router.push(liveCameraDestination(state.preview!.identity.resourceId))}
        />
      ) : null}

      {data.onlineCameras ? (
        <DashboardCard
          label="Online Cameras"
          section={data.onlineCameras}
          onPress={() => router.push(dashboardDestination('online'))}
        />
      ) : null}
      {data.needsAttention ? (
        <DashboardCard
          label="Needs Attention"
          section={data.needsAttention}
          onPress={() => router.push(dashboardDestination('attention'))}
        />
      ) : null}
      {data.incidents ? (
        <DashboardCard
          label="Active Incidents"
          section={data.incidents}
          onPress={() => router.push(dashboardDestination('incidents'))}
        />
      ) : null}
      <DashboardCard
        label="Recordings"
        section={data.recordings}
        onPress={() => router.push(dashboardDestination('recordings'))}
      />
    </ScrollView>
  );
}

type DashboardSection = MobileDashboardResponse['cameras'];

function DashboardCard({
  label,
  section,
  onPress,
}: {
  label: string;
  section: DashboardSection;
  onPress(): void;
}) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.card}>
      <Text style={styles.metricLabel}>{label}</Text>
      <Text style={styles.metricValue}>{dashboardTotalLabel(section)}</Text>
      <Text style={styles.summary}>{dashboardSectionSummary(section)}</Text>
      <Text style={styles.completeness}>{section.completeness}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0b1220' },
  content: { padding: 16, paddingBottom: 32 },
  centered: { alignItems: 'center', flex: 1, justifyContent: 'center', padding: 24 },
  stateText: { color: '#64748b', marginTop: 12 },
  errorText: { color: '#b91c1c', fontSize: 16, textAlign: 'center' },
  headingRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  header: { color: '#f8fafc', fontSize: 26, fontWeight: '700' },
  freshness: { color: '#94a3b8', fontSize: 12, marginTop: 4 },
  headerActions: { flexDirection: 'row', gap: 7 },
  headerAction: {
    alignItems: 'center',
    backgroundColor: '#172554',
    borderRadius: 19,
    height: 38,
    justifyContent: 'center',
    width: 38,
  },
  headerActionText: { color: '#fff', fontSize: 17 },
  card: {
    backgroundColor: '#111c2f',
    borderColor: '#23314b',
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 12,
    padding: 16,
  },
  metricLabel: { color: '#cbd5e1', fontSize: 15 },
  metricValue: { color: '#f8fafc', fontSize: 30, fontWeight: '700', marginTop: 8 },
  summary: { color: '#94a3b8', marginTop: 6 },
  completeness: { color: '#60a5fa', fontSize: 12, marginTop: 10, textTransform: 'capitalize' },
  primaryButton: {
    backgroundColor: '#1d4ed8',
    borderRadius: 8,
    marginTop: 16,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  primaryButtonText: { color: '#fff', fontWeight: '600' },
});
