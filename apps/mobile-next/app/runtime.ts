import {
  NativeLiveGridPlaybackPool,
  NativeLiveLifecycleCoordinator,
  NativeMobileSessionRuntime,
  createExpoSecureSessionStorage,
  createMobileVeyvizApi,
} from '@veyviz/mobile-runtime';
import { mobileBuildConfig } from '@/src/config/mobileBuildConfig';

// AUTH-001: sign-in is the in-app credential form brokered by the API Gateway.
// The system-browser PKCE runtime stays in @veyviz/mobile-runtime, unwired, as
// the upgrade path for a future federated or MFA-required tenant.
export const api = createMobileVeyvizApi({ baseUrl: mobileBuildConfig.apiBaseUrl });
export const secureStorage = createExpoSecureSessionStorage();
export const sessionRuntime = new NativeMobileSessionRuntime({ api, secureStorage });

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
