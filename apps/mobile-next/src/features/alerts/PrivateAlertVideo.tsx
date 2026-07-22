import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useEvent } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';

export function PrivateAlertVideo(props: { uri: string; label: string }) {
  const player = useVideoPlayer({ uri: props.uri }, (instance) => {
    instance.loop = false;
    instance.showNowPlayingNotification = false;
    instance.staysActiveInBackground = false;
    instance.play();
  });
  const playback = useEvent(player, 'statusChange', { status: player.status, error: undefined });
  return (
    <View accessibilityLabel={`${props.label} video evidence`} style={styles.frame}>
      <VideoView
        contentFit="contain"
        fullscreenOptions={{ enable: true }}
        nativeControls
        player={player}
        style={styles.video}
        surfaceType="textureView"
      />
      {playback.status === 'error' ? (
        <View style={styles.error}>
          <Text style={styles.errorText}>This protected clip could not be played.</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    aspectRatio: 16 / 9,
    backgroundColor: '#000',
    borderRadius: 10,
    overflow: 'hidden',
    width: '100%',
  },
  video: { height: '100%', width: '100%' },
  error: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.78)',
    justifyContent: 'center',
    padding: 16,
  },
  errorText: { color: '#fecaca', textAlign: 'center' },
});
