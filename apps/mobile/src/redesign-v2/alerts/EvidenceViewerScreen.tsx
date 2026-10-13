// apps/mobile/src/redesign-v2/alerts/EvidenceViewerScreen.tsx
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Image,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import type { MobileApiResult } from '../../services/mobileApiClient';
import type {
  LocalAlertEvidenceClip,
  LocalAlertEvidencePreview,
} from '../../services/mobileAlertEvidenceRuntime';
import type { NativeAlertEvidenceVideoSurface as NativeAlertEvidenceVideoSurfaceComponent } from '../../native/media/NativeAlertEvidenceVideoSurface';
import { ErrorState } from '../design-system/components/ErrorState';
import { IconButton } from '../design-system/components/IconButton';
import { ThemeProvider, useTheme } from '../design-system/theme';
import { useServices } from '../state/ServicesContext';

declare const require: (specifier: string) => unknown;

// The picture is the point of this screen, and every word here is drawn either on
// top of it or in the fixed-height frame around it. Words follow the owner's own
// text-size setting up to half again the normal size; past that the caption starts
// covering the evidence it labels and the "no evidence" sentence runs out of frame
// mid-word. The owner who enlarged their text is the one who most needs to see the
// picture, so the text stops growing and the picture stays a picture.
const EVIDENCE_MAX_FONT_SCALE = 1.5;

// ponytail: required lazily rather than imported at the top of the file, for the
// same reason RecordingPlayerScreen.tsx does it - a static import of expo-video
// crashes under the jest-expo preset used by tests/render/v2/*.render.test.tsx,
// which has no mock for it. The real device does have expo-video at runtime.
function loadNativeAlertEvidenceVideoSurface(): typeof NativeAlertEvidenceVideoSurfaceComponent {
  const mod = require('../../native/media/NativeAlertEvidenceVideoSurface') as {
    NativeAlertEvidenceVideoSurface: typeof NativeAlertEvidenceVideoSurfaceComponent;
  };
  return mod.NativeAlertEvidenceVideoSurface;
}

export type EvidenceViewerAlert = {
  alertId: string;
  /** The camera's own name. Never a resource id - falls back to "Camera unavailable". */
  cameraName?: string | null;
  /** Pre-joined human location, e.g. "Apex Warehouse · Loading bay". Omitted, never an id, when nothing resolves. */
  location?: string | null;
  occurredAt?: string | null;
  hasPreview: boolean;
  hasClip: boolean;
};

type MediaError = { status?: number; retryable: boolean; message: string };
type MediaResult<T> =
  | { status: 'idle' }
  | { status: 'preparing' }
  | { status: 'ready'; data: T }
  | { status: 'error'; error: MediaError };

function toMediaResult<T>(result: MobileApiResult<T>): MediaResult<T> {
  if (result.ok) return { status: 'ready', data: result.data };
  return {
    status: 'error',
    error: {
      status: result.error.status,
      retryable: result.error.retryable,
      message: result.error.message,
    },
  };
}

export function EvidenceViewerScreen({
  evidence,
  onClose,
  onReauthenticate,
}: {
  evidence: EvidenceViewerAlert;
  onClose: () => void;
  onReauthenticate?: () => void;
}) {
  const theme = useTheme();
  const services = useServices();

  const [activeMedia, setActiveMedia] = useState<'still' | 'video'>(
    evidence.hasPreview ? 'still' : 'video',
  );
  const [preview, setPreview] = useState<MediaResult<LocalAlertEvidencePreview>>({
    status: 'idle',
  });
  const [clip, setClip] = useState<MediaResult<LocalAlertEvidenceClip>>({ status: 'idle' });

  const loadPreview = useCallback(() => {
    setPreview({ status: 'preparing' });
    void services.evidenceRuntime
      .loadPreview({ session: services.session, alertId: evidence.alertId })
      .then((result) => setPreview(toMediaResult(result)));
  }, [evidence.alertId, services.evidenceRuntime, services.session]);

  const startClip = useCallback(() => {
    setClip({ status: 'preparing' });
    void services.evidenceRuntime
      .prepareClipPlayback({ session: services.session, alertId: evidence.alertId })
      .then((result) => setClip(toMediaResult(result)));
  }, [evidence.alertId, services.evidenceRuntime, services.session]);

  // Every viewer entry re-authorizes its media, per mobileAlertEvidenceRuntime's own
  // rule - a cached still or clip proves only past authority. When only one kind of
  // evidence exists it loads immediately; when both exist, video waits for the
  // explicit "Play video" tap below.
  useEffect(() => {
    if (evidence.hasPreview) loadPreview();
    else if (evidence.hasClip) startClip();
    // Deps are the identity of the evidence, not the loaders. Including
    // loadPreview/startClip would re-authorize the media on every render that
    // changes their identity, and re-authorizing is a real network call.
  }, [evidence.alertId, evidence.hasPreview, evidence.hasClip]);

  useEffect(() => {
    return () => {
      void services.evidenceRuntime.handleNavigationAway();
    };
  }, [services.evidenceRuntime]);

  const selectStill = useCallback(() => setActiveMedia('still'), []);
  const selectVideo = useCallback(() => {
    setActiveMedia('video');
    if (clip.status === 'idle' || clip.status === 'error') startClip();
  }, [clip.status, startClip]);

  return (
    // Three bands down the screen, the way the design draws this overlay: a header
    // that keeps its height, the evidence taking every pixel left over, and the two
    // media buttons pinned under it. The media used to be sized from the screen's
    // WIDTH alone (a 16:9 box in a plain column), so turning the phone sideways -
    // the first thing anyone does to look at a photo properly - pushed the picture
    // and both buttons off the bottom with no way to scroll them back.
    <View style={{ flex: 1, backgroundColor: theme.color.bg }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: theme.spacing.xs,
          paddingHorizontal: theme.spacing.md,
          paddingTop: theme.spacing.md,
          paddingBottom: theme.spacing.sm,
        }}
      >
        <IconButton accessibilityLabel="Close evidence viewer" icon="close" onPress={onClose} />
        <View style={{ flexShrink: 1 }}>
          <Text
            accessibilityRole="header"
            style={{
              color: theme.color.text,
              fontSize: theme.fontSize.title,
              fontWeight: theme.fontWeight.bold,
              fontFamily: theme.fontFamily.bold,
            }}
          >
            Evidence
          </Text>
          <Text
            style={{
              color: theme.color.text2,
              fontSize: theme.fontSize.label,
              fontFamily: theme.fontFamily.medium,
              fontVariant: ['tabular-nums'],
            }}
          >
            {formatEvidenceTimestamp(evidence.occurredAt)}
          </Text>
        </View>
      </View>

      {/* Only horizontal padding here. The frame's `maxHeight: '100%'` measures
          against this band, so any vertical padding would let the picture spill
          that far past it in landscape - and the whole point of the band is that
          nothing below it can be pushed off the screen. */}
      <View style={{ flex: 1, justifyContent: 'center', paddingHorizontal: theme.spacing.md }}>
        {/* The frame is always a dark backdrop for evidence media, in both app themes,
            so the scrim, the placeholder icon/text, and any error copy inside it need
            reliably light-on-dark contrast. Forcing the dark scheme here reuses the
            shared text/state components instead of adding a new colour token - the
            same approach live/components/CameraPreviewCard.tsx already takes for its
            own media scrim. */}
        <ThemeProvider scheme="dark">
          <MediaFrame
            activeMedia={activeMedia}
            cameraName={evidence.cameraName}
            clip={clip}
            evidence={evidence}
            location={evidence.location}
            onReauthenticate={onReauthenticate}
            onRetryClip={startClip}
            onRetryPreview={loadPreview}
            preview={preview}
          />
        </ThemeProvider>
      </View>

      {evidence.hasPreview && evidence.hasClip ? (
        <View
          style={{
            flexDirection: 'row',
            gap: theme.spacing.xs,
            paddingHorizontal: theme.spacing.md,
            paddingTop: theme.spacing.sm,
            paddingBottom: theme.spacing.md,
          }}
        >
          <MediaTab
            active={activeMedia === 'still'}
            icon="photo"
            label="Still image"
            onPress={selectStill}
          />
          <MediaTab
            active={activeMedia === 'video'}
            icon="play-circle-filled"
            label="Play video"
            onPress={selectVideo}
          />
        </View>
      ) : null}
    </View>
  );
}

function MediaTab({
  active,
  icon,
  label,
  onPress,
}: {
  active: boolean;
  icon: string;
  label: string;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: theme.spacing.xxs,
        minHeight: theme.touch.minimum,
        borderRadius: theme.radius.md,
        backgroundColor: active ? theme.color.primarySoft : theme.color.surface2,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <MaterialIcons
        color={active ? theme.color.primary : theme.color.text2}
        name={icon as never}
        size={18}
      />
      {/* Capped for the same reason as the caption: these two buttons sit side by
          side, so at full enlargement "Still image" and "Play video" wrap onto
          three lines each and the pair of them squeeze the picture above out of
          the screen. Capped, they grow and still fit. No line limit: a label that
          wraps is readable, a label cut to "Still ima..." is not. */}
      <Text
        maxFontSizeMultiplier={EVIDENCE_MAX_FONT_SCALE}
        style={{
          color: active ? theme.color.primary : theme.color.text2,
          fontSize: theme.fontSize.body,
          fontWeight: theme.fontWeight.semibold,
          fontFamily: theme.fontFamily.semibold,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function MediaFrame({
  activeMedia,
  cameraName,
  clip,
  evidence,
  location,
  onReauthenticate,
  onRetryClip,
  onRetryPreview,
  preview,
}: {
  activeMedia: 'still' | 'video';
  cameraName?: string | null;
  clip: MediaResult<LocalAlertEvidenceClip>;
  evidence: EvidenceViewerAlert;
  location?: string | null;
  onReauthenticate?: () => void;
  onRetryClip: () => void;
  onRetryPreview: () => void;
  preview: MediaResult<LocalAlertEvidencePreview>;
}) {
  const theme = useTheme();
  // A ready still or clip is the only thing the fixed 16:9 crop is for. Error
  // copy and placeholders vary in height with the owner's own text size, and
  // the "Sign in again" panel carries a button - forcing either into that same
  // crop clipped the button clean off the screen and shrank the sentence to
  // whatever fit, regardless of what the owner's phone was set to show.
  const ready = activeMedia === 'still' ? preview.status === 'ready' : clip.status === 'ready';

  if (!ready) {
    return (
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }}>
        {activeMedia === 'still' ? (
          <StillBody
            onRetry={onRetryPreview}
            onReauthenticate={onReauthenticate}
            preview={preview}
            evidence={evidence}
          />
        ) : (
          <VideoBody
            cameraName={cameraName}
            clip={clip}
            evidence={evidence}
            onReauthenticate={onReauthenticate}
            onRetry={onRetryClip}
          />
        )}
      </ScrollView>
    );
  }

  return (
    // 16:9 as long as it fits, but never taller than the space it was given.
    // Without the cap, a sideways phone renders a box taller than the screen and
    // the media buttons end up behind it, off the bottom edge. The image inside
    // is drawn with `contain`, so when the cap bites the picture simply sits in
    // the middle of a slightly wider dark frame - nothing is cropped.
    <View
      style={{
        aspectRatio: 16 / 9,
        borderRadius: theme.radius.lg,
        overflow: 'hidden',
        backgroundColor: theme.color.bg,
        width: '100%',
        maxHeight: '100%',
      }}
      testID="evidence-viewer.frame"
    >
      <View style={StyleSheet.absoluteFillObject}>
        {activeMedia === 'still' ? (
          <StillBody
            onRetry={onRetryPreview}
            onReauthenticate={onReauthenticate}
            preview={preview}
            evidence={evidence}
          />
        ) : (
          <VideoBody
            cameraName={cameraName}
            clip={clip}
            evidence={evidence}
            onReauthenticate={onReauthenticate}
            onRetry={onRetryClip}
          />
        )}
      </View>

      {/* Camera name and human location are always present over evidence media,
          per DESIGN_SYSTEM.md's media treatment rule - never overlaid without this scrim.

          Both lines are set in the full text colour, not the softer secondary one.
          The scrim over a daylight camera - a loading bay, a forecourt, a gate -
          only darkens white to mid-grey, and the secondary colour on that measured
          3.1:1, unreadable in exactly the sunlight a security app gets used in.
          The full colour measures 6.2:1 against that same worst case. The two lines
          are still told apart the way the design tells them apart, by size and
          weight: the name is larger and bold, the place smaller and regular.

          Not HumanLocationLabel: `location` arrives here already joined into one
          human string, so none of that component's site/floor/zone joining applies,
          and this line needs the scale cap and the lighter colour that a label on a
          plain background does not - the same call live/components/CameraPreviewCard
          already makes for its own caption over media. */}
      <View
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: theme.color.scrim,
          paddingHorizontal: theme.spacing.sm,
          paddingVertical: theme.spacing.xs,
          gap: theme.spacing.xxs,
        }}
      >
        <Text
          maxFontSizeMultiplier={EVIDENCE_MAX_FONT_SCALE}
          numberOfLines={1}
          style={{
            color: theme.color.text,
            fontSize: theme.fontSize.body,
            fontWeight: theme.fontWeight.bold,
            fontFamily: theme.fontFamily.bold,
          }}
        >
          {cameraName?.trim() || 'Camera unavailable'}
        </Text>
        {location ? (
          <Text
            maxFontSizeMultiplier={EVIDENCE_MAX_FONT_SCALE}
            numberOfLines={2}
            style={{
              color: theme.color.text,
              fontSize: theme.fontSize.label,
              fontFamily: theme.fontFamily.regular,
            }}
          >
            {location}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

function StillBody({
  evidence,
  onReauthenticate,
  onRetry,
  preview,
}: {
  evidence: EvidenceViewerAlert;
  onReauthenticate?: () => void;
  onRetry: () => void;
  preview: MediaResult<LocalAlertEvidencePreview>;
}) {
  if (!evidence.hasPreview) {
    return (
      <MediaPlaceholder
        icon="image-not-supported"
        label="No still image was captured for this alert."
      />
    );
  }
  if (preview.status === 'error') {
    return (
      <MediaErrorPanel
        error={preview.error}
        onReauthenticate={onReauthenticate}
        onRetry={onRetry}
        unavailableBody="No still image is available for this alert."
      />
    );
  }
  if (preview.status === 'ready') {
    return <PinchZoomStill key={preview.data.uri} uri={preview.data.uri} />;
  }
  // 'idle' and 'preparing' are both progress, before the still has arrived - a real,
  // named state, never a bare spinner that never resolves.
  return <MediaPlaceholder icon="hourglass-empty" label="Evidence is being prepared" liveRegion />;
}

function VideoBody({
  cameraName,
  clip,
  evidence,
  onReauthenticate,
  onRetry,
}: {
  cameraName?: string | null;
  clip: MediaResult<LocalAlertEvidenceClip>;
  evidence: EvidenceViewerAlert;
  onReauthenticate?: () => void;
  onRetry: () => void;
}) {
  const [playbackError, setPlaybackError] = useState<string | null>(null);

  if (!evidence.hasClip) {
    return <MediaPlaceholder icon="videocam-off" label="No video was captured for this alert." />;
  }
  if (clip.status === 'error' || playbackError) {
    return (
      <MediaErrorPanel
        error={
          clip.status === 'error' ? clip.error : { retryable: true, message: playbackError ?? '' }
        }
        onReauthenticate={onReauthenticate}
        onRetry={() => {
          setPlaybackError(null);
          onRetry();
        }}
        unavailableBody="No video is available for this alert."
      />
    );
  }
  if (clip.status === 'ready') {
    const Surface = loadNativeAlertEvidenceVideoSurface();
    return (
      <Surface
        label={cameraName?.trim() || 'Camera unavailable'}
        onPlaybackError={setPlaybackError}
        source={clip.data.source}
      />
    );
  }
  return <MediaPlaceholder icon="hourglass-empty" label="Evidence is being prepared" liveRegion />;
}

function MediaPlaceholder({
  icon,
  label,
  liveRegion,
}: {
  icon: string;
  label: string;
  liveRegion?: boolean;
}) {
  const theme = useTheme();
  return (
    <View
      accessibilityLabel={label}
      accessibilityLiveRegion={liveRegion ? 'polite' : undefined}
      style={{
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        gap: theme.spacing.xs,
        padding: theme.spacing.md,
      }}
    >
      <MaterialIcons color={theme.color.text2} name={icon as never} size={32} />
      {/* Not capped like the media-overlay captions and the tab labels: this text
          stands alone on a plain background with nothing else to crowd, so the
          owner who enlarged their phone's text should see it that large here too. */}
      <Text
        style={{
          color: theme.color.text2,
          fontSize: theme.fontSize.label,
          fontFamily: theme.fontFamily.medium,
          textAlign: 'center',
        }}
      >
        {label}
      </Text>
    </View>
  );
}

// A 401 means the session ended and there is a way back in; a 403 means the
// account is not allowed at all. Collapsing them strands a signed-out user with
// no path back to sign-in - same rule ResourceBoundary enforces for list screens.
function MediaErrorPanel({
  error,
  onReauthenticate,
  onRetry,
  unavailableBody,
}: {
  error?: MediaError;
  onReauthenticate?: () => void;
  onRetry: () => void;
  unavailableBody: string;
}) {
  if (error?.status === 401) {
    return (
      <View style={{ flex: 1, justifyContent: 'center' }}>
        <ErrorState
          body="Your session ended. Sign in to continue."
          onRetry={onReauthenticate}
          retryLabel="Sign in"
          title="Sign in again"
        />
      </View>
    );
  }
  if (error?.status === 403) {
    return (
      <View style={{ flex: 1, justifyContent: 'center' }}>
        <ErrorState body="Your account cannot view this evidence." title="Not available to you" />
      </View>
    );
  }
  if (error?.status === 404 || error?.retryable === false) {
    return (
      <View style={{ flex: 1, justifyContent: 'center' }}>
        <ErrorState body={unavailableBody} title="No evidence available" />
      </View>
    );
  }
  return (
    <View style={{ flex: 1, justifyContent: 'center' }}>
      <ErrorState
        body="Something went wrong. This is not an empty result."
        onRetry={onRetry}
        title="Could not load"
      />
    </View>
  );
}

function touchDistance(touches: readonly { pageX: number; pageY: number }[]) {
  const [a, b] = touches;
  return Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY);
}

// ponytail: re-renders on every move via plain state rather than an
// Animated-driven value. That is a real ceiling on very large images on
// low-end devices - upgrade path is an Animated.Value pair driven by
// useNativeDriver if that is ever measured to jank.
//
// The responder is rebuilt every render (not memoized behind useRef) on purpose:
// PanResponder.create is cheap, and memoizing it would freeze onPanResponderGrant's
// closure over `scale`/`translate` at whatever they were on first render, so every
// gesture after the first would start from a stale base instead of the current one.
type ZoomGesture =
  | { kind: 'pinch'; distance: number; scale: number }
  | { kind: 'pan'; pageX: number; pageY: number; translateX: number; translateY: number };

function PinchZoomStill({ uri }: { uri: string }) {
  const [scale, setScale] = useState(1);
  const [translate, setTranslate] = useState({ x: 0, y: 0 });
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
  const gestureStart = useRef<ZoomGesture | null>(null);

  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setContainerSize({ width, height });
  };

  // With `contain`, the image fills at most the container's own box - so the
  // most either axis can be dragged before the near edge reaches the middle
  // of the screen is half of what the zoom added beyond the original size.
  const clampTranslate = (x: number, y: number, atScale: number) => {
    const maxX = Math.max(0, (containerSize.width * (atScale - 1)) / 2);
    const maxY = Math.max(0, (containerSize.height * (atScale - 1)) / 2);
    return {
      x: Math.min(maxX, Math.max(-maxX, x)),
      y: Math.min(maxY, Math.max(-maxY, y)),
    };
  };

  const responder = PanResponder.create({
    onStartShouldSetPanResponder: (event: GestureResponderEvent) =>
      event.nativeEvent.touches.length === 2 ||
      (event.nativeEvent.touches.length === 1 && scale > 1),
    onMoveShouldSetPanResponder: (event: GestureResponderEvent) =>
      event.nativeEvent.touches.length === 2 ||
      (event.nativeEvent.touches.length === 1 && scale > 1),
    onPanResponderGrant: (event: GestureResponderEvent) => {
      const touches = event.nativeEvent.touches;
      if (touches.length === 2) {
        gestureStart.current = { kind: 'pinch', distance: touchDistance(touches), scale };
      } else if (touches.length === 1 && scale > 1) {
        gestureStart.current = {
          kind: 'pan',
          pageX: touches[0].pageX,
          pageY: touches[0].pageY,
          translateX: translate.x,
          translateY: translate.y,
        };
      }
    },
    onPanResponderMove: (event: GestureResponderEvent) => {
      const start = gestureStart.current;
      const touches = event.nativeEvent.touches;
      if (start?.kind === 'pinch' && touches.length === 2) {
        const distance = touchDistance(touches);
        const nextScale = Math.min(4, Math.max(1, (start.scale * distance) / start.distance));
        setScale(nextScale);
        setTranslate((current) => clampTranslate(current.x, current.y, nextScale));
      } else if (start?.kind === 'pan' && touches.length === 1) {
        const dx = touches[0].pageX - start.pageX;
        const dy = touches[0].pageY - start.pageY;
        setTranslate(clampTranslate(start.translateX + dx, start.translateY + dy, scale));
      }
    },
    onPanResponderRelease: () => {
      gestureStart.current = null;
      // Zoomed all the way back out puts the picture back where it started -
      // otherwise a corner dragged into view at 4x would stay off-centre the
      // moment the owner pinched back to the normal size.
      if (scale <= 1) setTranslate({ x: 0, y: 0 });
    },
    onPanResponderTerminate: () => {
      gestureStart.current = null;
      if (scale <= 1) setTranslate({ x: 0, y: 0 });
    },
  });

  return (
    <View {...responder.panHandlers} onLayout={onLayout} style={StyleSheet.absoluteFillObject}>
      <Image
        accessibilityLabel="Still image"
        resizeMode="contain"
        source={{ uri }}
        style={[
          StyleSheet.absoluteFillObject,
          { transform: [{ translateX: translate.x }, { translateY: translate.y }, { scale }] },
        ]}
        testID="evidence-viewer.still"
      />
    </View>
  );
}

// "Unknown is never zero": a missing or unparsable timestamp renders an em dash,
// never a fabricated time.
function formatEvidenceTimestamp(occurredAt?: string | null): string {
  if (!occurredAt) return '—';
  const date = new Date(occurredAt);
  if (Number.isNaN(date.getTime())) return '—';
  const pad = (value: number) => String(value).padStart(2, '0');
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  return `${day} · ${time}`;
}
