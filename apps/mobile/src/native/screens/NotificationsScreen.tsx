import {
  ActivityIndicator,
  Pressable,
  SectionList,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';

import { MaterialIcon, VeyvizText } from '../components';
import { borders, colors, dimensions, radii, spacing } from '../theme';
import { AdditionalScreenLayout, ScreenCard } from './AdditionalScreenPrimitives';

export interface NotificationRow {
  readonly id: string;
  readonly targetId: string;
  readonly target: 'alert' | 'camera' | 'recording' | 'lnpr' | 'report-delivery';
  readonly title: string;
  readonly message: string;
  readonly source: string;
  readonly timestamp: string;
  /** Canonical timestamp used for calendar grouping when the owner supplies it. */
  readonly occurredAt?: string;
  readonly category: 'critical' | 'system' | 'lnpr' | 'report' | 'routine';
  readonly read: boolean;
}

export type NotificationsViewState =
  | 'ready'
  | 'loading'
  | 'refreshing'
  | 'partial'
  | 'offline'
  | 'error';

export interface NotificationsScreenProps {
  readonly scopeLabel: string;
  readonly notifications: readonly NotificationRow[];
  readonly onBack: () => void;
  readonly onMarkAllRead: () => void;
  readonly onNotificationPress: (notification: NotificationRow) => void;
  readonly state?: NotificationsViewState;
  readonly stateMessage?: string;
  readonly hasMore?: boolean;
  readonly loadingMore?: boolean;
  readonly onRetry?: () => void;
  readonly onRefresh?: () => void;
  readonly onLoadMore?: () => void;
}

type NotificationSection = { title: string; data: NotificationRow[] };

export function NotificationsScreen(props: NotificationsScreenProps) {
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 320 || fontScale >= 1.3;
  const cardCompact = width < 300 || fontScale >= 1.7;
  const state = props.state ?? 'ready';
  const unread = props.notifications.filter((notification) => !notification.read).length;
  const sections = notificationSections(props.notifications);
  const unavailable = state === 'offline' || state === 'error';
  const loading = state === 'loading' || state === 'refreshing';
  const markReadLabel = 'Mark all as read';
  const canMarkAll = unread > 0 || Boolean(props.hasMore);

  return (
    <AdditionalScreenLayout
      title={props.scopeLabel || 'Global Scope'}
      onBack={props.onBack}
      scrollEnabled={false}
      headerAction={
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={styles.headerBell}
        >
          <MaterialIcon name="notifications-none" size={25} tone="textSecondary" />
        </View>
      }
    >
      <SectionList
        accessibilityLabel="Notification history"
        contentContainerStyle={[
          styles.listContent,
          width >= 768 && styles.listContentTablet,
          sections.length === 0 && styles.emptyListContent,
        ]}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={
          <>
            <View style={[styles.titleRow, compact && styles.titleRowCompact]}>
              <VeyvizText
                accessibilityRole="header"
                color="textPrimary"
                variant="headlineLg"
                weight="700"
                style={styles.screenTitle}
              >
                Notifications
              </VeyvizText>
              <Pressable
                accessibilityLabel={markReadLabel}
                accessibilityRole="button"
                accessibilityState={{ disabled: !canMarkAll || loading || unavailable }}
                disabled={!canMarkAll || loading || unavailable}
                onPress={props.onMarkAllRead}
                style={({ pressed }) => [
                  styles.markAll,
                  compact && styles.markAllCompact,
                  (!canMarkAll || loading || unavailable) && styles.disabled,
                  pressed && styles.pressed,
                ]}
                testID="notifications.mark-all"
              >
                <VeyvizText color="primary" variant="bodyLg" weight="600">
                  {markReadLabel}
                </VeyvizText>
              </Pressable>
            </View>
            {state === 'partial' ? (
              <NotificationStateCard
                icon="info-outline"
                message={
                  props.stateMessage || 'Some notification history is temporarily unavailable.'
                }
                title="Partial notification history"
              />
            ) : null}
          </>
        }
        ListEmptyComponent={
          loading ? (
            <NotificationStateCard
              icon="notifications-none"
              loading
              message="Fetching your authorized notification history."
              title="Loading notifications"
            />
          ) : unavailable ? (
            <NotificationStateCard
              actionLabel="Retry"
              icon={state === 'offline' ? 'cloud-off' : 'error-outline'}
              message={
                props.stateMessage ||
                (state === 'offline'
                  ? 'Reconnect to refresh notification history.'
                  : 'Notification history could not be loaded.')
              }
              onAction={props.onRetry}
              title={
                state === 'offline' ? 'Notifications are offline' : 'Notifications unavailable'
              }
            />
          ) : (
            <NotificationStateCard
              icon="notifications-none"
              message="New alerts and vehicle events will appear here when they are available to your role."
              title="No notifications"
            />
          )
        }
        ListFooterComponent={
          props.loadingMore ? (
            <View accessibilityLiveRegion="polite" style={styles.loadingMore}>
              <ActivityIndicator color={colors.primary} />
              <VeyvizText color="textSecondary">Loading more notifications</VeyvizText>
            </View>
          ) : props.hasMore && props.onLoadMore ? (
            <Pressable
              accessibilityRole="button"
              onPress={props.onLoadMore}
              style={({ pressed }) => [styles.loadMore, pressed && styles.pressed]}
              testID="notifications.load-more"
            >
              <VeyvizText color="primary" variant="bodyLg" weight="600">
                Load more
              </VeyvizText>
            </Pressable>
          ) : null
        }
        onEndReached={props.hasMore && !props.loadingMore ? props.onLoadMore : undefined}
        onEndReachedThreshold={0.35}
        onRefresh={props.onRefresh}
        refreshing={state === 'refreshing'}
        renderItem={({ item }) => (
          <NotificationCard
            compact={cardCompact}
            notification={item}
            onPress={() => props.onNotificationPress(item)}
          />
        )}
        renderSectionHeader={({ section }) => (
          <View style={styles.sectionHeader}>
            <VeyvizText
              accessibilityRole="header"
              color="textSecondary"
              uppercase
              variant="monoLabelLg"
            >
              {section.title}
            </VeyvizText>
          </View>
        )}
        sections={sections}
        showsVerticalScrollIndicator={false}
        stickySectionHeadersEnabled={false}
        testID="notifications.list"
      />
    </AdditionalScreenLayout>
  );
}

function NotificationCard(props: {
  notification: NotificationRow;
  compact: boolean;
  onPress: () => void;
}) {
  const item = props.notification;
  const presentation = categoryPresentation(item.category);
  const accessibilityLabel = [
    item.read ? 'Read' : 'Unread',
    presentation.label,
    item.title,
    item.message,
    'Source ' + item.source,
    item.timestamp,
  ].join('. ');
  return (
    <Pressable
      accessibilityHint={
        item.target === 'report-delivery'
          ? 'Marks this requester-scoped report status as read; the current status is already shown here'
          : 'Opens ' +
            (item.target === 'lnpr' ? 'vehicle event' : 'authorized resource') +
            ' details'
      }
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityValue={{ text: item.read ? 'Read' : 'Unread' }}
      onPress={props.onPress}
      style={({ pressed }) => [pressed && styles.pressed]}
      testID={'notifications.item.' + testIdPart(item.id)}
    >
      <ScreenCard accent={presentation.accent} style={!item.read ? styles.unread : undefined}>
        <View
          style={[styles.notificationHeader, props.compact && styles.notificationHeaderCompact]}
        >
          <View style={[styles.icon, { backgroundColor: presentation.background }]}>
            <MaterialIcon name={presentation.icon} size={24} tone={presentation.iconTone} />
          </View>
          <View style={styles.copy}>
            <View style={[styles.labelRow, props.compact && styles.labelRowCompact]}>
              <View style={[styles.category, { backgroundColor: presentation.color }]}>
                <VeyvizText
                  color="surfaceContainerLowest"
                  variant="monoLabelSm"
                  weight="700"
                  uppercase
                >
                  {presentation.label}
                </VeyvizText>
              </View>
              <VeyvizText color="textSecondary" style={styles.timestamp} variant="monoLabelSm">
                {item.timestamp}
              </VeyvizText>
            </View>
            <VeyvizText color="textPrimary" variant="headlineLgMobile" weight="700">
              {item.title}
            </VeyvizText>
            <VeyvizText color="onSurfaceVariant" numberOfLines={props.compact ? undefined : 2}>
              {item.message}
            </VeyvizText>
            <VeyvizText color="textSecondary" style={styles.source} variant="monoLabelSm">
              SRC: {item.source}
            </VeyvizText>
          </View>
        </View>
      </ScreenCard>
    </Pressable>
  );
}

function NotificationStateCard(props: {
  title: string;
  message: string;
  icon: string;
  loading?: boolean;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <ScreenCard style={styles.stateCard}>
      <View
        accessibilityLiveRegion="polite"
        accessibilityRole="summary"
        style={styles.stateContent}
      >
        {props.loading ? (
          <ActivityIndicator color={colors.primary} size="large" />
        ) : (
          <MaterialIcon name={props.icon} size={30} tone="textSecondary" />
        )}
        <VeyvizText
          accessibilityRole="header"
          color="textPrimary"
          variant="headlineLgMobile"
          weight="700"
        >
          {props.title}
        </VeyvizText>
        <VeyvizText color="textSecondary" style={styles.stateMessage}>
          {props.message}
        </VeyvizText>
        {props.actionLabel && props.onAction ? (
          <Pressable
            accessibilityRole="button"
            onPress={props.onAction}
            style={({ pressed }) => [styles.retry, pressed && styles.pressed]}
            testID="notifications.retry"
          >
            <VeyvizText color="primary" variant="bodyLg" weight="600">
              {props.actionLabel}
            </VeyvizText>
          </Pressable>
        ) : null}
      </View>
    </ScreenCard>
  );
}

function notificationSections(notifications: readonly NotificationRow[]): NotificationSection[] {
  const grouped = new Map<string, NotificationRow[]>();
  for (const notification of notifications) {
    const section = notificationSection(notification);
    const rows = grouped.get(section) ?? [];
    rows.push(notification);
    grouped.set(section, rows);
  }
  return ['Today', 'Yesterday', 'Earlier']
    .map((title) => ({ title, data: grouped.get(title) ?? [] }))
    .filter((section) => section.data.length > 0);
}

function notificationSection(notification: NotificationRow): 'Today' | 'Yesterday' | 'Earlier' {
  const occurredAt = notification.occurredAt ? new Date(notification.occurredAt) : null;
  if (occurredAt && Number.isFinite(occurredAt.getTime())) {
    const today = startOfLocalDay(new Date());
    const eventDay = startOfLocalDay(occurredAt);
    const dayDelta = Math.round((today.getTime() - eventDay.getTime()) / 86_400_000);
    if (dayDelta <= 0) return 'Today';
    if (dayDelta === 1) return 'Yesterday';
    return 'Earlier';
  }
  if (/just now|^\d+\s*(?:m|min|minute|h|hr|hour)s?\s+ago$/i.test(notification.timestamp.trim())) {
    return 'Today';
  }
  if (/yesterday/i.test(notification.timestamp)) return 'Yesterday';
  const parsed = new Date(notification.timestamp);
  if (Number.isFinite(parsed.getTime())) {
    return notificationSection({ ...notification, occurredAt: parsed.toISOString() });
  }
  return 'Earlier';
}

function startOfLocalDay(value: Date) {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate());
}

function testIdPart(value: string) {
  const safe = value.replace(/[^A-Za-z0-9._:-]+/g, '-').slice(0, 96);
  return safe || 'unknown';
}

function categoryPresentation(category: NotificationRow['category']) {
  if (category === 'critical')
    return {
      accent: 'critical' as const,
      background: colors.criticalMuted,
      color: colors.critical,
      icon: 'warning-amber',
      iconTone: 'critical' as const,
      label: 'Critical alert',
    };
  if (category === 'lnpr')
    return {
      accent: 'warning' as const,
      background: colors.warningMuted,
      color: colors.warning,
      icon: 'directions-car',
      iconTone: 'warning' as const,
      label: 'LNPR hit',
    };
  if (category === 'system')
    return {
      accent: 'primary' as const,
      background: colors.primaryMuted,
      color: colors.primaryContainer,
      icon: 'system-update',
      iconTone: 'primary' as const,
      label: 'System',
    };
  if (category === 'report')
    return {
      accent: 'primary' as const,
      background: colors.primaryMuted,
      color: colors.primaryContainer,
      icon: 'description',
      iconTone: 'primary' as const,
      label: 'Report delivery',
    };
  return {
    accent: 'success' as const,
    background: 'rgba(63,185,80,0.12)',
    color: colors.success,
    icon: 'check-circle-outline',
    iconTone: 'success' as const,
    label: 'Routine',
  };
}

const styles = StyleSheet.create({
  headerBell: {
    alignItems: 'center',
    height: dimensions.minimumTouchTarget,
    justifyContent: 'center',
    width: dimensions.minimumTouchTarget,
  },
  listContent: {
    alignSelf: 'center',
    gap: spacing.stackSm,
    maxWidth: 760,
    padding: spacing.gutterMobile,
    paddingBottom: spacing.xl,
    width: '100%',
  },
  listContentTablet: { paddingHorizontal: spacing.gutterTablet },
  emptyListContent: { flexGrow: 1 },
  titleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.stackMd,
    justifyContent: 'space-between',
    marginBottom: spacing.stackMd,
  },
  titleRowCompact: { alignItems: 'stretch', flexDirection: 'column' },
  screenTitle: { flexShrink: 1 },
  markAll: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.stackSm,
  },
  markAllCompact: { alignSelf: 'flex-start', paddingHorizontal: 0 },
  disabled: { opacity: 0.4 },
  sectionHeader: {
    backgroundColor: colors.surfaceContainerLowest,
    paddingBottom: spacing.stackSm,
    paddingTop: spacing.stackMd,
  },
  notificationHeader: { alignItems: 'flex-start', flexDirection: 'row', gap: spacing.stackSm },
  notificationHeaderCompact: { flexDirection: 'column' },
  icon: {
    alignItems: 'center',
    borderRadius: radii.xl,
    flexShrink: 0,
    height: 48,
    justifyContent: 'center',
    width: 48,
  },
  copy: { flex: 1, gap: spacing.xs, minWidth: 0, width: '100%' },
  labelRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.stackSm,
    justifyContent: 'space-between',
  },
  labelRowCompact: { alignItems: 'flex-start', flexDirection: 'column' },
  category: {
    alignSelf: 'flex-start',
    borderRadius: radii.default,
    flexShrink: 1,
    paddingHorizontal: spacing.stackSm,
    paddingVertical: spacing.unit,
  },
  timestamp: { flexShrink: 1 },
  source: { flexShrink: 1 },
  unread: { backgroundColor: colors.surfaceContainerHigh },
  unreadDot: {
    backgroundColor: colors.primaryContainer,
    borderRadius: 999,
    flexShrink: 0,
    height: 8,
    marginTop: 5,
    width: 8,
  },
  stateCard: { marginTop: spacing.stackLg },
  stateContent: { alignItems: 'center', gap: spacing.stackSm, paddingVertical: spacing.stackLg },
  stateMessage: { maxWidth: 480, textAlign: 'center' },
  retry: {
    alignItems: 'center',
    borderColor: colors.outlineVariant,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    justifyContent: 'center',
    marginTop: spacing.stackSm,
    minHeight: dimensions.actionHeight,
    paddingHorizontal: spacing.stackLg,
  },
  loadMore: {
    alignItems: 'center',
    borderColor: colors.outlineVariant,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    justifyContent: 'center',
    marginTop: spacing.stackMd,
    minHeight: dimensions.actionHeight,
  },
  loadingMore: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.stackSm,
    justifyContent: 'center',
    minHeight: dimensions.actionHeight,
  },
  pressed: { opacity: 0.76 },
});
