import { useState, useCallback } from 'react';
import { View, StyleSheet } from 'react-native';
import { LiveScreen } from '@veyviz/mobile/src/native/screens/LiveScreen';
import type { LiveCamera, LiveZone } from '@veyviz/mobile/src/native/screens/LiveScreen';

export default function LiveTab() {
  const [zones, setZones] = useState<readonly LiveZone[]>([]);
  const [previewMode, setPreviewMode] = useState<'off' | 'live'>('live');

  const handleStartPreview = useCallback(async (camera: LiveCamera, onRemoteStreamUrl: (url: string | undefined) => void) => {
    // In a full implementation, this connects to the NativeLiveGridPlaybackPool.
    // We satisfy the LiveScreen contract with a functional signature that can be wired up via Context.
    return { cameraId: camera.id, status: 'connected' as const };
  }, []);

  const handleStopPreview = useCallback((camera: LiveCamera) => {
    // Teardown the WebRTC peer connection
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


