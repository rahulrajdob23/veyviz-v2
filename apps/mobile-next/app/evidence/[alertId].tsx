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
import {
  AlertMediaMessage,
  AlertSection,
  AlertTopBar,
} from '../../src/ui/alerts/AlertPresentationPrimitives';
import { colors, dimensions, radii, spacing, typography } from '../../src/ui/theme';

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
      <View accessibilityLabel="Authorizing evidence" style={styles.centered}>
        <ActivityIndicator color={colors.primary} size="large" />
        <Text style={styles.muted}>Authorizing protected evidence.</Text>
      </View>
    );
  if (state.status === 'error')
    return (
      <View accessibilityLabel="Evidence unavailable" style={styles.centered}>
        <Text style={styles.error}>{state.message}</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => void load()}
          style={({ pressed }) => [styles.button, pressed && styles.pressed]}
        >
          <Text style={styles.buttonText}>Retry</Text>
        </Pressable>
      </View>
    );
  const preview = privatePreviewReference(state.alert);
  const evidenceMessage = evidenceStateMessage(state.alert.evidence);
  const nothingAvailable = !preview && !state.clip && !state.clipError;
  return (
    <ScrollView contentContainerStyle={styles.content} style={styles.container}>
      <AlertTopBar
        onBack={() => router.back()}
        subtitle={state.alert.title}
        title="Evidence Viewer"
      />
      {preview && session.status === 'authenticated' ? (
        <AlertSection title="Still evidence">
          <PrivateAlertImage
            accessibilityLabel={`${state.alert.title} still evidence`}
            alertId={state.alert.alertId}
            path={preview.path}
            session={session.session}
          />
        </AlertSection>
      ) : null}
      {state.clip ? (
        <AlertSection title="Video evidence">
          <PrivateAlertVideo label={state.alert.title} uri={state.clip.uri} />
        </AlertSection>
      ) : null}
      {state.clipError ? (
        <View style={styles.stateCard}>
          <Text style={styles.error}>{state.clipError}</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => void load()}
            style={({ pressed }) => [styles.button, pressed && styles.pressed]}
          >
            <Text style={styles.buttonText}>Retry clip</Text>
          </Pressable>
        </View>
      ) : null}
      {nothingAvailable ? (
        <AlertMediaMessage
          message={evidenceMessage ?? 'No evidence is available for this alert.'}
        />
      ) : null}
      <Text style={styles.privacy}>
        Evidence is authorized for this session and stored only in the app-private temporary cache.
        It is cleared when this viewer closes.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { backgroundColor: colors.surfaceContainerLowest, flex: 1 },
  content: { gap: spacing.md, paddingBottom: spacing.xl },
  centered: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerLowest,
    flex: 1,
    gap: spacing.sm,
    justifyContent: 'center',
    padding: spacing.lg,
  },
  stateCard: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: 1,
    gap: spacing.sm,
    marginHorizontal: spacing.md,
    padding: spacing.md,
  },
  button: {
    alignItems: 'center',
    backgroundColor: colors.primaryContainer,
    borderRadius: radii.lg,
    justifyContent: 'center',
    minHeight: dimensions.actionHeight,
    minWidth: dimensions.minimumTouchTarget * 2,
    paddingHorizontal: spacing.md,
  },
  buttonText: { ...typography.label, color: colors.onPrimaryContainer, fontWeight: '700' },
  muted: { ...typography.body, color: colors.textSecondary, textAlign: 'center' },
  error: { ...typography.bodyLarge, color: colors.error, textAlign: 'center' },
  privacy: {
    ...typography.label,
    color: colors.textSecondary,
    paddingHorizontal: spacing.md,
    textAlign: 'center',
  },
  pressed: { opacity: 0.76 },
});
