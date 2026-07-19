// Event timeline owner rows are rendered as Stitch evidence captures.
import { Image, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import type { LocalAlertEvidenceClip } from '../../services/mobileAlertEvidenceRuntime';
import { ActionButton, MaterialIcon, VeyvizText } from '../components';
import { NativeAlertEvidenceVideoSurface } from '../media/NativeAlertEvidenceVideoSurface';
import { borders, colors, dimensions, radii, spacing } from '../theme';
import {
  AdditionalScreenLayout,
  ScreenCard,
  ScreenSectionTitle,
} from './AdditionalScreenPrimitives';

export interface EvidenceViewerModel {
  readonly alertId: string;
  readonly title: string;
  readonly severity: 'critical' | 'high' | 'medium' | 'low';
  readonly cameraId?: string;
  readonly location: string;
  readonly occurredAt: string;
  readonly hasPreview: boolean;
  readonly hasClip: boolean;
  readonly timeline: readonly {
    readonly id: string;
    readonly timestamp: string;
    readonly title: string;
  }[];
}

export type EvidenceMediaState =
  | 'idle'
  | 'authorizing'
  | 'loading'
  | 'ready'
  | 'unavailable'
  | 'error';

export interface EvidenceViewerScreenProps {
  readonly evidence: EvidenceViewerModel;
  readonly busy?: boolean;
  readonly previewUri?: string;
  readonly previewState?: EvidenceMediaState;
  readonly clipSource?: LocalAlertEvidenceClip['source'];
  readonly clipState?: EvidenceMediaState;
  readonly clipErrorMessage?: string;
  readonly onBack: () => void;
  readonly onPlayClip?: () => void;
  readonly onPlaybackError?: (message: string) => void;
  readonly onDownload?: () => void;
  readonly onShare?: () => void;
  readonly onOpenLive?: () => void;
  readonly onOpenRecordings?: () => void;
}

export function EvidenceViewerScreen(props: EvidenceViewerScreenProps) {
  const { width, fontScale } = useWindowDimensions();
  const wide = width >= 720 && fontScale <= 1.3;
  const previewState = props.previewUri
    ? 'ready'
    : (props.previewState ?? (props.evidence.hasPreview && props.busy ? 'loading' : 'idle'));
  const clipState = props.clipSource ? 'ready' : (props.clipState ?? 'idle');
  const mediaKind = evidenceMediaKind(props.evidence);
  const tone =
    props.evidence.severity === 'critical'
      ? 'critical'
      : props.evidence.severity === 'high'
        ? 'warning'
        : 'primary';

  return (
    <AdditionalScreenLayout
      title="Evidence Viewer"
      subtitle={props.evidence.alertId}
      onBack={props.onBack}
      headerAction={
        <View style={styles.headerActions}>
          {props.onDownload && props.evidence.hasClip ? (
            <Pressable
              accessibilityLabel="Download video evidence"
              accessibilityRole="button"
              accessibilityState={{ busy: props.busy, disabled: props.busy }}
              disabled={props.busy}
              onPress={props.onDownload}
              style={styles.iconAction}
            >
              <MaterialIcon name="download" size={25} tone="primary" />
            </Pressable>
          ) : null}
          <Pressable
            accessibilityLabel="Evidence notifications unavailable"
            accessibilityRole="button"
            accessibilityState={{ disabled: true }}
            disabled
            style={styles.iconAction}
          >
            <MaterialIcon name="notifications" size={24} tone="textSecondary" />
          </Pressable>
        </View>
      }
    >
      <View style={styles.mediaSection}>
        {props.clipSource ? (
          <NativeAlertEvidenceVideoSurface
            label={props.evidence.title}
            onPlaybackError={props.onPlaybackError ?? ignorePlaybackError}
            source={props.clipSource}
          />
        ) : props.previewUri ? (
          <Image
            accessibilityLabel={`${props.evidence.title} still evidence`}
            resizeMode="contain"
            source={{ uri: props.previewUri }}
            style={styles.mediaFrame}
            testID="evidence-viewer.preview"
          />
        ) : (
          <View
            accessibilityLabel={mediaPlaceholderLabel(mediaKind, previewState, clipState)}
            accessibilityLiveRegion="polite"
            style={styles.mediaFrame}
            testID="evidence-viewer.placeholder"
          >
            <MaterialIcon
              name={
                mediaKind === 'none' ? 'perm-media-off' : mediaKind === 'clip' ? 'movie' : 'image'
              }
              size={52}
              tone="textSecondary"
            />
            <VeyvizText color="textSecondary" style={styles.centeredText}>
              {mediaPlaceholderLabel(mediaKind, previewState, clipState)}
            </VeyvizText>
          </View>
        )}

        <View style={[styles.mediaSummary, wide && styles.mediaSummaryWide]}>
          <View style={styles.kindBadge}>
            <MaterialIcon
              name={
                mediaKind === 'both' || mediaKind === 'clip'
                  ? 'movie'
                  : mediaKind === 'still'
                    ? 'image'
                    : 'perm-media-off'
              }
              size={18}
              tone="primary"
            />
            <VeyvizText variant="monoLabelSm" color="primary" weight="700" uppercase>
              {mediaKindLabel(mediaKind)}
            </VeyvizText>
          </View>
          <View style={styles.mediaContext}>
            <VeyvizText variant="monoLabelLg" color="textPrimary" weight="700">
              {props.evidence.cameraId || 'Camera unavailable'}
            </VeyvizText>
            <VeyvizText variant="monoLabelSm" color="textSecondary">
              {props.evidence.occurredAt}
            </VeyvizText>
          </View>
        </View>

        {props.evidence.hasClip && !props.clipSource ? (
          <ActionButton
            accessibilityLabel="Play protected evidence clip"
            disabled={
              !props.onPlayClip ||
              props.busy ||
              clipState === 'authorizing' ||
              clipState === 'loading' ||
              clipState === 'unavailable'
            }
            fullWidth
            label={clipActionLabel(clipState)}
            leadingIcon={<MaterialIcon name="play-circle" tone="onPrimaryContainer" />}
            loading={clipState === 'authorizing' || clipState === 'loading'}
            onPress={props.onPlayClip}
            testID="evidence-viewer.play-clip"
          />
        ) : null}
        {props.clipErrorMessage ? (
          <VeyvizText accessibilityRole="alert" color="error">
            {props.clipErrorMessage}
          </VeyvizText>
        ) : null}
      </View>

      <View style={styles.eventHeading}>
        <View
          style={[
            styles.eventAccent,
            {
              backgroundColor:
                tone === 'critical'
                  ? colors.critical
                  : tone === 'warning'
                    ? colors.warning
                    : colors.primaryContainer,
            },
          ]}
        />
        <View style={styles.eventCopy}>
          <VeyvizText
            variant="headlineLg"
            color={tone === 'critical' ? 'error' : tone === 'warning' ? 'warning' : 'primary'}
            weight="700"
            uppercase
          >
            {props.evidence.severity} event
          </VeyvizText>
          <VeyvizText variant="bodyLg" color="textPrimary">
            {props.evidence.title}
          </VeyvizText>
        </View>
      </View>

      <ScreenCard>
        <View style={styles.metadataGrid}>
          <Metadata label="Camera" value={props.evidence.cameraId || 'Unavailable'} />
          <Metadata label="Time" value={props.evidence.occurredAt} />
          <Metadata label="Site / location" value={props.evidence.location} wide />
        </View>
      </ScreenCard>

      <View style={[styles.actions, wide && styles.actionsWide]}>
        <ActionButton
          disabled={!props.onOpenRecordings}
          fullWidth
          label={props.onOpenRecordings ? 'Open Recordings' : 'Recordings Unavailable'}
          leadingIcon={<MaterialIcon name="history" tone="textPrimary" />}
          onPress={props.onOpenRecordings}
          style={wide ? styles.actionWide : undefined}
          variant="secondary"
        />
        <ActionButton
          disabled={!props.onOpenLive}
          fullWidth
          label={props.onOpenLive ? 'Open Live' : 'Live View Unavailable'}
          leadingIcon={<MaterialIcon name="videocam" tone="onPrimaryContainer" />}
          onPress={props.onOpenLive}
          style={wide ? styles.actionWide : undefined}
        />
      </View>
      {props.evidence.timeline.length ? (
        <ScreenCard>
          <ScreenSectionTitle
            icon="photo-library"
            title="Capture Sequence"
            trailing={
              <VeyvizText variant="monoLabelLg" color="primary">
                {props.evidence.timeline.length} Frames Captured
              </VeyvizText>
            }
          />
          <View style={styles.captureSequence}>
            {props.evidence.timeline.map((item) => (
              <View key={item.id} style={styles.captureFrame}>
                <MaterialIcon name="image" size={28} tone="textSecondary" />
                <VeyvizText variant="micro" color="textSecondary">
                  {item.timestamp}
                </VeyvizText>
                <VeyvizText color="textPrimary" numberOfLines={2}>
                  {item.title}
                </VeyvizText>
              </View>
            ))}
          </View>
        </ScreenCard>
      ) : (
        <VeyvizText color="textSecondary">
          No additional evidence captures were returned for this alert.
        </VeyvizText>
      )}
      <ScreenCard accent="primary">
        <VeyvizText color="textSecondary" variant="micro">
          Playback, download, and sharing are separate permission-checked actions.
        </VeyvizText>
      </ScreenCard>
    </AdditionalScreenLayout>
  );
}

function Metadata(props: { label: string; value: string; wide?: boolean }) {
  return (
    <View style={[styles.metadata, props.wide && styles.metadataWide]}>
      <VeyvizText variant="monoLabelLg" color="textSecondary" uppercase>
        {props.label}
      </VeyvizText>
      <VeyvizText variant="bodyLg" color="textPrimary" weight="600">
        {props.value}
      </VeyvizText>
    </View>
  );
}

function evidenceMediaKind(evidence: EvidenceViewerModel): 'both' | 'still' | 'clip' | 'none' {
  if (evidence.hasPreview && evidence.hasClip) return 'both';
  if (evidence.hasPreview) return 'still';
  if (evidence.hasClip) return 'clip';
  return 'none';
}

function mediaKindLabel(kind: ReturnType<typeof evidenceMediaKind>) {
  if (kind === 'both') return 'Still + video evidence';
  if (kind === 'still') return 'Still evidence';
  if (kind === 'clip') return 'Video evidence';
  return 'No media evidence';
}

function mediaPlaceholderLabel(
  kind: ReturnType<typeof evidenceMediaKind>,
  previewState: EvidenceMediaState,
  clipState: EvidenceMediaState,
) {
  if (previewState === 'authorizing' || previewState === 'loading') {
    return 'Loading protected still evidence...';
  }
  if (previewState === 'error') return 'Still evidence could not be loaded.';
  if (previewState === 'unavailable') {
    return kind === 'both'
      ? 'Still evidence is unavailable. Video evidence may still be played.'
      : 'Still evidence is unavailable.';
  }
  if (clipState === 'authorizing' || clipState === 'loading') {
    return 'Authorizing protected video evidence...';
  }
  if (kind === 'clip') return 'Video evidence is available to play.';
  if (kind === 'both') return 'Still and video evidence are available.';
  if (kind === 'still') return 'Still evidence is available.';
  return 'This alert has no still or video evidence.';
}

function clipActionLabel(state: EvidenceMediaState) {
  if (state === 'authorizing') return 'Authorizing clip';
  if (state === 'loading') return 'Loading clip';
  if (state === 'error') return 'Retry video evidence';
  if (state === 'unavailable') return 'Video evidence unavailable';
  return 'Play video evidence';
}

function ignorePlaybackError() {}

const styles = StyleSheet.create({
  headerActions: { alignItems: 'center', flexDirection: 'row' },
  iconAction: {
    alignItems: 'center',
    height: dimensions.actionHeight,
    justifyContent: 'center',
    width: dimensions.actionHeight,
  },
  mediaSection: { gap: spacing.stackSm },
  mediaFrame: {
    alignItems: 'center',
    aspectRatio: 16 / 9,
    backgroundColor: colors.black,
    borderColor: colors.borderMuted,
    borderWidth: borders.hairline,
    gap: spacing.stackSm,
    justifyContent: 'center',
    overflow: 'hidden',
    padding: spacing.stackMd,
    width: '100%',
  },
  centeredText: { maxWidth: 360, textAlign: 'center' },
  mediaSummary: {
    alignItems: 'flex-start',
    gap: spacing.stackSm,
  },
  mediaSummaryWide: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  kindBadge: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: colors.primaryMuted,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    flexDirection: 'row',
    gap: spacing.xs,
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.stackSm,
    paddingVertical: spacing.xs,
  },
  mediaContext: { flexShrink: 1, gap: spacing.half, minWidth: 0 },
  eventHeading: { alignItems: 'stretch', flexDirection: 'row', gap: spacing.stackSm },
  eventAccent: { borderRadius: radii.full, minHeight: 44, width: 6 },
  eventCopy: { flex: 1, gap: spacing.xs, minWidth: 0 },
  metadataGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.stackLg },
  metadata: { flexBasis: 140, flexGrow: 1, gap: spacing.xs, minWidth: 0 },
  metadataWide: { flexBasis: '100%' },
  actions: { gap: spacing.stackSm },
  actionsWide: { flexDirection: 'row', flexWrap: 'wrap' },
  actionWide: { flexBasis: '47%', flexGrow: 1 },
  captureSequence: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.stackSm },
  captureFrame: {
    alignItems: 'center',
    aspectRatio: 4 / 3,
    backgroundColor: colors.black,
    borderColor: colors.borderMuted,
    borderWidth: borders.hairline,
    flexBasis: '47%',
    flexGrow: 1,
    gap: spacing.xs,
    justifyContent: 'center',
    minWidth: 120,
    padding: spacing.stackSm,
  },
});
