import { ActionButton, MaterialIcon, StatusIndicator, VeyvizText } from '../../components';
import {
  DetailActions,
  DetailFieldGrid,
  DetailMedia,
  DetailScreenLayout,
  DetailSection,
  DetailTimeline,
} from './DetailPrimitives';
import type { DetailField, DetailTimelineItem, DetailViewState } from './types';

export interface AlertDetailModel {
  readonly id: string;
  readonly title: string;
  readonly location: string;
  readonly severity: 'critical' | 'high' | 'medium' | 'low';
  readonly statusLabel: string;
  readonly completed: boolean;
  readonly cameraId?: string;
  readonly occurredAt: string;
  readonly hasPreview: boolean;
  readonly hasClip: boolean;
  readonly previewUri?: string;
  readonly fields: readonly DetailField[];
  readonly timeline: readonly DetailTimelineItem[];
}

export interface AlertDetailScreenProps {
  readonly state: DetailViewState;
  readonly alert?: AlertDetailModel;
  readonly onBack?: () => void;
  readonly onRetry?: () => void;
  readonly onReviewEvidence?: () => void;
  readonly onAcknowledge?: () => void;
  readonly acknowledging?: boolean;
}

export function AlertDetailScreen({
  state,
  alert,
  onBack,
  onRetry,
  onReviewEvidence,
  onAcknowledge,
  acknowledging = false,
}: AlertDetailScreenProps) {
  const resolvedState: DetailViewState =
    state.status === 'ready' && !alert ? { status: 'empty' } : state;
  const tone =
    alert?.severity === 'critical'
      ? 'critical'
      : alert?.severity === 'high'
        ? 'warning'
        : 'primary';
  return (
    <DetailScreenLayout
      title="Alert detail"
      eyebrow={alert?.id}
      badge={alert ? { label: alert.severity, tone } : undefined}
      state={resolvedState}
      emptyTitle="Alert not found"
      emptyMessage="This alert may have been removed or is outside your current scope."
      onBack={onBack}
      onStateAction={onRetry}
    >
      {alert ? (
        <>
          <VeyvizText variant="headlineLg" color="textPrimary" weight="700">
            {alert.title}
          </VeyvizText>
          <StatusIndicator
            label={alert.location}
            tone="primary"
            icon={<MaterialIcon name="shield" size={20} tone="primary" />}
          />
          <DetailFieldGrid fields={alert.fields} />
          <DetailMedia
            imageUri={alert.previewUri}
            imageAccessibilityLabel={`${alert.title} evidence preview`}
            badge={alert.statusLabel}
            actionLabel={onReviewEvidence ? 'Review evidence' : undefined}
            onPress={onReviewEvidence}
          />
          <DetailActions>
            {onReviewEvidence ? (
              <ActionButton
                label="Review evidence"
                leadingIcon={<MaterialIcon name="play-arrow" tone="onPrimaryContainer" />}
                onPress={onReviewEvidence}
              />
            ) : null}
            {onAcknowledge ? (
              <ActionButton
                label="Acknowledge"
                variant="secondary"
                loading={acknowledging}
                leadingIcon={<MaterialIcon name="done" tone="primary" />}
                onPress={onAcknowledge}
              />
            ) : null}
          </DetailActions>
          <DetailSection title="Event timeline" icon="history">
            <DetailTimeline items={alert.timeline} />
          </DetailSection>
        </>
      ) : null}
    </DetailScreenLayout>
  );
}
