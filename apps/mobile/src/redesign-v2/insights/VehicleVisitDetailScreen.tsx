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
import React from 'react';
import { ScrollView, Text, View } from 'react-native';

import {
  AppShell,
  ResourceBoundary,
  SecondaryButton,
  SectionHeader,
  StatusPill,
} from '../design-system/components';
import { useTheme } from '../design-system/theme';
import { formatLnprOccurredAt } from './lnprProjection';
import { presentDisposition } from './LnprListScreen';
import { useVehicleVisitDetail, type VehicleVisitDetailModel } from './useVehicleVisitDetail';

export function VehicleVisitDetailScreen({
  visitId,
  onBack,
  onOpenEvidence,
  onOpenRelatedAlert,
  onReauthenticate,
}: {
  visitId: string;
  onBack: () => void;
  onOpenEvidence: (visitId: string) => void;
  // The alertRef is an opaque id, per lnprProjection.ts's own rule for it -
  // it is only ever handed to navigation, never rendered.
  onOpenRelatedAlert: (alertRef: string) => void;
  onReauthenticate?: () => void;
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
}: {
  model: VehicleVisitDetailModel;
  onOpenEvidence: () => void;
  onOpenRelatedAlert: (alertRef: string) => void;
}) {
  const theme = useTheme();
  const disposition = presentDisposition(model.disposition);
  const time = formatLnprOccurredAt(model.occurredAt);
  const direction = model.direction ?? '—';
  const where = model.where || '—';
  const plate = model.plateText ?? '—';
  // hasRelatedAlert and alertRef always agree (projectVehicleVisitDetail sets
  // hasRelatedAlert = Boolean(alertRef)); this local narrows the type so the
  // button below never has to assert it.
  const alertRef = model.hasRelatedAlert ? model.alertRef : null;

  return (
    <View style={{ gap: theme.spacing.md }}>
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
        {model.history.length === 0 ? (
          <Text
            style={{
              color: theme.color.text3,
              fontFamily: theme.fontFamily.regular,
              fontSize: theme.fontSize.body,
            }}
          >
            No other visits are recorded for this vehicle yet.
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
                {`${entry.direction ?? '—'} · ${entry.where || '—'}`}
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
