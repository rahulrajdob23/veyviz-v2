import React from 'react';
import { MaterialIcons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { MobileLiveTarget } from '@veyviz/mobile-runtime';
import { liveAvailabilityLabel, liveSourceStatusLabel } from '../../features/live/livePresentation';
import { StatusBadge } from '../OperationalPrimitives';
import { liveSourceTone } from './LiveGridPresentation';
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
  const location = [camera.location.siteName, camera.location.floorName, camera.location.zoneName]
    .filter(Boolean)
    .join(' > ');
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
          <MaterialIcons color={colors.textPrimary} name="arrow-back" size={24} />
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
        <StatusBadge
          label={live ? 'LIVE' : liveSourceStatusLabel(camera).toUpperCase()}
          tone={liveSourceTone(camera)}
        />
      </View>
      <View style={[styles.bottomOverlay, { bottom: insets.bottom + spacing.md }]}>
        <View style={styles.statusPanel}>
          <View style={styles.statusCopy}>
            <Text style={styles.statusLabel}>LIVE STATUS</Text>
            <Text numberOfLines={2} style={styles.statusValue}>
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
              <MaterialIcons color={colors.onPrimaryContainer} name="history" size={18} />
              <Text style={styles.recordingsText}>Recordings</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}

export function LiveFullscreenUnavailable({ camera }: { camera: MobileLiveTarget }) {
  const offline = camera.sourceStatus === 'offline';
  return (
    <View style={styles.unavailable}>
      <MaterialIcons
        color={offline ? colors.critical : colors.textSecondary}
        name={offline ? 'videocam-off' : 'help-outline'}
        size={40}
      />
      <Text style={styles.unavailableTitle}>{liveSourceStatusLabel(camera)}</Text>
      <Text style={styles.unavailableMessage}>{liveAvailabilityLabel(camera)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { backgroundColor: colors.surfaceContainerLowest, flex: 1 },
  videoCanvas: { ...StyleSheet.absoluteFillObject, backgroundColor: colors.surfaceContainerLowest },
  topShade: {
    backgroundColor: colors.surfaceContainerLowest,
    height: 126,
    left: 0,
    opacity: 0.72,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  bottomShade: {
    backgroundColor: colors.surfaceContainerLowest,
    bottom: 0,
    height: 148,
    left: 0,
    opacity: 0.82,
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
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    height: dimensions.minimumTouchTarget,
    justifyContent: 'center',
    width: dimensions.minimumTouchTarget,
  },
  pressed: { opacity: 0.72 },
  identity: { flex: 1, marginHorizontal: spacing.sm },
  cameraName: { ...typography.title, color: colors.textPrimary },
  location: { ...typography.label, color: colors.textSecondary, marginTop: 2 },
  bottomOverlay: {
    bottom: spacing.lg,
    left: spacing.md,
    position: 'absolute',
    right: spacing.md,
  },
  statusPanel: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.sm,
    padding: spacing.sm,
  },
  statusCopy: { flex: 1 },
  statusLabel: { ...typography.sectionLabel, color: colors.textSecondary },
  statusValue: { ...typography.body, color: colors.textPrimary, marginTop: 2 },
  recordingsButton: {
    alignItems: 'center',
    backgroundColor: colors.primaryContainer,
    borderRadius: radii.lg,
    flexDirection: 'row',
    gap: spacing.xs,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.sm,
  },
  recordingsText: { ...typography.label, color: colors.onPrimaryContainer },
  unavailable: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerLowest,
    flex: 1,
    gap: spacing.xs,
    justifyContent: 'center',
    padding: spacing.lg,
  },
  unavailableTitle: { ...typography.title, color: colors.textPrimary },
  unavailableMessage: {
    ...typography.body,
    color: colors.textSecondary,
    textAlign: 'center',
  },
});
