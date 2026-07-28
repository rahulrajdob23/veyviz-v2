// apps/mobile/src/redesign-v2/live/FullscreenLiveScreen.tsx
import React, { useContext, useEffect, useState } from 'react';
import { BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useScreenInsets } from '../design-system/safeArea';

import { StatusPill, type StatusTone } from '../design-system/components';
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
  onOpenRecordings: () => void;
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
  // Retry only helps a real, in-flight failure. It is never offered for a pause
  // the app itself chose (offscreen/backgrounded/capability-gated), for a camera
  // with no agent id at all, or for a camera the server says is offline - none of
  // those is fixed by trying again, and offering it implies otherwise.
  const canRetry =
    decision.active &&
    !cameraKnownOffline &&
    (feedStatus === 'unavailable' || feedStatus === 'stale');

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
  videoSurface,
}: {
  camera: FullscreenLiveCamera;
  canRetry: boolean;
  clock: Date;
  isLive: boolean;
  onClose: () => void;
  onOpenAlerts: () => void;
  onOpenDetails: () => void;
  onOpenRecordings: () => void;
  onRetry: () => void;
  status: ReturnType<typeof previewStatusLabel>;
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

        <View style={[styles.topRow, { top: 14 + (insets?.top ?? 0) }]} testID="fullscreen-top-row">
          <Pressable
            accessibilityLabel="Exit fullscreen"
            accessibilityRole="button"
            onPress={onClose}
            style={({ pressed }) => [
              styles.iconButton,
              { backgroundColor: chrome.color.surface2, opacity: pressed ? 0.7 : 1 },
            ]}
          >
            <MaterialIcons color={chrome.color.text} name={'arrow-back' as never} size={22} />
          </Pressable>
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

        <View style={[styles.badgeRow, { top: 14 + (insets?.top ?? 0) }]}>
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
            <StatusPill icon={status.icon} label={status.label} tone={status.tone as StatusTone} />
          )}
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
              },
            ]}
            testID="fullscreen-clock"
          >
            {formatClock(clock)}
          </Text>
        ) : null}

        {canRetry ? (
          <Pressable
            accessibilityLabel="Try again"
            accessibilityRole="button"
            onPress={onRetry}
            style={({ pressed }) => [
              styles.retry,
              { backgroundColor: chrome.color.surface2, opacity: pressed ? 0.7 : 1 },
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
              Try again
            </Text>
          </Pressable>
        ) : null}
      </View>

      {/* + insets.bottom: without it the gesture-nav bar sits directly under
          Recordings/Alerts/Details, so reaching "Recordings" competes with the
          system's own swipe-up-from-bottom gesture. */}
      <View
        style={[
          styles.actionBar,
          { backgroundColor: chrome.color.surface, paddingBottom: 16 + (insets?.bottom ?? 0) },
        ]}
        testID="fullscreen-action-bar"
      >
        <FullscreenAction
          chrome={chrome}
          icon="play-arrow"
          label="Recordings"
          onPress={onOpenRecordings}
        />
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
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  identity: { flex: 1, alignItems: 'flex-end' },
  badgeRow: { position: 'absolute', top: 14, left: 0, right: 0, alignItems: 'center' },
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
  action: {
    flex: 1,
    height: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 8,
  },
});
