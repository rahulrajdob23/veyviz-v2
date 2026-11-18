import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, NativeModules, Platform, requireNativeComponent, StyleSheet, Text, View, type NativeSyntheticEvent, type StyleProp, type ViewStyle } from 'react-native';
import { useServices } from '../state/ServicesContext';
import { useTheme } from '../design-system/theme';
import type { LiveCamera } from './liveProjection';
import type { LiveVideoSession } from './useLiveVideoSession';
import { previewStatusLabel, type PreviewDecision } from './previewPolicy';
import { useRetainedFrameAuthority } from './RetainedFrameAuthority';

export const supportsRetainedPreview = Platform.OS === 'android' && Boolean(NativeModules.VeyvizPreviewCache);
type FrameState = { state: 'empty' | 'last-frame' | 'live' | 'error'; streamURL?: string };
type NativePreviewProps = {
  owner: string;
  cameraKey: string;
  streamURL?: string;
  style: StyleProp<ViewStyle>;
  onFrameState: (event: NativeSyntheticEvent<FrameState>) => void;
};
const NativePreview = supportsRetainedPreview ? requireNativeComponent<NativePreviewProps>('VeyvizRetainedPreview') : null;

export function RetainedLivePreview({ camera, session, decision, style }: {
  camera: LiveCamera;
  session: LiveVideoSession;
  decision: PreviewDecision;
  style?: StyleProp<ViewStyle>;
}) {
  const theme = useTheme();
  const { livePool } = useServices();
  const authority = useRetainedFrameAuthority();
  const identity = livePool.frameIdentity({ ...camera, agentId: camera.agentId ?? undefined }, authority);
  const binding = `${identity.owner}:${identity.cameraKey}`;
  const permitted = decision.reason !== 'not-permitted';
  useEffect(() => {
    if (!permitted) NativeModules.VeyvizPreviewCache?.evict(identity.owner, identity.cameraKey);
  }, [identity.owner, identity.cameraKey, permitted]);
  const [held, setHeld] = useState<(FrameState & { binding: string }) | null>(null);
  const frame = held?.binding === binding ? held : null;
  const receive = useCallback(({ nativeEvent }: NativeSyntheticEvent<FrameState>) => {
    if (!permitted) return;
    if (nativeEvent.streamURL && nativeEvent.streamURL === session.streamUrl &&
        (nativeEvent.state === 'live' || nativeEvent.state === 'error')) {
      session.onPresentationState?.(nativeEvent.streamURL, nativeEvent.state === 'live');
    }
    setHeld((previous) => previous?.binding === binding && previous.state === nativeEvent.state &&
      previous.streamURL === nativeEvent.streamURL
      ? previous : { ...nativeEvent, binding });
  }, [binding, permitted, session.onPresentationState, session.streamUrl]);
  const live = frame?.state === 'live' && frame.streamURL === session.streamUrl &&
    Boolean(session.streamUrl) && session.status === 'live' && decision.active;
  const hasFrame = permitted && (frame?.state === 'last-frame' || frame?.state === 'live');
  const status = previewStatusLabel(decision, session.status === 'live' && !live ? 'connecting' : session.status, camera.health === 'offline');
  const loading = decision.active && camera.health !== 'offline' && !live &&
    ['idle', 'connecting', 'stale', 'live'].includes(session.status);

  return <View style={[styles.surface, style]}>
    {NativePreview && permitted ? <NativePreview key={binding} {...identity} streamURL={session.streamUrl}
      onFrameState={receive} style={StyleSheet.absoluteFill} /> : null}
    {!live && (loading || status.label) ? <View pointerEvents="none" testID="retained-preview-status" style={styles.status}>
      {loading ? <View style={styles.spinner}>
        <ActivityIndicator size="small" color="#ffffff" accessibilityLabel={status.label} />
      </View> : null}
      {!hasFrame || !loading ? <Text style={[styles.label, { fontFamily: theme.fontFamily.medium, fontSize: theme.fontSize.caption }]}>{status.label}</Text> : null}
    </View> : null}
  </View>;
}

const styles = StyleSheet.create({
  surface: { flex: 1, width: '100%', height: '100%', backgroundColor: '#10151c' },
  status: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', gap: 8, padding: 8 },
  spinner: { backgroundColor: '#00000099', borderRadius: 18, padding: 7 },
  label: { color: '#ffffff', textAlign: 'center', backgroundColor: '#000000aa', padding: 4 },
});
