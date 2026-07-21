import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import type { AuthSession } from '@veyviz/mobile-runtime';
import { downloadPrivateRecordingMedia, purgePrivateRecordingMedia } from './privateRecordingMedia';

export function RecordingClipPlayer(props: {
  recordingId: string;
  path?: string;
  session: AuthSession;
}) {
  const [uri, setUri] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const player = useVideoPlayer(uri, (instance) => {
    instance.loop = false;
  });

  React.useEffect(() => () => void purgePrivateRecordingMedia(uri), [uri]);

  const load = React.useCallback(async () => {
    if (!props.path || loading) return;
    setLoading(true);
    setFailed(false);
    try {
      const next = await downloadPrivateRecordingMedia({
        recordingId: props.recordingId,
        kind: 'clip',
        path: props.path,
        session: props.session,
      });
      setUri(next);
      player.replace(next);
      player.play();
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [loading, player, props.path, props.recordingId, props.session]);

  if (!props.path) {
    return (
      <View style={styles.unavailable}>
        <Text style={styles.muted}>Video is not available for this recording.</Text>
      </View>
    );
  }
  if (uri) {
    return (
      <VideoView
        accessibilityLabel="Recording video"
        player={player}
        nativeControls
        contentFit="contain"
        style={styles.video}
      />
    );
  }
  return (
    <View style={styles.unavailable}>
      {loading ? <ActivityIndicator color="#45E08D" /> : null}
      {failed ? <Text style={styles.error}>Video could not be loaded. Try again.</Text> : null}
      {!loading ? (
        <Pressable accessibilityRole="button" onPress={() => void load()} style={styles.button}>
          <Text style={styles.buttonText}>{failed ? 'Retry video' : 'Play recording'}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  video: { width: '100%', aspectRatio: 16 / 9, borderRadius: 14, backgroundColor: '#050709' },
  unavailable: {
    minHeight: 180,
    borderRadius: 14,
    backgroundColor: '#111820',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    padding: 20,
  },
  muted: { color: '#96A2AE', textAlign: 'center' },
  error: { color: '#FF9D9D', textAlign: 'center' },
  button: {
    backgroundColor: '#45E08D',
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 22,
  },
  buttonText: { color: '#07100B', fontWeight: '800' },
});
