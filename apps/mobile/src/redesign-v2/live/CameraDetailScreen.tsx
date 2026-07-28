// apps/mobile/src/redesign-v2/live/CameraDetailScreen.tsx
//
// C3 Camera detail: the human location chain, camera health, recent alerts,
// this camera's recordings, and an Open live action. Copy source:
// docs/superpowers/specs/2026-07-27-veyviz-mobile-v2-design-copy.md, "## C3
// Camera detail".
import React from 'react';
import { ScrollView, Text, View } from 'react-native';

import {
  AppShell,
  FreshnessLabel,
  ResourceBoundary,
  SectionHeader,
  StatusPill,
} from '../design-system/components';
import { PrimaryButton } from '../design-system/components/PrimaryButton';
import { useTheme } from '../design-system/theme';
import { RecordingCard } from '../more/components';
import { cameraHealthPresentation, type CameraDetailModel } from './cameraDetailProjection';
import { useCameraDetail } from './useCameraDetail';

export function CameraDetailScreen({
  cameraId,
  onBack,
  onOpenLive,
  onOpenRecording,
  onReauthenticate,
}: {
  cameraId: string;
  onBack: () => void;
  onOpenLive: (cameraId: string) => void;
  onOpenRecording: (recordingId: string) => void;
  onReauthenticate?: () => void;
}) {
  const theme = useTheme();
  const state = useCameraDetail(cameraId);

  return (
    <AppShell title={state.data?.name ?? 'Camera'} onBack={onBack}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
        <ResourceBoundary
          emptyBody="There is nothing to show for this camera yet."
          emptyTitle="No camera details"
          onReauthenticate={onReauthenticate}
          onRetry={state.reload}
          state={state}
        >
          {(model) => (
            <CameraDetailBody
              model={model}
              onOpenLive={onOpenLive}
              onOpenRecording={onOpenRecording}
            />
          )}
        </ResourceBoundary>
      </ScrollView>
    </AppShell>
  );
}

function CameraDetailBody({
  model,
  onOpenLive,
  onOpenRecording,
}: {
  model: CameraDetailModel;
  onOpenLive: (cameraId: string) => void;
  onOpenRecording: (recordingId: string) => void;
}) {
  const theme = useTheme();
  // Every level that could not be named is left out - never replaced by an
  // identifier - so the chain reads "Apex Warehouse · Loading bay" rather
  // than "Apex Warehouse · — · Loading bay". Floor is never included: there
  // is no listFloors port to turn a camera's floorId into a name.
  const locationChain = [model.business, model.site, model.zone].filter((part): part is string =>
    Boolean(part),
  );
  const health = cameraHealthPresentation(model.health);

  return (
    <View style={{ gap: theme.spacing.md }}>
      <Text
        style={{
          color: theme.color.text2,
          fontSize: theme.fontSize.label,
          fontFamily: theme.fontFamily.medium,
        }}
      >
        {locationChain.length > 0 ? locationChain.join(' · ') : '—'}
      </Text>

      <View style={{ flexDirection: 'row', gap: theme.spacing.sm }}>
        <View
          style={{
            flex: 1,
            gap: theme.spacing.xxs,
            backgroundColor: theme.color.surface,
            borderWidth: 1,
            borderColor: theme.color.border,
            borderRadius: theme.radius.lg,
            padding: theme.spacing.md,
          }}
        >
          <Text
            style={{
              color: theme.color.text2,
              fontSize: theme.fontSize.label,
              fontFamily: theme.fontFamily.medium,
            }}
          >
            Status
          </Text>
          <StatusPill icon={health.icon} label={health.label} tone={health.tone} />
        </View>
        <View
          style={{
            flex: 1,
            gap: theme.spacing.xxs,
            backgroundColor: theme.color.surface,
            borderWidth: 1,
            borderColor: theme.color.border,
            borderRadius: theme.radius.lg,
            padding: theme.spacing.md,
          }}
        >
          <Text
            style={{
              color: theme.color.text2,
              fontSize: theme.fontSize.label,
              fontFamily: theme.fontFamily.medium,
            }}
          >
            Last frame
          </Text>
          <FreshnessLabel observedAt={model.lastFrameAt} />
        </View>
      </View>

      <View style={{ gap: theme.spacing.xs }}>
        <SectionHeader title="Recent alerts" />
        {model.alerts.length === 0 ? (
          <Text
            style={{
              color: theme.color.text3,
              fontSize: theme.fontSize.body,
              fontFamily: theme.fontFamily.regular,
            }}
          >
            No recent alerts for this camera.
          </Text>
        ) : (
          model.alerts.map((alert) => (
            <View
              key={alert.id}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: theme.spacing.sm,
                padding: theme.spacing.sm,
                borderRadius: theme.radius.md,
                borderWidth: 1,
                borderColor: theme.color.border,
                backgroundColor: theme.color.surface,
              }}
            >
              <View style={{ flex: 1, gap: theme.spacing.xxs }}>
                <Text
                  style={{
                    color: theme.color.text,
                    fontSize: theme.fontSize.body,
                    fontWeight: theme.fontWeight.bold,
                    fontFamily: theme.fontFamily.bold,
                  }}
                >
                  {alert.title}
                </Text>
                <StatusPill icon="error-outline" label={alert.toneLabel} tone={alert.tone} />
              </View>
              <FreshnessLabel observedAt={alert.occurredAt} />
            </View>
          ))
        )}
      </View>

      <View style={{ gap: theme.spacing.xs }}>
        <SectionHeader title="Recordings from this camera" />
        {model.recordings.length === 0 ? (
          <Text
            style={{
              color: theme.color.text3,
              fontSize: theme.fontSize.body,
              fontFamily: theme.fontFamily.regular,
            }}
          >
            No recordings for this camera yet.
          </Text>
        ) : (
          model.recordings.map((recording) => (
            <RecordingCard
              key={recording.id}
              onPress={() => onOpenRecording(recording.id)}
              recording={recording}
            />
          ))
        )}
      </View>

      <PrimaryButton label="Open live view" onPress={() => onOpenLive(model.cameraId)} />
    </View>
  );
}
