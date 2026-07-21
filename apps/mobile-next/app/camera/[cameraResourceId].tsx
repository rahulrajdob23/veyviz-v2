import React from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { api } from '../runtime';
import { useMobileSession } from '../../src/providers/SessionProvider';
import { useSelectedScope } from '../../src/providers/ScopeProvider';
import {
  cameraAlertDestination,
  cameraDetailFailureMessage,
  cameraLiveDestination,
  cameraLiveStateLabel,
  cameraRecordingDestination,
  cameraSummaryFromOwner,
  compactCameraHealth,
  exactCanonicalCameraFilter,
  type CameraDetailSummary,
} from '../../src/features/camera/cameraDetailPolicy';
import {
  recentAlertFromOwner,
  recentRecordingFromOwner,
  type CameraRecentAlert,
  type CameraRecentRecording,
} from '../../src/features/camera/cameraRelatedItems';

type RelatedState<T> =
  | { status: 'available'; rows: T[] }
  | { status: 'empty' | 'denied' | 'unavailable'; rows: [] };

type CameraScreenState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | {
      status: 'ready';
      camera: CameraDetailSummary;
      alerts: RelatedState<CameraRecentAlert>;
      recordings: RelatedState<CameraRecentRecording>;
    };

export default function CameraDetailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ cameraResourceId?: string | string[] }>();
  const session = useMobileSession();
  const scope = useSelectedScope();
  const cameraResourceId = firstParam(params.cameraResourceId);
  const [state, setState] = React.useState<CameraScreenState>({ status: 'loading' });

  const load = React.useCallback(async () => {
    if (session.status !== 'authenticated' || !cameraResourceId) {
      setState({ status: 'error', message: 'This camera could not be opened.' });
      return;
    }
    setState({ status: 'loading' });
    const detailResult = await api.getCameraDetail(session.session, cameraResourceId);
    if (!detailResult.ok) {
      setState({ status: 'error', message: cameraDetailFailureMessage(detailResult.error) });
      return;
    }
    const camera = cameraSummaryFromOwner(detailResult.data, cameraResourceId);
    if (!camera) {
      setState({ status: 'error', message: 'Camera details are temporarily unavailable.' });
      return;
    }

    const exactFilter = exactCanonicalCameraFilter(camera.identity.resourceId);
    const [alertsResult, recordingsResult] = await Promise.all([
      api.getAlerts(session.session, scope.siteId ?? undefined, 1, exactFilter),
      camera.capabilities.recordings
        ? api.getRecordings(session.session, {
            siteId: scope.siteId ?? undefined,
            ...exactFilter,
            page: 1,
            limit: 10,
          })
        : Promise.resolve(null),
    ]);
    setState({
      status: 'ready',
      camera,
      alerts: relatedState(
        alertsResult,
        alertsResult.ok ? alertsResult.data.map(recentAlertFromOwner).filter(isPresent) : [],
      ),
      recordings:
        recordingsResult === null
          ? { status: 'unavailable', rows: [] }
          : relatedState(
              recordingsResult,
              recordingsResult.ok
                ? recordingsResult.data.map(recentRecordingFromOwner).filter(isPresent)
                : [],
            ),
    });
  }, [cameraResourceId, scope.siteId, session]);

  React.useEffect(() => {
    void load();
  }, [load]);

  if (state.status === 'loading') {
    return (
      <View accessibilityLabel="Loading camera details" style={styles.centered}>
        <ActivityIndicator size="large" color="#2563eb" />
        <Text style={styles.loadingText}>Loading camera details.</Text>
      </View>
    );
  }
  if (state.status === 'error') {
    return (
      <View accessibilityLabel="Camera details unavailable" style={styles.centered}>
        <Text style={styles.errorText}>{state.message}</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => void load()}
          style={styles.primaryButton}
        >
          <Text style={styles.primaryButtonText}>Retry</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.back()}
          style={styles.textButton}
        >
          <Text style={styles.textButtonText}>Back</Text>
        </Pressable>
      </View>
    );
  }

  const { camera } = state;
  const selectedSiteName = scope.sites.find((site) => site.id === scope.siteId)?.name;
  const siteName = camera.location.siteName ?? selectedSiteName;
  const health = compactCameraHealth(camera.state);
  return (
    <ScrollView contentContainerStyle={styles.content} style={styles.screen}>
      <View style={styles.headerRow}>
        <Pressable
          accessibilityLabel="Back"
          accessibilityRole="button"
          onPress={() => router.back()}
          style={styles.backButton}
        >
          <Text style={styles.backButtonText}>Back</Text>
        </Pressable>
        <View style={styles.titleBlock}>
          <Text accessibilityRole="header" style={styles.title}>
            {camera.location.cameraName}
          </Text>
          {[siteName, camera.location.floorName, camera.location.zoneName]
            .filter(Boolean)
            .map((label) => (
              <Text key={label} style={styles.location}>
                {label}
              </Text>
            ))}
        </View>
      </View>

      <View style={styles.statusCard}>
        <View>
          <Text style={styles.eyebrow}>LIVE STATE</Text>
          <Text style={styles.liveState}>{cameraLiveStateLabel(camera.state)}</Text>
        </View>
        {camera.capabilities.live ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push(cameraLiveDestination(camera.identity.resourceId))}
            style={styles.primaryButton}
          >
            <Text style={styles.primaryButtonText}>Open Live</Text>
          </Pressable>
        ) : null}
      </View>

      <SectionTitle title="Camera health" />
      <View style={styles.card}>
        {health.map((row, index) => (
          <View
            key={row.label}
            style={[styles.healthRow, index === health.length - 1 && styles.lastRow]}
          >
            <Text style={styles.rowLabel}>{row.label}</Text>
            <Text style={row.tone === 'warning' ? styles.warningValue : styles.rowValue}>
              {row.value}
            </Text>
          </View>
        ))}
      </View>

      <SectionTitle
        action="View all"
        onAction={() => router.push(cameraAlertDestination(camera.identity.resourceId))}
        title="Recent alerts"
      />
      <RelatedAlerts state={state.alerts} />

      {camera.capabilities.recordings ? (
        <>
          <SectionTitle
            action="View all"
            onAction={() => router.push(cameraRecordingDestination(camera.identity.resourceId))}
            title="Recordings"
          />
          <RelatedRecordings state={state.recordings} />
        </>
      ) : null}
    </ScrollView>
  );
}

function RelatedAlerts({ state }: { state: RelatedState<CameraRecentAlert> }) {
  if (state.status !== 'available') return <RelatedMessage kind={state.status} noun="alerts" />;
  return (
    <View style={styles.card}>
      {state.rows.slice(0, 5).map((alert, index) => (
        <View
          key={alert.alertId}
          style={[
            styles.relatedRow,
            index === Math.min(state.rows.length, 5) - 1 && styles.lastRow,
          ]}
        >
          <View style={styles.relatedText}>
            <Text numberOfLines={2} style={styles.relatedTitle}>
              {alert.title}
            </Text>
            <Text style={styles.relatedMeta}>{formatTime(alert.occurredAt)}</Text>
          </View>
          <Text style={styles.severity}>{alert.severity.toUpperCase()}</Text>
        </View>
      ))}
    </View>
  );
}

function RelatedRecordings({ state }: { state: RelatedState<CameraRecentRecording> }) {
  if (state.status !== 'available') return <RelatedMessage kind={state.status} noun="recordings" />;
  return (
    <View style={styles.card}>
      {state.rows.slice(0, 5).map((recording, index) => (
        <View
          key={recording.recordingId}
          style={[
            styles.relatedRow,
            index === Math.min(state.rows.length, 5) - 1 && styles.lastRow,
          ]}
        >
          <View style={styles.relatedText}>
            <Text style={styles.relatedTitle}>Camera recording</Text>
            <Text style={styles.relatedMeta}>{formatTime(recording.startedAt)}</Text>
          </View>
          <Text style={styles.rowValue}>
            {recording.availability === 'available' ? 'Available' : 'Processing'}
          </Text>
        </View>
      ))}
    </View>
  );
}

function RelatedMessage({
  kind,
  noun,
}: {
  kind: 'empty' | 'denied' | 'unavailable';
  noun: string;
}) {
  const message =
    kind === 'empty'
      ? `No recent ${noun}.`
      : kind === 'denied'
        ? `${sentenceCase(noun)} are not available for this account.`
        : `${sentenceCase(noun)} are temporarily unavailable.`;
  return <Text style={styles.sectionMessage}>{message}</Text>;
}

function SectionTitle({
  title,
  action,
  onAction,
}: {
  title: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <View style={styles.sectionTitleRow}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>
        {title}
      </Text>
      {action && onAction ? (
        <Pressable accessibilityRole="button" onPress={onAction}>
          <Text style={styles.link}>{action}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function relatedState<T>(
  result: { ok: boolean; error?: { code: string } },
  rows: T[],
): RelatedState<T> {
  if (result.ok) return rows.length ? { status: 'available', rows } : { status: 'empty', rows: [] };
  return result.error?.code === 'HTTP_401' || result.error?.code === 'HTTP_403'
    ? { status: 'denied', rows: [] }
    : { status: 'unavailable', rows: [] };
}

function firstParam(value: string | string[] | undefined): string | undefined {
  const item = Array.isArray(value) ? value[0] : value;
  return item?.trim() || undefined;
}

function isPresent<T>(value: T | undefined): value is T {
  return value !== undefined;
}

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : 'Time unavailable';
}

function sentenceCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

const styles = StyleSheet.create({
  screen: { backgroundColor: '#f4f7fb', flex: 1 },
  content: { padding: 16, paddingBottom: 40 },
  centered: {
    alignItems: 'center',
    backgroundColor: '#f4f7fb',
    flex: 1,
    justifyContent: 'center',
    padding: 24,
  },
  loadingText: { color: '#64748b', marginTop: 12 },
  errorText: { color: '#991b1b', fontSize: 16, lineHeight: 23, textAlign: 'center' },
  headerRow: { alignItems: 'flex-start', flexDirection: 'row', paddingBottom: 18, paddingTop: 6 },
  backButton: {
    borderColor: '#cbd5e1',
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  backButtonText: { color: '#1e3a8a', fontWeight: '700' },
  titleBlock: { flex: 1, marginLeft: 14 },
  title: { color: '#0f172a', fontSize: 24, fontWeight: '800', lineHeight: 30 },
  location: { color: '#64748b', fontSize: 14, marginTop: 2 },
  statusCard: {
    alignItems: 'center',
    backgroundColor: '#0f172a',
    borderRadius: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    padding: 18,
  },
  eyebrow: { color: '#93c5fd', fontSize: 11, fontWeight: '800', letterSpacing: 1 },
  liveState: { color: '#f8fafc', fontSize: 21, fontWeight: '800', marginTop: 4 },
  primaryButton: {
    backgroundColor: '#2563eb',
    borderRadius: 10,
    marginTop: 14,
    paddingHorizontal: 16,
    paddingVertical: 11,
  },
  primaryButtonText: { color: '#fff', fontWeight: '800' },
  textButton: { marginTop: 8, paddingHorizontal: 16, paddingVertical: 10 },
  textButtonText: { color: '#1d4ed8', fontWeight: '700' },
  sectionTitleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 9,
    marginTop: 24,
  },
  sectionTitle: { color: '#0f172a', fontSize: 18, fontWeight: '800' },
  link: { color: '#1d4ed8', fontWeight: '700', padding: 4 },
  card: {
    backgroundColor: '#fff',
    borderColor: '#e2e8f0',
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 16,
  },
  healthRow: {
    alignItems: 'center',
    borderBottomColor: '#e2e8f0',
    borderBottomWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 50,
  },
  lastRow: { borderBottomWidth: 0 },
  rowLabel: { color: '#64748b' },
  rowValue: { color: '#0f172a', fontWeight: '700' },
  warningValue: { color: '#b45309', fontWeight: '800' },
  relatedRow: {
    alignItems: 'center',
    borderBottomColor: '#e2e8f0',
    borderBottomWidth: 1,
    flexDirection: 'row',
    minHeight: 68,
    paddingVertical: 10,
  },
  relatedText: { flex: 1, paddingRight: 12 },
  relatedTitle: { color: '#0f172a', fontSize: 15, fontWeight: '700' },
  relatedMeta: { color: '#64748b', fontSize: 13, marginTop: 4 },
  severity: { color: '#475569', fontSize: 11, fontWeight: '800' },
  sectionMessage: {
    backgroundColor: '#fff',
    borderColor: '#e2e8f0',
    borderRadius: 14,
    borderWidth: 1,
    color: '#64748b',
    padding: 16,
  },
});
