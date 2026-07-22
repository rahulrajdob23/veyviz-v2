import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { MobileLiveTarget } from '@veyviz/mobile-runtime';
import { liveAvailabilityLabel, liveSourceStatusLabel } from '../../features/live/livePresentation';
import { colors, dimensions, radii, spacing, typography } from '../theme';

export function LiveGridHeader({ onRefresh }: { onRefresh(): void }) {
  return (
    <View style={styles.headingRow}>
      <View style={styles.headingCopy}>
        <Text style={styles.eyebrow}>SURVEILLANCE</Text>
        <Text style={styles.header}>Live View</Text>
        <Text style={styles.subtitle}>Cameras for the selected site</Text>
      </View>
      <Pressable
        accessibilityLabel="Refresh Live cameras"
        accessibilityRole="button"
        onPress={onRefresh}
        style={({ pressed }) => [styles.refresh, pressed && styles.pressed]}
      >
        <Text style={styles.refreshText}>Refresh</Text>
      </Pressable>
    </View>
  );
}

export function LiveZoneHeader({
  cameras,
  floorName,
  zoneName,
}: {
  cameras: readonly MobileLiveTarget[];
  floorName?: string;
  zoneName?: string;
}) {
  const onlineCount = cameras.filter((camera) => camera.sourceStatus === 'online').length;
  const unavailableCount = cameras.length - onlineCount;
  return (
    <View style={styles.zoneHeading}>
      <View style={styles.zoneCopy}>
        <Text style={styles.zoneTitle}>Zone: {zoneName || 'Unassigned'}</Text>
        {floorName ? <Text style={styles.zoneSubtitle}>{floorName}</Text> : null}
      </View>
      <View style={styles.zoneStatus}>
        <View
          style={[
            styles.statusDot,
            unavailableCount > 0 ? styles.statusDotWarning : styles.statusDotOnline,
          ]}
        />
        <Text style={unavailableCount > 0 ? styles.zoneWarning : styles.zoneOnline}>
          {unavailableCount > 0 ? `${unavailableCount} UNAVAILABLE` : `${onlineCount} ONLINE`}
        </Text>
      </View>
    </View>
  );
}

export function LiveCameraTile({
  camera,
  children,
  onOpen,
}: {
  camera: MobileLiveTarget;
  children: React.ReactNode;
  onOpen?: () => void;
}) {
  const online = camera.sourceStatus === 'online';
  const location = [camera.location.floorName, camera.location.zoneName]
    .filter(Boolean)
    .join(' / ');
  return (
    <View accessibilityLabel={`Live camera ${camera.location.cameraName}`} style={styles.card}>
      <View style={styles.previewFrame}>
        {children}
        <View pointerEvents="none" style={styles.cameraBadge}>
          <Text numberOfLines={1} style={styles.cameraBadgeText}>
            {camera.location.cameraName}
          </Text>
        </View>
        <View pointerEvents="none" style={styles.liveBadge}>
          <View
            style={[styles.statusDot, online ? styles.statusDotOnline : styles.statusDotMuted]}
          />
          <Text style={online ? styles.liveBadgeOnline : styles.liveBadgeMuted}>
            {online ? 'LIVE' : liveSourceStatusLabel(camera).toUpperCase()}
          </Text>
        </View>
      </View>
      <View style={styles.cardFooter}>
        <View style={styles.cardCopy}>
          {location ? (
            <Text numberOfLines={1} style={styles.location}>
              {location}
            </Text>
          ) : null}
          <Text numberOfLines={1} style={styles.availability}>
            {liveAvailabilityLabel(camera)}
          </Text>
        </View>
        {onOpen ? (
          <Pressable
            accessibilityLabel={`Open Live camera ${camera.location.cameraName}`}
            accessibilityRole="button"
            onPress={onOpen}
            style={({ pressed }) => [styles.openButton, pressed && styles.pressed]}
          >
            <Text style={styles.openButtonText}>Open Live</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

export function LiveUnavailableSurface({ camera }: { camera: MobileLiveTarget }) {
  return (
    <View style={styles.unavailableSurface}>
      <Text style={styles.unavailableTitle}>{liveSourceStatusLabel(camera)}</Text>
      <Text style={styles.unavailableMessage}>{liveAvailabilityLabel(camera)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  headingRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: spacing.lg,
  },
  headingCopy: { flex: 1, paddingRight: spacing.sm },
  eyebrow: { ...typography.label, color: colors.primary, letterSpacing: 1.2 },
  header: { ...typography.headline, color: colors.onSurface, marginTop: 2 },
  subtitle: { ...typography.body, color: colors.onSurfaceVariant, marginTop: 2 },
  refresh: {
    alignItems: 'center',
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.md,
  },
  refreshText: { ...typography.label, color: colors.primary },
  pressed: { opacity: 0.72 },
  zoneHeading: {
    alignItems: 'center',
    borderBottomColor: colors.borderMuted,
    borderBottomWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
    paddingBottom: spacing.sm,
  },
  zoneCopy: { flex: 1, paddingRight: spacing.sm },
  zoneTitle: { ...typography.title, color: colors.onSurface, fontSize: 18, lineHeight: 24 },
  zoneSubtitle: { ...typography.body, color: colors.onSurfaceVariant, marginTop: 2 },
  zoneStatus: { alignItems: 'center', flexDirection: 'row', gap: spacing.xs },
  zoneOnline: { ...typography.label, color: colors.success },
  zoneWarning: { ...typography.label, color: colors.warning },
  statusDot: { borderRadius: radii.circle, height: 8, width: 8 },
  statusDotOnline: { backgroundColor: colors.success },
  statusDotWarning: { backgroundColor: colors.warning },
  statusDotMuted: { backgroundColor: colors.outline },
  card: {
    backgroundColor: colors.surfaceContainerLow,
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: 1,
    marginBottom: spacing.md,
    overflow: 'hidden',
  },
  previewFrame: { aspectRatio: 16 / 9, backgroundColor: colors.surfaceContainerLowest },
  cameraBadge: {
    backgroundColor: 'rgba(11, 14, 17, 0.82)',
    borderRadius: radii.lg,
    left: spacing.sm,
    maxWidth: '62%',
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    position: 'absolute',
    top: spacing.sm,
  },
  cameraBadgeText: { ...typography.label, color: colors.onSurface },
  liveBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(11, 14, 17, 0.82)',
    borderRadius: radii.circle,
    flexDirection: 'row',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    position: 'absolute',
    right: spacing.sm,
    top: spacing.sm,
  },
  liveBadgeOnline: { ...typography.label, color: colors.success },
  liveBadgeMuted: { ...typography.label, color: colors.onSurfaceVariant },
  cardFooter: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
    minHeight: 64,
    padding: spacing.sm,
  },
  cardCopy: { flex: 1 },
  location: { ...typography.body, color: colors.onSurface },
  availability: { ...typography.label, color: colors.onSurfaceVariant, marginTop: 2 },
  openButton: {
    alignItems: 'center',
    backgroundColor: colors.primaryContainer,
    borderRadius: radii.xl,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.md,
  },
  openButtonText: { ...typography.label, color: colors.onPrimaryContainer },
  unavailableSurface: {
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
