import { useTranslation } from 'react-i18next';
import { useEvent } from 'expo';
import { useVideoPlayer, VideoView, type VideoViewProps } from 'expo-video';
import React, { useEffect } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import type { LocalAlertEvidenceClip } from '../../services/mobileAlertEvidenceRuntime';
import { VeyvizText } from '../components/VeyvizText';
import { borders, colors, spacing } from '../theme';

const TypedVideoView = VideoView as unknown as React.ComponentType<VideoViewProps>;

export function NativeAlertEvidenceVideoSurface(props: {
  source: LocalAlertEvidenceClip['source'];
  label: string;
  onPlaybackError(message: string): void;
}) {
  const { t } = useTranslation('alerts');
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
    props.onPlaybackError(t('protectedClipFailed'));
  }, [playback.status, props.onPlaybackError, t]);

  return (
    <View
      accessibilityLabel={t('protectedEvidenceA11y', { label: props.label })}
      style={styles.frame}
      testID="evidence-viewer.video"
    >
      <TypedVideoView
        // Keep protected playback in the app window.
        allowsFullscreen={false}
        contentFit="contain"
        nativeControls
        player={player}
        style={styles.video}
        surfaceType="textureView"
      />
      {playback.status === 'loading' ? (
        <View
          accessibilityLabel={t('loadingProtectedClip')}
          accessibilityLiveRegion="polite"
          style={styles.loading}
        >
          <ActivityIndicator color={colors.primary} size="large" />
          <VeyvizText color="textPrimary" weight="600">{t('openingProtectedClip')}</VeyvizText>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    flex: 1,
    backgroundColor: colors.black,
    borderColor: colors.borderMuted,
    borderWidth: borders.hairline,
    justifyContent: 'center',
    overflow: 'hidden',
    width: '100%',
  },
  video: { direction: 'ltr', backgroundColor: colors.black, height: '100%', width: '100%' },
  loading: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    backgroundColor: 'rgba(7, 10, 15, 0.74)',
    gap: spacing.stackSm,
    justifyContent: 'center',
    padding: spacing.stackMd,
  },
});
