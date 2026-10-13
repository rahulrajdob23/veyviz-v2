// apps/mobile/src/redesign-v2/live/FullscreenLiveScreen.tsx
import React, { useEffect, useState } from 'react';
import { BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useScreenInsets } from '../design-system/safeArea';

import { StatusPill } from '../design-system/components';
import { ThemeProvider, useTheme, type Theme } from '../design-system/theme';
import { previewStatusLabel, type PreviewDecision, type PreviewFeedStatus } from './previewPolicy';

export type FullscreenLiveCamera = { name: string; location: string };

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

// Matches the design's own sample literally: "2026-07-26 · 21:04:37". This is
// the device's clock, not a field the API supplies - liveProjection.ts already
// documents that the camera row carries no timestamp of any kind, so a "last
// frame" time here would be fabricated. A live wall clock over a live feed is a
// real, always-correct value instead of an invented one.
function formatClock(date: Date): string {
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  return `${day} · ${time}`;
}

export function FullscreenLiveScreen({
  camera,
  decision,
  feedStatus,
  cameraKnownOffline = false,
  onClose,
  onRetry,
  onOpenRecordings,
  onOpenAlerts,
  onOpenDetails,
  videoSurface,
  now,
}: {
  camera: FullscreenLiveCamera;
  decision: PreviewDecision;
  feedStatus: PreviewFeedStatus;
  // True only when the camera itself reported offline. Without it this screen
  // could not tell a broken camera from a video connection of ours that failed,
  // and announced both as "Camera unavailable".
  cameraKnownOffline?: boolean;
  onClose: () => void;
  onRetry: () => void;
  // Optional because the More tab only registers its Recordings screen when the
  // account actually has recordings (MoreNavigator.tsx). Offered unconditionally,
  // this action jumped to a route that does not exist for that account - a
  // control that looks alive and does nothing. Omitted by the caller instead,
  // matching BASELINE-001: unsupported controls are hidden, never left dead.
  onOpenRecordings?: () => void;
  onOpenAlerts: () => void;
  onOpenDetails: () => void;
  // The decoded frames themselves come from the native WHEP/SDP surface, which
  // lives outside redesign-v2 (src/native/, out of scope for this screen) and
  // is wired by whichever caller owns the live tab. This screen only owns the
  // chrome, the state, and the exit.
  videoSurface?: React.ReactNode;
  // Fixed clock for tests; omitted in the app so the clock actually ticks.
  now?: Date;
}) {
  const [clock, setClock] = useState<Date>(now ?? new Date());

  useEffect(() => {
    if (now) {
      setClock(now);
      return undefined;
    }
    const id = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(id);
  }, [now]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true; // consumed here so it exits fullscreen, not the tab underneath
    });
    return () => subscription.remove();
  }, [onClose]);

  const isLive = decision.active && feedStatus === 'live';
  const status = previewStatusLabel(decision, feedStatus, cameraKnownOffline);
  // A viewing that used up its allowed time is the one case where pressing the
  // control is not a retry at all: nothing failed, and the owner is starting a
  // fresh viewing. "Try again" over a session that worked perfectly reads as an
  // apology for a fault, and sends them looking for one.
  const timeUp = decision.active && feedStatus === 'relay-time-up';
  // Retry only helps a real, in-flight failure. It is never offered for a pause
  // the app itself chose (offscreen/backgrounded/capability-gated), for a camera
  // with no agent id at all, or for a camera the server says is offline - none of
  // those is fixed by trying again, and offering it implies otherwise.
  const canRetry =
    timeUp ||
    (decision.active &&
      !cameraKnownOffline &&
      (feedStatus === 'unavailable' || feedStatus === 'stale'));

  return (
    // A fixed dark scheme, not the ambient one: this chrome sits directly over
    // live video and must stay readable in both the app's light and dark modes -
    // exactly the design's own overlay, which never varies with theme. Wrapping
    // in the provider (rather than only building a local dark Theme object)
    // matters because StatusPill below calls useTheme() itself - a local object
    // never reaches it, so without this provider the pill drew from whatever
    // scheme the rest of the app was in, including a light cream/pink chip on a
    // black player.
    <ThemeProvider scheme="dark">
      <FullscreenLiveChrome
        camera={camera}
        canRetry={canRetry}
        clock={clock}
        isLive={isLive}
        onClose={onClose}
        onOpenAlerts={onOpenAlerts}
        onOpenDetails={onOpenDetails}
        onOpenRecordings={onOpenRecordings}
        onRetry={onRetry}
        status={status}
        timeUp={timeUp}
        videoSurface={videoSurface}
      />
    </ThemeProvider>
  );
}

function FullscreenLiveChrome({
  camera,
  canRetry,
  clock,
  isLive,
  onClose,
  onOpenAlerts,
  onOpenDetails,
  onOpenRecordings,
  onRetry,
  status,
  timeUp,
  videoSurface,
}: {
  camera: FullscreenLiveCamera;
  canRetry: boolean;
  clock: Date;
  isLive: boolean;
  onClose: () => void;
  onOpenAlerts: () => void;
  onOpenDetails: () => void;
  onOpenRecordings?: () => void;
  onRetry: () => void;
  status: ReturnType<typeof previewStatusLabel>;
  timeUp: boolean;
  videoSurface?: React.ReactNode;
}) {
  const chrome = useTheme();
  // No SafeAreaInsetsContext.Provider under test, and a real device without one
  // is a defect elsewhere, not a reason to crash this screen - so a missing
  // provider costs the padding, never the screen. Same pattern already used by
  // ScopeSelector and WorkspaceSwitcherSheet.
  const insets = useScreenInsets();

  return (
    <View style={[styles.root, { backgroundColor: chrome.color.bg }]}>
      <View style={styles.videoArea}>
        {videoSurface}
        <View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { backgroundColor: chrome.color.scrim }]}
        />

        {/* left/right as well as top: this app does not lock the phone to
            portrait, and turned on its side a notch or a camera cutout moves to
            one edge - straight over the Exit control at the far left. Read from
            the same insets so the way out is never under the hole in the
            screen, whichever way the phone is held. */}
        <View
          style={[
            styles.topRow,
            {
              left: 14 + (insets?.left ?? 0),
              right: 14 + (insets?.right ?? 0),
              top: 14 + (insets?.top ?? 0),
            },
          ]}
          testID="fullscreen-top-row"
        >
          <Pressable
            accessibilityLabel="Exit fullscreen"
            accessibilityRole="button"
            onPress={onClose}
            style={({ pressed }) => [
              styles.iconButton,
              {
                backgroundColor: chrome.color.surface2,
                height: chrome.touch.minimum,
                opacity: pressed ? 0.7 : 1,
                width: chrome.touch.minimum,
              },
            ]}
          >
            <MaterialIcons color={chrome.color.text} name={'arrow-back' as never} size={22} />
          </Pressable>
          {/* Laid out in the row, not floating over it. This badge used to be an
              absolutely positioned sibling drawn after the top row - a full-width
              invisible layer lying across the top of the screen. It swallowed taps
              meant for Exit underneath it, so backing out of a camera often did
              nothing, and a long camera name ran straight underneath the badge
              itself. In the row, neither can happen. */}
          <View style={styles.badge}>
            {isLive ? (
              <View style={[styles.livePill, { backgroundColor: chrome.color.surface2 }]}>
                <View style={[styles.liveDot, { backgroundColor: chrome.color.danger }]} />
                <Text
                  style={{
                    color: chrome.color.text,
                    fontSize: chrome.fontSize.label,
                    fontWeight: chrome.fontWeight.bold,
                    fontFamily: chrome.fontFamily.bold,
                  }}
                >
                  LIVE
                </Text>
              </View>
            ) : (
              <StatusPill icon={status.icon} label={status.label} tone={status.tone} />
            )}
          </View>
          <View style={styles.identity}>
            <Text
              numberOfLines={1}
              style={{
                color: chrome.color.text,
                fontSize: chrome.fontSize.section,
                fontWeight: chrome.fontWeight.bold,
                fontFamily: chrome.fontFamily.bold,
              }}
            >
              {camera.name}
            </Text>
            {/* chrome.color.text, not text2: over an unpredictable live feed (a
                bright doorway washes a mid-grey line out completely) this line
                needs the same near-white the camera name above it already uses
                and is legible in. Weight and size still separate the two lines
                from each other. */}
            <Text
              numberOfLines={1}
              style={{
                color: chrome.color.text,
                fontSize: chrome.fontSize.label,
                fontFamily: chrome.fontFamily.medium,
              }}
              testID="fullscreen-location"
            >
              {camera.location}
            </Text>
          </View>
        </View>

        {isLive ? (
          // Same colour and size reasoning as the location line above: text2 at
          // 11px was the smallest type in the app sitting on the least
          // predictable backdrop it has. chrome.color.text plus the 13px label
          // size (still the same mono family) reads over a bright frame the way
          // 11px grey did not.
          <Text
            style={[
              styles.clock,
              {
                color: chrome.color.text,
                fontFamily: chrome.fontFamily.mono,
                fontSize: chrome.fontSize.label,
                // Same left edge as the top row above it, cutout included, so the
                // two never fall out of line when the phone is turned sideways.
                left: 14 + (insets?.left ?? 0),
              },
            ]}
            testID="fullscreen-clock"
          >
            {formatClock(clock)}
          </Text>
        ) : null}

        {/* One sentence, because the pill above is four words and four words
            cannot say that nothing went wrong. It sits with the control that acts
            on it, so the owner reads what happened and what to press without
            looking in two places. It says nothing about recording: whether this
            camera records at all is a per-site setting this screen has never been
            told, and a reassurance we cannot stand behind is worse than none. */}
        {timeUp ? (
          <Text
            style={[
              styles.timeUpNote,
              {
                color: chrome.color.text,
                fontFamily: chrome.fontFamily.medium,
                fontSize: chrome.fontSize.label,
                left: 14 + (insets?.left ?? 0),
                right: 14 + (insets?.right ?? 0),
              },
            ]}
            testID="fullscreen-time-up-note"
          >
            This viewing reached its time limit. Nothing went wrong - press Watch again to keep
            watching.
          </Text>
        ) : null}

        {canRetry ? (
          <Pressable
            accessibilityLabel={timeUp ? 'Watch again' : 'Try again'}
            accessibilityRole="button"
            onPress={onRetry}
            style={({ pressed }) => [
              styles.retry,
              {
                backgroundColor: chrome.color.surface2,
                // The only way back from a failed feed was a ~34dp target. A
                // control offered because something already went wrong is the
                // last one that should be hard to hit.
                minHeight: chrome.touch.minimum,
                opacity: pressed ? 0.7 : 1,
              },
            ]}
          >
            <MaterialIcons color={chrome.color.text} name={'refresh' as never} size={18} />
            <Text
              style={{
                color: chrome.color.text,
                fontSize: chrome.fontSize.label,
                fontWeight: chrome.fontWeight.medium,
                fontFamily: chrome.fontFamily.medium,
              }}
            >
              {timeUp ? 'Watch again' : 'Try again'}
            </Text>
          </Pressable>
        ) : null}
      </View>

      {/* + insets.bottom: without it the gesture-nav bar sits directly under
          Recordings/Alerts/Details, so reaching "Recordings" competes with the
          system's own swipe-up-from-bottom gesture. Left and right for the same
          reason held sideways: rotation is not locked, and in landscape the
          cutout sits over the end of this row - Recordings on one turn, Details
          on the other. */}
      <View
        style={[
          styles.actionBar,
          {
            backgroundColor: chrome.color.surface,
            paddingBottom: 16 + (insets?.bottom ?? 0),
            paddingLeft: 16 + (insets?.left ?? 0),
            paddingRight: 16 + (insets?.right ?? 0),
          },
        ]}
        testID="fullscreen-action-bar"
      >
        {/* Only where the account really has recordings: see the prop's own note. */}
        {onOpenRecordings ? (
          <FullscreenAction
            chrome={chrome}
            icon="play-arrow"
            label="Recordings"
            onPress={onOpenRecordings}
          />
        ) : null}
        <FullscreenAction
          chrome={chrome}
          icon="notifications-none"
          label="Alerts"
          onPress={onOpenAlerts}
        />
        <FullscreenAction
          chrome={chrome}
          icon="info-outline"
          label="Details"
          onPress={onOpenDetails}
        />
      </View>
    </View>
  );
}

function FullscreenAction({
  chrome,
  icon,
  label,
  onPress,
}: {
  chrome: Theme;
  icon: string;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.action,
        { backgroundColor: chrome.color.surface2, opacity: pressed ? 0.8 : 1 },
      ]}
    >
      <MaterialIcons color={chrome.color.text} name={icon as never} size={18} />
      <Text
        style={{
          color: chrome.color.text,
          // Without this the label sat in a row that would not let it wrap, so a
          // scaled-up "Recordings" ran off the side of its own button.
          flexShrink: 1,
          fontSize: chrome.fontSize.label,
          fontWeight: chrome.fontWeight.bold,
          fontFamily: chrome.fontFamily.bold,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  videoArea: { flex: 1, position: 'relative' },
  topRow: {
    position: 'absolute',
    top: 14,
    left: 14,
    right: 14,
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  iconButton: {
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  identity: { flex: 1, alignItems: 'flex-end' },
  // Shrinks before the camera name does, so a long status wording narrows itself
  // rather than pushing the name off the screen.
  badge: { flexShrink: 1 },
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
  },
  liveDot: { width: 8, height: 8, borderRadius: 4 },
  clock: { position: 'absolute', bottom: 16, left: 14 },
  // Directly above the Watch again control, never over it: the control is 48dp
  // tall sitting 16 off the bottom, so anything lower than this lands on the one
  // thing the owner is being asked to press.
  timeUpNote: { position: 'absolute', bottom: 72, textAlign: 'center' },
  retry: {
    position: 'absolute',
    bottom: 16,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
  },
  actionBar: { flexDirection: 'row', gap: 10, padding: 16 },
  // minHeight, not height: at the largest system text sizes a fixed 48 clipped
  // "Recordings" and "Details" to a sliver. The bar grows with the words now.
  action: {
    flex: 1,
    minHeight: 48,
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 8,
  },
});
