import { StyleSheet, View } from 'react-native';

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
  readonly cameraLabel?: string;
  readonly recordingIntent?: {
    readonly recordingId?: string;
    readonly cameraResourceId: string;
    readonly from: string;
    readonly to: string;
  };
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
  acknowledging,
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
      title="Alert Detail"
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
          <View style={styles.titleRow}>
            <VeyvizText variant="headlineLg" color="textPrimary" weight="700" style={styles.title}>
              {alert.title}
            </VeyvizText>
            <StatusIndicator
              label={alert.statusLabel}
              tone={alert.completed ? 'success' : tone}
              uppercase
            />
          </View>
          <StatusIndicator
            label={alert.location}
            tone="primary"
            icon={<MaterialIcon name="shield" size={20} tone="primary" />}
          />
          <View style={styles.statsGrid}>
            <View style={styles.stat}>
              <VeyvizText variant="monoLabelSm" color="textSecondary" uppercase>
                Timestamp
              </VeyvizText>
              <VeyvizText color="textPrimary" weight="700">
                {alert.occurredAt}
              </VeyvizText>
            </View>
          </View>
          <View style={styles.feedLabel}>
            <VeyvizText color="textPrimary" variant="monoLabelSm" weight="700">
              {alert.cameraLabel ?? 'CAMERA UNAVAILABLE'}
            </VeyvizText>
            <VeyvizText
              color={alert.hasPreview || alert.hasClip ? 'success' : 'textSecondary'}
              variant="micro"
              weight="700"
            >
              {alert.hasPreview || alert.hasClip ? 'RECORDED EVIDENCE' : 'MEDIA UNAVAILABLE'}
            </VeyvizText>
          </View>
          <DetailMedia
            imageUri={alert.previewUri}
            imageAccessibilityLabel={`${alert.title} evidence preview`}
            badge={alert.statusLabel}
            actionLabel={onReviewEvidence ? 'Review Evidence' : undefined}
            onPress={onReviewEvidence}
          />
          {!alert.completed && onAcknowledge ? (
            <DetailActions>
              <ActionButton
                label={acknowledging ? 'Acknowledging alert' : 'Acknowledge alert'}
                loading={acknowledging}
                disabled={acknowledging}
                onPress={onAcknowledge}
              />
            </DetailActions>
          ) : null}
          {alert.fields.length ? (
            <DetailSection title="Alert details" icon="info-outline">
              <DetailFieldGrid fields={alert.fields} />
            </DetailSection>
          ) : null}
          <DetailSection title="Event Timeline" icon="history">
            <DetailTimeline items={alert.timeline} />
          </DetailSection>
        </>
      ) : null}
    </DetailScreenLayout>
  );
}

const styles = StyleSheet.create({
  titleRow: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    justifyContent: 'space-between',
  },
  title: { flex: 1, minWidth: 180 },
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  stat: {
    flex: 1,
    minWidth: 140,
    borderWidth: 1,
    borderColor: '#30363D',
    backgroundColor: '#1d2023',
    gap: 6,
    padding: 12,
  },
  feedLabel: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 28,
  },
});
