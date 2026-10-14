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
import React, { useEffect, useState } from 'react';
import { Image, ScrollView, Text, View } from 'react-native';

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
}: {
  model: VehicleVisitDetailModel;
  onOpenEvidence: () => void;
  onOpenRelatedAlert: (alertRef: string) => void;
  photoActive: boolean;
  onLoadMoreHistory: () => void;
  historyLoading: boolean;
}) {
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
        <StatusPill icon={disposition.icon} label={disposition.label} tone={disposition.tone} />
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
                alignItems: 'center',
                backgroundColor: theme.color.surface,
                borderColor: theme.color.border,
                borderRadius: theme.radius.md,
                borderWidth: 1,
                flexDirection: 'row',
                justifyContent: 'space-between',
                padding: theme.spacing.sm,
              }}
            >
              <Text
                style={{
                  color: theme.color.text,
                  flexShrink: 1,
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
                  fontSize: theme.fontSize.caption,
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

      {alertRef ? (
        <SecondaryButton label="Related alert" onPress={() => onOpenRelatedAlert(alertRef)} />
      ) : null}
    </View>
  );
}
