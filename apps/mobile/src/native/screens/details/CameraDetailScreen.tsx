import { Pressable, StyleSheet, View } from 'react-native';

import { ActionButton, MaterialIcon, VeyvizText } from '../../components';
import { borders, colors, dimensions, radii, spacing } from '../../theme';
import {
  DetailMedia,
  DetailScreenLayout,
  DetailSection,
} from './DetailPrimitives';
import type { DetailField, DetailViewState } from './types';
import { topologyDisplayLocation } from '../../presenters/cameraNavigationPresentation';

export interface CameraDetailModel {
  readonly id: string;
  readonly name: string;
  readonly location: string;
  readonly status: 'online' | 'offline' | 'unavailable' | 'unknown';
  readonly statusLabel: string;
  readonly healthSummary?: readonly DetailField[];
  readonly previewUri?: string;
  readonly qualityLabel?: string;
  readonly recentAlerts?: readonly {
    readonly id: string;
    readonly title: string;
    readonly timestamp: string;
    readonly summary: string;
    readonly tone: 'primary' | 'warning' | 'critical' | 'success';
  }[];
}

export interface CameraDetailScreenProps {
  readonly state: DetailViewState;
  readonly camera?: CameraDetailModel;
  readonly onBack?: () => void;
  readonly onRetry?: () => void;
  readonly onOpenLive?: () => void;
  readonly onRecentAlertPress?: (alertId: string) => void;
  readonly onViewAlerts?: () => void;
  readonly onViewRecordings?: () => void;
}

export function CameraDetailScreen({
  state,
  camera,
  onBack,
  onRetry,
  onOpenLive,
  onRecentAlertPress,
  onViewAlerts,
  onViewRecordings,
}: CameraDetailScreenProps) {
  const resolvedState: DetailViewState =
    state.status === 'ready' && !camera ? { status: 'empty' } : state;
  const locationLabel = camera?.location.trim() || topologyDisplayLocation({});
  const tone =
    camera?.status === 'online'
      ? 'success'
      : camera?.status === 'unknown'
        ? 'warning'
        : 'critical';
  return (
    <DetailScreenLayout
      title={camera?.name ?? 'Camera detail'}
      badge={
        camera
          ? { label: camera.statusLabel, tone }
          : undefined
      }
      state={resolvedState}
      emptyTitle="Camera not found"
      emptyMessage="This camera is no longer available in the selected site."
      onBack={onBack}
      onStateAction={onRetry}
    >
      {camera ? (
        <>
          <View accessibilityLabel={`Camera location ${locationLabel}`} style={styles.breadcrumb}>
            <MaterialIcon name="domain" size={20} tone="primary" />
            <VeyvizText color="primary" numberOfLines={2} variant="monoLabelSm">
              {camera.location.replace(/\s*\/\s*/g, '  â€º  ')}
            </VeyvizText>
          </View>
          <DetailMedia
            imageUri={camera.previewUri}
            imageAccessibilityLabel={`${camera.name} camera preview`}
            badge={camera.qualityLabel ?? camera.status}
            actionLabel={camera.status === 'online' && onOpenLive ? 'Open live' : undefined}
            onPress={onOpenLive}
          />
          <View accessibilityLabel="Camera actions" style={styles.actionGrid}>
            {onViewAlerts ? <ActionButton label="Alerts" variant="secondary" leadingIcon={<MaterialIcon name="warning" tone="warning" />} onPress={onViewAlerts} /> : null}
            {onViewRecordings ? <ActionButton label="Recordings" variant="secondary" leadingIcon={<MaterialIcon name="history" tone="textSecondary" />} onPress={onViewRecordings} /> : null}
          </View>
          {camera.recentAlerts ? (
            <DetailSection title="Recent Alerts (24H)" icon="warning">
              {camera.recentAlerts.length === 0 ? (
                <VeyvizText color="textSecondary">
                  No recent alerts in the current authorized camera scope.
                </VeyvizText>
              ) : (
                camera.recentAlerts.map((alert) => (
                  <Pressable
                    accessibilityLabel={`Open ${alert.title} alert detail`}
                    accessibilityRole="button"
                    disabled={!onRecentAlertPress}
                    key={alert.id}
                    onPress={() => onRecentAlertPress?.(alert.id)}
                    style={({ pressed }) => [
                      styles.alertCard,
                      { borderLeftColor: colors[alert.tone] },
                      pressed && styles.pressed,
                      !onRecentAlertPress && styles.disabled,
                    ]}
                  >
                    <View style={styles.alertHead}>
                      <VeyvizText
                        color={alert.tone}
                        numberOfLines={3}
                        style={styles.alertTitle}
                        variant="bodyLg"
                        weight="700"
                      >
                        {alert.title}
                      </VeyvizText>
                      <VeyvizText color="textSecondary" variant="micro">
                        {alert.timestamp}
                      </VeyvizText>
                    </View>
                    <VeyvizText color="textSecondary" numberOfLines={4}>
                      {alert.summary}
                    </VeyvizText>
                  </Pressable>
                ))
              )}
            </DetailSection>
          ) : null}
          {camera.healthSummary?.length ? (
            <DetailSection title="Camera health" icon="sensors">
              {camera.healthSummary.map((field) => (
                <View key={field.label} style={styles.healthRow}>
                  <VeyvizText color="textSecondary">{field.label}</VeyvizText>
                  <VeyvizText color="textPrimary" weight="700">{field.value}</VeyvizText>
                </View>
              ))}
            </DetailSection>
          ) : null}
        </>
      ) : null}
    </DetailScreenLayout>
  );
}

const styles = StyleSheet.create({
  breadcrumb: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    flexDirection: 'row',
    gap: spacing.stackSm,
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.stackMd,
  },
  actionGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.stackSm },
  alertCard: {
    backgroundColor: colors.surfaceContainerLow,
    borderColor: colors.borderMuted,
    borderLeftWidth: borders.critical,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    gap: spacing.stackSm,
    minHeight: dimensions.minimumTouchTarget,
    padding: spacing.stackMd,
  },
  alertHead: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.stackSm,
    justifyContent: 'space-between',
  },
  alertTitle: { flex: 1, minWidth: 160 },
  pressed: { opacity: 0.78 },
  disabled: { opacity: 0.72 },
  healthRow: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.stackMd },
});
