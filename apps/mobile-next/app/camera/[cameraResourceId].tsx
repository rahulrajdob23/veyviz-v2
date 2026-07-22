import React from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';

import { api } from '../runtime';
import { alertDestination } from '../../src/features/alerts/alertPolicy';
import {
  cameraAlertDestination,
  cameraDetailFailureMessage,
  cameraLiveDestination,
  cameraLiveStateLabel,
  cameraRecordingDestination,
  cameraSummaryFromOwner,
  compactCameraHealth,
  exactCanonicalCameraFilter,
  type CameraDetailSummary,
} from '../../src/features/camera/cameraDetailPolicy';
import {
  recentAlertFromOwner,
  recentRecordingFromOwner,
  type CameraRecentAlert,
  type CameraRecentRecording,
} from '../../src/features/camera/cameraRelatedItems';
import { recordingDetailDestination } from '../../src/features/recordings/recordingPresentation';
import { useSelectedScope } from '../../src/providers/ScopeProvider';
import { useMobileSession } from '../../src/providers/SessionProvider';
import {
  CameraDetailPresentation,
  CameraDetailStateView,
  type CameraRelatedState,
} from '../../src/ui/camera/CameraDetailPresentation';

type CameraScreenState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | {
      status: 'ready';
      camera: CameraDetailSummary;
      alerts: CameraRelatedState<CameraRecentAlert>;
      recordings: CameraRelatedState<CameraRecentRecording>;
    };

export default function CameraDetailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ cameraResourceId?: string | string[] }>();
  const session = useMobileSession();
  const scope = useSelectedScope();
  const cameraResourceId = firstParam(params.cameraResourceId);
  const [state, setState] = React.useState<CameraScreenState>({ status: 'loading' });

  const load = React.useCallback(async () => {
    if (session.status !== 'authenticated' || !cameraResourceId) {
      setState({ status: 'error', message: 'This camera could not be opened.' });
      return;
    }
    setState({ status: 'loading' });
    const detailResult = await api.getCameraDetail(session.session, cameraResourceId);
    if (!detailResult.ok) {
      setState({ status: 'error', message: cameraDetailFailureMessage(detailResult.error) });
      return;
    }
    const camera = cameraSummaryFromOwner(detailResult.data, cameraResourceId);
    if (!camera) {
      setState({ status: 'error', message: 'Camera details are temporarily unavailable.' });
      return;
    }

    const exactFilter = exactCanonicalCameraFilter(camera.identity.resourceId);
    const [alertsResult, recordingsResult] = await Promise.all([
      api.getAlerts(session.session, scope.siteId ?? undefined, 1, exactFilter),
      camera.capabilities.recordings
        ? api.getRecordings(session.session, {
            siteId: scope.siteId ?? undefined,
            ...exactFilter,
            page: 1,
            limit: 10,
          })
        : Promise.resolve(null),
    ]);
    setState({
      status: 'ready',
      camera,
      alerts: relatedState(
        alertsResult,
        alertsResult.ok ? alertsResult.data.map(recentAlertFromOwner).filter(isPresent) : [],
      ),
      recordings:
        recordingsResult === null
          ? { status: 'unavailable', rows: [] }
          : relatedState(
              recordingsResult,
              recordingsResult.ok
                ? recordingsResult.data.map(recentRecordingFromOwner).filter(isPresent)
                : [],
            ),
    });
  }, [cameraResourceId, scope.siteId, session]);

  React.useEffect(() => {
    void load();
  }, [load]);

  if (state.status === 'loading') {
    return <CameraDetailStateView kind="loading" message="Loading camera details." />;
  }
  if (state.status === 'error') {
    return (
      <CameraDetailStateView
        kind="error"
        message={state.message}
        onBack={() => router.back()}
        onRetry={() => void load()}
      />
    );
  }

  const { camera } = state;
  const selectedSiteName = scope.sites.find((site) => site.id === scope.siteId)?.name;
  return (
    <CameraDetailPresentation
      alerts={state.alerts}
      cameraName={camera.location.cameraName}
      canOpenLive={camera.capabilities.live}
      healthRows={compactCameraHealth(camera.state)}
      liveState={cameraLiveStateLabel(camera.state)}
      liveTone={camera.state.agentConnection === 'offline' ? 'warning' : 'normal'}
      locationLabels={[
        camera.location.siteName ?? selectedSiteName,
        camera.location.floorName,
        camera.location.zoneName,
      ]}
      onBack={() => router.back()}
      onOpenAlert={(alertId) => router.push(alertDestination(alertId))}
      onOpenLive={() => router.push(cameraLiveDestination(camera.identity.resourceId))}
      onOpenRecording={(recordingId) => router.push(recordingDetailDestination(recordingId))}
      onViewAlerts={() => router.push(cameraAlertDestination(camera.identity.resourceId))}
      onViewRecordings={
        camera.capabilities.recordings
          ? () => router.push(cameraRecordingDestination(camera.identity.resourceId))
          : undefined
      }
      openLiveLabel={<>Open Live</>}
      recordings={camera.capabilities.recordings ? state.recordings : undefined}
    />
  );
}

function relatedState<T>(
  result: { ok: boolean; error?: { code: string } },
  rows: T[],
): CameraRelatedState<T> {
  if (result.ok) return rows.length ? { status: 'available', rows } : { status: 'empty', rows: [] };
  return result.error?.code === 'HTTP_401' || result.error?.code === 'HTTP_403'
    ? { status: 'denied', rows: [] }
    : { status: 'unavailable', rows: [] };
}

function firstParam(value: string | string[] | undefined): string | undefined {
  const item = Array.isArray(value) ? value[0] : value;
  return item?.trim() || undefined;
}

function isPresent<T>(value: T | undefined): value is T {
  return value !== undefined;
}
