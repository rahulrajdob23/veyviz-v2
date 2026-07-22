import React from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import type { MobileAlertDetail } from '@veyviz/contracts';
import { api } from '../runtime';
import { useMobileSession } from '../../src/providers/SessionProvider';
import {
  parseAlertDetail,
  privateClipReference,
  privatePreviewReference,
} from '../../src/features/alerts/alertContracts';
import { PrivateAlertImage } from '../../src/features/alerts/PrivateAlertImage';
import { PrivateAlertVideo } from '../../src/features/alerts/PrivateAlertVideo';
import {
  privateAlertMediaCache,
  type PrivateAlertMedia,
} from '../../src/features/alerts/privateAlertMediaCache';
import { alertFailureMessage, evidenceStateMessage } from '../../src/features/alerts/alertPolicy';

type EvidenceState =
  | { status: 'loading' }
  | { status: 'ready'; alert: MobileAlertDetail; clip?: PrivateAlertMedia; clipError?: string }
  | { status: 'error'; message: string };

export default function EvidenceScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ alertId?: string | string[] }>();
  const alertId = Array.isArray(params.alertId) ? params.alertId[0] : params.alertId;
  const session = useMobileSession();
  const [state, setState] = React.useState<EvidenceState>({ status: 'loading' });
  const sequence = React.useRef(0);

  const load = React.useCallback(async () => {
    if (!alertId || session.status !== 'authenticated') {
      setState({ status: 'error', message: 'This evidence is not available.' });
      return;
    }
    const current = ++sequence.current;
    setState({ status: 'loading' });
    const detailResult = await api.getAlertDetail(session.session, alertId);
    if (current !== sequence.current) return;
    if (!detailResult.ok) {
      setState({ status: 'error', message: alertFailureMessage(detailResult.error) });
      return;
    }
    const alert = parseAlertDetail(detailResult.data);
    if (!alert) {
      setState({ status: 'error', message: 'Complete alert details are temporarily unavailable.' });
      return;
    }
    const clipReference = privateClipReference(alert);
    if (!clipReference) {
      setState({ status: 'ready', alert });
      return;
    }
    const clipResult = await privateAlertMediaCache.load({
      session: session.session,
      alertId,
      kind: 'clip',
      path: clipReference.path,
    });
    if (current !== sequence.current) return;
    setState(
      clipResult.ok
        ? { status: 'ready', alert, clip: clipResult.data }
        : { status: 'ready', alert, clipError: clipResult.error.message },
    );
  }, [alertId, session]);

  React.useEffect(() => {
    void load();
    return () => {
      sequence.current += 1;
      void privateAlertMediaCache.clear();
    };
  }, [load]);

  if (state.status === 'loading')
    return (
      <View style={styles.centered}>
        <ActivityIndicator color="#60a5fa" />
        <Text style={styles.muted}>Authorizing protected evidence.</Text>
      </View>
    );
  if (state.status === 'error')
    return (
      <View style={styles.centered}>
        <Text style={styles.error}>{state.message}</Text>
        <Pressable accessibilityRole="button" onPress={() => void load()} style={styles.button}>
          <Text style={styles.buttonText}>Retry</Text>
        </Pressable>
      </View>
    );
  const preview = privatePreviewReference(state.alert);
  const evidenceMessage = evidenceStateMessage(state.alert.evidence);
  const nothingAvailable = !preview && !state.clip && !state.clipError;
  return (
    <ScrollView contentContainerStyle={styles.content} style={styles.container}>
      <View style={styles.nav}>
        <Pressable accessibilityRole="button" onPress={() => router.back()}>
          <Text style={styles.link}>Back</Text>
        </Pressable>
        <View>
          <Text style={styles.title}>Evidence</Text>
          <Text style={styles.subtitle}>{state.alert.title}</Text>
        </View>
      </View>
      {preview && session.status === 'authenticated' ? (
        <View>
          <Text style={styles.sectionTitle}>Still image</Text>
          <PrivateAlertImage
            accessibilityLabel={`${state.alert.title} still evidence`}
            alertId={state.alert.alertId}
            path={preview.path}
            session={session.session}
          />
        </View>
      ) : null}
      {state.clip ? (
        <View>
          <Text style={styles.sectionTitle}>Video clip</Text>
          <PrivateAlertVideo label={state.alert.title} uri={state.clip.uri} />
        </View>
      ) : null}
      {state.clipError ? (
        <View style={styles.stateCard}>
          <Text style={styles.error}>{state.clipError}</Text>
          <Pressable accessibilityRole="button" onPress={() => void load()} style={styles.button}>
            <Text style={styles.buttonText}>Retry clip</Text>
          </Pressable>
        </View>
      ) : null}
      {nothingAvailable ? (
        <View style={styles.stateCard}>
          <Text style={styles.muted}>
            {evidenceMessage ?? 'No evidence is available for this alert.'}
          </Text>
        </View>
      ) : null}
      <Text style={styles.privacy}>
        Evidence is authorized for this session and stored only in the app-private temporary cache.
        It is cleared when this viewer closes.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { backgroundColor: '#050a13', flex: 1 },
  content: { gap: 18, padding: 16, paddingBottom: 30 },
  centered: {
    alignItems: 'center',
    backgroundColor: '#050a13',
    flex: 1,
    gap: 14,
    justifyContent: 'center',
    padding: 24,
  },
  nav: { alignItems: 'center', flexDirection: 'row', gap: 16 },
  link: { color: '#60a5fa', fontWeight: '700' },
  title: { color: '#f8fafc', fontSize: 22, fontWeight: '800' },
  subtitle: { color: '#94a3b8', marginTop: 2 },
  sectionTitle: { color: '#e2e8f0', fontSize: 16, fontWeight: '700', marginBottom: 9 },
  stateCard: {
    alignItems: 'center',
    backgroundColor: '#111827',
    borderRadius: 10,
    gap: 10,
    padding: 18,
  },
  button: {
    backgroundColor: '#2563eb',
    borderRadius: 9,
    paddingHorizontal: 16,
    paddingVertical: 11,
  },
  buttonText: { color: '#fff', fontWeight: '800' },
  muted: { color: '#94a3b8', textAlign: 'center' },
  error: { color: '#fca5a5', textAlign: 'center' },
  privacy: { color: '#64748b', fontSize: 12, lineHeight: 17, textAlign: 'center' },
});
