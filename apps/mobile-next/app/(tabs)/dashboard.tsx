import React from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import type { MobileDashboardResponse } from '@veyviz/mobile-runtime';
import { api } from '../runtime';
import { useMobileSession } from '../../src/providers/SessionProvider';
import { useSelectedScope } from '../../src/providers/ScopeProvider';
import {
  dashboardDestination,
  dashboardFailureMessage,
  dashboardSectionSummary,
  dashboardTotalLabel,
} from '../../src/features/dashboard/dashboardPolicy';

type DashboardState =
  | { status: 'loading' }
  | { status: 'ready'; data: MobileDashboardResponse }
  | { status: 'error'; message: string };

export default function DashboardScreen() {
  const router = useRouter();
  const session = useMobileSession();
  const scope = useSelectedScope();
  const [state, setState] = React.useState<DashboardState>({ status: 'loading' });

  const load = React.useCallback(async () => {
    if (session.status !== 'authenticated' || !scope.siteId) {
      setState({ status: 'error', message: 'Select a site to load Dashboard data.' });
      return;
    }
    setState({ status: 'loading' });
    const result = await api.getDashboard(session.session, scope.siteId);
    if (!result.ok) {
      setState({ status: 'error', message: dashboardFailureMessage(result.error) });
      return;
    }
    setState({ status: 'ready', data: result.data });
  }, [scope.siteId, session]);

  React.useEffect(() => {
    void load();
  }, [load]);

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
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push(dashboardDestination('analytics'))}
          style={styles.analyticsButton}
        >
          <Text style={styles.analyticsButtonText}>Analytics</Text>
        </Pressable>
      </View>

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
  analyticsButton: {
    backgroundColor: '#1d4ed8',
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  analyticsButtonText: { color: '#fff', fontWeight: '600' },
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
