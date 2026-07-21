import { useState, useCallback, useRef, useEffect } from 'react';
import { View, StyleSheet } from 'react-native';
import { LiveScreen } from '@veyviz/mobile/src/native/screens/LiveScreen';
import type { LiveCamera, LiveZone } from '@veyviz/mobile/src/native/screens/LiveScreen';
import { NativeLiveGridPlaybackPool } from '@veyviz/mobile/src/native/media';
import { api, sessionRuntime } from '../runtime';

export default function LiveTab() {
  const [zones, setZones] = useState<readonly LiveZone[]>([]);
  const [previewMode, setPreviewMode] = useState<'off' | 'live'>('live');
  const [playbackEvents, setPlaybackEvents] = useState({});
  const [remoteStreams, setRemoteStreams] = useState<Record<string, string>>({});

  const poolRef = useRef<NativeLiveGridPlaybackPool | null>(null);

  if (!poolRef.current) {
    poolRef.current = new NativeLiveGridPlaybackPool({
      api: api,
      sessions: sessionRuntime,
      maxSessions: 6,
      onEvent: (event) => {
        setPlaybackEvents((current) => ({ ...current, [event.cameraResourceId]: event }));
      },
    });
  }

  useEffect(() => {
    return () => {
      void poolRef.current?.stopAll();
    };
  }, []);

  const handleStartPreview = useCallback(async (camera: LiveCamera, onRemoteStreamUrl: (url: string | undefined) => void) => {
    if (!poolRef.current) return { ok: false as const, error: { code: 'FAILED', message: 'No pool', retryable: false }, meta: {} };
    
    // Wire the callback through state so LiveScreen receives it
    const handleRemoteStream = (url: string | undefined) => {
      setRemoteStreams((prev) => ({ ...prev, [camera.id]: url ?? '' }));
      onRemoteStreamUrl(url);
    };

    return poolRef.current.start(
      { resourceId: camera.id, cameraId: camera.cameraId, agentId: camera.agentId },
      handleRemoteStream
    );
  }, []);

  const handleStopPreview = useCallback(async (camera: LiveCamera) => {
    if (!poolRef.current) return;
    await poolRef.current.stop({
      resourceId: camera.id,
      cameraId: camera.cameraId,
      agentId: camera.agentId
    });
  }, []);

  const requestLivePreviewTicket = useCallback(async (camera: LiveCamera) => {
    const session = await sessionRuntime.loadSession();
    if (!session || !camera.agentId?.trim()) {
      return {
        ok: false as const,
        error: { code: 'MOBILE_VALIDATION_FAILED', message: 'Identity unavailable', retryable: false },
        meta: {}
      };
    }
    return api.requestSdPreviewTicket(session, {
      agentId: camera.agentId,
      cameraId: camera.cameraId,
    });
  }, []);

  return (
    <View style={styles.container}>
      <LiveScreen
        apiBaseUrl={process.env.EXPO_PUBLIC_API_BASE_URL}
        embedded={false}
        scopeLabel="All Sites"
        zones={zones}
        previewEnabled={true}
        previewMode={previewMode}
        playbackEvents={playbackEvents}
        remoteStreamUrls={remoteStreams}
        onRequestPreviewTicket={requestLivePreviewTicket}
        onPreviewModeChange={setPreviewMode as any}
        onStartStreamPreview={handleStartPreview}
        onStopStreamPreview={handleStopPreview}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000',
  }
});


