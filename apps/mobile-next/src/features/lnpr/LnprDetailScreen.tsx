import React from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as Crypto from 'expo-crypto';
import { api } from '../../../app/runtime';
import { useMobileSession } from '../../providers/SessionProvider';
import { useSelectedScope } from '../../providers/ScopeProvider';
import {
  buildLnprLocationIndex,
  humanizeLnpr,
  lnprFailureMessage,
  presentLnprVisit,
  presentLnprVisitDetail,
  type LnprVisitDetailPresentation,
  type LnprVisitPresentation,
} from './lnprPolicy';

type Decision =
  | 'denied_entry'
  | 'authorized_once'
  | 'authorized_by_manager'
  | 'false_read'
  | 'escalated'
  | 'resolved';

type State =
  | { status: 'loading' }
  | {
      status: 'ready';
      detail: LnprVisitDetailPresentation;
      history: LnprVisitPresentation[];
      canTriage: boolean;
    }
  | { status: 'error'; message: string };

export function LnprDetailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ visitId?: string | string[] }>();
  const visitId = singleParam(params.visitId)?.trim();
  const session = useMobileSession();
  const scope = useSelectedScope();
  const [state, setState] = React.useState<State>({ status: 'loading' });
  const [decision, setDecision] = React.useState<Decision | null>(null);
  const [note, setNote] = React.useState('');
  const [mutationState, setMutationState] = React.useState<
    | { status: 'idle' }
    | { status: 'saving' }
    | { status: 'error'; message: string }
    | { status: 'saved'; message: string }
  >({ status: 'idle' });
  const idempotencyKeys = React.useRef(new Map<Decision, string>());
  const requestSequence = React.useRef(0);

  const load = React.useCallback(async () => {
    if (session.status !== 'authenticated' || !scope.siteId || !visitId) {
      setState({ status: 'error', message: 'This plate visit cannot be opened.' });
      return;
    }
    const sequence = ++requestSequence.current;
    setState({ status: 'loading' });
    const [detailResult, historyResult, camerasResult, zonesResult, accessResult] =
      await Promise.all([
        api.getLnprVisitDetail(session.session, visitId),
        api.getVehicleHistory(session.session, visitId, {
          page: 1,
          limit: 20,
          siteId: scope.siteId,
        }),
        api.getCameras(session.session, scope.siteId),
        api.listZones(session.session),
        api.me(session.session),
      ]);
    if (sequence !== requestSequence.current) return;
    if (!detailResult.ok) {
      setState({ status: 'error', message: lnprFailureMessage(detailResult.error) });
      return;
    }
    const index = buildLnprLocationIndex({
      site: scope.sites.find((site) => site.id === scope.siteId),
      cameras: camerasResult.ok ? camerasResult.data : [],
      zones: zonesResult.ok
        ? zonesResult.data.filter((zone) => !zone.siteId || zone.siteId === scope.siteId)
        : [],
    });
    const detail = presentLnprVisitDetail(detailResult.data, index);
    if (!detail) {
      setState({
        status: 'error',
        message: 'Complete visit details are temporarily unavailable.',
      });
      return;
    }
    const history = historyResult.ok
      ? historyResult.data.flatMap((visit) => {
          const row = presentLnprVisit(visit, index);
          return row ? [row] : [];
        })
      : [];
    const canTriage =
      accessResult.ok &&
      [...accessResult.data.permissions, ...accessResult.data.scopedPermissions].includes(
        'lpr.visits.annotate',
      );
    setState({ status: 'ready', detail, history, canTriage });
  }, [scope.siteId, scope.sites, session, visitId]);

  React.useEffect(() => {
    void load();
    return () => {
      requestSequence.current += 1;
    };
  }, [load]);

  const submitDecision = async () => {
    if (
      !decision ||
      !visitId ||
      session.status !== 'authenticated' ||
      mutationState.status === 'saving'
    ) {
      return;
    }
    let idempotencyKey = idempotencyKeys.current.get(decision);
    if (!idempotencyKey) {
      idempotencyKey = 'lnpr-' + Crypto.randomUUID();
      idempotencyKeys.current.set(decision, idempotencyKey);
    }
    setMutationState({ status: 'saving' });
    const result = await api.triageLnprHit(session.session, visitId, {
      decision,
      note: note.trim() || undefined,
      idempotencyKey,
    });
    if (!result.ok) {
      setMutationState({
        status: 'error',
        message:
          result.error.code === 'HTTP_403'
            ? 'Your account cannot make decisions on this visit.'
            : result.error.retryable
              ? 'The decision could not be recorded. Retry to safely reuse the same request.'
              : 'The decision was not accepted.',
      });
      return;
    }
    idempotencyKeys.current.delete(decision);
    setMutationState({
      status: 'saved',
      message: result.data.replayed ? 'Decision already recorded.' : 'Decision recorded.',
    });
    setDecision(null);
    setNote('');
    await load();
  };

  if (state.status === 'loading') {
    return (
      <Centered>
        <ActivityIndicator color="#4FE08C" />
        <Text style={styles.muted}>Loading visit.</Text>
      </Centered>
    );
  }
  if (state.status === 'error') {
    return (
      <Centered>
        <Text style={styles.error}>{state.message}</Text>
        <Pressable accessibilityRole="button" onPress={() => void load()} style={styles.primary}>
          <Text style={styles.primaryText}>Retry</Text>
        </Pressable>
      </Centered>
    );
  }

  const detail = state.detail;
  return (
    <View style={styles.screen}>
      <View style={styles.topBar}>
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={styles.back}>
          <Text style={styles.backText}>Back</Text>
        </Pressable>
        <Text style={styles.topTitle}>Plate visit</Text>
        <View style={styles.back} />
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.hero}>
          <Text style={styles.plate}>{detail.plate}</Text>
          <Text style={styles.status}>{humanizeLnpr(detail.disposition ?? detail.status)}</Text>
          <Text style={styles.location}>
            {[
              detail.location.cameraName,
              detail.location.zoneName,
              detail.location.floorName,
              detail.location.siteName,
            ]
              .filter(Boolean)
              .join(' ? ')}
          </Text>
        </View>

        <Section title="Visit">
          <Field label="Time" value={formatTime(detail.occurredAt)} />
          <Field label="Direction" value={humanizeLnpr(detail.direction)} />
          <Field label="Vehicle" value={detail.vehicle ?? 'Not available'} />
          <Field label="First seen" value={formatTime(detail.firstSeenAt)} />
          <Field label="Last seen" value={formatTime(detail.lastSeenAt)} />
        </Section>

        <Section title="Evidence">
          {detail.snapshots.map((snapshot) => (
            <View key={snapshot.label} style={styles.snapshot}>
              <View>
                <Text style={styles.fieldLabel}>{snapshot.label}</Text>
                <Text style={styles.fieldValue}>{snapshotState(snapshot.state)}</Text>
                {snapshot.occurredAt ? (
                  <Text style={styles.small}>{formatTime(snapshot.occurredAt)}</Text>
                ) : null}
              </View>
              {snapshot.destination ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => router.push(snapshot.destination!)}
                  style={styles.linkButton}
                >
                  <Text style={styles.linkText}>Open evidence</Text>
                </Pressable>
              ) : null}
            </View>
          ))}
          {detail.relatedAlert ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push(detail.relatedAlert!)}
              style={styles.linkButton}
            >
              <Text style={styles.linkText}>Open related alert</Text>
            </Pressable>
          ) : null}
          {detail.relatedRecording ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push(detail.relatedRecording!)}
              style={styles.linkButton}
            >
              <Text style={styles.linkText}>Open related recording</Text>
            </Pressable>
          ) : null}
        </Section>

        {detail.decisions.length ? (
          <Section title="Operator decisions">
            {detail.decisions.map((item, index) => (
              <TimelineRow key={item.status + index} status={item.status} time={item.occurredAt} />
            ))}
          </Section>
        ) : null}

        <Section title="Vehicle history">
          {state.history.length ? (
            state.history.map((item) => (
              <View key={item.id} style={styles.historyRow}>
                <View style={styles.flex}>
                  <Text style={styles.fieldValue}>{formatTime(item.occurredAt)}</Text>
                  <Text style={styles.small}>
                    {[item.location.cameraName, item.location.siteName].filter(Boolean).join(' ? ')}
                  </Text>
                </View>
                <Text style={styles.small}>{humanizeLnpr(item.direction)}</Text>
              </View>
            ))
          ) : (
            <Text style={styles.muted}>No additional history is available.</Text>
          )}
        </Section>

        {state.canTriage ? (
          <Section title="Operator action">
            <View style={styles.actionGrid}>
              {(
                [
                  ['escalated', 'Escalate'],
                  ['resolved', 'Resolve'],
                  ['false_read', 'Mark false read'],
                  ['denied_entry', 'Deny entry'],
                  ['authorized_once', 'Authorize once'],
                  ['authorized_by_manager', 'Manager authorized'],
                ] as const
              ).map(([value, label]) => (
                <Pressable
                  key={value}
                  accessibilityRole="button"
                  onPress={() => {
                    setDecision(value);
                    setMutationState({ status: 'idle' });
                  }}
                  style={styles.action}
                >
                  <Text style={styles.actionText}>{label}</Text>
                </Pressable>
              ))}
            </View>
          </Section>
        ) : null}
        {mutationState.status === 'saved' ? (
          <Text style={styles.success}>{mutationState.message}</Text>
        ) : null}
      </ScrollView>

      <Modal
        animationType="fade"
        transparent
        visible={Boolean(decision)}
        onRequestClose={() => setDecision(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Confirm operator decision</Text>
            <Text style={styles.muted}>
              {decision ? humanizeLnpr(decision) : ''} will be recorded for this visit.
            </Text>
            <TextInput
              accessibilityLabel="Decision note"
              maxLength={1000}
              multiline
              onChangeText={setNote}
              placeholder="Optional note"
              placeholderTextColor="#70808C"
              style={styles.note}
              value={note}
            />
            {mutationState.status === 'error' ? (
              <Text style={styles.error}>{mutationState.message}</Text>
            ) : null}
            <View style={styles.modalActions}>
              <Pressable
                accessibilityRole="button"
                disabled={mutationState.status === 'saving'}
                onPress={() => setDecision(null)}
                style={styles.secondary}
              >
                <Text style={styles.secondaryText}>Cancel</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={mutationState.status === 'saving'}
                onPress={() => void submitDecision()}
                style={styles.primary}
              >
                <Text style={styles.primaryText}>
                  {mutationState.status === 'saving' ? 'Saving' : 'Confirm'}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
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
function Field(props: { label: string; value: string }) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{props.label}</Text>
      <Text style={styles.fieldValue}>{props.value}</Text>
    </View>
  );
}
function TimelineRow(props: { status: string; time?: string }) {
  return (
    <View style={styles.historyRow}>
      <Text style={styles.fieldValue}>{humanizeLnpr(props.status)}</Text>
      <Text style={styles.small}>{formatTime(props.time)}</Text>
    </View>
  );
}
function Centered(props: { children: React.ReactNode }) {
  return <View style={[styles.screen, styles.centered]}>{props.children}</View>;
}
function singleParam(value?: string | string[]) {
  return Array.isArray(value) ? value[0] : value;
}
function formatTime(value?: string) {
  if (!value) return 'Not available';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : 'Not available';
}
function snapshotState(value: string) {
  return value === 'available'
    ? 'Available through related evidence'
    : value === 'processing'
      ? 'Processing'
      : value === 'restricted'
        ? 'Restricted'
        : 'Not available';
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#080C10' },
  centered: { alignItems: 'center', justifyContent: 'center', gap: 12, padding: 25 },
  topBar: {
    alignItems: 'center',
    borderBottomColor: '#202B33',
    borderBottomWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  back: { minWidth: 52, paddingVertical: 6 },
  backText: { color: '#66E9A0', fontWeight: '800' },
  topTitle: { color: '#F2F6F7', fontSize: 17, fontWeight: '800' },
  content: { gap: 13, padding: 16, paddingBottom: 38 },
  hero: {
    backgroundColor: '#111920',
    borderColor: '#26343D',
    borderRadius: 16,
    borderWidth: 1,
    gap: 5,
    padding: 17,
  },
  plate: { color: '#F4F7F8', fontSize: 30, fontWeight: '900', letterSpacing: 1.5 },
  status: { color: '#69EBA2', fontSize: 12, fontWeight: '800' },
  location: { color: '#A7B2BA', fontSize: 13 },
  section: {
    backgroundColor: '#111920',
    borderColor: '#26343D',
    borderRadius: 14,
    borderWidth: 1,
    gap: 10,
    padding: 14,
  },
  sectionTitle: { color: '#EFF4F6', fontSize: 16, fontWeight: '900' },
  field: { flexDirection: 'row', justifyContent: 'space-between', gap: 15 },
  fieldLabel: { color: '#8997A2', fontSize: 12 },
  fieldValue: { color: '#E6ECEF', flexShrink: 1, fontWeight: '700', textAlign: 'right' },
  small: { color: '#8997A2', fontSize: 11 },
  snapshot: {
    alignItems: 'center',
    borderTopColor: '#26343D',
    borderTopWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: 10,
  },
  linkButton: {
    alignSelf: 'flex-start',
    borderColor: '#3D7858',
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  linkText: { color: '#70EDA7', fontWeight: '800' },
  historyRow: {
    alignItems: 'center',
    borderTopColor: '#26343D',
    borderTopWidth: 1,
    flexDirection: 'row',
    gap: 12,
    justifyContent: 'space-between',
    paddingTop: 9,
  },
  flex: { flex: 1 },
  actionGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  action: {
    borderColor: '#3A4954',
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  actionText: { color: '#D8E0E5', fontWeight: '700' },
  success: { color: '#70EDA7', textAlign: 'center' },
  error: { color: '#FFB3B3', textAlign: 'center' },
  muted: { color: '#96A3AD', textAlign: 'center' },
  modalBackdrop: {
    backgroundColor: 'rgba(0,0,0,0.72)',
    flex: 1,
    justifyContent: 'center',
    padding: 22,
  },
  modalCard: {
    backgroundColor: '#121A21',
    borderColor: '#30404B',
    borderRadius: 16,
    borderWidth: 1,
    gap: 12,
    padding: 18,
  },
  modalTitle: { color: '#F2F6F7', fontSize: 19, fontWeight: '900' },
  note: {
    borderColor: '#33434E',
    borderRadius: 10,
    borderWidth: 1,
    color: '#F1F5F6',
    minHeight: 80,
    padding: 11,
    textAlignVertical: 'top',
  },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 9 },
  primary: {
    backgroundColor: '#45DE8A',
    borderRadius: 9,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  primaryText: { color: '#062013', fontWeight: '900' },
  secondary: {
    borderColor: '#3A4954',
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  secondaryText: { color: '#D8E0E5', fontWeight: '800' },
});
