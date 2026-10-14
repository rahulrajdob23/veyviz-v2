// apps/mobile/src/redesign-v2/insights/VehicleVisitDetailScreen.tsx
//
// F6 Vehicle visit detail. Copy is verbatim from
// docs/superpowers/specs/2026-07-27-veyviz-mobile-v2-design-copy.md, section
// "## F6 Vehicle visit detail", with one deliberate omission: the design's
// "Detected today · matched in 0.4s" line has no corresponding field on
// CanonicalLprVisit (services/canonicalModels.ts) - there is no match-latency
// or match-confidence value the server ever sends - so it is left out rather
// than fabricated. Missing contract: a match-confidence/latency field, if the
// product wants this line back.
import React, { useContext, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, findNodeHandle, Image, Modal, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import type { MobileLnprTriageInput } from '../../services/veyvizPorts';
import { useModalAnimationType } from '../state/ReduceMotionContext';

import {
  AppShell,
  ResourceBoundary,
  SecondaryButton,
  SectionHeader,
  StatusPill,
} from '../design-system/components';
import { useTheme } from '../design-system/theme';
import { useServices } from '../state/ServicesContext';
import { formatLnprOccurredAt } from './lnprProjection';
import { presentDisposition } from './LnprListScreen';
import { useVehicleVisitDetail, type VehicleVisitDetailModel } from './useVehicleVisitDetail';

// The design makes a photo the first thing on this screen, and until now none
// ever arrived. LNPR snapshots cross the wire as a media *state* and an opaque
// owner reference - no URL, no bytes - and mobile-experience has no route that
// serves one. The exception is a visit linked to an alert: that alert's preview
// is already an approved, authenticated endpoint and is already wired for the
// Alerts tab, so the same runtime serves it here rather than a second download
// path being invented. Every entry re-authorises, and the file lands in the
// app's private evidence directory with a five-minute life
// (services/mobileAlertEvidenceRuntime.ts) - a vehicle photo is never left
// anywhere the owner did not ask for it, and the plate never appears in the
// request, in a URL, or in any message this returns.
function useVisitPhoto(alertRef: string | null, active: boolean) {
  const services = useServices();
  const [uri, setUri] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setUri(null);
    // No linked alert, or a snapshot owned by recordings, means there is no
    // endpoint that can answer - so nothing is attempted and nothing is claimed.
    if (!active || !alertRef || !services.evidenceRuntime) return undefined;
    let cancelled = false;
    setFailed(false);
    services.evidenceRuntime
      .loadPreview({ session: services.session, alertId: alertRef })
      .then((result) => {
        if (cancelled) return;
        if (result.ok) setUri(result.data.uri);
        // A refused preview (the linked alert is outside this account's camera
        // scope) is a missing photo, not a broken screen: the text below still
        // explains where the evidence stands.
        else setFailed(true);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [active, alertRef, services]);

  return { uri, failed };
}

export function VehicleVisitDetailScreen({
  visitId,
  onBack,
  onOpenEvidence,
  onOpenRelatedAlert,
  onReauthenticate,
  photoActive = true,
}: {
  visitId: string;
  onBack: () => void;
  onOpenEvidence: (visitId: string) => void;
  // The alertRef is an opaque id, per lnprProjection.ts's own rule for it -
  // it is only ever handed to navigation, never rendered.
  onOpenRelatedAlert: (alertRef: string) => void;
  onReauthenticate?: () => void;
  photoActive?: boolean;
}) {
  const theme = useTheme();
  const state = useVehicleVisitDetail(visitId);

  return (
    <AppShell onBack={onBack} title="Vehicle visit">
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
        <ResourceBoundary
          emptyBody="There is nothing to show for this vehicle visit yet."
          emptyTitle="No visit details"
          onReauthenticate={onReauthenticate}
          onRetry={state.reload}
          state={state}
        >
          {(model) => (
            <VehicleVisitDetailBody
              model={model}
              onOpenEvidence={() => onOpenEvidence(visitId)}
              onOpenRelatedAlert={onOpenRelatedAlert}
              photoActive={photoActive}
              onLoadMoreHistory={state.loadMoreHistory}
              historyLoading={state.refreshing}
              onRecorded={state.reload}
            />
          )}
        </ResourceBoundary>
      </ScrollView>
    </AppShell>
  );
}

function VehicleVisitDetailBody({
  model,
  onOpenEvidence,
  onOpenRelatedAlert,
  photoActive,
  onLoadMoreHistory,
  historyLoading,
  onRecorded,
}: {
  model: VehicleVisitDetailModel;
  onOpenEvidence: () => void;
  onOpenRelatedAlert: (alertRef: string) => void;
  photoActive: boolean;
  onLoadMoreHistory: () => void;
  historyLoading: boolean;
  onRecorded: () => void;
}) {
  const services = useServices();
  const theme = useTheme();
  const disposition = presentDisposition(model.disposition);
  const time = formatLnprOccurredAt(model.occurredAt);
  const direction = model.direction && model.direction.toLowerCase() !== 'unknown' ? model.direction : 'Direction unknown';
  const where = model.where || '—';
  const plate = model.plateText ?? '—';
  // hasRelatedAlert and alertRef always agree (projectVehicleVisitDetail sets
  // hasRelatedAlert = Boolean(alertRef)); this local narrows the type so the
  // button below never has to assert it.
  const alertRef = model.hasRelatedAlert ? model.alertRef : null;
  const photo = useVisitPhoto(model.evidence?.available ? alertRef : null, photoActive);

  return (
    <View style={{ gap: theme.spacing.md }}>
      {photo.uri ? (
        <Image
          accessibilityLabel="Photo of this vehicle visit"
          resizeMode="cover"
          source={{ uri: photo.uri }}
          style={{
            backgroundColor: theme.color.surface2,
            borderRadius: theme.radius.lg,
            height: 200,
            width: '100%',
          }}
        />
      ) : photo.failed ? (
        <Text
          style={{
            color: theme.color.text3,
            fontFamily: theme.fontFamily.regular,
            fontSize: theme.fontSize.body,
          }}
        >
          The photo for this visit could not be loaded.
        </Text>
      ) : null}

      <View style={{ gap: theme.spacing.xs }}>
        {/* Plate numbers use a monospace treatment (DESIGN_SYSTEM.md, "Type"). */}
        <Text
          style={{
            color: theme.color.text,
            fontFamily: theme.fontFamily.mono,
            fontSize: theme.fontSize.display,
            fontWeight: theme.fontWeight.heavy,
            letterSpacing: 1,
            lineHeight: theme.lineHeight.display,
          }}
        >
          {plate}
        </Text>
        {model.disposition ? (
          <StatusPill icon={disposition.icon} label={disposition.label} tone={disposition.tone} />
        ) : (
          <Text style={{ color: theme.color.text2, fontFamily: theme.fontFamily.regular, fontSize: theme.fontSize.body }}>
            {disposition.label}
          </Text>
        )}
        <Text
          style={{
            color: theme.color.text2,
            fontFamily: theme.fontFamily.medium,
            fontSize: theme.fontSize.label,
          }}
        >
          {`${direction} · ${time}`}
        </Text>
        <Text
          style={{
            color: theme.color.text2,
            fontFamily: theme.fontFamily.regular,
            fontSize: theme.fontSize.body,
          }}
        >
          {where}
        </Text>
        {model.vehicleLabel ? (
          <Text
            style={{
              color: theme.color.text3,
              fontFamily: theme.fontFamily.regular,
              fontSize: theme.fontSize.label,
            }}
          >
            {model.vehicleLabel}
          </Text>
        ) : null}
      </View>

      {/* Evidence is F6-only: getLnprVisits never attaches it (lnprProjection.ts),
          so nothing about evidence is said until this detail fetch answers -
          never a fabricated "no evidence" while it is still unknown. */}
      {model.evidence ? (
        model.evidence.available ? (
          <SecondaryButton label="View evidence" onPress={onOpenEvidence} />
        ) : (
          <Text
            style={{
              color: theme.color.text3,
              fontFamily: theme.fontFamily.regular,
              fontSize: theme.fontSize.body,
            }}
          >
            {model.evidence.message}
          </Text>
        )
      ) : null}

      <View style={{ gap: theme.spacing.xs }}>
        <SectionHeader title="Visit history" />
        {model.historyUnavailable && model.history.length > 0 ? <Text style={{ color: theme.color.warning }}>Older visit history could not be loaded.</Text> : null}
        {model.historyCapped || model.historyUnavailable ? <SecondaryButton disabled={historyLoading} disabledHint="Still loading" label={model.historyUnavailable ? 'Retry visit history' : 'Show older visits'} onPress={onLoadMoreHistory} /> : null}
        {model.history.length === 0 ? (
          <Text
            style={{
              color: theme.color.text3,
              fontFamily: theme.fontFamily.regular,
              fontSize: theme.fontSize.body,
            }}
          >
            {model.historyUnavailable
              ? 'Visit history could not be loaded. Pull down to try again.'
              : 'No other visits are recorded for this vehicle yet.'}
          </Text>
        ) : (
          model.history.map((entry) => (
            <View
              key={entry.id}
              style={{
                backgroundColor: theme.color.surface,
                borderColor: theme.color.border,
                borderRadius: theme.radius.md,
                borderWidth: 1,
                gap: theme.spacing.xxs,
                padding: theme.spacing.sm,
              }}
            >
              <Text
                style={{
                  color: theme.color.text,
                  fontFamily: theme.fontFamily.semibold,
                  fontSize: theme.fontSize.body,
                }}
              >
                {`${entry.direction && entry.direction.toLowerCase() !== 'unknown' ? entry.direction : 'Direction unknown'} · ${entry.where || '—'}`}
              </Text>
              <Text
                style={{
                  color: theme.color.text3,
                  fontFamily: theme.fontFamily.regular,
                  fontSize: theme.fontSize.body,
                }}
              >
                {formatLnprOccurredAt(entry.occurredAt)}
              </Text>
            </View>
          ))
        )}
        {model.historyCapped ? (
          <Text
            style={{
              color: theme.color.warning,
              fontFamily: theme.fontFamily.regular,
              fontSize: theme.fontSize.caption,
            }}
          >
            {'Showing recent visits · more not loaded'}
          </Text>
        ) : null}
      </View>

      {alertRef ? (
        <SecondaryButton label="Related alert" onPress={() => onOpenRelatedAlert(alertRef)} />
      ) : null}

      <VisitDecision
        key={JSON.stringify([
          model.id,
          services.activeWorkspaceId,
          services.session.tenantId,
          services.session.principalId,
        ])}
        onRecorded={onRecorded}
        visitId={model.id}
      />
    </View>
  );
}

const VISIT_DECISIONS: Array<[MobileLnprTriageInput['decision'], string]> = [
  ['denied_entry', 'Denied entry'],
  ['authorized_once', 'Authorized once'],
  ['authorized_by_manager', 'Authorized by manager'],
  ['false_read', 'False read'],
  ['escalated', 'Escalated'],
  ['resolved', 'Resolved'],
];

function VisitDecision({ visitId, onRecorded }: { visitId: string; onRecorded: () => void }) {
  const services = useServices();
  const theme = useTheme();
  const insets = useContext(SafeAreaInsetsContext) ?? { top: 0, bottom: 0, left: 0, right: 0 };
  const animationType = useModalAnimationType();
  const trigger = useRef<View>(null);
  const heading = useRef<Text>(null);
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState<Omit<MobileLnprTriageInput, 'idempotencyKey'> | null>(
    null,
  );
  const [choosing, setChoosing] = useState(false);
  const [selection, setSelection] = useState<MobileLnprTriageInput['decision'] | null>(null);
  const [note, setNote] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const allowed = services.access?.canTriage === true && !!services.triageRuntime;

  useEffect(() => {
    let cancelled = false;
    setReady(false);
    setPending(null);
    setChoosing(false);
    setSelection(null);
    setNote('');
    setNotice(null);
    setError(null);
    if (!allowed) return undefined;
    services.triageRuntime
      .pending(services.session, visitId)
      .then((result) => {
        if (cancelled) return;
        if (result.ok) {
          setPending(result.intent);
          setReady(true);
        } else {
          setError('Saved decision could not be checked. Reopen this visit to retry.');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError('Saved decision could not be checked. Reopen this visit to retry.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [allowed, services.session, services.triageRuntime, visitId]);

  const focus = (node: View | Text | null) => {
    setTimeout(() => {
      const handle = node && findNodeHandle(node);
      if (handle) AccessibilityInfo.setAccessibilityFocus(handle);
    }, 0);
  };

  const close = () => {
    if (busyRef.current) return;
    setChoosing(false);
    setSelection(null);
    setNote('');
    focus(trigger.current);
  };

  const submit = async (retry = false) => {
    if (!allowed || !ready || busyRef.current || (!retry && !selection)) return;
    busyRef.current = true;
    setBusy(true);
    setChoosing(false);
    setNotice(null);
    setError(null);
    const trimmedNote = note.trim();
    try {
      const result = retry
        ? await services.triageRuntime.retryPending(services.session, visitId)
        : await services.triageRuntime.triage(services.session, visitId, {
            decision: selection!,
            note: trimmedNote || undefined,
          });
      if (result.status === 'recorded') {
        setPending(null);
        setNotice('Decision recorded.');
        onRecorded();
      } else if (result.status === 'forbidden') {
        setError('Permission denied. No decision was confirmed.');
      } else if (result.status === 'retryable-error') {
        setError('The decision could not be confirmed. Retry safely when connected.');
      } else if (result.status === 'unauthorized') {
        setError('Your session ended. Sign in again before recording a decision.');
      } else if (result.status === 'rejected') {
        setError('Decision rejected. No new decision was confirmed.');
      } else {
        setError('The decision could not be recorded on this device. Try again.');
      }
      if (result.status !== 'recorded') {
        const saved = await services.triageRuntime
          .pending(services.session, visitId)
          .catch(() => ({ ok: false as const }));
        if (saved.ok) setPending(saved.intent);
        else setReady(false);
      }
    } catch {
      setError('The decision could not be confirmed. Retry safely when connected.');
    } finally {
      busyRef.current = false;
      setBusy(false);
      setSelection(null);
      setNote('');
      focus(trigger.current);
    }
  };

  if (!allowed) return null;
  const pendingLabel = pending
    ? VISIT_DECISIONS.find(([decision]) => decision === pending.decision)?.[1]
    : null;
  const triggerLabel = pendingLabel
    ? `Retry saved decision: ${pendingLabel}`
    : 'Record visit decision';
  return (
    <View style={{ gap: theme.spacing.sm }}>
      <SectionHeader title="Visit decision" />
      <Pressable
        ref={trigger}
        accessibilityHint="Opens a confirmation before recording"
        accessibilityLabel={triggerLabel}
        accessibilityRole="button"
        accessibilityState={{ busy, disabled: busy || !ready }}
        disabled={busy || !ready}
        onPress={() => {
          if (busyRef.current) return;
          if (pending) void submit(true);
          else setChoosing(true);
        }}
        style={{ minHeight: theme.touch.minimum, justifyContent: 'center' }}
      >
        <Text style={{ color: theme.color.text, fontFamily: theme.fontFamily.semibold }}>
          {busy ? 'Recording decision…' : triggerLabel}
        </Text>
      </Pressable>
      {pending ? (
        <Text accessibilityLiveRegion="polite" style={{ color: theme.color.text2 }}>
          A saved decision is pending confirmation.
        </Text>
      ) : null}
      {notice ? (
        <Text accessibilityLiveRegion="polite" style={{ color: theme.color.text2 }}>
          {notice}
        </Text>
      ) : null}
      {error ? (
        <Text
          accessibilityLiveRegion="assertive"
          accessibilityRole="alert"
          style={{ color: theme.color.warning }}
        >
          {error}
        </Text>
      ) : null}
      <Modal
        animationType={animationType}
        onRequestClose={close}
        onShow={() => focus(heading.current)}
        transparent
        visible={choosing}
      >
        <View
          style={{
            backgroundColor: theme.color.surface,
            flex: 1,
            justifyContent: 'center',
            padding: theme.spacing.md,
            paddingBottom: insets.bottom + theme.spacing.md,
            paddingTop: insets.top + theme.spacing.md,
          }}
        >
          <ScrollView contentContainerStyle={{ gap: theme.spacing.sm }}>
            <Text ref={heading} accessibilityRole="header" style={{ color: theme.color.text }}>
              Confirm visit decision
            </Text>
            <Text style={{ color: theme.color.text2 }}>
              This records a decision for this vehicle visit. It does not change a policy.
            </Text>
            {VISIT_DECISIONS.map(([decision, label]) => (
              <Pressable
                key={decision}
                accessibilityLabel={label}
                accessibilityRole="radio"
                accessibilityState={{ checked: selection === decision }}
                onPress={() => setSelection(decision)}
                style={{ justifyContent: 'center', minHeight: theme.touch.minimum }}
              >
                <Text style={{ color: theme.color.text }}>
                  {selection === decision ? 'Selected: ' : ''}
                  {label}
                </Text>
              </Pressable>
            ))}
            <TextInput
              accessibilityLabel="Optional note"
              maxLength={500}
              multiline
              onChangeText={setNote}
              placeholder="Optional note"
              placeholderTextColor={theme.color.text3}
              style={{
                borderColor: theme.color.border,
                borderRadius: theme.radius.md,
                borderWidth: 1,
                color: theme.color.text,
                minHeight: theme.touch.minimum * 2,
                padding: theme.spacing.sm,
              }}
              value={note}
            />
            <SecondaryButton
              disabled={!selection || busy}
              disabledHint="Choose a decision first"
              label="Confirm decision"
              onPress={() => void submit(false)}
            />
            <SecondaryButton label="Cancel" onPress={close} />
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}
