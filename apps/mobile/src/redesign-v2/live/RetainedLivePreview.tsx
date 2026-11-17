import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, NativeModules, Platform, requireNativeComponent, StyleSheet, Text, View, type NativeSyntheticEvent, type StyleProp, type ViewStyle } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useAppLanguage } from '../i18n';
import { useServices } from '../state/ServicesContext';
import { useTheme } from '../design-system/theme';
import type { LiveCamera } from './liveProjection';
import type { LiveVideoSession } from './useLiveVideoSession';
import { previewStatusLabel, type PreviewDecision } from './previewPolicy';
import { useRetainedFrameAuthority } from './RetainedFrameAuthority';

export const supportsRetainedPreview = Platform.OS === 'android' && Boolean(NativeModules.VeyvizPreviewCache);
type FrameState = { state: 'empty' | 'last-frame' | 'live' | 'error'; capturedAt: number; streamURL?: string };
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
  const { t } = useTranslation('live');
  const { locale } = useAppLanguage();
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
      previous.capturedAt === nativeEvent.capturedAt && previous.streamURL === nativeEvent.streamURL
      ? previous : { ...nativeEvent, binding });
  }, [binding, permitted, session.onPresentationState, session.streamUrl]);
  const live = frame?.state === 'live' && frame.streamURL === session.streamUrl &&
    Boolean(session.streamUrl) && session.status === 'live' && decision.active;
  const hasFrame = permitted && Boolean(frame && frame.state !== 'empty' && frame.capturedAt > 0);
  const status = previewStatusLabel(decision, session.status === 'live' && !live ? (hasFrame ? 'stale' : 'connecting') : session.status, camera.health === 'offline');
  const loading = decision.active && camera.health !== 'offline' && !live &&
    ['idle', 'connecting', 'stale', 'live'].includes(session.status);
  const time = hasFrame ? new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(frame!.capturedAt) : '';

  return <View style={[styles.surface, style]}>
    {NativePreview && permitted ? <NativePreview key={binding} {...identity} streamURL={session.streamUrl}
      onFrameState={receive} style={StyleSheet.absoluteFill} /> : null}
    {!live ? <View pointerEvents="none" testID="retained-preview-status" style={[styles.status, hasFrame ? styles.overImage : undefined]}>
      {loading ? <ActivityIndicator color="#ffffff" accessibilityLabel={status.label} /> : null}
      <Text style={[styles.label, { fontFamily: theme.fontFamily.medium, fontSize: theme.fontSize.caption }]}>{status.label}</Text>
      {hasFrame ? <Text testID="retained-preview-time" style={[styles.label, { fontFamily: theme.fontFamily.medium, fontSize: theme.fontSize.caption }]}>{t('lastFrameAt', { time })}</Text> : null}
    </View> : null}
  </View>;
}

const styles = StyleSheet.create({
  surface: { flex: 1, width: '100%', height: '100%', backgroundColor: '#10151c' },
  status: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', gap: 8, padding: 8 },
  overImage: { backgroundColor: '#00000055' },
  label: { color: '#ffffff', textAlign: 'center', backgroundColor: '#000000aa', padding: 4 },
});
