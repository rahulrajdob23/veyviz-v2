import {
  NativeLiveGridPlaybackPool,
  NativeLiveLifecycleCoordinator,
  NativePkceAuthRuntime,
  createExpoPkceAuthorizationClient,
  NativeMobileSessionRuntime,
  createExpoSecureSessionStorage,
  createMobileVeyvizApi,
} from '@veyviz/mobile-runtime';
import { mobileBuildConfig } from '@/src/config/mobileBuildConfig';

export const api = createMobileVeyvizApi({ baseUrl: mobileBuildConfig.apiBaseUrl });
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
