import React from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import type { MobileRecordingSummary } from '@veyviz/contracts';
import { api } from '../runtime';
import { useMobileSession } from '../../src/providers/SessionProvider';
import { useSelectedScope } from '../../src/providers/ScopeProvider';
import {
  displayLocation,
  recordingDetailDestination,
  recordingDuration,
  recordingSummaryFromOwner,
  recordingTimeFilter,
  type RecordingWindow,
} from '../../src/features/recordings/recordingPresentation';
import { SecureRecordingThumbnail } from '../../src/features/recordings/SecureRecordingThumbnail';

const PAGE_SIZE = 20;

export default function RecordingsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ cameraResourceId?: string | string[] }>();
  const session = useMobileSession();
  const scope = useSelectedScope();
  const requestedCameraResourceId = firstParam(params.cameraResourceId);
  const [rows, setRows] = React.useState<MobileRecordingSummary[]>([]);
  const [window, setWindow] = React.useState<RecordingWindow>('24h');
  const [cameraResourceId, setCameraResourceId] = React.useState<string | null>(
    requestedCameraResourceId ?? null,
  );
  const [page, setPage] = React.useState(1);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [hasMore, setHasMore] = React.useState(false);
  const requestGeneration = React.useRef(0);

  const load = React.useCallback(
    async (nextPage: number, append = false) => {
      if (session.status !== 'authenticated' || !scope.siteId) {
        setRows([]);
        setLoading(false);
        return;
      }
      const generation = ++requestGeneration.current;
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      const result = await api.getRecordings(session.session, {
        siteId: scope.siteId,
        cameraId: cameraResourceId ?? undefined,
        ...recordingTimeFilter(window),
        page: nextPage,
        limit: PAGE_SIZE,
      });
      if (generation !== requestGeneration.current) return;
      if (!result.ok) {
        setError(recordingsError(result.error.code));
        setLoading(false);
        setRefreshing(false);
        setLoadingMore(false);
        return;
      }
      const typed = result.data
        .map(recordingSummaryFromOwner)
        .filter((row): row is MobileRecordingSummary => row !== null);
      setRows((previous) => (append ? distinctRecordings([...previous, ...typed]) : typed));
      setPage(nextPage);
      setHasMore(result.data.length === PAGE_SIZE);
      setLoading(false);
      setRefreshing(false);
      setLoadingMore(false);
    },
    [cameraResourceId, scope.siteId, session, window],
  );

  React.useEffect(() => {
    if (requestedCameraResourceId) setCameraResourceId(requestedCameraResourceId);
  }, [requestedCameraResourceId]);

  React.useEffect(() => {
    void load(1);
    return () => {
      requestGeneration.current += 1;
    };
  }, [load]);
  const cameraOptions = React.useMemo(() => distinctCameras(rows), [rows]);
  const authenticatedSession = session.status === 'authenticated' ? session.session : null;

  if (scope.status === 'loading' || (loading && rows.length === 0))
    return (
      <Centered>
        <ActivityIndicator color="#45E08D" />
        <Text style={styles.muted}>Loading recordings...</Text>
      </Centered>
    );
  if (!scope.siteId)
    return (
      <Centered>
        <Text style={styles.title}>Select a site</Text>
        <Text style={styles.muted}>Choose a site before viewing its recordings.</Text>
      </Centered>
    );

  return (
    <SafeAreaView style={styles.screen}>
      <FlatList
        data={rows}
        keyExtractor={(item) => item.recordingId}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            tintColor="#45E08D"
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void load(1);
            }}
          />
        }
        ListHeaderComponent={
          <View style={styles.header}>
            <Text style={styles.eyebrow}>RECORDED VIDEO</Text>
            <Text style={styles.title}>Recordings</Text>
            <Text style={styles.subtitle}>Private footage for the selected site.</Text>
            <Text style={styles.filterLabel}>Time</Text>
            <View style={styles.chips}>
              {(['24h', '7d', 'all'] as RecordingWindow[]).map((value) => (
                <FilterChip
                  key={value}
                  selected={window === value}
                  label={
                    value === 'all' ? 'All time' : value === '24h' ? 'Last 24 hours' : 'Last 7 days'
                  }
                  onPress={() => setWindow(value)}
                />
              ))}
            </View>
            {cameraOptions.length > 1 ? (
              <>
                <Text style={styles.filterLabel}>Camera</Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.chips}
                >
                  <FilterChip
                    selected={!cameraResourceId}
                    label="All cameras"
                    onPress={() => setCameraResourceId(null)}
                  />
                  {cameraOptions.map((camera) => (
                    <FilterChip
                      key={camera.resourceId}
                      selected={cameraResourceId === camera.resourceId}
                      label={camera.name}
                      onPress={() => setCameraResourceId(camera.resourceId)}
                    />
                  ))}
                </ScrollView>
              </>
            ) : null}
            {error ? (
              <View style={styles.errorCard}>
                <Text style={styles.errorText}>{error}</Text>
                <Pressable accessibilityRole="button" onPress={() => void load(1)}>
                  <Text style={styles.retry}>Retry</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        }
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open ${item.location.cameraName} recording`}
            onPress={() => router.push(recordingDetailDestination(item.recordingId))}
            style={({ pressed }) => [styles.card, pressed && styles.pressed]}
          >
            {authenticatedSession ? (
              <SecureRecordingThumbnail
                recordingId={item.recordingId}
                path={item.thumbnailPath}
                session={authenticatedSession}
              />
            ) : null}
            <View style={styles.cardBody}>
              <Text numberOfLines={1} style={styles.cameraName}>
                {item.location.cameraName}
              </Text>
              <Text numberOfLines={1} style={styles.location}>
                {displayLocation(item) || 'Location unavailable'}
              </Text>
              <Text style={styles.time}>
                {formatDate(item.startedAt)} / {recordingDuration(item)}
              </Text>
              {item.availability !== 'available' ? (
                <Text style={styles.availability}>{availabilityLabel(item.availability)}</Text>
              ) : null}
            </View>
          </Pressable>
        )}
        ListEmptyComponent={
          !error ? (
            <View style={styles.empty}>
              <Text style={styles.emptyTitle}>No recordings found</Text>
              <Text style={styles.muted}>Try a wider time range or another camera.</Text>
            </View>
          ) : null
        }
        ListFooterComponent={
          hasMore ? (
            <Pressable
              disabled={loadingMore}
              onPress={() => void load(page + 1, true)}
              style={styles.moreButton}
            >
              {loadingMore ? (
                <ActivityIndicator color="#45E08D" />
              ) : (
                <Text style={styles.moreText}>Load more</Text>
              )}
            </Pressable>
          ) : null
        }
      />
    </SafeAreaView>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <SafeAreaView style={[styles.screen, styles.centered]}>{children}</SafeAreaView>;
}
function FilterChip(props: { label: string; selected: boolean; onPress(): void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: props.selected }}
      onPress={props.onPress}
      style={[styles.chip, props.selected && styles.chipSelected]}
    >
      <Text style={[styles.chipText, props.selected && styles.chipTextSelected]}>
        {props.label}
      </Text>
    </Pressable>
  );
}
function distinctRecordings(rows: MobileRecordingSummary[]) {
  return [...new Map(rows.map((row) => [row.recordingId, row])).values()];
}
function distinctCameras(rows: MobileRecordingSummary[]) {
  const values = new Map<string, string>();
  for (const row of rows) values.set(row.camera.resourceId, row.location.cameraName);
  return [...values].map(([resourceId, name]) => ({ resourceId, name }));
}
function formatDate(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : 'Time unavailable';
}
function availabilityLabel(value: MobileRecordingSummary['availability']) {
  return value === 'partial'
    ? 'Partial recording'
    : value === 'denied'
      ? 'Access denied'
      : value === 'stale'
        ? 'May be outdated'
        : 'Media unavailable';
}

function firstParam(value: string | string[] | undefined): string | undefined {
  const item = Array.isArray(value) ? value[0] : value;
  return item?.trim() || undefined;
}

function recordingsError(code: string) {
  if (code === 'HTTP_401' || code === 'HTTP_403')
    return 'You do not have access to these recordings.';
  if (code === 'NETWORK_UNAVAILABLE' || code === 'REQUEST_TIMEOUT' || code === 'HTTP_503')
    return 'Recordings could not be reached. Check your connection and retry.';
  return 'Recordings could not be loaded. Try again.';
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#080C10' },
  centered: { alignItems: 'center', justifyContent: 'center', padding: 28, gap: 10 },
  content: { padding: 18, paddingBottom: 40, gap: 12 },
  header: { marginBottom: 8, gap: 10 },
  eyebrow: { color: '#45E08D', fontSize: 11, fontWeight: '800', letterSpacing: 1.5 },
  title: { color: '#F4F7F8', fontSize: 30, fontWeight: '800' },
  subtitle: { color: '#96A2AE', fontSize: 14 },
  filterLabel: { color: '#C4CDD5', fontSize: 12, fontWeight: '700', marginTop: 5 },
  chips: { flexDirection: 'row', gap: 8, paddingRight: 10 },
  chip: {
    borderWidth: 1,
    borderColor: '#28323C',
    borderRadius: 20,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  chipSelected: { backgroundColor: '#173526', borderColor: '#45E08D' },
  chipText: { color: '#AAB4BD', fontSize: 12, fontWeight: '700' },
  chipTextSelected: { color: '#6CF0A6' },
  card: {
    flexDirection: 'row',
    gap: 13,
    padding: 12,
    borderRadius: 16,
    backgroundColor: '#121820',
    borderWidth: 1,
    borderColor: '#202A34',
  },
  pressed: { opacity: 0.72 },
  cardBody: { flex: 1, justifyContent: 'center', gap: 3 },
  cameraName: { color: '#F4F7F8', fontSize: 16, fontWeight: '800' },
  location: { color: '#96A2AE', fontSize: 12 },
  time: { color: '#C7D0D7', fontSize: 12 },
  availability: { color: '#F4C46C', fontSize: 11, fontWeight: '700' },
  muted: { color: '#96A2AE', textAlign: 'center' },
  errorCard: { backgroundColor: '#331B1F', borderRadius: 12, padding: 12, gap: 8 },
  errorText: { color: '#FFB3B3' },
  retry: { color: '#6CF0A6', fontWeight: '800' },
  empty: { alignItems: 'center', paddingVertical: 60, gap: 8 },
  emptyTitle: { color: '#EDF2F5', fontSize: 18, fontWeight: '800' },
  moreButton: { alignItems: 'center', padding: 16 },
  moreText: { color: '#6CF0A6', fontWeight: '800' },
});
