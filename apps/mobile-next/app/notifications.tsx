import React from 'react';
import { MaterialIcons } from '@expo/vector-icons';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  View,
} from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import { api } from './runtime';
import { useMobileSession } from '../src/providers/SessionProvider';
import {
  ActionButton,
  ContentScreen,
  OutlinedCard,
  ScreenHeader,
  StatusBadge,
  StatusDot,
  VeyvizText,
  colors,
  radii,
  spacing,
  type OperationalTone,
} from '../src/ui';
import {
  notificationDestination,
  notificationFailureMessage,
  validNotifications,
  type MobileNotification,
} from '../src/features/notifications/notificationPolicy';

type InboxState =
  | { status: 'loading'; rows: MobileNotification[]; cursor?: string }
  | { status: 'ready'; rows: MobileNotification[]; cursor?: string }
  | { status: 'error'; rows: MobileNotification[]; message: string };

/** Severity arrives as free text; anything unrecognised stays visually neutral. */
const SEVERITY_TONE: Record<string, OperationalTone> = {
  critical: 'critical',
  high: 'critical',
  medium: 'warning',
  warning: 'warning',
  low: 'info',
  info: 'info',
};

export default function NotificationsScreen() {
  const router = useRouter();
  const session = useMobileSession();
  const [state, setState] = React.useState<InboxState>({ status: 'loading', rows: [] });
  const [busyId, setBusyId] = React.useState<string>();

  const load = React.useCallback(
    async (append = false) => {
      if (session.status !== 'authenticated') return;
      const previous = append ? state.rows : [];
      if (!append) setState({ status: 'loading', rows: previous });
      const result = await api.listNotifications(session.session, {
        limit: 25,
        ...(append && state.status !== 'error' && state.cursor ? { cursor: state.cursor } : {}),
      });
      if (!result.ok) {
        setState({
          status: 'error',
          rows: previous,
          message: notificationFailureMessage(result.error.code),
        });
        return;
      }
      const tenantId = session.session.tenantId?.trim() ?? '';
      const rows = validNotifications([...previous, ...result.data], tenantId);
      const cursor =
        typeof result.meta.nextCursor === 'string' ? result.meta.nextCursor : undefined;
      setState({ status: 'ready', rows, ...(cursor ? { cursor } : {}) });
    },
    [session, state.rows, state.status === 'error' ? undefined : state.cursor, state.status],
  );

  React.useEffect(() => {
    if (session.status === 'authenticated') void load(false);
    // The authenticated authority, rather than the current list, owns initial loading.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.status]);

  if (session.status === 'signed-out') return <Redirect href="/tenant" />;
  if (session.status !== 'authenticated') {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={colors.primary} size="large" />
      </View>
    );
  }

  const open = async (item: MobileNotification) => {
    setBusyId(item.id);
    try {
      const resolved = await api.resolveNotification(session.session, item.id);
      if (!resolved.ok) {
        setState((previous) => ({
          status: 'error',
          rows: previous.rows,
          message: notificationFailureMessage(
            resolved.error.code,
            'This notification is no longer available.',
          ),
        }));
        return;
      }
      const destination = notificationDestination(
        resolved.data,
        session.session.tenantId?.trim() ?? '',
      );
      if (!item.read) {
        const marked = await api.markNotificationsRead(session.session, [item.id]);
        if (marked.ok) {
          setState((previous) => ({
            ...previous,
            rows: previous.rows.map((row) => (row.id === item.id ? { ...row, read: true } : row)),
          }));
        }
      }
      if (destination) router.push(destination);
      else {
        setState((previous) => ({
          status: 'error',
          rows: previous.rows,
          message: 'The linked item is no longer available in this application.',
        }));
      }
    } finally {
      setBusyId(undefined);
    }
  };

  const markAllRead = async () => {
    const cutoff = new Date().toISOString();
    const result = await api.markAllNotificationsRead(session.session, cutoff);
    if (!result.ok) {
      setState((previous) => ({
        status: 'error',
        rows: previous.rows,
        message: notificationFailureMessage(result.error.code),
      }));
      return;
    }
    setState((previous) => ({
      ...previous,
      rows: previous.rows.map((row) => ({ ...row, read: true })),
    }));
  };

  const loading = state.status === 'loading';
  const unreadCount = state.rows.filter((row) => !row.read).length;
  return (
    <ContentScreen>
      <ScreenHeader
        action={
          <Pressable
            accessibilityLabel="Read all"
            accessibilityRole="button"
            accessibilityState={{ disabled: unreadCount === 0 }}
            disabled={unreadCount === 0}
            hitSlop={8}
            onPress={() => void markAllRead()}
            style={({ pressed }) => [
              styles.readAll,
              pressed && styles.pressed,
              unreadCount === 0 && styles.disabled,
            ]}
          >
            <MaterialIcons color={colors.primaryContainer} name="done-all" size={18} />
            <VeyvizText tone="accent" variant="label">
              Read all
            </VeyvizText>
          </Pressable>
        }
        onBack={() => router.back()}
        subtitle={unreadCount > 0 ? `${unreadCount} UNREAD` : undefined}
        title="Notifications"
      />
      {state.status === 'error' ? (
        <View accessibilityLiveRegion="polite" accessibilityRole="alert" style={styles.banner}>
          <MaterialIcons color={colors.critical} name="error-outline" size={18} />
          <VeyvizText style={styles.errorText} tone="critical">
            {state.message}
          </VeyvizText>
          <ActionButton label="Retry" onPress={() => void load(false)} variant="ghost" />
        </View>
      ) : null}
      <FlatList
        contentContainerStyle={styles.list}
        data={state.rows}
        style={styles.listBody}
        keyExtractor={(item) => item.id}
        refreshControl={
          <RefreshControl
            colors={[colors.primaryContainer]}
            onRefresh={() => void load(false)}
            refreshing={loading}
            tintColor={colors.primaryContainer}
          />
        }
        ListEmptyComponent={
          loading ? (
            <ActivityIndicator color={colors.primary} size="large" style={styles.empty} />
          ) : (
            <View style={styles.empty}>
              <MaterialIcons color={colors.textSecondary} name="notifications-none" size={28} />
              <VeyvizText style={styles.emptyCopy} tone="secondary" variant="bodyLarge">
                No current notifications.
              </VeyvizText>
              <VeyvizText style={styles.emptyCopy} tone="secondary" variant="label">
                Pull down to check again.
              </VeyvizText>
            </View>
          )
        }
        onEndReached={() => {
          if (state.status === 'ready' && state.cursor) void load(true);
        }}
        renderItem={({ item }) => {
          const tone = SEVERITY_TONE[item.severity?.toLowerCase() ?? ''] ?? 'neutral';
          return (
            <OutlinedCard
              accent={tone === 'neutral' ? undefined : tone}
              accessibilityLabel={item.title}
              onPress={() => void open(item)}
              style={[styles.row, !item.read && styles.unread] as object}
            >
              <View style={styles.rowHeader}>
                {!item.read ? (
                  <View accessibilityLabel="Unread">
                    <StatusDot tone="info" />
                  </View>
                ) : null}
                <VeyvizText numberOfLines={2} style={styles.rowTitle} variant="subtitle">
                  {item.title}
                </VeyvizText>
                {busyId === item.id ? <ActivityIndicator color={colors.primary} /> : null}
              </View>
              <VeyvizText tone="secondary">{item.message}</VeyvizText>
              <View style={styles.rowMeta}>
                {item.severity?.trim() ? (
                  <StatusBadge label={item.severity.trim().toUpperCase()} tone={tone} />
                ) : null}
                <View style={styles.metaSpacer} />
                <MaterialIcons color={colors.textSecondary} name="schedule" size={14} />
                <VeyvizText tone="secondary" variant="label">
                  {displayTime(item.occurredAt)}
                </VeyvizText>
              </View>
            </OutlinedCard>
          );
        }}
      />
    </ContentScreen>
  );
}

function displayTime(value?: string) {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Time unavailable';
  return new Date(value).toLocaleString();
}

const styles = StyleSheet.create({
  centered: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerLowest,
    flex: 1,
    justifyContent: 'center',
  },
  readAll: { alignItems: 'center', flexDirection: 'row', gap: spacing.xs, paddingVertical: 4 },
  pressed: { opacity: 0.6 },
  disabled: { opacity: 0.3 },
  banner: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderBottomColor: colors.borderMuted,
    borderBottomWidth: 1,
    flexDirection: 'row',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  errorText: { flex: 1 },
  listBody: { flex: 1 },
  list: { gap: spacing.sm, padding: spacing.md },
  row: { borderRadius: radii.xl, gap: spacing.xs, padding: spacing.sm },
  unread: { backgroundColor: colors.surfaceContainerHigh },
  rowHeader: { alignItems: 'center', flexDirection: 'row', gap: spacing.xs },
  rowTitle: { flex: 1 },
  rowMeta: { alignItems: 'center', flexDirection: 'row', gap: spacing.xs },
  metaSpacer: { flex: 1 },
  empty: { alignItems: 'center', gap: spacing.xs, padding: spacing.xl },
  emptyCopy: { textAlign: 'center' },
});
