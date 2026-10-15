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
import { formatOccurredAt } from '../alerts/alertProjection';
import { useRefreshControl } from '../state/useRefreshControl';
import {
  cameraHealthPresentation,
  cameraStreamPresentation,
  cameraSectionMessage,
  type CameraDetailModel,
} from './cameraDetailProjection';
import type { LiveCamera } from './liveProjection';
import { useCameraDetail } from './useCameraDetail';
import { usePins } from './usePins';
import { FavouriteCameraButton } from './components/FavouriteCameraButton';
import { SecondaryButton } from '../design-system/components';

export function CameraDetailScreen({
  cameraId,
  liveCamera,
  onBack,
  onOpenLive,
  onOpenRecording,
  onOpenAlert,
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
  onOpenAlert?: (alertId: string) => void;
  onReauthenticate?: () => void;
}) {
  const theme = useTheme();
  // Both status fields come from this detail screen's fresh, scoped live read.
  const state = useCameraDetail(cameraId);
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
              onOpenAlert={onOpenAlert}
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
  onOpenAlert,
}: {
  model: CameraDetailModel;
  liveCamera?: LiveCamera;
  onOpenLive: (cameraId: string) => void;
  onOpenRecording: (recordingId: string) => void;
  onOpenAlert?: (alertId: string) => void;
}) {
  const theme = useTheme();
  const pins = usePins();
  const favouriteId = model.resourceId;
  // Every level that could not be named is left out - never replaced by an
  // identifier - so the chain reads "Apex Warehouse · Loading bay" rather
  // than "Apex Warehouse · — · Loading bay". Floor is never included: there
  // is no listFloors port to turn a camera's floorId into a name.
  const locationChain = [model.business, model.site, model.zone].filter((part): part is string =>
    Boolean(part),
  );
  const health = model.unavailable.includes('camera status')
    ? { tone: 'neutral' as const, icon: 'help-outline', label: 'Could not load' }
    : cameraHealthPresentation(model.health);
  const stream = model.unavailable.includes('camera status')
    ? { tone: 'neutral' as const, icon: 'help-outline', label: 'Could not load' }
    : cameraStreamPresentation(model.streamHealth);

  return (
    <View style={{ gap: theme.spacing.md }}>
      <CameraHero liveCamera={liveCamera} model={model} onOpenLive={onOpenLive} />
      <View testID="camera-detail-favourite-footer">
        <FavouriteCameraButton
          name={model.name}
          loading={pins.ids === null && !pins.error && Boolean(favouriteId)}
          selected={favouriteId && pins.ids ? pins.ids.has(favouriteId) : null}
          pending={pins.pending === favouriteId && Boolean(favouriteId)}
          disabled={pins.pending !== null || !favouriteId}
          onPress={() => { if (favouriteId) pins.toggle(favouriteId); }}
        />
        <Text style={{ color: theme.color.text3 }}>Favourites are saved on this device.</Text>
        {pins.error ? <><Text accessibilityLiveRegion="polite" style={{ color: theme.color.danger }}>{pins.error}</Text><SecondaryButton label="Retry favourites" onPress={pins.retry} /></> : null}
      </View>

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
            Source connection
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
            Stream status
          </Text>
          <StatusPill icon={stream.icon} label={stream.label} tone={stream.tone} />
        </View>
      </View>

      <View
        style={{
          gap: theme.spacing.xxs,
          backgroundColor: theme.color.surface,
          borderWidth: 1,
          borderColor: theme.color.border,
          borderRadius: theme.radius.lg,
          padding: theme.spacing.md,
        }}
      >
        <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.caption, fontFamily: theme.fontFamily.semibold }}>
          Last frame
        </Text>
        <Text style={{ color: theme.color.text, fontSize: theme.fontSize.section, fontFamily: theme.fontFamily.bold }}>
          {model.lastFrameAt ? formatFreshness(model.lastFrameAt) : 'Not reported'}
        </Text>
      </View>

      <View style={{ gap: theme.spacing.xs }}>
        <SectionHeader title="Recent alerts" />
        {model.alertsCapped ? <Text style={{ color: theme.color.text3 }}>Showing {model.alerts.length} recent alerts. More may be available for this camera.</Text> : null}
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
            <Pressable
              key={alert.id}
              accessible={Boolean(onOpenAlert)}
              accessibilityRole={onOpenAlert ? 'button' : undefined}
              accessibilityLabel={onOpenAlert ? `${alert.title}. ${alert.toneLabel}. ${formatOccurredAt(alert.occurredAt)}. ${alert.statusLabel}. Open alert details` : undefined}
              onPress={onOpenAlert ? () => onOpenAlert(alert.id) : undefined}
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
              <View
                accessibilityElementsHidden={Boolean(onOpenAlert)}
                importantForAccessibility={onOpenAlert ? 'no-hide-descendants' : 'auto'}
                style={{ flex: 1, gap: theme.spacing.xxs }}
              >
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
                <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.caption, fontFamily: theme.fontFamily.regular }}>
                  {alert.statusLabel}
                </Text>
                <Text style={{ color: theme.color.text3, fontSize: theme.fontSize.caption, fontFamily: theme.fontFamily.regular }}>
                  {formatOccurredAt(alert.occurredAt)}
                </Text>
              </View>
            </Pressable>
          ))
        )}
      </View>

      <View style={{ gap: theme.spacing.xs }}>
        <SectionHeader title="Recordings from this camera" />
        {model.recordingsCapped ? <Text style={{ color: theme.color.text3 }}>Showing {model.recordings.length} recordings from this camera. More may be available.</Text> : null}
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
