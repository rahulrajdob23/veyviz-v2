import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';

import type { MobileApiResult } from '../../services/mobileApiClient';
import type { MobileSdPreviewTicket } from '../../services/veyvizPorts';
import { useNativeSdPreview } from '../hooks/useNativeSdPreview';
import type { LiveCamera } from '../screens/LiveScreen';
import { borders, colors, dimensions, radii, spacing } from '../theme';
import { mobileTestIds } from '../testIds';
import { MaterialIcon } from './MaterialIcon';
import { VeyvizText } from './VeyvizText';

export interface LivePreviewCardProps {
  readonly activePreview: boolean;
  readonly apiBaseUrl?: string;
  /** Measured grid width. Supplying it prevents a flex row from collapsing to media height. */
  readonly cardWidth?: number;
  readonly camera: LiveCamera;
  readonly onOpen?: (camera: LiveCamera) => void;
  readonly onRequestPreviewTicket?: (
    camera: LiveCamera,
  ) => Promise<MobileApiResult<MobileSdPreviewTicket>>;
  readonly externalStreamUrl?: string;
  readonly onRetry?: (camera: LiveCamera) => void;
  readonly onStartStreamPreview?: (
    camera: LiveCamera,
    onRemoteStreamUrl: (streamUrl: string | undefined) => void,
    ownerId?: string,
  ) => Promise<MobileApiResult<{ cameraId: string; status: 'connected' }>>;
  readonly onStopStreamPreview?: (camera: LiveCamera, ownerId?: string) => Promise<void> | void;
  readonly previewMode?: LivePreviewMode;
  readonly playbackEvent?: {
    readonly state:
      | 'requesting'
      | 'connecting'
      | 'playing'
      | 'recovering'
      | 'paused'
      | 'offline'
      | 'unavailable'
      | 'idle';
    readonly reason?: string;
  };
}

export type LivePreviewMode = 'live' | 'data-saver' | 'off';

declare const require: (specifier: string) => {
  RTCView?: React.ComponentType<{
    streamURL: string;
    style?: unknown;
    objectFit?: 'contain' | 'cover';
    mirror?: boolean;
    zOrder?: number;
    testID?: string;
  }>;
};

let livePreviewOwnerSequence = 0;
const NativeRtcView = resolveNativeRtcView();

export function LivePreviewCard(props: LivePreviewCardProps) {
  const onStartStreamPreviewRef = useRef(props.onStartStreamPreview);
  const onStopStreamPreviewRef = useRef(props.onStopStreamPreview);
  const cameraRef = useRef(props.camera);
  onStartStreamPreviewRef.current = props.onStartStreamPreview;
  onStopStreamPreviewRef.current = props.onStopStreamPreview;
  cameraRef.current = props.camera;
  const [streamUrl, setStreamUrl] = useState<string>();
  const renderedStreamUrl = props.externalStreamUrl || streamUrl;
  const ownerIdRef = useRef(`live-card-${++livePreviewOwnerSequence}`);
  const [attempt, setAttempt] = useState(0);
  const [slow, setSlow] = useState(false);
  const [streamState, setStreamState] = useState<{
    status: 'idle' | 'connecting' | 'live' | 'unavailable';
    message?: string;
    retryable?: boolean;
  }>({ status: 'idle' });
  const requestTicket = useCallback(
    () =>
      props.onRequestPreviewTicket?.(props.camera) ??
      Promise.resolve<MobileApiResult<MobileSdPreviewTicket>>({
        ok: false,
        error: {
          code: 'MOBILE_CAPABILITY_DISABLED',
          message: 'Live preview is unavailable.',
          retryable: false,
        },
        meta: {},
      }),
    [attempt, props.camera, props.onRequestPreviewTicket],
  );
  const offline = props.camera.status === 'offline';
  const statusUnknown = props.camera.status === 'unknown';
  const sourceUnavailable = props.camera.status === 'unavailable';
  const degraded = props.camera.status === 'degraded';
  const motion = props.camera.status === 'motion';
  const missingTransportIdentity = !props.camera.agentId?.trim() || !props.camera.cameraId.trim();
  const previewMode = props.previewMode ?? 'live';
  const streamPreviewActive =
    props.activePreview && previewMode === 'live' && !offline && Boolean(props.camera.agentId);
  const mountedRef = useRef(false);
  const streamPreviewActiveRef = useRef(streamPreviewActive);
  const hasStreamPreviewStarter = Boolean(props.onStartStreamPreview);
  const cameraResourceIdRef = useRef(props.camera.id);
  streamPreviewActiveRef.current = streamPreviewActive;
  cameraResourceIdRef.current = props.camera.id;
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      streamPreviewActiveRef.current = false;
    };
  }, []);
  const acceptRemoteStream = useCallback((next: string | undefined) => {
    if (!mountedRef.current || !streamPreviewActiveRef.current) return;
    setStreamUrl(next);
    setStreamState({ status: next ? 'live' : 'connecting' });
    console.info('mobile_live_grid_remote_stream_attachment', {
      cameraResourceId: cameraResourceIdRef.current,
      remoteStreamAttached: Boolean(next),
    });
  }, []);
  // Do not negotiate the image socket and WHEP at the same time. The image
  // transport is the data-saver path and the bounded fallback after WHEP fails.
  const imagePreviewActive =
    props.activePreview &&
    !offline &&
    (previewMode === 'data-saver' ||
      (previewMode === 'live' &&
        (streamState.status === 'unavailable' || !props.onStartStreamPreview)));
  const preview = useNativeSdPreview({
    active: imagePreviewActive && !renderedStreamUrl,
    agentId: props.camera.agentId,
    apiBaseUrl: props.apiBaseUrl,
    cameraId: props.camera.cameraId,
    requestTicket,
  });
  const stale = preview.status === 'stale';
  const previewPaused = !offline && !props.activePreview;
  const unavailable =
    !offline &&
    (missingTransportIdentity ||
      (streamState.status === 'unavailable' &&
        preview.status === 'unavailable' &&
        !preview.imageUri));
  const waitingForFirstFrame =
    props.activePreview &&
    previewMode !== 'off' &&
    !offline &&
    !unavailable &&
    !renderedStreamUrl &&
    !preview.imageUri;

  useEffect(() => {
    setSlow(false);
    if (!waitingForFirstFrame) return;
    const timer = setTimeout(() => setSlow(true), 5_000);
    return () => clearTimeout(timer);
  }, [attempt, waitingForFirstFrame]);

  useEffect(() => {
    const startStreamPreview = onStartStreamPreviewRef.current;
    if (!streamPreviewActive || !startStreamPreview) {
      setStreamUrl(undefined);
      setStreamState({ status: 'idle' });
      return;
    }
    let active = true;
    setStreamState({ status: 'connecting' });
    void startStreamPreview(cameraRef.current, acceptRemoteStream, ownerIdRef.current)
      .then((result) => {
        if (!active) return;
        if (result.ok) {
          setStreamState({ status: 'live' });
          return;
        }
        setStreamUrl(undefined);
        setStreamState({
          status: 'unavailable',
          message: result.error.message,
          retryable: result.error.retryable,
        });
      })
      .catch(() => {
        if (active) {
          setStreamUrl(undefined);
          setStreamState({
            status: 'unavailable',
            message: 'Live preview could not be started.',
            retryable: true,
          });
        }
      });
    return () => {
      active = false;
      setStreamUrl(undefined);
    };
  }, [
    attempt,
    acceptRemoteStream,
    hasStreamPreviewStarter,
    offline,
    props.camera.agentId,
    props.camera.cameraId,
    props.camera.id,
    streamPreviewActive,
  ]);

  useEffect(() => {
    if (!streamPreviewActive) return;
    const ownedCamera = cameraRef.current;
    return () => {
      void onStopStreamPreviewRef.current?.(ownedCamera, ownerIdRef.current);
    };
  }, [streamPreviewActive, props.camera.agentId, props.camera.cameraId, props.camera.id]);

  const previewOff = previewMode === 'off';
  const statusLabel = statusUnknown
    ? 'STATUS UNKNOWN'
    : sourceUnavailable
      ? 'UNAVAILABLE'
      : offline
        ? 'OFFLINE'
        : motion
          ? 'MOTION ALERT'
          : degraded
            ? 'DEGRADED'
            : props.playbackEvent?.state === 'recovering'
              ? 'RECOVERING'
              : props.playbackEvent?.state === 'unavailable'
                ? 'UNAVAILABLE'
                : props.playbackEvent?.state === 'offline'
                  ? 'OFFLINE'
                  : renderedStreamUrl
                    ? 'LIVE'
                    : preview.status === 'live'
                      ? 'PREVIEW'
                      : stale
                        ? 'STALE'
                        : unavailable
                          ? 'UNAVAILABLE'
                          : previewOff
                            ? 'PREVIEW OFF'
                            : previewPaused
                              ? 'PAUSED'
                              : 'CONNECTING';
  const statusTone =
    offline || unavailable
      ? 'critical'
      : motion || degraded || stale
        ? 'warning'
        : statusLabel === 'LIVE' || statusLabel === 'PREVIEW'
          ? 'success'
          : 'primary';
  const retry = () => {
    setAttempt((current) => current + 1);
    if (offline) props.onRetry?.(props.camera);
  };

  const emptyMessage = statusUnknown
    ? 'Camera status is unavailable. Refresh to check again.'
    : sourceUnavailable
      ? 'Live video is temporarily unavailable for this camera.'
      : offline
        ? 'Camera offline'
        : props.playbackEvent?.state === 'recovering'
          ? playbackReason(props.playbackEvent.reason, 'Reconnecting to this camera.')
          : props.playbackEvent?.state === 'unavailable' || props.playbackEvent?.state === 'offline'
            ? playbackReason(props.playbackEvent.reason, 'Live preview is unavailable.')
            : unavailable
              ? missingTransportIdentity
                ? 'Authorized stream identity is unavailable.'
                : streamState.message || 'Live preview is unavailable.'
              : previewOff
                ? 'Previews are disabled.'
                : previewPaused
                  ? 'Preview paused outside the visible grid.'
                  : slow
                    ? 'Live is taking longer than expected. We will keep trying.'
                    : undefined;
  const measuredCardStyle = props.cardWidth
    ? {
        minHeight: props.cardWidth * (9 / 16) + dimensions.minimumTouchTarget,
        width: props.cardWidth,
      }
    : undefined;

  return (
    <View
      style={[
        styles.card,
        measuredCardStyle,
        offline && styles.offlineCard,
        (motion || degraded) && styles.attentionCard,
      ]}
    >
      <Pressable
        accessibilityLabel={
          props.camera.label +
          ', ' +
          (offline
            ? 'offline; open camera details for diagnostics'
            : unavailable
              ? streamState.message || 'live preview unavailable'
              : statusLabel.toLowerCase())
        }
        accessibilityRole="button"
        accessibilityState={{ busy: statusLabel === 'CONNECTING' }}
        onPress={() => props.onOpen?.(props.camera)}
        style={({ pressed }) => pressed && styles.pressed}
        testID={mobileTestIds.live.cameraCard(props.camera.id)}
      >
        <View style={styles.mediaFrame}>
          {renderedStreamUrl && NativeRtcView ? (
            <NativeRtcView
              mirror={false}
              objectFit="cover"
              streamURL={renderedStreamUrl}
              testID={`live.camera.rtc.${props.camera.id}`}
              style={styles.image}
              zOrder={1}
            />
          ) : preview.imageUri ? (
            <Image
              accessibilityLabel={props.camera.label + ' authorized camera preview'}
              resizeMode="cover"
              source={{ uri: preview.imageUri }}
              style={[styles.image, stale && styles.staleImage]}
            />
          ) : (
            <View style={styles.empty}>
              <MaterialIcon
                name={offline ? 'videocam-off' : unavailable ? 'error-outline' : 'videocam'}
                size={offline || unavailable ? 34 : 30}
                tone={offline || unavailable ? 'critical' : degraded ? 'warning' : 'primary'}
              />
              {emptyMessage ? (
                <VeyvizText
                  color={offline || unavailable ? 'critical' : 'textSecondary'}
                  numberOfLines={3}
                  style={styles.emptyMessage}
                  variant="micro"
                >
                  {emptyMessage}
                </VeyvizText>
              ) : null}
            </View>
          )}
          <View accessibilityLabel="Open camera fullscreen" style={styles.fullscreenGlyph}>
            <MaterialIcon name="fullscreen" size={18} tone="white" />
          </View>
          <View style={styles.status}>
            <View
              style={[
                styles.statusDot,
                statusTone === 'critical'
                  ? styles.criticalDot
                  : statusTone === 'warning'
                    ? styles.warningDot
                    : statusTone === 'success'
                      ? styles.successDot
                      : styles.primaryDot,
              ]}
            />
            <VeyvizText color={statusTone} numberOfLines={1} variant="micro" weight="700">
              {statusLabel}
            </VeyvizText>
          </View>
        </View>
        <View style={styles.footer}>
          <VeyvizText
            color="white"
            numberOfLines={3}
            style={styles.cameraLabel}
            variant="monoLabelSm"
          >
            {props.camera.label}
          </VeyvizText>
        </View>
      </Pressable>
      {offline || (unavailable && !missingTransportIdentity && streamState.retryable !== false) ? (
        <Pressable
          accessibilityLabel={offline ? 'Retry camera status' : 'Retry live preview'}
          accessibilityRole="button"
          onPress={retry}
          style={styles.retry}
        >
          <MaterialIcon name="refresh" size={17} tone="primary" />
          <VeyvizText color="primary" variant="monoLabelSm">
            {offline ? 'RETRY STATUS' : 'RETRY PREVIEW'}
          </VeyvizText>
        </Pressable>
      ) : null}
    </View>
  );
}

function playbackReason(reason: string | undefined, fallback: string) {
  if (!reason) return fallback;
  return reason
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function resolveNativeRtcView() {
  try {
    return require('react-native-webrtc').RTCView;
  } catch {
    return undefined;
  }
}

const styles = StyleSheet.create({
  card: {
    alignSelf: 'flex-start',
    backgroundColor: colors.surfaceContainerLow,
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: borders.hairline,
    flexGrow: 0,
    flexShrink: 0,
    minWidth: 0,
    overflow: 'hidden',
  },
  offlineCard: { borderColor: colors.critical },
  attentionCard: { borderColor: colors.warning },
  pressed: { opacity: 0.82 },
  mediaFrame: {
    aspectRatio: 16 / 9,
    backgroundColor: colors.surfaceContainerLowest,
    overflow: 'hidden',
    width: '100%',
  },
  image: { height: '100%', width: '100%' },
  staleImage: { opacity: 0.68 },
  empty: {
    alignItems: 'center',
    flex: 1,
    gap: spacing.stackSm,
    justifyContent: 'center',
    padding: spacing.stackSm,
    paddingTop: dimensions.minimumTouchTarget,
  },
  emptyMessage: { maxWidth: '88%', textAlign: 'center' },
  footer: {
    backgroundColor: colors.scrim,
    bottom: 0,
    left: 0,
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.stackSm,
    paddingRight: dimensions.minimumTouchTarget,
    paddingVertical: spacing.stackSm,
    position: 'absolute',
    right: 0,
  },
  cameraLabel: { flex: 1, minWidth: 0 },
  fullscreenGlyph: {
    alignItems: 'center',
    bottom: spacing.stackSm,
    height: 32,
    justifyContent: 'center',
    position: 'absolute',
    right: spacing.stackSm,
    width: 32,
    zIndex: 2,
  },
  status: {
    alignItems: 'center',
    backgroundColor: colors.scrim,
    borderRadius: radii.default,
    flexDirection: 'row',
    flexShrink: 1,
    gap: spacing.xs,
    maxWidth: '72%',
    minHeight: 24,
    paddingHorizontal: spacing.stackSm,
    paddingVertical: spacing.unit,
    position: 'absolute',
    right: spacing.stackSm,
    top: spacing.stackSm,
  },
  statusDot: { borderRadius: 4, flexShrink: 0, height: 8, width: 8 },
  criticalDot: { backgroundColor: colors.critical },
  warningDot: { backgroundColor: colors.warning },
  successDot: { backgroundColor: colors.success },
  primaryDot: { backgroundColor: colors.primary },
  retry: {
    alignItems: 'center',
    borderTopColor: colors.borderMuted,
    borderTopWidth: borders.hairline,
    flexDirection: 'row',
    gap: spacing.stackSm,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.stackMd,
  },
});
