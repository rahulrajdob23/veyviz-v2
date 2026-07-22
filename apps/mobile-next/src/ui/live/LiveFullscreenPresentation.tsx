import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { MobileLiveTarget } from '@veyviz/mobile-runtime';
import { liveAvailabilityLabel, liveSourceStatusLabel } from '../../features/live/livePresentation';
import { colors, dimensions, radii, spacing, typography } from '../theme';

export function LiveFullscreenPresentation({
  camera,
  children,
  onBack,
  onOpenRecordings,
}: {
  camera: MobileLiveTarget;
  children: React.ReactNode;
  onBack(): void;
  onOpenRecordings?: () => void;
}) {
  const insets = useSafeAreaInsets();
  const live = camera.sourceStatus === 'online';
  const location = [camera.location.floorName, camera.location.zoneName]
    .filter(Boolean)
    .join(' / ');
  return (
    <View accessibilityLabel={`Live view ${camera.location.cameraName}`} style={styles.container}>
      <View style={styles.videoCanvas}>{children}</View>
      <View pointerEvents="none" style={styles.topShade} />
      <View pointerEvents="none" style={styles.bottomShade} />
      <View style={[styles.topOverlay, { top: insets.top + spacing.sm }]}>
        <Pressable
          accessibilityLabel="Back"
          accessibilityRole="button"
          onPress={onBack}
          style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}
        >
          <Text style={styles.backGlyph}>Back</Text>
        </Pressable>
        <View style={styles.identity}>
          <Text numberOfLines={1} style={styles.cameraName}>
            {camera.location.cameraName}
          </Text>
          {location ? (
            <Text numberOfLines={1} style={styles.location}>
              {location}
            </Text>
          ) : null}
        </View>
        <View style={styles.liveBadge}>
          <View style={[styles.statusDot, live ? styles.statusOnline : styles.statusMuted]} />
          <Text style={live ? styles.liveText : styles.mutedText}>
            {live ? 'LIVE' : liveSourceStatusLabel(camera).toUpperCase()}
          </Text>
        </View>
      </View>
      <View style={[styles.bottomOverlay, { bottom: insets.bottom + spacing.md }]}>
        <View style={styles.statusPanel}>
          <View style={styles.statusCopy}>
            <Text style={styles.statusLabel}>LIVE STATUS</Text>
            <Text style={styles.statusValue}>
              {liveSourceStatusLabel(camera)} / {liveAvailabilityLabel(camera)}
            </Text>
          </View>
          {onOpenRecordings ? (
            <Pressable
              accessibilityHint="Shows recordings filtered to this camera"
              accessibilityLabel={`Open recordings for ${camera.location.cameraName}`}
              accessibilityRole="button"
              onPress={onOpenRecordings}
              style={({ pressed }) => [styles.recordingsButton, pressed && styles.pressed]}
            >
              <Text style={styles.recordingsText}>Recordings</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}

export function LiveFullscreenUnavailable({ camera }: { camera: MobileLiveTarget }) {
  return (
    <View style={styles.unavailable}>
      <Text style={styles.unavailableTitle}>{liveSourceStatusLabel(camera)}</Text>
      <Text style={styles.unavailableMessage}>{liveAvailabilityLabel(camera)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { backgroundColor: colors.surfaceContainerLowest, flex: 1 },
  videoCanvas: { ...StyleSheet.absoluteFillObject, backgroundColor: colors.surfaceContainerLowest },
  topShade: {
    backgroundColor: 'rgba(0, 0, 0, 0.58)',
    height: 126,
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  bottomShade: {
    backgroundColor: 'rgba(0, 0, 0, 0.68)',
    bottom: 0,
    height: 148,
    left: 0,
    position: 'absolute',
    right: 0,
  },
  topOverlay: {
    alignItems: 'center',
    flexDirection: 'row',
    left: spacing.md,
    position: 'absolute',
    right: spacing.md,
    top: spacing.md,
  },
  backButton: {
    alignItems: 'center',
    backgroundColor: 'rgba(29, 32, 35, 0.82)',
    borderColor: colors.borderMuted,
    borderRadius: radii.circle,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    minWidth: 64,
    paddingHorizontal: spacing.sm,
  },
  backGlyph: { ...typography.label, color: colors.onSurface },
  pressed: { opacity: 0.72 },
  identity: { flex: 1, marginHorizontal: spacing.sm },
  cameraName: { ...typography.title, color: colors.onSurface },
  location: { ...typography.label, color: colors.onSurfaceVariant, marginTop: 2 },
  liveBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(29, 32, 35, 0.82)',
    borderColor: colors.borderMuted,
    borderRadius: radii.circle,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  statusDot: { borderRadius: radii.circle, height: 8, width: 8 },
  statusOnline: { backgroundColor: colors.success },
  statusMuted: { backgroundColor: colors.outline },
  liveText: { ...typography.label, color: colors.success },
  mutedText: { ...typography.label, color: colors.onSurfaceVariant },
  bottomOverlay: {
    bottom: spacing.lg,
    left: spacing.md,
    position: 'absolute',
    right: spacing.md,
  },
  statusPanel: {
    alignItems: 'center',
    backgroundColor: 'rgba(29, 32, 35, 0.9)',
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.sm,
    padding: spacing.sm,
  },
  statusCopy: { flex: 1 },
  statusLabel: { ...typography.label, color: colors.onSurfaceVariant },
  statusValue: { ...typography.body, color: colors.onSurface, marginTop: 2 },
  recordingsButton: {
    alignItems: 'center',
    backgroundColor: colors.primaryContainer,
    borderRadius: radii.circle,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.md,
  },
  recordingsText: { ...typography.label, color: colors.onPrimaryContainer },
  unavailable: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerLowest,
    flex: 1,
    justifyContent: 'center',
    padding: spacing.lg,
  },
  unavailableTitle: { ...typography.title, color: colors.onSurface },
  unavailableMessage: {
    ...typography.body,
    color: colors.onSurfaceVariant,
    marginTop: spacing.xs,
    textAlign: 'center',
  },
});
