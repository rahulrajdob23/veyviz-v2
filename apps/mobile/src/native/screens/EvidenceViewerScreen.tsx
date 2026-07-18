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
        props.onDownload && props.evidence.hasClip ? (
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
        ) : undefined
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
              name={mediaKind === 'none' ? 'perm-media-off' : mediaKind === 'clip' ? 'movie' : 'image'}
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
              name={mediaKind === 'both' || mediaKind === 'clip' ? 'movie' : mediaKind === 'still' ? 'image' : 'perm-media-off'}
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
        {props.onOpenRecordings ? (
          <ActionButton
            fullWidth
            label="Open recordings"
            leadingIcon={<MaterialIcon name="history" tone="textPrimary" />}
            onPress={props.onOpenRecordings}
            style={wide ? styles.actionWide : undefined}
            variant="secondary"
          />
        ) : null}
        {props.onOpenLive ? (
          <ActionButton
            fullWidth
            label="Open live"
            leadingIcon={<MaterialIcon name="videocam" tone="onPrimaryContainer" />}
            onPress={props.onOpenLive}
            style={wide ? styles.actionWide : undefined}
          />
        ) : null}
        {props.onDownload && props.evidence.hasClip ? (
          <ActionButton
            fullWidth
            label="Download video evidence"
            leadingIcon={<MaterialIcon name="download" tone="primary" />}
            loading={props.busy}
            onPress={props.onDownload}
            style={wide ? styles.actionWide : undefined}
            variant="secondary"
          />
        ) : null}
        {props.onShare && props.evidence.hasClip ? (
          <ActionButton
            fullWidth
            label="Share video evidence"
            leadingIcon={<MaterialIcon name="share" tone="primary" />}
            loading={props.busy}
            onPress={props.onShare}
            style={wide ? styles.actionWide : undefined}
            variant="secondary"
          />
        ) : null}
      </View>

      <ScreenCard accent="primary">
        <VeyvizText color="textSecondary">
          Protected evidence is authorized when opened and kept only in temporary application
          storage. Playback, download, and sharing are separate permission-checked actions.
        </VeyvizText>
      </ScreenCard>

      <ScreenCard>
        <ScreenSectionTitle
          icon="timeline"
          title="Event timeline"
          trailing={
            <VeyvizText variant="monoLabelLg" color="primary">
              {props.evidence.timeline.length} {props.evidence.timeline.length === 1 ? 'event' : 'events'}
            </VeyvizText>
          }
        />
        {props.evidence.timeline.length ? (
          <View style={styles.timelineList}>
            {props.evidence.timeline.map((item) => (
              <View key={item.id} style={styles.timelineItem}>
                <View style={styles.timelineDot} />
                <View style={styles.timelineCopy}>
                  <VeyvizText variant="monoLabelSm" color="textSecondary">
                    {item.timestamp}
                  </VeyvizText>
                  <VeyvizText color="textPrimary">{item.title}</VeyvizText>
                </View>
              </View>
            ))}
          </View>
        ) : (
          <VeyvizText color="textSecondary">
            No additional timeline events were returned for this alert.
          </VeyvizText>
        )}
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
  timelineList: { gap: spacing.stackSm },
  timelineItem: { alignItems: 'flex-start', flexDirection: 'row', gap: spacing.stackSm },
  timelineDot: {
    backgroundColor: colors.primaryContainer,
    borderRadius: radii.circle,
    height: 10,
    marginTop: spacing.xs,
    width: 10,
  },
  timelineCopy: { flex: 1, gap: spacing.half, minWidth: 0 },
});
