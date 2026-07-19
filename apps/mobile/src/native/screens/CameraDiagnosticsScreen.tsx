import React, { useEffect, useRef } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';

import { ActionButton, MaterialIcon, VeyvizText } from '../components';
import { borders, colors, radii, spacing, type ThemeColor } from '../theme';
import { DetailActions, DetailScreenLayout, DetailSection, type DetailViewState } from './details';

export type CameraDiagnosticTone = 'default' | 'primary' | 'success' | 'warning' | 'critical';

export interface CameraDiagnosticValue {
  readonly label: string;
  /** Omit the value when the authority did not provide it. The UI renders Unavailable. */
  readonly value?: string | null;
  readonly detail?: string;
  readonly tone?: CameraDiagnosticTone;
}

export interface CameraDiagnosticError {
  readonly id: string;
  readonly code?: string;
  readonly message: string;
  readonly occurredAt?: string;
}

export interface CameraDiagnosticsModel {
  readonly cameraId: string;
  readonly cameraLabel: string;
  readonly locationLabel?: string;
  readonly statusLabel?: string;
  readonly statusTone?: Exclude<CameraDiagnosticTone, 'default'>;
  readonly qualityLabel?: string;
  readonly firmwareVersion?: string;
  readonly connection?: readonly CameraDiagnosticValue[];
  readonly stream?: readonly CameraDiagnosticValue[];
  readonly storage?: readonly CameraDiagnosticValue[];
  /** Undefined means error history was not supplied; [] means the authority reported none. */
  readonly recentErrors?: readonly CameraDiagnosticError[];
}

export interface CameraDiagnosticsRecoveryAction {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly onPress?: () => void;
  readonly variant?: 'primary' | 'secondary' | 'danger';
}

export interface CameraDiagnosticsScreenProps {
  readonly state: DetailViewState;
  readonly diagnostics?: CameraDiagnosticsModel;
  readonly onBack?: () => void;
  readonly onRetry?: () => void;
  readonly refreshing?: boolean;
  readonly recoveryActions?: readonly CameraDiagnosticsRecoveryAction[];
}

const diagnosticTone: Record<CameraDiagnosticTone, ThemeColor> = {
  default: 'textPrimary',
  primary: 'primary',
  success: 'success',
  warning: 'warning',
  critical: 'critical',
};

export function CameraDiagnosticsScreen(props: CameraDiagnosticsScreenProps) {
  const backRef = useRef(props.onBack);
  backRef.current = props.onBack;

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!backRef.current) return false;
      backRef.current();
      return true;
    });
    return () => subscription.remove();
  }, []);

  const resolvedState: DetailViewState =
    props.state.status === 'ready' && !props.diagnostics
      ? {
          status: 'empty',
          title: 'Diagnostics unavailable',
          message: 'No authoritative diagnostics were supplied for this camera.',
        }
      : props.state;
  const model = props.diagnostics;

  return (
    <DetailScreenLayout
      badge={
        model?.statusLabel
          ? { label: model.statusLabel, tone: model.statusTone ?? 'textSecondary' }
          : undefined
      }
      emptyMessage="No authoritative diagnostics were supplied for this camera."
      emptyTitle="Diagnostics unavailable"
      eyebrow={model ? 'SESSION: DIAGNOSTICS' : undefined}
      onBack={props.onBack}
      onStateAction={props.onRetry}
      state={resolvedState}
      title="Camera Diagnostics"
    >
      {model ? (
        <>
          <View style={styles.identity}>
            <MaterialIcon
              name="monitor-heart"
              size={30}
              tone={model.statusTone ?? 'textSecondary'}
            />
            <View style={styles.identityText}>
              <VeyvizText color="textPrimary" numberOfLines={3} variant="headlineMd" weight="700">
                {model.cameraLabel}
              </VeyvizText>
              <VeyvizText color="textSecondary" numberOfLines={3} variant="bodyMd">
                {model.locationLabel ?? 'Location unavailable'}
              </VeyvizText>
            </View>
          </View>

          <View style={styles.summary}>
            <SummaryValue label="Stream Quality" value={model.qualityLabel} />
            <SummaryValue label="Firmware" value={model.firmwareVersion} />
          </View>

          <DiagnosticSection
            emptyMessage="No authoritative connection diagnostics were supplied."
            icon="settings-ethernet"
            title="Connection"
            values={model.connection}
          />
          <DiagnosticSection
            emptyMessage="No authoritative stream diagnostics were supplied."
            icon="stream"
            title="Stream"
            values={model.stream}
          />
          <DiagnosticSection
            emptyMessage="No authoritative storage diagnostics were supplied."
            icon="storage"
            title="Storage"
            values={model.storage}
          />

          <DetailSection icon="error-outline" title="Recent Errors · Last 24h">
            {model.recentErrors === undefined ? (
              <UnavailableValue message="Error history was not supplied by the diagnostics authority." />
            ) : model.recentErrors.length === 0 ? (
              <VeyvizText color="success">No recent errors reported.</VeyvizText>
            ) : (
              model.recentErrors.map((error) => (
                <View accessibilityRole="alert" key={error.id} style={styles.errorRow}>
                  <View style={styles.errorHead}>
                    <VeyvizText
                      color="critical"
                      numberOfLines={2}
                      variant="monoLabelSm"
                      weight="700"
                    >
                      {error.code ?? 'CAMERA ERROR'}
                    </VeyvizText>
                    {error.occurredAt ? (
                      <VeyvizText color="textSecondary" variant="micro">
                        {error.occurredAt}
                      </VeyvizText>
                    ) : null}
                  </View>
                  <VeyvizText color="textPrimary" variant="bodyMd">
                    {error.message}
                  </VeyvizText>
                </View>
              ))
            )}
          </DetailSection>

          <DetailSection icon="build" title="Recovery Actions">
            <DetailActions>
              <ActionButton
                disabled={!props.onRetry}
                label={props.onRetry ? 'Refresh Diagnostics' : 'Refresh Diagnostics (Unavailable)'}
                leadingIcon={<MaterialIcon name="refresh" tone="onPrimaryContainer" />}
                loading={props.refreshing}
                onPress={props.onRetry}
              />
              {props.recoveryActions?.map((action) => (
                <ActionButton
                  accessibilityHint={
                    action.description ??
                    (action.onPress
                      ? undefined
                      : 'This recovery action is not supported by the current camera authority.')
                  }
                  disabled={!action.onPress}
                  key={action.id}
                  label={action.onPress ? action.label : `${action.label} (Unavailable)`}
                  onPress={action.onPress}
                  variant={action.variant ?? 'secondary'}
                />
              ))}
              {!props.recoveryActions?.some((action) => /copy/i.test(action.label)) ? (
                <ActionButton
                  disabled
                  label="Copy Diagnostic ID (Unavailable)"
                  variant="secondary"
                />
              ) : null}
              {!props.recoveryActions?.some((action) =>
                /reboot|restart|power/i.test(action.label),
              ) ? (
                <ActionButton disabled label="Reboot Camera (Unavailable)" variant="danger" />
              ) : null}
            </DetailActions>
          </DetailSection>
        </>
      ) : null}
    </DetailScreenLayout>
  );
}

function SummaryValue(props: { readonly label: string; readonly value?: string }) {
  return (
    <View style={styles.summaryValue}>
      <VeyvizText color="textSecondary" uppercase variant="micro">
        {props.label}
      </VeyvizText>
      <VeyvizText
        color={props.value ? 'textPrimary' : 'textSecondary'}
        numberOfLines={3}
        variant="bodyLg"
        weight="700"
      >
        {availableValue(props.value)}
      </VeyvizText>
    </View>
  );
}

function DiagnosticSection(props: {
  readonly emptyMessage: string;
  readonly icon: string;
  readonly title: string;
  readonly values?: readonly CameraDiagnosticValue[];
}) {
  return (
    <DetailSection icon={props.icon} title={props.title}>
      {props.values?.length ? (
        <View style={styles.values}>
          {props.values.map((value, index) => (
            <View key={`${value.label}:${index}`} style={styles.valueRow}>
              <VeyvizText color="textSecondary" numberOfLines={3} variant="monoLabelSm" uppercase>
                {value.label}
              </VeyvizText>
              <VeyvizText
                color={value.value ? diagnosticTone[value.tone ?? 'default'] : 'textSecondary'}
                numberOfLines={4}
                variant="bodyLg"
                weight="600"
              >
                {availableValue(value.value)}
              </VeyvizText>
              {value.detail ? (
                <VeyvizText color="textSecondary" variant="bodyMd">
                  {value.detail}
                </VeyvizText>
              ) : null}
            </View>
          ))}
        </View>
      ) : (
        <UnavailableValue message={props.emptyMessage} />
      )}
    </DetailSection>
  );
}

function UnavailableValue(props: { readonly message: string }) {
  return (
    <View style={styles.unavailable}>
      <MaterialIcon name="info-outline" size={20} tone="textSecondary" />
      <VeyvizText color="textSecondary" style={styles.unavailableText} variant="bodyMd">
        {props.message}
      </VeyvizText>
    </View>
  );
}

function availableValue(value: string | null | undefined) {
  const normalized = value?.trim();
  return normalized || 'Unavailable';
}

const styles = StyleSheet.create({
  identity: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: borders.hairline,
    flexDirection: 'row',
    gap: spacing.stackMd,
    padding: spacing.stackMd,
  },
  identityText: { flex: 1, minWidth: 0 },
  summary: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.stackSm },
  summaryValue: {
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: borders.hairline,
    flexGrow: 1,
    flexShrink: 1,
    gap: spacing.unit,
    minWidth: 144,
    padding: spacing.stackMd,
  },
  values: { gap: spacing.stackMd },
  valueRow: {
    borderBottomColor: colors.borderMuted,
    borderBottomWidth: borders.hairline,
    gap: spacing.unit,
    paddingBottom: spacing.stackMd,
  },
  unavailable: { alignItems: 'flex-start', flexDirection: 'row', gap: spacing.stackSm },
  unavailableText: { flex: 1, minWidth: 0 },
  errorRow: {
    backgroundColor: colors.criticalMuted,
    borderLeftColor: colors.critical,
    borderLeftWidth: borders.critical,
    gap: spacing.stackSm,
    padding: spacing.stackMd,
  },
  errorHead: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.stackSm,
    justifyContent: 'space-between',
  },
});
