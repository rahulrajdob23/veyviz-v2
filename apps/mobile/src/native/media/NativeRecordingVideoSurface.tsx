import { useTranslation } from 'react-i18next';
import { useEvent } from 'expo';
import { useVideoPlayer, VideoView, type VideoViewProps } from 'expo-video';
import React, { useEffect } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import type { PrivateRecordingVideoSource } from '../../services/mobileRecordingPlaybackRuntime';
// Mounted by redesign-v2's RecordingPlayerScreen, inside a React Navigation
// stack screen that already draws a themed header with its own back button -
// so the Close button below is optional. It reads v2's own theme tokens rather
// than hard-coded hex/fonts, or it would not match the app around it.
import { useTheme } from '../../redesign-v2/design-system/theme';
import { useScreenInsets } from '../../redesign-v2/design-system/safeArea';

const TypedVideoView = VideoView as unknown as React.ComponentType<VideoViewProps>;

export function NativeRecordingVideoSurface(props: {
  source: PrivateRecordingVideoSource;
  // Detail metadata is optional and never gates the protected playback source.
  cameraName?: string;
  momentLabel?: string;
  contextUnavailable?: boolean;
  // Defaults to shown. A caller that already draws its own header with a back
  // button passes true, or the owner gets two ways back stacked on each other;
  // a caller mounting this surface bare has no other exit and must not.
  hideCloseButton?: boolean;
  // Only the RecordingPlayer route opts in. Bare uses keep their own header,
  // note and Close control in both orientations.
  embedded?: boolean;
  onClose(): void;
  onPlaybackError(message: string): void;
}) {
  const { t } = useTranslation('alerts');
  const theme = useTheme();
  const { width, height } = useWindowDimensions();
  const insets = useScreenInsets();
  const landscapePlayer = props.embedded === true && width > height;
  const contextVisible = Boolean(props.cameraName || props.momentLabel || props.contextUnavailable);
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
    props.onPlaybackError(t('protectedRecordingFailed'));
  }, [playback.status, props.onPlaybackError, t]);

  const styles = buildStyles(theme);

  return (
    <View
      accessibilityLabel={
        props.cameraName ? t('recordingA11y', { camera: props.cameraName }) : t('recordingPlayer')
      }
      style={styles.surface}
    >
      <View style={[styles.header, props.embedded === true && (landscapePlayer || !contextVisible) && styles.hidden]} testID="recording-surface-header">
        <View style={styles.headingCopy}>
          <Text numberOfLines={1} style={styles.title}>
            {props.cameraName ?? t('recording')}
          </Text>
          {props.momentLabel ? (
            <Text numberOfLines={2} style={styles.moment}>
              {props.momentLabel}
            </Text>
          ) : null}
          {props.contextUnavailable ? <Text style={styles.moment}>{t('recordingDetailsUnavailable')}</Text> : null}
        </View>
        {props.hideCloseButton ? null : (
          <Pressable accessibilityRole="button" onPress={props.onClose} style={styles.close}>
            <Text style={styles.closeText}>{t('close')}</Text>
          </Pressable>
        )}
      </View>
      <View
        style={[styles.playerFrame, landscapePlayer && { paddingBottom: insets.bottom }]}
        testID="recording-video-frame"
      >
        <TypedVideoView
          // Native fullscreen opens a separate window without our capture protection.
          allowsFullscreen={false}
          contentFit="contain"
          nativeControls
          player={player}
          style={styles.video}
          surfaceType="textureView"
        />
        {playback.status === 'loading' ? (
          <View accessibilityLabel={t('loadingRecording')} style={styles.loading}>
            <ActivityIndicator color={theme.color.primary} size="large" />
            <Text style={styles.loadingText}>{t('openingRecording')}</Text>
          </View>
        ) : null}
      </View>
      {/* No mention of the transport this plays over - the owner never needs
          to know it, and naming it would break the "no internal service
          names on screen" rule. Just the one true, useful fact: it stops. */}
      <Text style={[styles.note, landscapePlayer && styles.hidden]} testID="recording-surface-note">{t('recordingStops')}</Text>
      {landscapePlayer ? (
        <Pressable
          accessibilityLabel={t('closeRecording')}
          accessibilityRole="button"
          onPress={props.onClose}
          style={[styles.floatingClose, { top: theme.spacing.sm, end: theme.spacing.sm }]}
          testID="recording-landscape-close"
        >
          <Text style={styles.closeText}>{t('close')}</Text>
        </Pressable>
      ) : null}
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
    hidden: { display: 'none' },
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
    headingCopy: { flex: 1, paddingEnd: theme.spacing.sm },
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
    floatingClose: {
      position: 'absolute',
      zIndex: 1,
      minHeight: theme.touch.minimum,
      minWidth: theme.touch.minimum,
      borderRadius: theme.radius.sm,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.color.border,
      backgroundColor: theme.color.surface,
      alignItems: 'center',
      justifyContent: 'center',
    },
    playerFrame: { flex: 1, backgroundColor: theme.color.bg, justifyContent: 'center' },
    video: { direction: 'ltr', width: '100%', height: '100%', backgroundColor: theme.color.bg },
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
