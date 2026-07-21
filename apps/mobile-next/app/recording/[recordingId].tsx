import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import type { MobileRecordingDetail } from '@veyviz/contracts';
import { api } from '../runtime';
import { useMobileSession } from '../../src/providers/SessionProvider';
import { RecordingClipPlayer } from '../../src/features/recordings/RecordingClipPlayer';
import { SecureRecordingThumbnail } from '../../src/features/recordings/SecureRecordingThumbnail';
import {
  displayLocation,
  recordingDetailFromOwner,
  recordingDuration,
  relatedAlertDestination,
  relatedCameraDestination,
} from '../../src/features/recordings/recordingPresentation';

export default function RecordingDetailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ recordingId?: string | string[] }>();
  const recordingId = Array.isArray(params.recordingId)
    ? params.recordingId[0]
    : params.recordingId;
  const session = useMobileSession();
  const [detail, setDetail] = React.useState<MobileRecordingDetail | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const generation = React.useRef(0);

  const load = React.useCallback(async () => {
    if (session.status !== 'authenticated' || !recordingId) {
      setLoading(false);
      setError('This recording cannot be opened.');
      return;
    }
    const current = ++generation.current;
    setLoading(true);
    setError(null);
    const result = await api.getRecordingDetail(session.session, recordingId);
    if (current !== generation.current) return;
    if (!result.ok) {
      setError(detailError(result.error.code));
      setLoading(false);
      return;
    }
    const typed = recordingDetailFromOwner(result.data);
    if (!typed) {
      setError('Recording details are incomplete and cannot be displayed safely.');
      setLoading(false);
      return;
    }
    setDetail(typed);
    setLoading(false);
  }, [recordingId, session]);

  React.useEffect(() => {
    void load();
    return () => {
      generation.current += 1;
    };
  }, [load]);
  if (loading)
    return (
      <Centered>
        <ActivityIndicator color="#45E08D" />
        <Text style={styles.muted}>Loading recording...</Text>
      </Centered>
    );
  if (!detail || session.status !== 'authenticated')
    return (
      <Centered>
        <Text style={styles.error}>{error ?? 'Recording unavailable.'}</Text>
        <Pressable onPress={() => void load()} style={styles.primary}>
          <Text style={styles.primaryText}>Retry</Text>
        </Pressable>
        <Pressable onPress={() => router.back()}>
          <Text style={styles.link}>Go back</Text>
        </Pressable>
      </Centered>
    );

  const canPlay = detail.availability === 'available' || detail.availability === 'partial';
  return (
    <SafeAreaView style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => router.back()}
        >
          <Text style={styles.link}>Back to Recordings</Text>
        </Pressable>
        <Text style={styles.eyebrow}>RECORDING</Text>
        <Text style={styles.title}>{detail.location.cameraName}</Text>
        <Text style={styles.muted}>{displayLocation(detail) || 'Location unavailable'}</Text>
        {canPlay ? (
          <RecordingClipPlayer
            recordingId={detail.recordingId}
            path={detail.clipPath}
            session={session.session}
          />
        ) : (
          <SecureRecordingThumbnail
            recordingId={detail.recordingId}
            path={detail.thumbnailPath}
            session={session.session}
          />
        )}
        <View style={styles.panel}>
          <Info label="Started" value={new Date(detail.startedAt).toLocaleString()} />
          <Info label="Duration" value={recordingDuration(detail)} />
          <Info label="Media" value={availabilityText(detail.availability)} />
        </View>
        <View style={styles.actions}>
          {detail.relationship.alertId ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push(relatedAlertDestination(detail.relationship.alertId!))}
              style={styles.secondary}
            >
              <Text style={styles.secondaryText}>View related alert</Text>
            </Pressable>
          ) : null}
          {detail.relationship.cameraResourceId ? (
            <Pressable
              accessibilityRole="button"
              onPress={() =>
                router.push(relatedCameraDestination(detail.relationship.cameraResourceId))
              }
              style={styles.secondary}
            >
              <Text style={styles.secondaryText}>Open camera</Text>
            </Pressable>
          ) : null}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <SafeAreaView style={[styles.screen, styles.center]}>{children}</SafeAreaView>;
}
function Info({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.info}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue}>{value}</Text>
    </View>
  );
}
function availabilityText(value: MobileRecordingDetail['availability']) {
  if (value === 'available') return 'Available';
  if (value === 'partial') return 'Partial recording';
  if (value === 'denied') return 'Access denied';
  if (value === 'stale') return 'May be outdated';
  return 'Unavailable';
}
function detailError(code: string) {
  if (code === 'HTTP_404') return 'This recording no longer exists.';
  if (code === 'HTTP_401' || code === 'HTTP_403')
    return 'You do not have access to this recording.';
  if (code === 'NETWORK_UNAVAILABLE' || code === 'REQUEST_TIMEOUT' || code === 'HTTP_503')
    return 'The recording service could not be reached.';
  return 'Recording details could not be loaded.';
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#080C10' },
  content: { padding: 18, paddingBottom: 40, gap: 14 },
  center: { alignItems: 'center', justifyContent: 'center', padding: 28, gap: 14 },
  eyebrow: { color: '#45E08D', fontSize: 11, fontWeight: '800', letterSpacing: 1.5, marginTop: 4 },
  title: { color: '#F4F7F8', fontSize: 27, fontWeight: '800' },
  muted: { color: '#96A2AE', textAlign: 'center' },
  link: { color: '#6CF0A6', fontSize: 15, fontWeight: '800' },
  panel: {
    backgroundColor: '#121820',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#202A34',
    padding: 16,
    gap: 13,
  },
  info: { flexDirection: 'row', justifyContent: 'space-between', gap: 20 },
  infoLabel: { color: '#96A2AE' },
  infoValue: { color: '#EDF2F5', flex: 1, textAlign: 'right', fontWeight: '700' },
  actions: { gap: 10 },
  primary: {
    backgroundColor: '#45E08D',
    paddingVertical: 11,
    paddingHorizontal: 20,
    borderRadius: 22,
  },
  primaryText: { color: '#07100B', fontWeight: '800' },
  secondary: {
    borderWidth: 1,
    borderColor: '#34414C',
    padding: 13,
    borderRadius: 12,
    alignItems: 'center',
  },
  secondaryText: { color: '#E4EAEE', fontWeight: '800' },
  error: { color: '#FFB3B3', textAlign: 'center' },
});
