import {
  NativeLiveGridPlaybackPool,
  NativeLiveLifecycleCoordinator,
  NativePkceAuthRuntime,
  createExpoPkceAuthorizationClient,
  NativeMobileSessionRuntime,
  createExpoSecureSessionStorage,
  createMobileVeyvizApi,
} from '@veyviz/mobile-runtime';

const apiBaseUrl =
  process.env.EXPO_PUBLIC_API_BASE_URL?.trim() || process.env.EXPO_PUBLIC_API_URL?.trim();

if (!apiBaseUrl) {
  throw new Error('EXPO_PUBLIC_API_BASE_URL must be configured for the mobile application.');
}

export const api = createMobileVeyvizApi({ baseUrl: apiBaseUrl });
export const secureStorage = createExpoSecureSessionStorage();
export const sessionRuntime = new NativeMobileSessionRuntime({ api, secureStorage });
export const authorizationClient = createExpoPkceAuthorizationClient();

export const authRuntime = new NativePkceAuthRuntime({
  api,
  sessionRuntime,
  authorizationClient,
});

const liveCoordinatorReference: { current?: NativeLiveLifecycleCoordinator } = {};
export const livePlaybackPool = new NativeLiveGridPlaybackPool({
  api,
  sessions: sessionRuntime,
  maxSessions: 5,
  onEvent: (event) =>
    liveCoordinatorReference.current?.handlePlaybackState(
      event.cameraResourceId,
      event.state,
      event.reason,
    ),
});
export const liveCoordinator = new NativeLiveLifecycleCoordinator({
  pool: livePlaybackPool,
  maxPreviews: 5,
});
liveCoordinatorReference.current = liveCoordinator;
