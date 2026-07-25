import React from 'react';
import { MaterialIcons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { MobileLiveTarget } from '@veyviz/mobile-runtime';
import { liveAvailabilityLabel, liveSourceStatusLabel } from '../../features/live/livePresentation';
import { StatusBadge, type OperationalTone } from '../OperationalPrimitives';
import { colors, dimensions, radii, spacing, typography } from '../theme';

/**
 * Source status maps to a tone in exactly one place. `unknown` is deliberately
 * neutral: a camera the owner cannot vouch for must never be painted as
 * offline, because an operator would then stop looking at it.
 */
export function liveSourceTone(camera: MobileLiveTarget): OperationalTone {
  if (camera.sourceStatus === 'online') return 'success';
  if (camera.sourceStatus === 'offline') return 'critical';
  return 'neutral';
}

export function LiveGridHeader({ onRefresh }: { onRefresh(): void }) {
  return (
    <View style={styles.headingRow}>
      <View style={styles.headingCopy}>
        <Text style={styles.eyebrow}>SURVEILLANCE</Text>
        <Text accessibilityRole="header" style={styles.header}>
          Live View
        </Text>
        <Text style={styles.subtitle}>Cameras for the selected site</Text>
      </View>
      <Pressable
        accessibilityLabel="Refresh Live cameras"
        accessibilityRole="button"
        onPress={onRefresh}
        style={({ pressed }) => [styles.refresh, pressed && styles.pressed]}
      >
        <MaterialIcons color={colors.primary} name="refresh" size={18} />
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
  const offlineCount = cameras.filter((camera) => camera.sourceStatus === 'offline').length;
  const unknownCount = cameras.length - onlineCount - offlineCount;
  return (
    <View style={styles.zoneHeading}>
      <View style={styles.zoneCopy}>
        {/* A site with no zones configured is the common case, and "Zone:
            Unassigned" told the operator nothing except that a field was
            empty. Name the zone when there is one, say what the group is
            when there is not. */}
        <Text accessibilityRole="header" style={styles.zoneTitle}>
          {zoneName ? `Zone: ${zoneName}` : 'All cameras'}
        </Text>
        {floorName ? <Text style={styles.zoneSubtitle}>{floorName}</Text> : null}
      </View>
      <View style={styles.zoneStatus}>
        {onlineCount > 0 ? <StatusBadge label={`${onlineCount} ONLINE`} tone="success" /> : null}
        {offlineCount > 0 ? (
          <StatusBadge label={`${offlineCount} OFFLINE`} tone="critical" />
        ) : null}
        {unknownCount > 0 ? <StatusBadge label={`${unknownCount} UNKNOWN`} tone="neutral" /> : null}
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
  const location = [camera.location.floorName, camera.location.zoneName]
    .filter(Boolean)
    .join(' / ');
  return (
    <View accessibilityLabel={`Live camera ${camera.location.cameraName}`} style={styles.card}>
      <View style={styles.previewFrame}>
        {children}
        {/* Top-right: what the owner reports about the source. Top-left stays
            clear for the video surface's own LIVE tag, which reports whether
            the stream is actually playing. Two different facts, so this one
            never says "LIVE" — that would duplicate the playback tag and hide
            the case where an online camera is not rendering. */}
        <View pointerEvents="none" style={styles.statusOverlay}>
          <StatusBadge
            label={liveSourceStatusLabel(camera).toUpperCase()}
            tone={liveSourceTone(camera)}
          />
        </View>
        <View pointerEvents="none" style={styles.cameraBadge}>
          <Text numberOfLines={1} style={styles.cameraBadgeText}>
            {camera.location.cameraName}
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
            <MaterialIcons color={colors.onPrimaryContainer} name="fullscreen" size={18} />
            <Text style={styles.openButtonText}>Open Live</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

export function LiveUnavailableSurface({ camera }: { camera: MobileLiveTarget }) {
  const offline = camera.sourceStatus === 'offline';
  return (
    <View style={styles.unavailableSurface}>
      <MaterialIcons
        color={offline ? colors.critical : colors.textSecondary}
        name={offline ? 'videocam-off' : 'help-outline'}
        size={32}
      />
      <Text style={styles.unavailableTitle}>{liveSourceStatusLabel(camera)}</Text>
      <Text style={styles.unavailableMessage}>{liveAvailabilityLabel(camera)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  headingRow: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: spacing.lg,
  },
  headingCopy: { flex: 1, paddingRight: spacing.sm },
  eyebrow: { ...typography.sectionLabel, color: colors.primary },
  header: { ...typography.headline, color: colors.textPrimary, marginTop: 2 },
  subtitle: { ...typography.body, color: colors.textSecondary, marginTop: 2 },
  refresh: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerHigh,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.xs,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.sm,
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
  zoneTitle: { ...typography.subtitle, color: colors.textPrimary },
  zoneSubtitle: { ...typography.body, color: colors.textSecondary, marginTop: 2 },
  zoneStatus: {
    alignItems: 'center',
    flexDirection: 'row',
    flexShrink: 0,
    flexWrap: 'wrap',
    gap: spacing.xs,
    justifyContent: 'flex-end',
  },
  card: {
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    // Media keeps the sharp 4px radius so the usable frame stays maximal.
    borderRadius: radii.lg,
    borderWidth: 1,
    marginBottom: spacing.md,
    overflow: 'hidden',
  },
  previewFrame: { aspectRatio: 16 / 9, backgroundColor: colors.surfaceContainerLowest },
  cameraBadge: {
    backgroundColor: colors.surfaceContainerLowest,
    borderColor: colors.borderMuted,
    borderRadius: radii.default,
    borderWidth: StyleSheet.hairlineWidth,
    bottom: spacing.xs,
    left: spacing.xs,
    maxWidth: '72%',
    paddingHorizontal: spacing.xs,
    paddingVertical: 3,
    position: 'absolute',
  },
  cameraBadgeText: { ...typography.label, color: colors.textPrimary },
  statusOverlay: { position: 'absolute', right: spacing.xs, top: spacing.xs },
  cardFooter: {
    alignItems: 'center',
    borderTopColor: colors.borderMuted,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing.sm,
    minHeight: 64,
    padding: spacing.sm,
  },
  cardCopy: { flex: 1 },
  location: { ...typography.body, color: colors.onSurface },
  availability: { ...typography.label, color: colors.textSecondary, marginTop: 2 },
  openButton: {
    alignItems: 'center',
    backgroundColor: colors.primaryContainer,
    borderRadius: radii.lg,
    flexDirection: 'row',
    gap: spacing.xs,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.sm,
  },
  openButtonText: { ...typography.label, color: colors.onPrimaryContainer },
  unavailableSurface: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerLowest,
    flex: 1,
    gap: spacing.xs,
    justifyContent: 'center',
    padding: spacing.md,
  },
  unavailableTitle: { ...typography.subtitle, color: colors.textPrimary },
  unavailableMessage: {
    ...typography.body,
    color: colors.textSecondary,
    textAlign: 'center',
  },
});
