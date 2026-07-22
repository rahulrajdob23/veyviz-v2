import React from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import type { MobileAlertDetail } from '@veyviz/contracts';
import { api } from '../runtime';
import { useMobileSession } from '../../src/providers/SessionProvider';
import {
  parseAlertDetail,
  privatePreviewReference,
} from '../../src/features/alerts/alertContracts';
import { PrivateAlertImage } from '../../src/features/alerts/PrivateAlertImage';
import { privateAlertMediaCache } from '../../src/features/alerts/privateAlertMediaCache';
import {
  alertFailureMessage,
  alertLiveDestination,
  createAcknowledgeIdempotencyKey,
  evidenceDestination,
  evidenceStateMessage,
  formatAlertTime,
  locationLabel,
  relatedRecordingDestination,
} from '../../src/features/alerts/alertPolicy';

type DetailState =
  | { status: 'loading' }
  | { status: 'ready'; alert: MobileAlertDetail }
  | { status: 'error'; message: string };

export default function AlertDetailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ alertId?: string | string[] }>();
  const alertId = Array.isArray(params.alertId) ? params.alertId[0] : params.alertId;
  const session = useMobileSession();
  const [state, setState] = React.useState<DetailState>({ status: 'loading' });
  const [acknowledging, setAcknowledging] = React.useState(false);
  const [acknowledgeError, setAcknowledgeError] = React.useState<string | null>(null);
  const idempotencyKey = React.useRef<string | undefined>(undefined);
  const sequence = React.useRef(0);
  const mediaScopeKey =
    session.status === 'authenticated'
      ? `${session.session.tenantId ?? ''}:${session.session.principalId ?? session.session.sessionId ?? ''}`
      : 'signed-out';

  React.useEffect(() => {
    void privateAlertMediaCache.clear();
    return () => {
      void privateAlertMediaCache.clear();
    };
  }, [mediaScopeKey]);

  const load = React.useCallback(async () => {
    if (!alertId || session.status !== 'authenticated') {
      setState({ status: 'error', message: 'This alert is not available.' });
      return;
    }
    const current = ++sequence.current;
    setState({ status: 'loading' });
    const result = await api.getAlertDetail(session.session, alertId);
    if (current !== sequence.current) return;
    if (!result.ok) {
      setState({ status: 'error', message: alertFailureMessage(result.error) });
      return;
    }
    const parsed = parseAlertDetail(result.data);
    setState(
      parsed
        ? { status: 'ready', alert: parsed }
        : { status: 'error', message: 'Complete alert details are temporarily unavailable.' },
    );
  }, [alertId, session]);

  React.useEffect(() => {
    void load();
    return () => {
      sequence.current += 1;
    };
  }, [load]);

  const acknowledge = async () => {
    if (
      state.status !== 'ready' ||
      session.status !== 'authenticated' ||
      state.alert.status !== 'open'
    )
      return;
    setAcknowledging(true);
    setAcknowledgeError(null);
    try {
      const key = idempotencyKey.current ?? createAcknowledgeIdempotencyKey(state.alert.alertId);
      idempotencyKey.current = key;
      const result = await api.acknowledgeAlert(session.session, state.alert.alertId, {
        idempotencyKey: key,
      });
      if (!result.ok) {
        setAcknowledgeError(alertFailureMessage(result.error));
        return;
      }
      idempotencyKey.current = undefined;
      await load();
    } catch {
      setAcknowledgeError('This alert could not be acknowledged securely. Try again.');
    } finally {
      setAcknowledging(false);
    }
  };

  if (state.status === 'loading') return <StateView loading message="Loading alert details." />;
  if (state.status === 'error')
    return <StateView message={state.message} onRetry={() => void load()} />;
  const alert = state.alert;
  const preview = privatePreviewReference(alert);
  const evidenceMessage = evidenceStateMessage(alert.evidence);
  const recording = relatedRecordingDestination(alert);
  return (
    <ScrollView contentContainerStyle={styles.content} style={styles.container}>
      <View style={styles.nav}>
        <Pressable accessibilityRole="button" onPress={() => router.back()}>
          <Text style={styles.link}>Back</Text>
        </Pressable>
        <Text style={styles.navTitle}>Alert Detail</Text>
      </View>
      <View style={styles.headerCard}>
        <View style={styles.titleRow}>
          <Text style={styles.title}>{alert.title}</Text>
          <Text style={[styles.badge, severityStyle(alert.severity)]}>
            {alert.severity.toUpperCase()}
          </Text>
        </View>
        <Text style={styles.status}>
          {humanize(alert.status)} / {formatAlertTime(alert.occurredAt)}
        </Text>
      </View>
      {preview && session.status === 'authenticated' ? (
        <PrivateAlertImage
          accessibilityLabel={`${alert.title} still evidence`}
          alertId={alert.alertId}
          path={preview.path}
          session={session.session}
        />
      ) : evidenceMessage ? (
        <View style={styles.evidenceState}>
          <Text style={styles.muted}>{evidenceMessage}</Text>
        </View>
      ) : null}
      {(alert.evidence.hasStill || alert.evidence.hasClip) &&
      alert.evidence.state === 'available' ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push(evidenceDestination(alert.alertId))}
          style={styles.primary}
        >
          <Text style={styles.primaryText}>View evidence</Text>
        </Pressable>
      ) : null}
      <Section title="Location">
        <Row label="Camera" value={alert.location.cameraName} />
        {alert.location.siteName ? <Row label="Site" value={alert.location.siteName} /> : null}
        {alert.location.floorName ? <Row label="Floor" value={alert.location.floorName} /> : null}
        {alert.location.zoneName ? <Row label="Zone" value={alert.location.zoneName} /> : null}
      </Section>
      {alert.description ? (
        <Section title="Details">
          <Text style={styles.body}>{alert.description}</Text>
        </Section>
      ) : null}
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push(alertLiveDestination(alert))}
        style={styles.secondary}
      >
        <Text style={styles.secondaryText}>Open Live - {alert.location.cameraName}</Text>
      </Pressable>
      {recording ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push(recording)}
          style={styles.secondary}
        >
          <Text style={styles.secondaryText}>Open Related Recording</Text>
        </Pressable>
      ) : null}
      {alert.status === 'open' ? (
        <Pressable
          accessibilityRole="button"
          disabled={acknowledging}
          onPress={() => void acknowledge()}
          style={[styles.primary, acknowledging && styles.disabled]}
        >
          <Text style={styles.primaryText}>
            {acknowledging ? 'Acknowledging...' : 'Acknowledge'}
          </Text>
        </Pressable>
      ) : (
        <Text accessibilityLabel="Alert acknowledged state" style={styles.acknowledged}>
          This alert is {alert.status}.
        </Text>
      )}
      {acknowledgeError ? (
        <Text accessibilityLiveRegion="polite" style={styles.error}>
          {acknowledgeError}
        </Text>
      ) : null}
      {locationLabel(alert) ? <Text style={styles.scope}>{locationLabel(alert)}</Text> : null}
    </ScrollView>
  );
}

function StateView(props: { loading?: boolean; message: string; onRetry?(): void }) {
  return (
    <View style={styles.centered}>
      {props.loading ? <ActivityIndicator color="#2563eb" /> : null}
      <Text style={props.loading ? styles.muted : styles.error}>{props.message}</Text>
      {props.onRetry ? (
        <Pressable accessibilityRole="button" onPress={props.onRetry} style={styles.primary}>
          <Text style={styles.primaryText}>Retry</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
function Section(props: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{props.title}</Text>
      {props.children}
    </View>
  );
}
function Row(props: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{props.label}</Text>
      <Text style={styles.value}>{props.value}</Text>
    </View>
  );
}
function humanize(value: string) {
  return value.replace(/[_-]+/g, ' ').replace(/^./, (letter) => letter.toUpperCase());
}
function severityStyle(severity: MobileAlertDetail['severity']) {
  return severity === 'critical'
    ? styles.critical
    : severity === 'high'
      ? styles.high
      : severity === 'medium'
        ? styles.medium
        : styles.low;
}

const styles = StyleSheet.create({
  container: { backgroundColor: '#f8fafc', flex: 1 },
  content: { gap: 13, padding: 16, paddingBottom: 32 },
  centered: { alignItems: 'center', flex: 1, gap: 14, justifyContent: 'center', padding: 24 },
  nav: { alignItems: 'center', flexDirection: 'row', gap: 16 },
  navTitle: { color: '#0f172a', fontSize: 20, fontWeight: '800' },
  link: { color: '#2563eb', fontWeight: '700' },
  headerCard: {
    backgroundColor: '#fff',
    borderColor: '#e2e8f0',
    borderRadius: 12,
    borderWidth: 1,
    padding: 15,
  },
  titleRow: { alignItems: 'flex-start', flexDirection: 'row', gap: 10 },
  title: { color: '#0f172a', flex: 1, fontSize: 23, fontWeight: '800' },
  status: { color: '#64748b', marginTop: 8 },
  badge: {
    borderRadius: 12,
    fontSize: 10,
    fontWeight: '800',
    overflow: 'hidden',
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  critical: { backgroundColor: '#fee2e2', color: '#991b1b' },
  high: { backgroundColor: '#ffedd5', color: '#9a3412' },
  medium: { backgroundColor: '#fef3c7', color: '#92400e' },
  low: { backgroundColor: '#e0f2fe', color: '#075985' },
  evidenceState: {
    alignItems: 'center',
    aspectRatio: 16 / 9,
    backgroundColor: '#e2e8f0',
    borderRadius: 10,
    justifyContent: 'center',
    padding: 18,
  },
  section: {
    backgroundColor: '#fff',
    borderColor: '#e2e8f0',
    borderRadius: 12,
    borderWidth: 1,
    gap: 9,
    padding: 15,
  },
  sectionTitle: { color: '#0f172a', fontSize: 17, fontWeight: '800' },
  row: { flexDirection: 'row', justifyContent: 'space-between' },
  label: { color: '#64748b' },
  value: { color: '#0f172a', flex: 1, fontWeight: '600', marginLeft: 18, textAlign: 'right' },
  body: { color: '#334155', lineHeight: 21 },
  timelineDot: { backgroundColor: '#2563eb', borderRadius: 5, height: 10, width: 10 },
  primary: { alignItems: 'center', backgroundColor: '#2563eb', borderRadius: 10, padding: 13 },
  primaryText: { color: '#fff', fontWeight: '800' },
  secondary: {
    alignItems: 'center',
    backgroundColor: '#fff',
    borderColor: '#2563eb',
    borderRadius: 10,
    borderWidth: 1,
    padding: 13,
  },
  secondaryText: { color: '#1d4ed8', fontWeight: '700' },
  disabled: { opacity: 0.55 },
  acknowledged: { color: '#166534', fontWeight: '700', textAlign: 'center' },
  muted: { color: '#64748b', textAlign: 'center' },
  error: { color: '#b91c1c', textAlign: 'center' },
  scope: { color: '#94a3b8', fontSize: 12, textAlign: 'center' },
});
