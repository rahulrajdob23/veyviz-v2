import React from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as Crypto from 'expo-crypto';
import { api } from '../../../app/runtime';
import { useMobileSession } from '../../providers/SessionProvider';
import { useSelectedScope } from '../../providers/ScopeProvider';
import {
  buildLnprLocationIndex,
  humanizeLnpr,
  lnprFailureMessage,
  lnprVisitDestination,
  presentLnprVisit,
  presentLnprVisitDetail,
  type LnprVisitDetailPresentation,
  type LnprVisitPresentation,
} from '../../features/lnpr/lnprPolicy';
import { SectionHeader, StatusBadge, type OperationalTone } from '../OperationalPrimitives';
import { colors, dimensions, radii, spacing, typography } from '../theme';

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

export function LnprDetailExperience() {
  const router = useRouter();
  const params = useLocalSearchParams<{ visitId?: string | string[] }>();
  const visitId = singleParam(params.visitId)?.trim();
  const session = useMobileSession();
  const scope = useSelectedScope();
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 360 || fontScale >= 1.35;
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
      setState({
        status: 'error',
        message: lnprFailureMessage(detailResult.error, 'This visit is no longer available.'),
      });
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
      setState({ status: 'error', message: 'Complete visit details are temporarily unavailable.' });
      return;
    }
    const history = historyResult.ok
      ? historyResult.data.flatMap((visit) => {
          const row = presentLnprVisit(visit, index);
          return row && row.id !== detail.id ? [row] : [];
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
    )
      return;
    let idempotencyKey = idempotencyKeys.current.get(decision);
    if (!idempotencyKey) {
      idempotencyKey = `lnpr-${Crypto.randomUUID()}`;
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
    return <Centered busy title="Loading plate visit" copy="Fetching authorized visit details." />;
  }
  if (state.status === 'error') {
    return (
      <Centered title="Plate visit unavailable" copy={state.message} onRetry={() => void load()} />
    );
  }

  const detail = state.detail;
  const tone = dispositionTone(detail.disposition ?? detail.status);
  return (
    <View style={styles.screen}>
      <View style={styles.topBar}>
        <Pressable
          accessibilityLabel="Back to plate visits"
          accessibilityRole="button"
          onPress={() => router.back()}
          style={styles.topAction}
        >
          <MaterialIcons color={colors.primary} name="arrow-back" size={24} />
        </Pressable>
        <Text style={styles.topTitle}>PLATE VISIT</Text>
        <View style={styles.topAction} />
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View
          style={[
            styles.hero,
            tone === 'critical'
              ? styles.heroCritical
              : tone === 'warning'
                ? styles.heroWarning
                : null,
          ]}
        >
          <View style={[styles.heroRow, compact && styles.stack]}>
            <View style={styles.plateBox}>
              <Text style={[styles.plate, !detail.plateAvailable && styles.plateUnavailable]}>
                {detail.plate}
              </Text>
            </View>
            <View style={styles.heroStatus}>
              <StatusBadge
                label={humanizeLnpr(
                  detail.disposition ?? detail.status,
                  'VISIT RECORDED',
                ).toUpperCase()}
                tone={tone}
              />
              <Text style={styles.location}>{locationLabel(detail)}</Text>
            </View>
          </View>
        </View>

        <Section title="VISIT SUMMARY">
          <View style={[styles.detailGrid, compact && styles.stack]}>
            <Field label="DETECTED" value={formatTime(detail.occurredAt)} />
            <Field label="DIRECTION" value={humanizeLnpr(detail.direction)} />
            <Field label="VEHICLE" value={detail.vehicle ?? 'Not available'} />
            <Field label="FIRST SEEN" value={formatTime(detail.firstSeenAt)} />
            <Field label="LAST SEEN" value={formatTime(detail.lastSeenAt)} />
          </View>
        </Section>

        <Section title="EVIDENCE">
          {detail.snapshots.map((snapshot) => (
            <EvidenceRow
              key={snapshot.label}
              label={snapshot.label}
              state={snapshotState(snapshot.state)}
              time={snapshot.occurredAt}
              onOpen={snapshot.destination ? () => router.push(snapshot.destination!) : undefined}
            />
          ))}
          {detail.relatedAlert ? (
            <RelatedAction
              label="OPEN RELATED ALERT"
              onPress={() => router.push(detail.relatedAlert!)}
            />
          ) : null}
          {detail.relatedRecording ? (
            <RelatedAction
              label="OPEN RELATED RECORDING"
              onPress={() => router.push(detail.relatedRecording!)}
            />
          ) : null}
        </Section>

        {detail.timeline.length ? (
          <Section title="VISIT TIMELINE">
            {detail.timeline.map((item, index) => (
              <TimelineRow
                key={`${item.status}-${index}`}
                status={item.status}
                time={item.occurredAt}
              />
            ))}
          </Section>
        ) : null}

        {detail.decisions.length ? (
          <Section title="OPERATOR DECISIONS">
            {detail.decisions.map((item, index) => (
              <TimelineRow
                key={`${item.status}-${index}`}
                status={item.status}
                time={item.occurredAt}
              />
            ))}
          </Section>
        ) : null}

        <Section title="RELATED SIGHTINGS">
          {state.history.length ? (
            state.history.map((item) => (
              <Pressable
                accessibilityLabel={`Open related plate visit from ${formatTime(item.occurredAt)}`}
                accessibilityRole="button"
                key={item.id}
                onPress={() => router.push(lnprVisitDestination(item.id))}
                style={({ pressed }) => [styles.historyRow, pressed && styles.pressed]}
              >
                <View style={styles.flex}>
                  <Text style={styles.historyLocation}>{locationLabel(item)}</Text>
                  <Text style={styles.small}>{formatTime(item.occurredAt)}</Text>
                </View>
                <View style={styles.historyDirection}>
                  {item.direction ? (
                    <Text style={styles.small}>{humanizeLnpr(item.direction)}</Text>
                  ) : null}
                  <MaterialIcons color={colors.onSurfaceVariant} name="chevron-right" size={20} />
                </View>
              </Pressable>
            ))
          ) : (
            <Text style={styles.muted}>No additional authorized sightings are available.</Text>
          )}
        </Section>

        {state.canTriage ? (
          <Section title="OPERATOR ACTION">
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
                  accessibilityRole="button"
                  key={value}
                  onPress={() => {
                    setDecision(value);
                    setMutationState({ status: 'idle' });
                  }}
                  style={({ pressed }) => [styles.action, pressed && styles.pressed]}
                >
                  <Text style={styles.actionText}>{label.toUpperCase()}</Text>
                </Pressable>
              ))}
            </View>
          </Section>
        ) : null}

        {mutationState.status === 'saved' ? (
          <Text accessibilityLiveRegion="polite" style={styles.success}>
            {mutationState.message}
          </Text>
        ) : null}
      </ScrollView>

      <DecisionSheet
        decision={decision}
        note={note}
        mutationState={mutationState}
        onCancel={() => setDecision(null)}
        onChangeNote={setNote}
        onConfirm={() => void submitDecision()}
      />
    </View>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <SectionHeader title={title} />
      {children}
    </View>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <Text style={styles.fieldValue}>{value}</Text>
    </View>
  );
}

function EvidenceRow({
  label,
  state,
  time,
  onOpen,
}: {
  label: string;
  state: string;
  time?: string;
  onOpen?: () => void;
}) {
  return (
    <View style={styles.evidenceRow}>
      <View style={styles.flex}>
        <Text style={styles.fieldLabel}>{label.toUpperCase()}</Text>
        <Text style={styles.fieldValue}>{state}</Text>
        {time ? <Text style={styles.small}>{formatTime(time)}</Text> : null}
      </View>
      {onOpen ? (
        <Pressable
          accessibilityLabel={`Open ${label.toLowerCase()}`}
          accessibilityRole="button"
          onPress={onOpen}
          style={styles.evidenceAction}
        >
          <Text style={styles.evidenceActionText}>OPEN</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function RelatedAction({ label, onPress }: { label: string; onPress(): void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.relatedAction, pressed && styles.pressed]}
    >
      <Text style={styles.relatedActionText}>{label}</Text>
      <MaterialIcons color={colors.primary} name="chevron-right" size={20} />
    </Pressable>
  );
}

function TimelineRow({ status, time }: { status: string; time?: string }) {
  return (
    <View style={styles.timelineRow}>
      <View style={styles.timelineDot} />
      <View style={styles.flex}>
        <Text style={styles.fieldValue}>{humanizeLnpr(status)}</Text>
        <Text style={styles.small}>{formatTime(time)}</Text>
      </View>
    </View>
  );
}

function Centered({
  busy,
  title,
  copy,
  onRetry,
}: {
  busy?: boolean;
  title: string;
  copy: string;
  onRetry?: () => void;
}) {
  return (
    <View accessibilityLiveRegion="polite" style={[styles.screen, styles.centered]}>
      {busy ? (
        <ActivityIndicator color={colors.primary} />
      ) : (
        <MaterialIcons color={colors.warning} name="info-outline" size={28} />
      )}
      <Text style={styles.centeredTitle}>{title}</Text>
      <Text style={styles.muted}>{copy}</Text>
      {onRetry ? (
        <Pressable accessibilityRole="button" onPress={onRetry} style={styles.retryButton}>
          <Text style={styles.retryText}>RETRY</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function DecisionSheet(props: {
  decision: Decision | null;
  note: string;
  mutationState:
    | { status: 'idle' }
    | { status: 'saving' }
    | { status: 'error'; message: string }
    | { status: 'saved'; message: string };
  onCancel(): void;
  onChangeNote(value: string): void;
  onConfirm(): void;
}) {
  return (
    <Modal
      animationType="fade"
      onRequestClose={props.onCancel}
      transparent
      visible={Boolean(props.decision)}
    >
      <View style={styles.modalBackdrop}>
        <View style={styles.modalCard}>
          <Text style={styles.modalTitle}>CONFIRM OPERATOR DECISION</Text>
          <Text style={styles.muted}>
            {props.decision ? humanizeLnpr(props.decision) : ''} will be recorded for this visit.
          </Text>
          <TextInput
            accessibilityLabel="Decision note"
            maxLength={1000}
            multiline
            onChangeText={props.onChangeNote}
            placeholder="Optional note"
            placeholderTextColor={colors.outline}
            style={styles.note}
            value={props.note}
          />
          {props.mutationState.status === 'error' ? (
            <Text style={styles.error}>{props.mutationState.message}</Text>
          ) : null}
          <View style={styles.modalActions}>
            <Pressable
              accessibilityRole="button"
              disabled={props.mutationState.status === 'saving'}
              onPress={props.onCancel}
              style={styles.secondary}
            >
              <Text style={styles.secondaryText}>CANCEL</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={props.mutationState.status === 'saving'}
              onPress={props.onConfirm}
              style={styles.primary}
            >
              <Text style={styles.primaryText}>
                {props.mutationState.status === 'saving' ? 'SAVING' : 'CONFIRM'}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function singleParam(value?: string | string[]) {
  return Array.isArray(value) ? value[0] : value;
}

function locationLabel(item: LnprVisitPresentation) {
  return (
    [
      item.location.cameraName,
      item.location.zoneName,
      item.location.floorName,
      item.location.siteName,
    ]
      .filter(Boolean)
      .join(' · ') || 'Location unavailable'
  );
}

function formatTime(value?: string) {
  if (!value) return 'Not available';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : 'Not available';
}

function snapshotState(value: string) {
  return value === 'available'
    ? 'Available through protected evidence'
    : value === 'processing'
      ? 'Processing'
      : value === 'restricted'
        ? 'Restricted'
        : 'Not available';
}

/** Same semantics as the visit list: red for a hit, amber pending, blue standard. */
function dispositionTone(value?: string): OperationalTone {
  const normalized = value?.toLowerCase() ?? '';
  if (normalized.includes('restricted') || normalized.includes('denied')) return 'critical';
  if (normalized.includes('watch') || normalized.includes('escalat')) return 'warning';
  return 'info';
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.surfaceContainerLowest, flex: 1 },
  centered: {
    alignItems: 'center',
    gap: spacing.sm,
    justifyContent: 'center',
    padding: spacing.lg,
  },
  centeredTitle: { ...typography.title, color: colors.onSurface, textAlign: 'center' },
  topBar: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderBottomColor: colors.outlineVariant,
    borderBottomWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.sm,
    minHeight: 56,
  },
  topAction: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    minWidth: dimensions.minimumTouchTarget,
  },
  topTitle: { ...typography.title, color: colors.primary, fontSize: 17 },
  content: {
    alignSelf: 'center',
    gap: spacing.md,
    maxWidth: 680,
    padding: spacing.md,
    paddingBottom: 52,
    width: '100%',
  },
  hero: {
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.primaryContainer,
    borderLeftWidth: 4,
    borderRadius: radii.xl,
    borderWidth: 1,
    padding: spacing.md,
  },
  heroCritical: { borderColor: colors.critical },
  heroWarning: { borderColor: colors.warning },
  heroRow: { alignItems: 'center', flexDirection: 'row', gap: spacing.md },
  stack: { alignItems: 'flex-start', flexDirection: 'column' },
  plateBox: {
    backgroundColor: colors.onSurface,
    borderRadius: radii.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  /** Monospaced so plate characters align vertically during forensic scanning. */
  plate: {
    color: colors.surfaceDim,
    fontFamily: typography.metadata.fontFamily,
    fontSize: 27,
    fontWeight: '700',
    letterSpacing: 1.5,
    lineHeight: 34,
  },
  plateUnavailable: { fontSize: 15, fontStyle: 'italic', letterSpacing: 0, lineHeight: 20 },
  heroStatus: { alignItems: 'flex-start', flex: 1, gap: spacing.xs },
  location: { ...typography.body, color: colors.onSurfaceVariant },
  section: {
    backgroundColor: colors.surfaceContainerLow,
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: 1,
    gap: spacing.sm,
    padding: spacing.md,
  },
  detailGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  field: { flexGrow: 1, minWidth: 140 },
  fieldLabel: { ...typography.label, color: colors.outline, fontSize: 10 },
  fieldValue: { ...typography.body, color: colors.onSurface, fontWeight: '600', marginTop: 2 },
  evidenceRow: {
    alignItems: 'center',
    borderTopColor: colors.borderMuted,
    borderTopWidth: 1,
    flexDirection: 'row',
    gap: spacing.sm,
    justifyContent: 'space-between',
    paddingTop: spacing.sm,
  },
  evidenceAction: {
    borderColor: colors.primary,
    borderRadius: radii.lg,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.sm,
  },
  evidenceActionText: { ...typography.label, color: colors.primary },
  relatedAction: {
    alignItems: 'center',
    borderTopColor: colors.borderMuted,
    borderTopWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: dimensions.minimumTouchTarget,
    paddingTop: spacing.sm,
  },
  relatedActionText: { ...typography.label, color: colors.primary },
  timelineRow: {
    alignItems: 'flex-start',
    borderTopColor: colors.borderMuted,
    borderTopWidth: 1,
    flexDirection: 'row',
    gap: spacing.sm,
    paddingTop: spacing.sm,
  },
  timelineDot: {
    backgroundColor: colors.primary,
    borderRadius: radii.circle,
    height: 8,
    marginTop: 6,
    width: 8,
  },
  historyRow: {
    alignItems: 'center',
    borderTopColor: colors.borderMuted,
    borderTopWidth: 1,
    flexDirection: 'row',
    gap: spacing.sm,
    justifyContent: 'space-between',
    minHeight: dimensions.minimumTouchTarget,
    paddingTop: spacing.sm,
  },
  historyLocation: { ...typography.body, color: colors.onSurface, fontWeight: '600' },
  historyDirection: { alignItems: 'center', flexDirection: 'row', gap: spacing.xs },
  flex: { flex: 1 },
  small: { ...typography.label, color: colors.onSurfaceVariant, fontSize: 10, marginTop: 2 },
  muted: { ...typography.body, color: colors.onSurfaceVariant, textAlign: 'center' },
  actionGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  action: {
    borderColor: colors.outlineVariant,
    borderRadius: radii.lg,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.sm,
  },
  actionText: { ...typography.label, color: colors.onSurface },
  pressed: { opacity: 0.76 },
  success: { ...typography.body, color: colors.success, textAlign: 'center' },
  error: { ...typography.body, color: colors.critical, textAlign: 'center' },
  retryButton: {
    borderColor: colors.primary,
    borderRadius: radii.lg,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.md,
  },
  retryText: { ...typography.label, color: colors.primary },
  modalBackdrop: {
    backgroundColor: colors.scrimStrong,
    flex: 1,
    justifyContent: 'center',
    padding: spacing.lg,
  },
  modalCard: {
    alignSelf: 'center',
    backgroundColor: colors.surfaceContainerLow,
    borderColor: colors.outlineVariant,
    borderRadius: radii.xl,
    borderWidth: 1,
    gap: spacing.md,
    maxWidth: 520,
    padding: spacing.md,
    width: '100%',
  },
  modalTitle: { ...typography.title, color: colors.onSurface, fontSize: 18 },
  note: {
    ...typography.body,
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: 1,
    color: colors.onSurface,
    minHeight: 96,
    padding: spacing.sm,
    textAlignVertical: 'top',
  },
  modalActions: { flexDirection: 'row', gap: spacing.sm, justifyContent: 'flex-end' },
  primary: {
    alignItems: 'center',
    backgroundColor: colors.primaryContainer,
    borderRadius: radii.lg,
    justifyContent: 'center',
    minHeight: dimensions.largeActionHeight,
    paddingHorizontal: spacing.md,
  },
  primaryText: { ...typography.label, color: colors.onPrimaryContainer, fontWeight: '700' },
  secondary: {
    alignItems: 'center',
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: dimensions.largeActionHeight,
    paddingHorizontal: spacing.md,
  },
  secondaryText: { ...typography.label, color: colors.onSurfaceVariant },
});
