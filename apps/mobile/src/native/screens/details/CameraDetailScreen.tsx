import { Pressable, StyleSheet, View } from 'react-native';

import { ActionButton, MaterialIcon, VeyvizText } from '../../components';
import { borders, colors, dimensions, radii, spacing } from '../../theme';
import {
  DetailFieldGrid,
  DetailMedia,
  DetailScreenLayout,
  DetailSection,
} from './DetailPrimitives';
import type { DetailField, DetailViewState } from './types';

export interface CameraDetailModel {
  readonly id: string;
  readonly name: string;
  readonly location: string;
  readonly status: 'online' | 'offline' | 'degraded';
  readonly previewUri?: string;
  readonly qualityLabel?: string;
  readonly specs: readonly DetailField[];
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
  readonly onDiagnostics?: () => void;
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
  onDiagnostics,
  onRecentAlertPress,
  onViewAlerts,
  onViewRecordings,
}: CameraDetailScreenProps) {
  const resolvedState: DetailViewState =
    state.status === 'ready' && !camera ? { status: 'empty' } : state;
  const tone =
    camera?.status === 'online'
      ? 'success'
      : camera?.status === 'degraded'
        ? 'warning'
        : 'critical';
  return (
    <DetailScreenLayout
      title={camera ? `${camera.id} ${camera.name}` : 'Camera detail'}
      eyebrow={camera ? 'D05 CAMERA DETAIL' : undefined}
      badge={
        camera
          ? { label: camera.status === 'online' ? 'ONLINE / LIVE' : camera.status, tone }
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
          <View accessibilityLabel={`Camera location ${camera.location}`} style={styles.breadcrumb}>
            <MaterialIcon name="domain" size={20} tone="primary" />
            <VeyvizText color="primary" numberOfLines={2} variant="monoLabelSm">
              {camera.location.replace(/\s*\/\s*/g, '  ›  ')}
            </VeyvizText>
          </View>
          <DetailMedia
            imageUri={camera.previewUri}
            imageAccessibilityLabel={`${camera.name} camera preview`}
            badge={camera.qualityLabel ?? camera.status}
            actionLabel={camera.status === 'offline' ? undefined : 'Open live'}
            onPress={onOpenLive}
          />
          <View accessibilityLabel="Camera actions" style={styles.actionGrid}>
            <ActionButton
              label={onOpenLive ? 'Open Live' : 'Open Live (Unavailable)'}
              leadingIcon={<MaterialIcon name="fullscreen" tone="onPrimaryContainer" />}
              onPress={onOpenLive}
              disabled={camera.status === 'offline' || !onOpenLive}
            />
            <ActionButton
              label={onDiagnostics ? 'Diagnostics' : 'Diagnostics (Unavailable)'}
              variant="secondary"
              leadingIcon={<MaterialIcon name="analytics" tone="primary" />}
              onPress={onDiagnostics}
              disabled={!onDiagnostics}
            />
            <ActionButton
              label={onViewAlerts ? 'Alerts' : 'Alerts (Unavailable)'}
              variant="secondary"
              leadingIcon={<MaterialIcon name="warning" tone="warning" />}
              onPress={onViewAlerts}
              disabled={!onViewAlerts}
            />
            <ActionButton
              label={onViewRecordings ? 'Recordings' : 'Recordings (Unavailable)'}
              variant="secondary"
              leadingIcon={<MaterialIcon name="history" tone="textSecondary" />}
              onPress={onViewRecordings}
              disabled={!onViewRecordings}
            />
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
          <DetailSection title="Technical specs" icon="settings-ethernet">
            <DetailFieldGrid fields={camera.specs} />
          </DetailSection>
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
});
