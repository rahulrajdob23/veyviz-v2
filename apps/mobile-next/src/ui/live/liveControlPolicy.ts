import type { MobileLiveTarget } from '@veyviz/mobile-runtime';

export type LiveRecordingDestination = Readonly<{
  pathname: '/(tabs)/recordings';
  params: Readonly<{ cameraResourceId: string }>;
}>;

export function liveRecordingDestination(
  camera: MobileLiveTarget,
): LiveRecordingDestination | undefined {
  const cameraResourceId = camera.identity.resourceId.trim();
  if (!camera.capabilities.recordings || !cameraResourceId) return undefined;
  return {
    pathname: '/(tabs)/recordings',
    params: { cameraResourceId },
  };
}
