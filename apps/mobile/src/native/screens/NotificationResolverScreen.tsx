import { useEffect, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';

import { MaterialIcon, VeyvizText } from '../components';
import { borders, colors, dimensions, radii, spacing } from '../theme';
import { ScreenCard } from './AdditionalScreenPrimitives';
import type { NotificationRow } from './NotificationsScreen';

export type NotificationResolverState =
  | 'resolving'
  | 'deferred-auth'
  | 'site-switch-required'
  | 'retryable-error'
  | 'offline'
  | 'wrong-tenant'
  | 'denied'
  | 'unavailable';

export interface NotificationResolverScreenProps {
  readonly state: NotificationResolverState;
  readonly notification?: NotificationRow;
  readonly message?: string;
  readonly onCancel: () => void;
  readonly onRetry?: () => void;
  readonly onSwitchSite?: () => void;
}

export function NotificationResolverScreen(props: NotificationResolverScreenProps) {
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 380 || fontScale >= 1.3;
  const reduceMotion = useReducedMotion();
  const presentation = resolverPresentation(props.state, props.message);
  const failed =
    props.state === 'retryable-error' ||
    props.state === 'offline' ||
    props.state === 'wrong-tenant' ||
    props.state === 'denied' ||
    props.state === 'unavailable';
  const showSpinner = props.state === 'resolving' && !reduceMotion;

  return (
    <View style={styles.screen} testID={`NOTIFICATION-RESOLVER-${props.state.toUpperCase()}`}>
      <ScrollView
        contentContainerStyle={[styles.scrollContent, width >= 768 && styles.scrollContentTablet]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View
          accessibilityLiveRegion={failed ? 'assertive' : 'polite'}
          accessibilityRole={failed ? 'alert' : 'summary'}
          style={styles.status}
        >
          <View style={styles.statusIcon}>
            {showSpinner ? (
              <ActivityIndicator color={colors.primaryContainer} size="large" />
            ) : (
              <MaterialIcon
                name={failed ? presentation.icon : 'lock-open'}
                size={34}
                tone={failed ? presentation.tone : 'textPrimary'}
              />
            )}
          </View>
          <VeyvizText
            accessibilityRole="header"
            color="primary"
            variant="headlineLg"
            weight="700"
            style={styles.centeredText}
          >
            {presentation.title}
          </VeyvizText>
          <VeyvizText color="onSurfaceVariant" variant="bodyLg" style={styles.centeredText}>
            {presentation.message}
          </VeyvizText>
        </View>

        {props.notification ? (
          <AuthorizedNotificationSummary notification={props.notification} compact={compact} />
        ) : (
          <ScreenCard style={styles.privateSummary}>
            <View style={styles.privateSummaryRow}>
              <MaterialIcon name="verified-user" size={22} tone="textSecondary" />
              <VeyvizText color="textSecondary" style={styles.privateSummaryCopy}>
                Notification details appear only after your current workspace and permissions are
                verified.
              </VeyvizText>
            </View>
          </ScreenCard>
        )}

        <View style={styles.actions}>
          {props.state === 'site-switch-required' && props.onSwitchSite ? (
            <Pressable
              accessibilityHint="Changes to the authorized site before opening this notification"
              accessibilityRole="button"
              onPress={props.onSwitchSite}
              style={({ pressed }) => [styles.switchSite, pressed && styles.pressed]}
              testID="notification-resolver.switch-site"
            >
              <VeyvizText color="onPrimaryContainer" variant="headlineMd" weight="700">
                Switch site and open
              </VeyvizText>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            onPress={props.onCancel}
            style={({ pressed }) => [styles.cancel, pressed && styles.pressed]}
            testID="notification-resolver.cancel"
          >
            <VeyvizText color="textPrimary" variant="headlineMd" weight="600">
              Cancel
            </VeyvizText>
          </Pressable>
          {props.onRetry && (props.state === 'retryable-error' || props.state === 'offline') ? (
            <Pressable
              accessibilityHint="Attempts secure notification resolution again"
              accessibilityRole="button"
              onPress={props.onRetry}
              style={({ pressed }) => [styles.retry, pressed && styles.pressed]}
              testID="notification-resolver.retry"
            >
              <VeyvizText color="primary" variant="bodyLg" weight="600">
                Trouble loading? Tap to retry
              </VeyvizText>
            </Pressable>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}

function AuthorizedNotificationSummary(props: { notification: NotificationRow; compact: boolean }) {
  const item = props.notification;
  const presentation = notificationPresentation(item.category);
  return (
    <ScreenCard accent={presentation.accent}>
      <View style={[styles.summaryHeader, props.compact && styles.summaryHeaderCompact]}>
        <View style={styles.summaryCopy}>
          <VeyvizText
            color={presentation.tone === 'critical' ? 'error' : 'textSecondary'}
            uppercase
            variant="monoLabelLg"
          >
            {presentation.label}
          </VeyvizText>
          <VeyvizText color="textPrimary" variant="headlineLgMobile" weight="700">
            {item.title}
          </VeyvizText>
        </View>
        <MaterialIcon name={presentation.icon} size={28} tone={presentation.tone} />
      </View>
      <View style={styles.summaryDivider} />
      <View style={[styles.summaryMeta, props.compact && styles.summaryMetaCompact]}>
        <View style={styles.metaItem}>
          <MaterialIcon name="schedule" size={19} tone="textSecondary" />
          <VeyvizText color="onSurfaceVariant" variant="monoLabelLg">
            {item.timestamp}
          </VeyvizText>
        </View>
        <View style={styles.metaItem}>
          <MaterialIcon name={notificationTargetIcon(item.target)} size={19} tone="textSecondary" />
          <VeyvizText color="onSurfaceVariant" variant="monoLabelLg" style={styles.metaText}>
            {item.source}
          </VeyvizText>
        </View>
      </View>
    </ScreenCard>
  );
}

function useReducedMotion() {
  const [reduceMotion, setReduceMotion] = useState(false);
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion);
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => subscription.remove();
  }, []);
  return reduceMotion;
}

function resolverPresentation(state: NotificationResolverState, message?: string) {
  if (state === 'deferred-auth')
    return {
      title: 'Sign in to continue',
      message:
        message ||
        'Your notification is waiting. Sign in to the intended workspace to verify access.',
      icon: 'lock-outline',
      tone: 'warning' as const,
    };
  if (state === 'retryable-error')
    return {
      title: 'Secure link unavailable',
      message:
        message || 'The notification could not be verified. Check your connection and try again.',
      icon: 'cloud-off',
      tone: 'warning' as const,
    };
  if (state === 'offline')
    return {
      title: 'Connection unavailable',
      message: message || 'Reconnect before opening this protected notification.',
      icon: 'cloud-off',
      tone: 'warning' as const,
    };
  if (state === 'wrong-tenant')
    return {
      title: 'Different workspace',
      message: message || 'This notification is not available in the authenticated workspace.',
      icon: 'domain-disabled',
      tone: 'critical' as const,
    };  if (state === 'site-switch-required')
    return {
      title: 'Switch authorized site?',
      message:
        message ||
        'This notification belongs to another site you are allowed to access. Confirm the site change before opening it.',
      icon: 'location-on',
      tone: 'warning' as const,
    };
  if (state === 'denied')
    return {
      title: 'Notification unavailable',
      message: message || 'Your current account no longer has access to this notification.',
      icon: 'lock-outline',
      tone: 'critical' as const,
    };
  if (state === 'unavailable')
    return {
      title: 'Notification unavailable',
      message: message || 'This notification may have expired or been removed.',
      icon: 'error-outline',
      tone: 'critical' as const,
    };
  return {
    title: 'Resolving secure link...',
    message: message || 'Verifying credentials and establishing connection.',
    icon: 'lock-open',
    tone: 'primary' as const,
  };
}

function notificationPresentation(category: NotificationRow['category']) {
  if (category === 'report')
    return {
      accent: 'primary' as const,
      icon: 'description',
      label: 'Report delivery',
      tone: 'primary' as const,
    };
  if (category === 'critical')
    return {
      accent: 'critical' as const,
      icon: 'warning-amber',
      label: 'Alert: Critical',
      tone: 'critical' as const,
    };
  if (category === 'lnpr')
    return {
      accent: 'warning' as const,
      icon: 'directions-car',
      label: 'LNPR event',
      tone: 'warning' as const,
    };
  if (category === 'system')
    return {
      accent: 'primary' as const,
      icon: 'system-update',
      label: 'System update',
      tone: 'primary' as const,
    };
  return {
    accent: 'success' as const,
    icon: 'check-circle-outline',
    label: 'Routine event',
    tone: 'success' as const,
  };
}

function notificationTargetIcon(target: NotificationRow['target']) {
  if (target === 'report-delivery') return 'description';
  if (target === 'lnpr') return 'directions-car';
  if (target === 'recording') return 'movie';
  if (target === 'camera') return 'videocam';
  return 'notification-important';
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.surfaceContainerLowest, flex: 1 },
  scrollContent: {
    alignSelf: 'center',
    flexGrow: 1,
    gap: spacing.stackLg,
    justifyContent: 'center',
    maxWidth: 706,
    padding: spacing.gutterMobile,
    paddingBottom: spacing.xl,
    width: '100%',
  },
  scrollContentTablet: { paddingHorizontal: spacing.gutterTablet },
  status: { alignItems: 'center', gap: spacing.stackMd },
  statusIcon: {
    alignItems: 'center',
    borderColor: colors.primaryContainer,
    borderRadius: radii.circle,
    borderWidth: borders.emphasis,
    height: 96,
    justifyContent: 'center',
    width: 96,
  },
  centeredText: { maxWidth: 560, textAlign: 'center' },
  privateSummary: { borderColor: colors.outlineVariant },
  privateSummaryRow: { alignItems: 'flex-start', flexDirection: 'row', gap: spacing.stackSm },
  privateSummaryCopy: { flex: 1 },
  summaryHeader: { alignItems: 'flex-start', flexDirection: 'row', gap: spacing.stackSm },
  summaryHeaderCompact: { flexDirection: 'column-reverse' },
  summaryCopy: { flex: 1, gap: spacing.stackSm, minWidth: 0 },
  summaryDivider: { backgroundColor: colors.outlineVariant, height: borders.hairline },
  summaryMeta: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.stackLg },
  summaryMetaCompact: { flexDirection: 'column', gap: spacing.stackSm },
  metaItem: { alignItems: 'center', flexDirection: 'row', gap: spacing.stackSm, minWidth: 0 },
  metaText: { flexShrink: 1 },
  actions: { gap: spacing.stackMd, paddingTop: spacing.stackLg },
  cancel: {
    alignItems: 'center',
    borderColor: colors.outline,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    justifyContent: 'center',
    minHeight: dimensions.largeActionHeight,
    paddingHorizontal: spacing.stackMd,
  },
  retry: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.stackMd,
  },
  switchSite: {
    alignItems: 'center',
    backgroundColor: colors.primaryContainer,
    borderRadius: radii.lg,
    justifyContent: 'center',
    minHeight: dimensions.largeActionHeight,
    paddingHorizontal: spacing.stackMd,
  },
  pressed: { opacity: 0.76 },
});
