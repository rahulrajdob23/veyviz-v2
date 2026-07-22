import { liveCoordinator, sessionRuntime } from '../../../app/runtime';
import { privateAlertMediaCache } from '../alerts/privateAlertMediaCache';
import { purgeAllPrivateRecordingMedia } from '../recordings/privateRecordingMedia';

export type MobilePrivateStatePurgeDependencies = Readonly<{
  clearMetadata(): Promise<unknown>;
  clearAlertMedia(): Promise<unknown>;
  clearRecordingMedia(): Promise<unknown>;
  clearLive(): Promise<unknown>;
  restoreLiveOwner?(): Promise<unknown>;
}>;

export async function purgeMobilePrivateState(
  dependencies: MobilePrivateStatePurgeDependencies = productionPurgeDependencies(),
  resumeLiveOwner = false,
) {
  const results = await Promise.allSettled([
    dependencies.clearMetadata(),
    dependencies.clearAlertMedia(),
    dependencies.clearRecordingMedia(),
    dependencies.clearLive(),
  ]);
  if (resumeLiveOwner) {
    const restored = await Promise.allSettled([dependencies.restoreLiveOwner?.()]);
    results.push(...restored);
  }
  return { complete: results.every((result) => result.status === 'fulfilled') };
}

export async function clearMobileApplicationCache() {
  return purgeMobilePrivateState(productionPurgeDependencies(), true);
}

function productionPurgeDependencies(): MobilePrivateStatePurgeDependencies {
  return {
    clearMetadata: () => sessionRuntime.clearCachedMetadata(),
    clearAlertMedia: () => privateAlertMediaCache.clear(),
    clearRecordingMedia: () => purgeAllPrivateRecordingMedia(),
    clearLive: clearLiveSessions,
    restoreLiveOwner: () => liveCoordinator.handleAppStateChange('active'),
  };
}

async function clearLiveSessions() {
  await Promise.all([
    liveCoordinator.setVisibleCameras('dashboard', []),
    liveCoordinator.setVisibleCameras('live_grid', []),
    liveCoordinator.setVisibleCameras('fullscreen', []),
  ]);
  await liveCoordinator.shutdown('navigation_away');
}
