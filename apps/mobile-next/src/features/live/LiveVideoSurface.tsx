import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { RTCView } from 'react-native-webrtc';
import type { LiveLifecycleSnapshot } from '@veyviz/mobile-runtime';
import { liveCoordinator } from '../../../app/runtime';
import { colors, dimensions, radii, spacing, typography } from '../../ui/theme';
import { presentLiveSurface } from './liveSurfacePresentation';
import { getLiveStream, subscribeLiveStream } from './liveStreamStore';

export type LiveVideoSurfaceProps = Readonly<{
  cameraResourceId: string;
  cameraName: string;
  objectFit?: 'contain' | 'cover';
  /**
   * The badge is pinned to the top-left of the surface, which reads well on a
   * grid tile and badly on a fullscreen one — there it lands under the status
   * bar and repeats the badge the fullscreen header already shows. A screen
   * that states liveness itself turns this off.
   */
  showLiveBadge?: boolean;
  style?: StyleProp<ViewStyle>;
}>;

export function LiveVideoSurface({
  cameraResourceId,
  cameraName,
  objectFit = 'cover',
  showLiveBadge = true,
  style,
}: LiveVideoSurfaceProps) {
  const [streamUrl, setStreamUrl] = React.useState(() => getLiveStream(cameraResourceId));
  const [snapshot, setSnapshot] = React.useState<LiveLifecycleSnapshot | undefined>(() =>
    liveCoordinator.snapshot(cameraResourceId),
  );
  const [retrying, setRetrying] = React.useState(false);
  const mounted = React.useRef(true);

  React.useEffect(() => {
    mounted.current = true;
    setStreamUrl(getLiveStream(cameraResourceId));
    setSnapshot(liveCoordinator.snapshot(cameraResourceId));
    const unsubscribeStream = subscribeLiveStream(cameraResourceId, setStreamUrl);
    const unsubscribeLifecycle = liveCoordinator.subscribe((next) => {
      if (next.cameraResourceId === cameraResourceId) setSnapshot(next);
    });
    return () => {
      mounted.current = false;
      unsubscribeLifecycle();
      unsubscribeStream();
    };
  }, [cameraResourceId]);

  const presentation = presentLiveSurface(snapshot);
  const retry = React.useCallback(async () => {
    if (retrying) return;
    setRetrying(true);
    try {
      await liveCoordinator.retry(cameraResourceId);
    } finally {
      if (mounted.current) setRetrying(false);
    }
  }, [cameraResourceId, retrying]);

  return (
    <View accessibilityLabel={`Live video for ${cameraName}`} style={[styles.container, style]}>
      {streamUrl ? (
        <RTCView
          accessibilityLabel={`${cameraName} live stream`}
          mirror={false}
          objectFit={objectFit}
          streamURL={streamUrl}
          style={styles.video}
        />
      ) : null}
      {!streamUrl || snapshot?.state !== 'playing' ? (
        <View accessibilityLiveRegion="polite" style={styles.stateLayer}>
          {presentation.busy || retrying ? (
            <ActivityIndicator color={colors.primary} size="small" />
          ) : null}
          <Text style={styles.stateTitle}>
            {retrying ? 'Retrying live view' : presentation.title}
          </Text>
          {presentation.detail ? (
            <Text style={styles.stateDetail}>{presentation.detail}</Text>
          ) : null}
          {presentation.retryable && !retrying ? (
            <Pressable accessibilityRole="button" onPress={() => void retry()} style={styles.retry}>
              <Text style={styles.retryText}>Retry</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {showLiveBadge && presentation.showLiveBadge && streamUrl ? (
        <View accessibilityLabel="Live" style={styles.liveBadge}>
          <View style={styles.liveDot} />
          <Text style={styles.liveText}>LIVE</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerLowest,
    justifyContent: 'center',
    minHeight: 160,
    overflow: 'hidden',
  },
  video: { ...StyleSheet.absoluteFillObject },
  stateLayer: {
    alignItems: 'center',
    backgroundColor: colors.scrimStrong,
    justifyContent: 'center',
    ...StyleSheet.absoluteFillObject,
    padding: spacing.md,
  },
  stateTitle: { ...typography.subtitle, color: colors.textPrimary, marginTop: spacing.xs },
  stateDetail: {
    ...typography.body,
    color: colors.textSecondary,
    marginTop: spacing.xs,
    textAlign: 'center',
  },
  retry: {
    alignItems: 'center',
    backgroundColor: colors.primaryContainer,
    borderRadius: radii.lg,
    justifyContent: 'center',
    marginTop: spacing.sm,
    minHeight: dimensions.minimumTouchTarget,
    minWidth: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.md,
  },
  retryText: { ...typography.label, color: colors.onPrimary, letterSpacing: 0.8 },
  liveBadge: {
    alignItems: 'center',
    backgroundColor: colors.scrim,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.xs,
    left: spacing.sm,
    paddingHorizontal: spacing.xs,
    paddingVertical: 4,
    position: 'absolute',
    top: spacing.sm,
  },
  // Green per the design system: the LIVE tag means "playing", not "alarm".
  // Red is reserved for active threats and high-severity alerts.
  liveDot: { backgroundColor: colors.success, borderRadius: radii.circle, height: 8, width: 8 },
  liveText: { ...typography.label, color: colors.textPrimary, letterSpacing: 1.2 },
});
