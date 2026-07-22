import React from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import type { MobileDashboardResponse, MobileLiveTarget } from '@veyviz/mobile-runtime';
import { api, liveCoordinator } from '../runtime';
import { useMobileSession } from '../../src/providers/SessionProvider';
import { useSelectedScope } from '../../src/providers/ScopeProvider';
import {
  dashboardDestination,
  dashboardFailureMessage,
} from '../../src/features/dashboard/dashboardPolicy';
import { selectDashboardLivePreview } from '../../src/features/dashboard/live/dashboardLivePreviewPolicy';
import { liveCameraDestination } from '../../src/features/live/livePresentation';
import { observeLiveStream } from '../../src/features/live/liveStreamStore';
import {
  DashboardErrorState,
  DashboardLoadingState,
  DashboardWorkspace,
} from '../../src/ui/dashboard';

type DashboardState =
  | { status: 'loading' }
  | { status: 'ready'; data: MobileDashboardResponse; preview?: MobileLiveTarget }
  | { status: 'error'; message: string };

export default function DashboardScreen() {
  const router = useRouter();
  const session = useMobileSession();
  const scope = useSelectedScope();
  const [state, setState] = React.useState<DashboardState>({ status: 'loading' });
  const focused = React.useRef(false);
  const previewRef = React.useRef<MobileLiveTarget | undefined>(undefined);
  const requestGeneration = React.useRef(0);

  const publishPreview = React.useCallback((preview?: MobileLiveTarget) => {
    void liveCoordinator.setVisibleCameras(
      'dashboard',
      preview
        ? [
            {
              camera: {
                resourceId: preview.identity.resourceId,
                cameraId: preview.identity.cameraId,
                agentId: preview.identity.agentId,
              },
              onRemoteStreamUrl: observeLiveStream(preview.identity.resourceId),
            },
          ]
        : [],
    );
  }, []);

  const load = React.useCallback(async () => {
    const generation = ++requestGeneration.current;
    previewRef.current = undefined;
    if (focused.current) publishPreview();
    if (session.status !== 'authenticated' || !scope.siteId) {
      setState({ status: 'error', message: 'Select a site to load Dashboard data.' });
      return;
    }
    setState({ status: 'loading' });
    const currentSession = session.session;
    const currentSiteId = scope.siteId;
    const [dashboardResult, liveResult] = await Promise.all([
      api.getDashboard(currentSession, currentSiteId),
      api.getLiveGroups(currentSession, { siteId: currentSiteId }),
    ]);
    if (generation !== requestGeneration.current) return;
    if (!dashboardResult.ok) {
      setState({ status: 'error', message: dashboardFailureMessage(dashboardResult.error) });
      if (focused.current) publishPreview();
      return;
    }
    const preview = liveResult.ok ? selectDashboardLivePreview(liveResult.data) : undefined;
    previewRef.current = preview;
    setState({ status: 'ready', data: dashboardResult.data, ...(preview ? { preview } : {}) });
    if (focused.current) publishPreview(preview);
  }, [publishPreview, scope.siteId, session]);

  React.useEffect(() => {
    void load();
  }, [load]);

  useFocusEffect(
    React.useCallback(() => {
      focused.current = true;
      publishPreview(previewRef.current);
      return () => {
        focused.current = false;
        publishPreview();
      };
    }, [publishPreview]),
  );

  if (state.status === 'loading') return <DashboardLoadingState />;
  if (state.status === 'error') {
    return <DashboardErrorState message={state.message} onRetry={() => void load()} />;
  }

  const data = state.data;
  const siteLabel =
    scope.sites.find((site) => site.id === scope.siteId)?.name?.trim() || 'Active site';
  return (
    <DashboardWorkspace
      data={data}
      onOpenAnalytics={() => router.push(dashboardDestination('analytics'))}
      onOpenAttentionCameras={() => router.push(dashboardDestination('attention'))}
      onOpenIncidents={() => router.push(dashboardDestination('incidents'))}
      onOpenLivePreview={() => {
        if (state.preview) router.push(liveCameraDestination(state.preview.identity.resourceId));
      }}
      onOpenNotifications={() => router.push('/notifications')}
      onOpenOnlineCameras={() => router.push(dashboardDestination('online'))}
      onOpenRecordings={() => router.push(dashboardDestination('recordings'))}
      onOpenSettings={() => router.push('/settings')}
      preview={state.preview}
      siteLabel={siteLabel}
    />
  );
}
