import type {
  LiveLifecycleSnapshot,
  LiveLifecycleState,
  LiveLifecycleStopReason,
} from '@veyviz/mobile-runtime';

export type LiveSurfacePresentation = Readonly<{
  title: string;
  detail?: string;
  busy: boolean;
  retryable: boolean;
  showLiveBadge: boolean;
}>;

export function presentLiveSurface(
  snapshot: LiveLifecycleSnapshot | undefined,
): LiveSurfacePresentation {
  const state: LiveLifecycleState = snapshot?.state ?? 'idle';
  const reason = snapshot?.reason;
  if (state === 'playing') return result('Live', false, false, true);
  if (state === 'requesting') return result('Starting live view', true);
  if (state === 'connecting') return result('Connecting', true);
  if (state === 'recovering') return result('Reconnecting', true);
  if (state === 'offline' || reason === 'network_unavailable') {
    return result('You are offline', false, true, false, 'Reconnect to the internet and retry.');
  }
  if (state === 'unavailable') return unavailable(reason);
  if (state === 'paused') {
    return reason === 'preview_budget_evicted'
      ? result('Preview paused', false, false, false, 'Open the camera to start live view.')
      : result('Live view paused');
  }
  return result('Starting live view', true);
}

function unavailable(reason: LiveLifecycleStopReason | undefined): LiveSurfacePresentation {
  if (reason === 'permission_denied') {
    return result('Access denied', false, false, false, 'This account cannot view this camera.');
  }
  if (reason === 'camera_source_unavailable') {
    return result(
      'Camera unavailable',
      false,
      true,
      false,
      'The camera is not providing a live stream.',
    );
  }
  return result('Live view unavailable', false, true, false, 'Retry the live view.');
}

function result(
  title: string,
  busy = false,
  retryable = false,
  showLiveBadge = false,
  detail?: string,
): LiveSurfacePresentation {
  return {
    title,
    busy,
    retryable,
    showLiveBadge,
    ...(detail ? { detail } : {}),
  };
}
