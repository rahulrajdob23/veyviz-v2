import { useEvent } from 'expo';
import { useVideoPlayer, VideoView, type VideoViewProps } from 'expo-video';
import React, { useEffect } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import type { PrivateRecordingVideoSource } from '../../services/mobileRecordingPlaybackRuntime';
// This component is shared by two callers: the legacy native/NativeApp.tsx
// screen (no wrapping header of its own around this overlay - the Close
// button below is that caller's only way out) and redesign-v2's
// RecordingPlayerScreen (mounted inside a React Navigation stack screen that
// already draws a themed header with its own back button). It has to look
// right in the v2 app, so it reads v2's own theme tokens rather than
// hard-coded hex/fonts that matched neither caller's design.
import { useTheme } from '../../redesign-v2/design-system/theme';

const TypedVideoView = VideoView as unknown as React.ComponentType<VideoViewProps>;

export function NativeRecordingVideoSurface(props: {
  source: PrivateRecordingVideoSource;
  // Optional, and both default to the previous behaviour when omitted so the
  // legacy NativeApp.tsx caller (which passes neither) is unaffected.
  // RecordingPlayerScreen owns the recordingId and RecordingCard already
  // projects a camera name and a time for the same recording - wiring those
  // two through as cameraName/momentLabel, and passing hideCloseButton (see
  // below), is the follow-up needed in that file to finish this fix.
  cameraName?: string;
  momentLabel?: string;
  // The v2 caller already has a themed header with its own back button, so
  // its own Close button would be a second way back stacked under the
  // first. Defaults to shown, because the legacy caller has no other exit.
  hideCloseButton?: boolean;
  onClose(): void;
  onPlaybackError(message: string): void;
}) {
  const theme = useTheme();
  const player = useVideoPlayer(props.source, (instance) => {
    instance.loop = false;
    instance.showNowPlayingNotification = false;
    instance.staysActiveInBackground = false;
    instance.play();
  });
  const playback = useEvent(player, 'statusChange', {
    status: player.status,
    error: undefined,
  });

  useEffect(() => {
    if (playback.status !== 'error') return;
    props.onPlaybackError('The protected recording could not be played on this device.');
  }, [playback.status]);

  const styles = buildStyles(theme);

  return (
    <View
      accessibilityLabel={
        props.cameraName ? `${props.cameraName} recording player` : 'Recording player'
      }
      style={styles.surface}
    >
      <View style={styles.header}>
        <View style={styles.headingCopy}>
          <Text numberOfLines={1} style={styles.title}>
            {props.cameraName ?? 'Recording'}
          </Text>
          {props.momentLabel ? (
            <Text numberOfLines={1} style={styles.moment}>
              {props.momentLabel}
            </Text>
          ) : null}
        </View>
        {props.hideCloseButton ? null : (
          <Pressable accessibilityRole="button" onPress={props.onClose} style={styles.close}>
            <Text style={styles.closeText}>Close</Text>
          </Pressable>
        )}
      </View>
      <View style={styles.playerFrame}>
        <TypedVideoView
          allowsFullscreen
          contentFit="contain"
          nativeControls
          player={player}
          style={styles.video}
          surfaceType="textureView"
        />
        {playback.status === 'loading' ? (
          <View accessibilityLabel="Loading protected recording" style={styles.loading}>
            <ActivityIndicator color={theme.color.primary} size="large" />
            <Text style={styles.loadingText}>Opening protected recording…</Text>
          </View>
        ) : null}
      </View>
      {/* No mention of the transport this plays over - the owner never needs
          to know it, and naming it would break the "no internal service
          names on screen" rule. Just the one true, useful fact: it stops. */}
      <Text style={styles.note}>This recording stops playing when you leave this screen.</Text>
    </View>
  );
}

function buildStyles(theme: ReturnType<typeof useTheme>) {
  return StyleSheet.create({
    surface: {
      ...StyleSheet.absoluteFillObject,
      zIndex: 110,
      backgroundColor: theme.color.bg,
    },
    header: {
      minHeight: theme.touch.minimum + 28,
      paddingHorizontal: theme.spacing.md,
      paddingVertical: theme.spacing.sm,
      backgroundColor: theme.color.surface,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      borderBottomColor: theme.color.border,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    headingCopy: { flex: 1, paddingRight: theme.spacing.sm },
    title: {
      color: theme.color.text,
      fontSize: theme.fontSize.section,
      fontWeight: theme.fontWeight.bold,
      fontFamily: theme.fontFamily.bold,
    },
    moment: {
      color: theme.color.text2,
      fontSize: theme.fontSize.label,
      fontWeight: theme.fontWeight.regular,
      fontFamily: theme.fontFamily.regular,
      marginTop: theme.spacing.xxs,
    },
    close: {
      minHeight: theme.touch.minimum,
      minWidth: 72,
      borderRadius: theme.radius.sm,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.color.border,
      paddingHorizontal: theme.spacing.sm,
      paddingVertical: theme.spacing.xs,
      alignItems: 'center',
      justifyContent: 'center',
    },
    closeText: {
      color: theme.color.text,
      fontSize: theme.fontSize.label,
      fontWeight: theme.fontWeight.bold,
      fontFamily: theme.fontFamily.bold,
    },
    playerFrame: { flex: 1, backgroundColor: theme.color.bg, justifyContent: 'center' },
    video: { width: '100%', height: '100%', backgroundColor: theme.color.bg },
    loading: {
      ...StyleSheet.absoluteFillObject,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.color.scrim,
      gap: theme.spacing.sm,
    },
    loadingText: {
      color: theme.color.text,
      fontSize: theme.fontSize.body,
      fontWeight: theme.fontWeight.semibold,
      fontFamily: theme.fontFamily.semibold,
    },
    note: {
      color: theme.color.text2,
      fontSize: theme.fontSize.caption,
      lineHeight: theme.lineHeight.caption,
      fontWeight: theme.fontWeight.regular,
      fontFamily: theme.fontFamily.regular,
      paddingHorizontal: theme.spacing.md,
      paddingVertical: theme.spacing.sm,
      backgroundColor: theme.color.surface,
    },
  });
}
