import React from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import type { MobileRecordingSummary } from '@veyviz/contracts';
import { api } from '../runtime';
import { useMobileSession } from '../../src/providers/SessionProvider';
import { useSelectedScope } from '../../src/providers/ScopeProvider';
import {
  recordingDetailDestination,
  recordingSummaryFromOwner,
  recordingTimeFilter,
  type RecordingWindow,
} from '../../src/features/recordings/recordingPresentation';
import { SecureRecordingThumbnail } from '../../src/features/recordings/SecureRecordingThumbnail';
import {
  RecordingsLoadingState,
  RecordingsPresentation,
  RecordingsScopeState,
  type RecordingFailureKind,
} from '../../src/ui/recordings/RecordingsPresentation';

const PAGE_SIZE = 20;
type RecordingFailure = Readonly<{ kind: RecordingFailureKind; message: string }>;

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
  const [failure, setFailure] = React.useState<RecordingFailure | undefined>();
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
      setFailure(undefined);
      const result = await api.getRecordings(session.session, {
        siteId: scope.siteId,
        cameraId: cameraResourceId ?? undefined,
        ...recordingTimeFilter(window),
        page: nextPage,
        limit: PAGE_SIZE,
      });
      if (generation !== requestGeneration.current) return;
      if (!result.ok) {
        setFailure(recordingsFailure(result.error.code));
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

  if (scope.status === 'loading' || (loading && rows.length === 0))
    return <RecordingsLoadingState />;
  if (!scope.siteId)
    return <RecordingsScopeState message="Choose an available site before viewing recordings." />;

  const authenticatedSession = session.status === 'authenticated' ? session.session : null;
  const siteLabel = scope.sites.find((site) => site.id === scope.siteId)?.name ?? 'Selected site';
  return (
    <RecordingsPresentation
      cameraOptions={distinctCameras(rows)}
      cameraResourceId={cameraResourceId}
      failure={failure}
      hasMore={hasMore}
      loadingMore={loadingMore}
      refreshing={refreshing}
      rows={rows}
      siteLabel={siteLabel}
      window={window}
      onCameraChange={setCameraResourceId}
      onLoadMore={() => void load(page + 1, true)}
      onOpenRecording={(recordingId) => router.push(recordingDetailDestination(recordingId))}
      onRefresh={() => {
        setRefreshing(true);
        void load(1);
      }}
      onRetry={() => void load(1)}
      onWindowChange={setWindow}
      renderThumbnail={(recording) =>
        authenticatedSession &&
        (recording.availability === 'available' || recording.availability === 'partial') ? (
          <SecureRecordingThumbnail
            recordingId={recording.recordingId}
            path={recording.thumbnailPath}
            session={authenticatedSession}
          />
        ) : (
          <View accessibilityLabel="Recording preview unavailable" />
        )
      }
    />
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
function firstParam(value: string | string[] | undefined): string | undefined {
  const item = Array.isArray(value) ? value[0] : value;
  return item?.trim() || undefined;
}
function recordingsFailure(code: string): RecordingFailure {
  if (code === 'HTTP_401' || code === 'HTTP_403')
    return { kind: 'denied', message: 'This account is not authorized to view these recordings.' };
  if (code === 'NETWORK_UNAVAILABLE' || code === 'NETWORK_ERROR' || code === 'REQUEST_TIMEOUT')
    return { kind: 'offline', message: 'Check the connection and retry.' };
  return {
    kind: 'unavailable',
    message: 'The recording service is temporarily unavailable. Try again.',
  };
}
