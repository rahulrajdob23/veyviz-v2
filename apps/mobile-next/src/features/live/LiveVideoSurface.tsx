import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { RTCView } from 'react-native-webrtc';
import type { LiveLifecycleSnapshot } from '@veyviz/mobile-runtime';
import { liveCoordinator } from '../../../app/runtime';
import { presentLiveSurface } from './liveSurfacePresentation';
import { getLiveStream, subscribeLiveStream } from './liveStreamStore';

export type LiveVideoSurfaceProps = Readonly<{
  cameraResourceId: string;
  cameraName: string;
  objectFit?: 'contain' | 'cover';
  style?: StyleProp<ViewStyle>;
}>;

export function LiveVideoSurface({
  cameraResourceId,
  cameraName,
  objectFit = 'cover',
  style,
}: LiveVideoSurfaceProps) {
  const [streamUrl, setStreamUrl] = React.useState(() => getLiveStream(cameraResourceId));
  const [snapshot, setSnapshot] = React.useState<LiveLifecycleSnapshot | undefined>(() =>
    liveCoordinator.snapshot(cameraResourceId),
  );
  const [retrying, setRetrying] = React.useState(false);
  const mounted = React.useRef(true);

  React.useEffect(() => {
    mounted.current = true;
    setStreamUrl(getLiveStream(cameraResourceId));
    setSnapshot(liveCoordinator.snapshot(cameraResourceId));
    const unsubscribeStream = subscribeLiveStream(cameraResourceId, setStreamUrl);
    const unsubscribeLifecycle = liveCoordinator.subscribe((next) => {
      if (next.cameraResourceId === cameraResourceId) setSnapshot(next);
    });
    return () => {
      mounted.current = false;
      unsubscribeLifecycle();
      unsubscribeStream();
    };
  }, [cameraResourceId]);

  const presentation = presentLiveSurface(snapshot);
  const retry = React.useCallback(async () => {
    if (retrying) return;
    setRetrying(true);
    try {
      await liveCoordinator.retry(cameraResourceId);
    } finally {
      if (mounted.current) setRetrying(false);
    }
  }, [cameraResourceId, retrying]);

  return (
    <View accessibilityLabel={`Live video for ${cameraName}`} style={[styles.container, style]}>
      {streamUrl ? (
        <RTCView
          accessibilityLabel={`${cameraName} live stream`}
          mirror={false}
          objectFit={objectFit}
          streamURL={streamUrl}
          style={styles.video}
        />
      ) : null}
      {!streamUrl || snapshot?.state !== 'playing' ? (
        <View accessibilityLiveRegion="polite" style={styles.stateLayer}>
          {presentation.busy || retrying ? (
            <ActivityIndicator color="#93c5fd" size="small" />
          ) : null}
          <Text style={styles.stateTitle}>
            {retrying ? 'Retrying live view' : presentation.title}
          </Text>
          {presentation.detail ? (
            <Text style={styles.stateDetail}>{presentation.detail}</Text>
          ) : null}
          {presentation.retryable && !retrying ? (
            <Pressable accessibilityRole="button" onPress={() => void retry()} style={styles.retry}>
              <Text style={styles.retryText}>Retry</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {presentation.showLiveBadge && streamUrl ? (
        <View accessibilityLabel="Live" style={styles.liveBadge}>
          <View style={styles.liveDot} />
          <Text style={styles.liveText}>LIVE</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    backgroundColor: '#050a13',
    justifyContent: 'center',
    minHeight: 160,
    overflow: 'hidden',
  },
  video: { ...StyleSheet.absoluteFillObject },
  stateLayer: {
    alignItems: 'center',
    backgroundColor: 'rgba(5, 10, 19, 0.78)',
    justifyContent: 'center',
    ...StyleSheet.absoluteFillObject,
    padding: 20,
  },
  stateTitle: { color: '#f8fafc', fontSize: 15, fontWeight: '700', marginTop: 8 },
  stateDetail: { color: '#cbd5e1', fontSize: 13, marginTop: 6, textAlign: 'center' },
  retry: {
    backgroundColor: '#2563eb',
    borderRadius: 8,
    marginTop: 12,
    paddingHorizontal: 18,
    paddingVertical: 9,
  },
  retryText: { color: '#fff', fontWeight: '700' },
  liveBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(5, 10, 19, 0.75)',
    borderRadius: 12,
    flexDirection: 'row',
    left: 10,
    paddingHorizontal: 9,
    paddingVertical: 5,
    position: 'absolute',
    top: 10,
  },
  liveDot: { backgroundColor: '#ef4444', borderRadius: 4, height: 8, marginRight: 6, width: 8 },
  liveText: { color: '#fff', fontSize: 11, fontWeight: '800', letterSpacing: 0.6 },
});
