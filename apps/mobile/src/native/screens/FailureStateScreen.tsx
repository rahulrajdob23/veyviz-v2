import React from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';

import { ActionButton, MaterialIcon, VeyvizText } from '../components';
import { spacing } from '../theme';
import { AdditionalScreenLayout, ScreenCard } from './AdditionalScreenPrimitives';

export type FailureStateKind =
  | 'session-expired'
  | 'maintenance'
  | 'permission-denied'
  | 'offline'
  | 'storage-full'
  | 'generic-error';

export type FailureStateIntent =
  | 'sign-in'
  | 'retry'
  | 'back'
  | 'dashboard'
  | 'settings'
  | 'sign-out'
  | 'support'
  | 'request-access';

export interface FailureStateAction {
  readonly label: string;
  readonly intent: FailureStateIntent;
  readonly onPress: () => void;
  readonly accessibilityHint?: string;
}

export interface FailureStateScreenProps {
  readonly kind: FailureStateKind;
  readonly title?: string;
  readonly message?: string;
  readonly contextNote?: string;
  readonly primaryAction?: FailureStateAction;
  readonly secondaryAction?: FailureStateAction;
  readonly busy?: boolean;
}

const CONTENT: Record<FailureStateKind, { icon: string; code: string; title: string; message: string }> = {
  'session-expired': {
    icon: 'lock',
    code: 'AUTH_SESSION_EXPIRED',
    title: 'Session expired',
    message: 'For security, your session has ended. Sign in again to continue.',
  },
  maintenance: {
    icon: 'construction',
    code: 'SERVICE_MAINTENANCE',
    title: 'Scheduled maintenance',
    message: 'Veyviz services are temporarily unavailable while maintenance is in progress.',
  },
  'permission-denied': {
    icon: 'shield-lock',
    code: 'ACCESS_RESTRICTED',
    title: 'Access restricted',
    message: 'Your current role does not have permission to view this resource.',
  },
  offline: {
    icon: 'sensors-off',
    code: 'NETWORK_OFFLINE',
    title: 'You are currently offline',
    message: 'Live feeds and real-time updates are unavailable until the connection returns.',
  },
  'storage-full': {
    icon: 'storage',
    code: 'DEVICE_STORAGE_FULL',
    title: 'Device storage is full',
    message: 'Veyviz could not save another protected file. Clear temporary app media or free device storage, then retry.',
  },
  'generic-error': {
    icon: 'error',
    code: 'UNEXPECTED_ERROR',
    title: 'Something went wrong',
    message: 'The requested operation could not be completed safely.',
  },
};

export function FailureStateScreen(props: FailureStateScreenProps) {
  const content = CONTENT[props.kind];
  const { width, fontScale } = useWindowDimensions();
  const stacked = width < 420 || fontScale >= 1.3;
  return (
    <AdditionalScreenLayout
      onBack={props.secondaryAction?.onPress ?? props.primaryAction?.onPress ?? (() => undefined)}
      scrollEnabled={false}
      title={props.title ?? content.title}
    >
      <ScrollView contentContainerStyle={styles.canvas} showsVerticalScrollIndicator={false}>
        <View style={styles.bounded} testID={`failure-state.${props.kind}`}>
          <ScreenCard accent={props.kind === 'offline' || props.kind === 'maintenance' ? 'warning' : 'critical'}>
            <View
              accessible
              accessibilityLiveRegion="assertive"
              accessibilityRole="alert"
              style={styles.hero}
              testID="failure-state.announcement"
            >
              <MaterialIcon name={content.icon} size={42} tone="critical" />
              <VeyvizText variant="headlineLgMobile" color="textPrimary" weight="700" style={styles.center}>
                {props.title ?? content.title}
              </VeyvizText>
              <VeyvizText color="textSecondary" style={styles.center}>
                {props.message ?? content.message}
              </VeyvizText>
              <VeyvizText variant="monoLabelSm" color="textSecondary">
                {content.code}
              </VeyvizText>
            </View>
          </ScreenCard>
          {props.contextNote ? (
            <ScreenCard>
              <VeyvizText color="textSecondary">{props.contextNote}</VeyvizText>
            </ScreenCard>
          ) : null}
          {props.primaryAction || props.secondaryAction ? (
            <View style={[styles.actions, stacked && styles.actionsStacked]} testID="failure-state.actions">
              {props.secondaryAction ? (
                <ActionButton
                  accessibilityHint={props.secondaryAction.accessibilityHint}
                  disabled={props.busy}
                  fullWidth={stacked}
                  label={props.secondaryAction.label}
                  onPress={props.secondaryAction.onPress}
                  testID="failure-state.secondary"
                  variant="secondary"
                />
              ) : null}
              {props.primaryAction ? (
                <ActionButton
                  accessibilityHint={props.primaryAction.accessibilityHint}
                  fullWidth={stacked}
                  label={props.primaryAction.label}
                  loading={props.busy}
                  onPress={props.primaryAction.onPress}
                  testID="failure-state.primary"
                />
              ) : null}
            </View>
          ) : null}
        </View>
      </ScrollView>
    </AdditionalScreenLayout>
  );
}

const styles = StyleSheet.create({
  canvas: { flexGrow: 1, justifyContent: 'center', padding: spacing.gutterMobile },
  bounded: { alignSelf: 'center', gap: spacing.stackMd, maxWidth: 560, width: '100%' },
  hero: { alignItems: 'center', gap: spacing.stackMd, paddingVertical: spacing.stackMd },
  center: { textAlign: 'center' },
  actions: { alignItems: 'center', flexDirection: 'row', gap: spacing.stackSm, justifyContent: 'flex-end' },
  actionsStacked: { alignItems: 'stretch', flexDirection: 'column-reverse' },
});

export default FailureStateScreen;
