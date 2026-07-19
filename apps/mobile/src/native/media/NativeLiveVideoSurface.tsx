import React, { useEffect, useRef } from 'react';
import { BackHandler, Pressable, StyleSheet, View } from 'react-native';

import { MaterialIcon, VeyvizText } from '../components';
import { borders, colors, dimensions, radii, spacing } from '../theme';

declare const require: (specifier: string) => {
  RTCView?: React.ComponentType<{
    streamURL: string;
    style?: unknown;
    objectFit?: 'contain' | 'cover';
    mirror?: boolean;
    zOrder?: number;
  }>;
};

const NativeRtcView = resolveNativeRtcView();

export type NativeLiveSessionState = 'connecting' | 'live' | 'recovering' | 'unavailable';

export interface NativeLiveVideoSurfaceProps {
  readonly streamUrl: string;
  readonly onClose: () => void;
  readonly cameraLabel?: string;
  readonly locationLabel?: string;
  readonly statusLabel?: string;
  readonly attentionLabel?: string;
  readonly qualityLabel?: string;
  readonly sessionState?: NativeLiveSessionState;
  readonly sessionMessage?: string;
  readonly audioMuted?: boolean;
  readonly onToggleAudio?: () => void;
  readonly onQualityPress?: () => void;
  readonly onSnapshot?: () => void;
  readonly onOpenHistory?: () => void;
  readonly onMore?: () => void;
  /** Called once when the surface unmounts so the owner can release its media lease. */
  readonly onTeardown?: () => void;
}

export function NativeLiveVideoSurface(props: NativeLiveVideoSurfaceProps) {
  const closeRef = useRef(props.onClose);
  const teardownRef = useRef(props.onTeardown);
  closeRef.current = props.onClose;
  teardownRef.current = props.onTeardown;

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      closeRef.current();
      return true;
    });
    return () => subscription.remove();
  }, []);

  useEffect(
    () => () => {
      teardownRef.current?.();
    },
    [],
  );

  const sessionState = props.sessionState ?? 'live';
  const statusLabel = props.statusLabel ?? sessionState;
  const stateTone =
    sessionState === 'unavailable'
      ? colors.critical
      : sessionState === 'recovering' || sessionState === 'connecting'
        ? colors.warning
        : colors.success;
  const videoAvailable = Boolean(NativeRtcView) && Boolean(props.streamUrl);

  return (
    <View accessibilityLabel={`${props.cameraLabel ?? 'Camera'} live view`} style={styles.surface}>
      <View style={styles.header}>
        <Pressable
          accessibilityLabel="Back from live view"
          accessibilityRole="button"
          onPress={props.onClose}
          style={({ pressed }) => [styles.back, pressed && styles.pressed]}
        >
          <MaterialIcon name="arrow-back" size={24} tone="textPrimary" />
        </Pressable>
        <View style={styles.identity}>
          <VeyvizText color="textPrimary" numberOfLines={2} variant="headlineMd" weight="700">
            {props.cameraLabel ?? 'Camera live view'}
          </VeyvizText>
          {props.locationLabel ? (
            <VeyvizText color="textSecondary" numberOfLines={2} variant="bodyMd">
              {props.locationLabel}
            </VeyvizText>
          ) : null}
        </View>
        <View style={styles.headerStatus}>
          <View style={[styles.statusDot, { backgroundColor: stateTone }]} />
          <VeyvizText
            color={
              sessionState === 'live'
                ? 'success'
                : sessionState === 'unavailable'
                  ? 'critical'
                  : 'warning'
            }
            uppercase
            variant="micro"
            weight="700"
          >
            {statusLabel}
          </VeyvizText>
        </View>
      </View>

      <View style={styles.videoFrame}>
        {videoAvailable && NativeRtcView ? (
          <NativeRtcView
            mirror={false}
            objectFit="contain"
            streamURL={props.streamUrl}
            style={styles.video}
            zOrder={2}
          />
        ) : (
          <View accessibilityLiveRegion="polite" style={styles.unavailable}>
            <MaterialIcon name="videocam-off" size={44} tone="critical" />
            <VeyvizText color="textPrimary" style={styles.centerText} variant="headlineMd">
              Live video unavailable
            </VeyvizText>
            <VeyvizText color="textSecondary" style={styles.centerText} variant="bodyMd">
              {props.sessionMessage ??
                (NativeRtcView
                  ? 'The authorized stream is not ready.'
                  : 'Secure live video is not supported by this build.')}
            </VeyvizText>
          </View>
        )}
        <View style={styles.liveStatus}>
          <View style={[styles.statusDot, { backgroundColor: stateTone }]} />
          <VeyvizText color="textPrimary" uppercase variant="micro" weight="700">
            {statusLabel}
          </VeyvizText>
          {props.qualityLabel ? (
            <VeyvizText color="textSecondary" uppercase variant="micro">
              {props.qualityLabel}
            </VeyvizText>
          ) : null}
        </View>
        {props.attentionLabel ? (
          <View accessibilityLiveRegion="polite" style={styles.attention}>
            <MaterialIcon name="directions-run" size={18} tone="warning" />
            <VeyvizText
              color="warning"
              numberOfLines={2}
              style={styles.flexText}
              variant="monoLabelSm"
              weight="700"
            >
              {props.attentionLabel}
            </VeyvizText>
          </View>
        ) : null}
      </View>

      <View accessibilityLabel="Live playback position" style={styles.scrubRow}>
        <VeyvizText color="textSecondary" variant="micro">
          -0:00
        </VeyvizText>
        <View style={styles.scrubTrack}>
          <View style={styles.scrubLive} />
        </View>
        <VeyvizText color="success" uppercase variant="micro" weight="700">
          LIVE
        </VeyvizText>
      </View>
      <View accessibilityLabel="Live view controls" style={styles.controls}>
        <FullscreenControl
          emphasized
          disabled={!props.onQualityPress}
          icon="hd"
          label={props.qualityLabel ?? 'HD'}
          onPress={props.onQualityPress}
        />
        <FullscreenControl
          disabled={!props.onSnapshot}
          icon="photo-camera"
          label={props.onSnapshot ? 'Snapshot' : 'Snapshot unavailable'}
          onPress={props.onSnapshot}
        />
        <FullscreenControl
          disabled={!props.onOpenHistory}
          icon="history"
          label={props.onOpenHistory ? 'History' : 'History unavailable'}
          onPress={props.onOpenHistory}
        />
        <FullscreenControl
          disabled={!props.onToggleAudio}
          icon={props.audioMuted === false ? 'volume-up' : 'volume-off'}
          label={
            !props.onToggleAudio
              ? 'Audio unavailable'
              : props.audioMuted === false
                ? 'Mute'
                : 'Unmute'
          }
          onPress={props.onToggleAudio}
        />
        <FullscreenControl
          disabled={!props.onMore}
          icon="more-vert"
          label={props.onMore ? 'More' : 'More unavailable'}
          onPress={props.onMore}
        />
      </View>
    </View>
  );
}

function FullscreenControl(props: {
  readonly disabled?: boolean;
  readonly emphasized?: boolean;
  readonly icon: string;
  readonly label: string;
  readonly onPress?: () => void;
}) {
  return (
    <Pressable
      accessibilityLabel={props.label}
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.control,
        props.emphasized && styles.controlEmphasized,
        props.disabled && styles.controlDisabled,
        pressed && styles.pressed,
      ]}
    >
      <MaterialIcon name={props.icon} size={22} tone="textPrimary" />
    </Pressable>
  );
}

function resolveNativeRtcView() {
  try {
    return require('react-native-webrtc').RTCView;
  } catch {
    return undefined;
  }
}

const styles = StyleSheet.create({
  surface: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.surfaceContainerLowest,
    zIndex: 100,
  },
  header: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderBottomColor: colors.borderMuted,
    borderBottomWidth: borders.hairline,
    flexDirection: 'row',
    gap: spacing.stackMd,
    minHeight: 76,
    paddingHorizontal: spacing.stackMd,
    paddingVertical: spacing.stackSm,
  },
  back: {
    alignItems: 'center',
    height: dimensions.minimumTouchTarget,
    justifyContent: 'center',
    width: dimensions.minimumTouchTarget,
  },
  identity: { flex: 1, minWidth: 0 },
  headerStatus: {
    alignItems: 'center',
    borderRadius: radii.lg,
    flexDirection: 'row',
    gap: spacing.xs,
    paddingHorizontal: spacing.stackSm,
    paddingVertical: spacing.xs,
  },
  attention: {
    alignItems: 'center',
    backgroundColor: colors.scrim,
    borderColor: colors.warning,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    flexDirection: 'row',
    gap: spacing.stackSm,
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.stackMd,
    paddingVertical: spacing.stackSm,
    position: 'absolute',
    right: spacing.stackMd,
    top: spacing.stackMd,
  },
  flexText: { flex: 1, minWidth: 0 },
  videoFrame: { backgroundColor: colors.black, flex: 1, overflow: 'hidden' },
  video: { backgroundColor: colors.black, height: '100%', width: '100%' },
  unavailable: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    gap: spacing.stackMd,
    justifyContent: 'center',
    padding: spacing.stackLg,
  },
  centerText: { textAlign: 'center' },
  liveStatus: {
    alignItems: 'center',
    backgroundColor: colors.scrim,
    borderRadius: radii.lg,
    flexDirection: 'row',
    gap: spacing.stackSm,
    left: spacing.stackMd,
    maxWidth: '80%',
    paddingHorizontal: spacing.stackSm,
    paddingVertical: spacing.xs,
    position: 'absolute',
    top: spacing.stackMd,
  },
  statusDot: { borderRadius: radii.circle, height: 8, width: 8 },
  scrubRow: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerLowest,
    flexDirection: 'row',
    gap: spacing.stackSm,
    minHeight: 34,
    paddingHorizontal: spacing.stackMd,
  },
  scrubTrack: {
    backgroundColor: colors.borderMuted,
    borderRadius: radii.circle,
    flex: 1,
    height: 3,
    overflow: 'hidden',
  },
  scrubLive: { backgroundColor: colors.critical, height: 3, width: '100%' },
  controls: {
    backgroundColor: colors.surfaceContainer,
    borderTopColor: colors.borderMuted,
    borderTopWidth: borders.hairline,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-around',
    paddingHorizontal: spacing.stackSm,
    paddingVertical: spacing.stackSm,
  },
  control: {
    alignItems: 'center',
    gap: spacing.unit,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    minWidth: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.stackSm,
  },
  controlEmphasized: { backgroundColor: colors.primaryContainer, borderRadius: radii.lg },
  controlDisabled: { opacity: 0.42 },
  pressed: { opacity: 0.72 },
});
