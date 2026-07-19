import { StyleSheet, View } from 'react-native';

import { MaterialIcon, StatusIndicator, VeyvizText } from '../../components';
import { DetailMedia, DetailScreenLayout, DetailSection, DetailTimeline } from './DetailPrimitives';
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
            <View style={styles.stat}>
              <VeyvizText variant="monoLabelSm" color="textSecondary" uppercase>
                SLA Countdown
              </VeyvizText>
              <VeyvizText color="warning" weight="700">
                Unavailable
              </VeyvizText>
              <VeyvizText color="textSecondary" variant="micro">
                remaining
              </VeyvizText>
            </View>
          </View>
          <View style={styles.feedLabel}>
            <VeyvizText color="textPrimary" variant="monoLabelSm" weight="700">
              {alert.cameraId ?? 'CAMERA UNAVAILABLE'}
            </VeyvizText>
            <VeyvizText
              color={alert.hasPreview || alert.hasClip ? 'success' : 'textSecondary'}
              variant="micro"
              weight="700"
            >
              {alert.hasPreview || alert.hasClip ? 'LIVE FEED' : 'MEDIA UNAVAILABLE'}
            </VeyvizText>
          </View>
          <DetailMedia
            imageUri={alert.previewUri}
            imageAccessibilityLabel={`${alert.title} evidence preview`}
            badge={alert.statusLabel}
            actionLabel={onReviewEvidence ? 'Review Evidence' : undefined}
            onPress={onReviewEvidence}
          />
          <DetailSection title="Event Timeline" icon="history">
            <DetailTimeline items={alert.timeline} />
            <View style={styles.notes}>
              <View style={styles.notesHead}>
                <VeyvizText color="textPrimary" weight="700">
                  Investigation Notes
                </VeyvizText>
                <VeyvizText color="warning" variant="micro" uppercase>
                  Phase 2
                </VeyvizText>
              </View>
              <VeyvizText color="textSecondary">
                Notes are unavailable until the alert owner exposes a tenant-scoped notes contract.
              </VeyvizText>
            </View>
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
  notes: {
    backgroundColor: '#171a1d',
    borderColor: '#30363D',
    borderWidth: 1,
    gap: 8,
    padding: 12,
  },
  notesHead: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
});
