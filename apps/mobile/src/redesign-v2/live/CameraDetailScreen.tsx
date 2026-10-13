import { streamingHealthLabel } from './records';
// apps/mobile/src/redesign-v2/live/CameraDetailScreen.tsx
//
// C3 Camera detail: the human location chain, camera health, recent alerts,
// this camera's recordings, and an Open live action. Copy source:
// docs/superpowers/specs/2026-07-27-veyviz-mobile-v2-design-copy.md, "## C3
// Camera detail".
import React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import {
  AppShell,
  FreshnessLabel,
  Icon,
  ResourceBoundary,
  SectionHeader,
  StaleNotice,
  StatusPill,
} from '../design-system/components';
import { PrimaryButton } from '../design-system/components/PrimaryButton';
import { useTheme } from '../design-system/theme';
import { RecordingCard } from '../more/components';
import { formatFreshness } from '../state/freshness';
import { useRefreshControl } from '../state/useRefreshControl';
import {
  cameraHealthPresentation,
  cameraSectionMessage,
  type CameraDetailModel,
} from './cameraDetailProjection';
import type { LiveCamera } from './liveProjection';
import { useCameraDetail } from './useCameraDetail';

export function CameraDetailScreen({
  cameraId,
  liveCamera,
  onBack,
  onOpenLive,
  onOpenRecording,
  onReauthenticate,
}: {
  cameraId: string;
  // Optional, and absent on a deep link: the detail endpoint's own row has no
  // agent id, so only the Live tab's list can say whether this camera can be
  // played at all.
  liveCamera?: LiveCamera;
  onBack: () => void;
  onOpenLive: (cameraId: string) => void;
  onOpenRecording: (recordingId: string) => void;
  onReauthenticate?: () => void;
}) {
  const theme = useTheme();
  // The health the Live tree already showed travels in with the camera. The
  // detail endpoint's own row frequently carries no status at all, and a screen
  // that answers "Status not reported" about a camera the tab behind it calls
  // online reads as two different answers about one camera.
  const state = useCameraDetail(cameraId, liveCamera?.health);
  // Pulling down is the one gesture a person tries without being taught, and
  // this is the screen that answers "is this camera still working" - it must
  // not need a back-and-forth navigation just to ask again.
  const refreshControl = useRefreshControl(state.refreshing, state.reload);

  const isStale = state.status === 'stale' || state.stale === true;

  return (
    <AppShell title={state.data?.name ?? 'Camera'} onBack={onBack}>
      {/* Pinned above the scroll rather than left inside ResourceBoundary, where it
          scrolled away as soon as the owner read past it. This screen answers "is this
          camera still working", so an hour-old answer that looks current is the worst
          thing it could show - and the health line it applies to sits further down the
          scroll than the warning did. Same treatment as Alerts and Home. */}
      {isStale ? (
        <View style={{ paddingHorizontal: theme.spacing.md, paddingTop: theme.spacing.xs }}>
          <StaleNotice state={state} />
        </View>
      ) : null}
      <ScrollView
        contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}
        refreshControl={refreshControl}
      >
        <ResourceBoundary
          emptyBody="There is nothing to show for this camera yet."
          emptyTitle="No camera details"
          // Said once already, pinned above the scroll.
          hideStaleNotice
          onReauthenticate={onReauthenticate}
          onRetry={state.reload}
          state={state}
        >
          {(model) => (
            <CameraDetailBody
              liveCamera={liveCamera}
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

// The screen opens on the camera, as the design draws it (C3, markup lines 822-826):
// a frame with a play control in the middle of it. Before this the screen opened on a
// line of text and the only way to see the camera was a button buried below three
// sections of list.
//
// No picture is ever fabricated here. The frame is a plain surface until the owner
// presses play, which opens the live view - and where the camera cannot be played at
// all, there is no play control and the frame says why instead.
//
// The design draws a "Live" pill in this corner. It is not drawn here: nothing is
// streaming until the owner presses play, so a Live badge over a still frame would be
// the exact claim this app must never make. The camera's health is stated once, in the
// Status card below, rather than twice with two different meanings.
function CameraHero({
  model,
  liveCamera,
  onOpenLive,
}: {
  model: CameraDetailModel;
  liveCamera?: LiveCamera;
  onOpenLive: (cameraId: string) => void;
}) {
  const theme = useTheme();
  const offline = model.health === 'offline';
  // Unknown streamability is not a refusal: a camera reached by deep link has no
  // live row loaded yet, and the live view itself will say so honestly if it turns
  // out it cannot be opened.
  const playable = !offline && liveCamera?.streamable !== false;

  return (
    <View
      style={{
        alignItems: 'center',
        backgroundColor: theme.color.surface2,
        borderRadius: theme.radius.lg,
        height: 200,
        justifyContent: 'center',
        overflow: 'hidden',
      }}
    >
      {playable ? (
        <Pressable
          accessibilityLabel="Play live view"
          accessibilityRole="button"
          onPress={() => onOpenLive(model.cameraId)}
          style={({ pressed }) => ({
            alignItems: 'center',
            backgroundColor: theme.color.primary,
            borderRadius: theme.radius.pill,
            height: 60,
            justifyContent: 'center',
            opacity: pressed ? 0.85 : 1,
            width: 60,
          })}
        >
          <Icon color={theme.color.surface} name="play" size={26} />
        </Pressable>
      ) : (
        <Text
          style={{
            color: theme.color.text2,
            fontFamily: theme.fontFamily.medium,
            fontSize: theme.fontSize.label,
            paddingHorizontal: theme.spacing.md,
            textAlign: 'center',
          }}
        >
          {offline ? 'This camera is not sending video.' : 'Live view not available'}
        </Text>
      )}
    </View>
  );
}

function CameraDetailBody({
  model,
  liveCamera,
  onOpenLive,
  onOpenRecording,
}: {
  model: CameraDetailModel;
  liveCamera?: LiveCamera;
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
  if (liveCamera?.healthState) health.label = streamingHealthLabel(liveCamera.healthState);

  return (
    <View style={{ gap: theme.spacing.md }}>
      <CameraHero liveCamera={liveCamera} model={model} onOpenLive={onOpenLive} />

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
              fontSize: theme.fontSize.caption,
              fontFamily: theme.fontFamily.semibold,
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
              fontSize: theme.fontSize.caption,
              fontFamily: theme.fontFamily.semibold,
            }}
          >
            Last frame
          </Text>
          {/* FreshnessLabel itself is styled for the small print role it plays
              everywhere else it appears (the alert rows below); here it is the
              answer to "when did we last see a picture", so it is rendered
              inline at the emphasis the answer needs instead of borrowing
              that shared small-print style. */}
          <Text
            style={{
              color: theme.color.text,
              fontSize: theme.fontSize.section,
              fontFamily: theme.fontFamily.bold,
            }}
          >
            {formatFreshness(model.lastFrameAt)}
          </Text>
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
            {cameraSectionMessage('alerts', model.unavailable)}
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
            {cameraSectionMessage('recordings', model.unavailable)}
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
