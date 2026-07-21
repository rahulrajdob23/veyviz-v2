import { ActionButton, MaterialIcon, StatusIndicator, VeyvizText } from '../../components';
import {
  DetailActions,
  DetailFieldGrid,
  DetailMedia,
  DetailScreenLayout,
  DetailSection,
} from './DetailPrimitives';
import type { DetailField, DetailTimelineItem, DetailViewState } from './types';

export interface RecordingDetailModel {
  readonly id: string;
  readonly title: string;
  readonly cameraLabel: string;
  readonly location: string;
  readonly status: 'available' | 'unavailable';
  readonly thumbnailUri?: string;
  readonly fields: readonly DetailField[];
  readonly timeline?: readonly DetailTimelineItem[];
}

export interface RecordingDetailScreenProps {
  readonly state: DetailViewState;
  readonly recording?: RecordingDetailModel;
  readonly onBack?: () => void;
  readonly onRetry?: () => void;
  readonly onPlay?: () => void;
  readonly onExport?: () => void;
  readonly onShare?: () => void;
  readonly exporting?: boolean;
}

export function RecordingDetailScreen({
  state,
  recording,
  onBack,
  onRetry,
  onPlay,
  onExport,
  onShare,
  exporting = false,
}: RecordingDetailScreenProps) {
  const missingState: DetailViewState =
    recording?.status === 'unavailable'
      ? {
          status: 'empty',
          title: 'Recording unavailable',
          message: 'This recording is not currently available for playback.',
        }
      : { status: 'empty' };
  const resolvedState: DetailViewState =
    state.status === 'ready' && (!recording || recording.status === 'unavailable')
      ? missingState
      : state;
  const tone = recording?.status === 'available' ? 'success' : 'textSecondary';
  return (
    <DetailScreenLayout
      title="Recording detail"
      badge={recording ? { label: recording.status, tone } : undefined}
      state={resolvedState}
      emptyTitle="Recording not found"
      emptyMessage="No recording is available for this event or time range."
      onBack={onBack}
      onStateAction={recording?.status === 'unavailable' ? undefined : onRetry}
    >
      {recording ? (
        <>
          <VeyvizText variant="headlineLg" color="textPrimary" weight="700">
            {recording.title}
          </VeyvizText>
          <StatusIndicator
            label={`${recording.cameraLabel}  ${recording.location}`}
            tone="primary"
            icon={<MaterialIcon name="videocam" size={20} tone="primary" />}
          />
          <DetailMedia
            imageUri={recording.thumbnailUri}
            imageAccessibilityLabel={`${recording.title} recording thumbnail`}
            badge={recording.status}
            actionLabel={recording.status === 'available' && onPlay ? 'Play recording' : undefined}
            onPress={onPlay}
          />
          {recording.status === 'available' && (onPlay || onExport || onShare) ? (
            <DetailActions>
              {onPlay ? (
                <ActionButton
                  label="Play"
                  leadingIcon={<MaterialIcon name="play-arrow" tone="onPrimaryContainer" />}
                  onPress={onPlay}
                />
              ) : null}
              {onExport ? (
                <ActionButton
                  label="Export"
                  variant="secondary"
                  loading={exporting}
                  leadingIcon={<MaterialIcon name="download" tone="primary" />}
                  onPress={onExport}
                />
              ) : null}
              {onShare ? (
                <ActionButton
                  label="Share completed export"
                  variant="secondary"
                  leadingIcon={<MaterialIcon name="share" tone="textSecondary" />}
                  onPress={onShare}
                />
              ) : null}
            </DetailActions>
          ) : null}
          <DetailSection title="Recording metadata" icon="info-outline">
            <DetailFieldGrid fields={recording.fields} />
          </DetailSection>
          {recording.timeline?.length ? (
            <DetailSection title="Event timeline" icon="history">
              {recording.timeline.map((item) => (
                <VeyvizText key={item.id} color={item.muted ? 'textSecondary' : 'textPrimary'}>
                  {item.timestamp} {item.title}
                </VeyvizText>
              ))}
            </DetailSection>
          ) : null}
        </>
      ) : null}
    </DetailScreenLayout>
  );
}
