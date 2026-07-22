import React from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import { api } from './runtime';
import { useMobileSession } from '../src/providers/SessionProvider';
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
        <ActivityIndicator size="large" />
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
          message: notificationFailureMessage(resolved.error.code),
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
  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.back()}
          style={styles.linkButton}
        >
          <Text style={styles.linkText}>Back</Text>
        </Pressable>
        <Text style={styles.title}>Notifications</Text>
        <Pressable
          accessibilityRole="button"
          disabled={!state.rows.some((row) => !row.read)}
          onPress={() => void markAllRead()}
          style={styles.linkButton}
        >
          <Text style={styles.linkText}>Read all</Text>
        </Pressable>
      </View>
      {state.status === 'error' ? (
        <View style={styles.banner}>
          <Text style={styles.errorText}>{state.message}</Text>
          <Pressable accessibilityRole="button" onPress={() => void load(false)}>
            <Text style={styles.retryText}>Retry</Text>
          </Pressable>
        </View>
      ) : null}
      <FlatList
        data={state.rows}
        keyExtractor={(item) => item.id}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load(false)} />}
        ListEmptyComponent={
          loading ? (
            <ActivityIndicator size="large" style={styles.empty} />
          ) : (
            <Text style={styles.empty}>No current notifications.</Text>
          )
        }
        onEndReached={() => {
          if (state.status === 'ready' && state.cursor) void load(true);
        }}
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            disabled={busyId === item.id}
            onPress={() => void open(item)}
            style={[styles.row, !item.read && styles.unread]}
          >
            <View style={styles.rowHeader}>
              <Text numberOfLines={2} style={styles.rowTitle}>
                {item.title}
              </Text>
              {!item.read ? <View accessibilityLabel="Unread" style={styles.dot} /> : null}
            </View>
            <Text style={styles.message}>{item.message}</Text>
            <Text style={styles.time}>{displayTime(item.occurredAt)}</Text>
          </Pressable>
        )}
      />
    </View>
  );
}

function displayTime(value?: string) {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Time unavailable';
  return new Date(value).toLocaleString();
}

const styles = StyleSheet.create({
  container: { backgroundColor: '#0b0e11', flex: 1 },
  centered: { alignItems: 'center', flex: 1, justifyContent: 'center' },
  header: {
    alignItems: 'center',
    borderBottomColor: '#26303b',
    borderBottomWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  title: { color: '#f8fafc', fontSize: 21, fontWeight: '700' },
  linkButton: { minWidth: 66, paddingVertical: 8 },
  linkText: { color: '#69a9ff', fontWeight: '700' },
  banner: { backgroundColor: '#401b22', gap: 6, padding: 12 },
  errorText: { color: '#fecaca' },
  retryText: { color: '#93c5fd', fontWeight: '700' },
  row: { borderBottomColor: '#26303b', borderBottomWidth: 1, gap: 7, padding: 16 },
  unread: { backgroundColor: '#101d2d' },
  rowHeader: { alignItems: 'center', flexDirection: 'row', gap: 10 },
  rowTitle: { color: '#f8fafc', flex: 1, fontSize: 16, fontWeight: '700' },
  dot: { backgroundColor: '#3b82f6', borderRadius: 5, height: 10, width: 10 },
  message: { color: '#cbd5e1', lineHeight: 20 },
  time: { color: '#94a3b8', fontSize: 12 },
  empty: { color: '#94a3b8', padding: 28, textAlign: 'center' },
});
