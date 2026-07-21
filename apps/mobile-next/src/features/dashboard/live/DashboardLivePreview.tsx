import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { MobileLiveTarget } from '@veyviz/mobile-runtime';
import { LiveVideoSurface } from '../../live/LiveVideoSurface';

export function DashboardLivePreview({
  camera,
  onOpen,
}: {
  camera: MobileLiveTarget;
  onOpen(): void;
}) {
  const location = [camera.location.floorName, camera.location.zoneName]
    .filter(Boolean)
    .join(' / ');

  return (
    <View
      accessibilityLabel={`Dashboard live preview ${camera.location.cameraName}`}
      style={styles.card}
    >
      <View style={styles.heading}>
        <View style={styles.headingText}>
          <Text style={styles.eyebrow}>LIVE CAMERA</Text>
          <Text numberOfLines={1} style={styles.cameraName}>
            {camera.location.cameraName}
          </Text>
          {location ? (
            <Text numberOfLines={1} style={styles.location}>
              {location}
            </Text>
          ) : null}
        </View>
        <Pressable accessibilityRole="button" onPress={onOpen} style={styles.openButton}>
          <Text style={styles.openButtonText}>Open Live</Text>
        </Pressable>
      </View>
      <LiveVideoSurface
        cameraName={camera.location.cameraName}
        cameraResourceId={camera.identity.resourceId}
        style={styles.video}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#111c2f',
    borderColor: '#23314b',
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 12,
    overflow: 'hidden',
  },
  heading: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    padding: 14,
  },
  headingText: { flex: 1, marginRight: 12 },
  eyebrow: { color: '#60a5fa', fontSize: 11, fontWeight: '800', letterSpacing: 0.8 },
  cameraName: { color: '#f8fafc', fontSize: 17, fontWeight: '700', marginTop: 4 },
  location: { color: '#94a3b8', fontSize: 12, marginTop: 3 },
  openButton: {
    borderColor: '#3b82f6',
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  openButtonText: { color: '#93c5fd', fontSize: 12, fontWeight: '700' },
  video: { aspectRatio: 16 / 9, minHeight: 0 },
});
