import React from 'react';
import { ActivityIndicator, Image, StyleSheet, Text, View } from 'react-native';
import type { AuthSession } from '@veyviz/mobile-runtime';
import { downloadPrivateRecordingMedia, purgePrivateRecordingMedia } from './privateRecordingMedia';

export function SecureRecordingThumbnail(props: {
  recordingId: string;
  path?: string;
  session: AuthSession;
}) {
  const [uri, setUri] = React.useState<string | null>(null);
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    let active = true;
    let downloaded: string | null = null;
    setUri(null);
    setFailed(false);
    if (!props.path) return;
    void downloadPrivateRecordingMedia({
      recordingId: props.recordingId,
      kind: 'thumbnail',
      path: props.path,
      session: props.session,
    })
      .then((value) => {
        downloaded = value;
        if (active) setUri(value);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      void purgePrivateRecordingMedia(downloaded);
    };
  }, [props.path, props.recordingId, props.session]);

  if (!props.path)
    return (
      <View style={styles.empty}>
        <Text style={styles.text}>No preview</Text>
      </View>
    );
  if (failed)
    return (
      <View style={styles.empty}>
        <Text style={styles.text}>Preview unavailable</Text>
      </View>
    );
  if (!uri)
    return (
      <View style={styles.empty}>
        <ActivityIndicator color="#45E08D" />
      </View>
    );
  return <Image accessibilityLabel="Recording thumbnail" source={{ uri }} style={styles.image} />;
}

const styles = StyleSheet.create({
  image: { width: 112, height: 72, borderRadius: 10, backgroundColor: '#111820' },
  empty: {
    width: 112,
    height: 72,
    borderRadius: 10,
    backgroundColor: '#111820',
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { color: '#82909F', fontSize: 11 },
});
