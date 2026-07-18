import { useEvent } from 'expo';
import { useVideoPlayer, VideoView, type VideoViewProps } from 'expo-video';
import React, { useEffect } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import type { PrivateRecordingVideoSource } from '../../services/mobileRecordingPlaybackRuntime';

const TypedVideoView = VideoView as unknown as React.ComponentType<VideoViewProps>;

export function NativeRecordingVideoSurface(props: {
  source: PrivateRecordingVideoSource;
  onClose(): void;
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
    props.onPlaybackError('The protected recording could not be played on this device.');
  }, [playback.status]);

  return (
    <View accessibilityLabel="Secure recording player" style={styles.surface}>
      <View style={styles.header}>
        <View style={styles.headingCopy}>
          <Text style={styles.eyebrow}>SECURE RECORDING</Text>
          <Text numberOfLines={1} style={styles.title}>
            Protected playback
          </Text>
        </View>
        <Pressable accessibilityRole="button" onPress={props.onClose} style={styles.close}>
          <Text style={styles.closeText}>Close</Text>
        </Pressable>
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
            <ActivityIndicator color="#66D9C1" size="large" />
            <Text style={styles.loadingText}>Opening protected recording…</Text>
          </View>
        ) : null}
      </View>
      <Text style={styles.securityNote}>
        Playback is streamed through the authenticated Veyviz media proxy and stops when this screen
        closes.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  surface: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 110,
    backgroundColor: '#070A0F',
  },
  header: {
    minHeight: 72,
    paddingHorizontal: 20,
    paddingVertical: 12,
    backgroundColor: '#111823',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomColor: '#243041',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headingCopy: { flex: 1, paddingRight: 12 },
  eyebrow: { color: '#66D9C1', fontSize: 11, fontWeight: '800', letterSpacing: 1.4 },
  title: { color: '#F5F8FC', fontSize: 18, fontWeight: '700', marginTop: 3 },
  close: {
    minHeight: 44,
    minWidth: 72,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#42536A',
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeText: { color: '#F5F8FC', fontSize: 13, fontWeight: '700' },
  playerFrame: { flex: 1, backgroundColor: '#000000', justifyContent: 'center' },
  video: { width: '100%', height: '100%', backgroundColor: '#000000' },
  loading: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(7, 10, 15, 0.74)',
    gap: 12,
  },
  loadingText: { color: '#DCE5F1', fontSize: 14, fontWeight: '600' },
  securityNote: {
    color: '#9BACBF',
    fontSize: 12,
    lineHeight: 18,
    paddingHorizontal: 20,
    paddingVertical: 14,
    backgroundColor: '#111823',
  },
});
