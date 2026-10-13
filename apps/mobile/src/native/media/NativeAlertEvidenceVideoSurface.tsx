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
    props.onPlaybackError('The protected evidence clip could not be played on this device.');
  }, [playback.status, props.onPlaybackError]);

  return (
    <View
      accessibilityLabel={`${props.label} protected video evidence`}
      style={styles.frame}
      testID="evidence-viewer.video"
    >
      <TypedVideoView
        allowsFullscreen
        contentFit="contain"
        nativeControls
        player={player}
        style={styles.video}
        surfaceType="textureView"
      />
      {playback.status === 'loading' ? (
        <View
          accessibilityLabel="Loading protected evidence clip"
          accessibilityLiveRegion="polite"
          style={styles.loading}
        >
          <ActivityIndicator color={colors.primary} size="large" />
          <VeyvizText color="textPrimary" weight="600">
            Opening protected clip...
          </VeyvizText>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    aspectRatio: 16 / 9,
    backgroundColor: colors.black,
    borderColor: colors.borderMuted,
    borderWidth: borders.hairline,
    justifyContent: 'center',
    overflow: 'hidden',
    width: '100%',
  },
  video: { backgroundColor: colors.black, height: '100%', width: '100%' },
  loading: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    backgroundColor: 'rgba(7, 10, 15, 0.74)',
    gap: spacing.stackSm,
    justifyContent: 'center',
    padding: spacing.stackMd,
  },
});
