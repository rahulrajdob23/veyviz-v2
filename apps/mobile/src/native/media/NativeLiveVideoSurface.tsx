import { alertText, type AlertTextKey } from '../../redesign-v2/i18n/catalogs/alerts';
import { useTranslation } from 'react-i18next';
// apps/mobile/src/native/media/NativeLiveVideoSurface.tsx
//
// THIS FILE NEEDS A REBUILT DEV CLIENT AND HAS NOT BEEN RUN ON A DEVICE.
// The picture is react-native-webrtc's RTCView, which exists only if the WebRTC
// library was compiled into the installed binary. app.json already lists
// @config-plugins/react-native-webrtc, so a client built from this config has it -
// but a dev client installed before that plugin was wired in does not, and nothing
// here has been checked on the phone. Until that check happens, "Live video works"
// is unproven, whatever the tiles say.
//
// A build missing the library fails in one of two ways and neither names itself.
// react-native-webrtc's own entry point throws on import when
// NativeModules.WebRTCModule is exactly null; resolveNativeRtcView() swallows that
// and the tile falls through to the caller's ordinary failure copy. When the module
// is simply absent it reads as undefined instead, that guard never fires, and
// RTCView is handed to a UIManager that has never heard of it. Both outcomes look
// to the owner exactly like a bad connection - so a Live tab stuck on "Connecting"
// or "Unable to connect right now" must be ruled out against the installed binary
// before anyone treats it as a network or server problem.
import React, { useEffect, useRef } from 'react';
import {
  BackHandler,
  Alert,
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

// Imported from the two modules directly rather than through '../components'. The v2
// Live tab now imports RawLiveVideoView from this file, and the barrel would drag
// sixteen unrelated v1 screens' components in behind it for the sake of two.
import { MaterialIcon } from '../components/MaterialIcon';
import { VeyvizText } from '../components/VeyvizText';
import { borders, colors, dimensions, radii, spacing } from '../theme';
import {
  type ConnectionMode,
} from '../../../../../libs/shared/src/media/connection-mode';

const CONNECTION_COPY: Record<ConnectionMode, { label: AlertTextKey; explanation: AlertTextKey }> = {
  'P2P · Direct': { label: 'directMode', explanation: 'directExplanation' },
  'P2P · TURN relay': { label: 'turnMode', explanation: 'turnExplanation' },
  'Cloud relay': { label: 'cloudMode', explanation: 'cloudExplanation' },
  'Cloud relay · TURN': { label: 'cloudTurnMode', explanation: 'cloudTurnExplanation' },
  'Preview fallback': { label: 'previewFallback', explanation: 'previewExplanation' },
  Connecting: { label: 'connecting', explanation: 'connectingExplanation' },
  'Connection mode unknown': { label: 'connectionUnknown', explanation: 'unknownExplanation' },
};
const SESSION_COPY: Record<NativeLiveSessionState, AlertTextKey> = {
  live: 'sessionLive', connecting: 'sessionConnecting', recovering: 'sessionRecovering', unavailable: 'sessionUnavailable',
};

function ConnectionModeBadge({
  mode,
  inset,
}: {
  mode: ConnectionMode;
  inset?: { top: number; left: number };
}) {
  const { t } = useTranslation('alerts');
  const title = alertText(CONNECTION_COPY[mode].label, t);
  const explanation = alertText(CONNECTION_COPY[mode].explanation, t);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${explanation}`}
      onPress={() => Alert.alert(title, explanation)}
      style={{
        position: 'absolute',
        top: inset?.top ?? 8,
        start: inset?.left ?? 8,
        maxWidth: '90%',
        zIndex: 30,
        backgroundColor: '#000000e6',
        padding: 8,
        borderRadius: 4,
        minHeight: 44,
        justifyContent: 'center',
      }}
    >
      <VeyvizText style={{ color: '#ffffff' }} variant="micro">
        {title}
      </VeyvizText>
    </Pressable>
  );
}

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

/**
 * The video primitive on its own, with none of the surface below it: no header,
 * no back button, no control bar. A caller that draws its own chrome - the v2
 * Live tab does - would otherwise stack two sets of buttons over one feed.
 *
 * Keeps route diagnostics by default; the grid owns its concise connection copy.
 */
export function RawLiveVideoView({
  streamUrl,
  objectFit = 'cover',
  style,
  connectionMode,
  connectionBadgeInset,
  startupSlow,
  showConnectionBadge = true,
  showStartupSlow = showConnectionBadge,
}: {
  readonly streamUrl?: string;
  readonly objectFit?: 'contain' | 'cover';
  readonly style?: StyleProp<ViewStyle>;
  readonly connectionMode?: ConnectionMode;
  readonly connectionBadgeInset?: { top: number; left: number };
  readonly startupSlow?: boolean;
  readonly showConnectionBadge?: boolean;
  readonly showStartupSlow?: boolean;
}) {
  const { t } = useTranslation('alerts');
  return (
    <View style={style ?? styles.video}>
      {NativeRtcView && streamUrl ? (
        <NativeRtcView
          mirror={false}
          objectFit={objectFit}
          streamURL={streamUrl}
          style={StyleSheet.absoluteFill}
          zOrder={0}
        />
      ) : null}
      {showConnectionBadge ? (
        <ConnectionModeBadge
          mode={connectionMode ?? (streamUrl ? 'Connection mode unknown' : 'Connecting')}
          inset={connectionBadgeInset}
        />
      ) : null}
      {showStartupSlow && startupSlow ? (
        <VeyvizText
          accessibilityLiveRegion="polite"
          style={{
            position: 'absolute',
            top: (connectionBadgeInset?.top ?? 8) + 48,
            start: connectionBadgeInset?.left ?? 8,
            color: '#ffffff',
            backgroundColor: '#000000e6',
            padding: 4,
          }}
          variant="micro"
        >{t('takingLonger')}</VeyvizText>
      ) : null}
    </View>
  );
}

export interface NativeLiveVideoSurfaceProps {
  readonly streamUrl: string;
  readonly connectionMode?: ConnectionMode;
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
  const { t } = useTranslation('alerts');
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
  const statusLabel = props.statusLabel ?? alertText(SESSION_COPY[sessionState], t);
  const stateTone =
    sessionState === 'unavailable'
      ? colors.critical
      : sessionState === 'recovering' || sessionState === 'connecting'
        ? colors.warning
        : colors.success;
  const videoAvailable = Boolean(NativeRtcView) && Boolean(props.streamUrl);

  return (
    <View accessibilityLabel={t('liveA11y', { camera: props.cameraLabel ?? t('camera') })} style={styles.surface}>
      <View style={styles.header}>
        <Pressable
          accessibilityLabel={t('backLive')}
          accessibilityRole="button"
          onPress={props.onClose}
          style={({ pressed }) => [styles.back, pressed && styles.pressed]}
        >
          <MaterialIcon name="arrow-back" size={24} tone="textPrimary" />
        </Pressable>
        <View style={styles.identity}>
          <VeyvizText color="textPrimary" numberOfLines={2} variant="headlineMd" weight="700">
            {props.cameraLabel ?? t('cameraLiveView')}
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
            zOrder={0}
          />
        ) : (
          <View accessibilityLiveRegion="polite" style={styles.unavailable}>
            <MaterialIcon name="videocam-off" size={44} tone="critical" />
            <VeyvizText color="textPrimary" style={styles.centerText} variant="headlineMd">{t('liveUnavailable')}</VeyvizText>
            <VeyvizText color="textSecondary" style={styles.centerText} variant="bodyMd">
              {props.sessionMessage ??
                (NativeRtcView
                  ? t('streamNotReady')
                  : t('liveNotSupported'))}
            </VeyvizText>
          </View>
        )}
        <ConnectionModeBadge
          mode={videoAvailable ? (props.connectionMode ?? 'Connection mode unknown') : 'Connecting'}
        />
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

      <View accessibilityLabel={t('livePosition')} style={styles.scrubRow}>
        <VeyvizText color="textSecondary" variant="micro">
          -0:00
        </VeyvizText>
        <View style={styles.scrubTrack}>
          <View style={styles.scrubLive} />
        </View>
        <VeyvizText color="success" uppercase variant="micro" weight="700">{t('live')}</VeyvizText>
      </View>
      <View accessibilityLabel={t('liveControls')} style={styles.controls}>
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
          label={props.onSnapshot ? t('snapshot') : t('snapshotUnavailable')}
          onPress={props.onSnapshot}
        />
        <FullscreenControl
          disabled={!props.onOpenHistory}
          icon="history"
          label={props.onOpenHistory ? t('history') : t('historyUnavailable')}
          onPress={props.onOpenHistory}
        />
        <FullscreenControl
          disabled={!props.onToggleAudio}
          icon={props.audioMuted === false ? 'volume-up' : 'volume-off'}
          label={
            !props.onToggleAudio
              ? t('audioUnavailable')
              : props.audioMuted === false
                ? t('mute')
                : t('unmute')
          }
          onPress={props.onToggleAudio}
        />
        <FullscreenControl
          disabled={!props.onMore}
          icon="more-vert"
          label={props.onMore ? t('more') : t('moreUnavailable')}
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

// Not a reliable "is WebRTC in this build" test - see the file header. Metro resolves
// the JavaScript package whether or not the native library was ever compiled in, so
// this catch only fires on the one failure shape the library reports as a thrown
// import. Anything it misses surfaces later as an ordinary-looking failed connection.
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
    end: spacing.stackMd,
    top: spacing.stackMd,
  },
  flexText: { flex: 1, minWidth: 0 },
  videoFrame: { backgroundColor: colors.black, flex: 1, overflow: 'hidden' },
  video: { direction: 'ltr', backgroundColor: colors.black, height: '100%', width: '100%' },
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
    start: spacing.stackMd,
    maxWidth: '80%',
    paddingHorizontal: spacing.stackSm,
    paddingVertical: spacing.xs,
    position: 'absolute',
    bottom: spacing.stackMd,
  },
  statusDot: { borderRadius: radii.circle, height: 8, width: 8 },
  scrubRow: {
    direction: 'ltr',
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
