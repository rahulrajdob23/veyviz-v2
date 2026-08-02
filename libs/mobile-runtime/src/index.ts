// STALE FORK - NOT THE PRODUCT COPY. Nothing imports this package any more. Its
// only consumer was the second shell deleted on 2026-07-31 (DECISIONS.md
// MOBILE-003). The shipping copies of these modules live in `src/services/` inside
// the `@veyviz/mobile` Expo app; only `.github/workflows/mobile.yml` still names
// this package, to typecheck and test it so it does not rot untested.
//
// The two copies have already drifted. Measured on committed source with comments
// and blank lines stripped, unique code lines on each side (app / here):
//   veyvizPorts.ts              89 / 90
//   mobileSessionRuntime.ts     32 / 13
//   mobileWhepSessionRuntime.ts 17 / 52
//   canonicalModels.ts          11 /  2
//   mobileApiClient.ts           9 /  5
//   mobileDeviceIdentity.ts      3 /  2
//   mobilePkceAuthRuntime.ts, mobileReactNativeWebRtcAdapter.ts  0 / 1
//   canonicalLocalState.ts, mobileMetadataCache.ts, mobileNativeMediaAdapter.ts identical
//
// What that drift means in practice, so nobody reads this copy as current truth:
// the sign-in port here is still `loginWithNativeCredential` where the shipping app
// has `signIn`; the live-camera `status` union here is
// 'online' | 'offline' | 'degraded' and is missing 'unknown', which is the only
// status the captured production tenant actually reports;
// `AuthSessionRefreshContext` exists only in the app copy; `MobileRecordingFilters`
// exists only here.
//
// So: fix bugs in the app copy, never here, and do not lift a type out of this
// package. Whether this package is deleted or re-adopted is an open owner decision
// recorded in DECISIONS.md MOBILE-003 - deleting it also needs the two
// `@veyviz/mobile-runtime` steps removed from `.github/workflows/mobile.yml`.

export {
  NativePkceAuthRuntime,
  createExpoPkceAuthorizationClient,
  createPkceConfigFromEnv,
} from './mobilePkceAuthRuntime';
export type {
  NativePkceAuthConfig,
  NativePkceAuthorization,
  NativePkceAuthorizationClient,
  NativePkceAuthorizationLifecycle,
  NativePkceTrustPolicy,
} from './mobilePkceAuthRuntime';

export { NativeMobileSessionRuntime, createExpoSecureSessionStorage } from './mobileSessionRuntime';
export type {
  NativeSecureStorage,
  NativeSecureStorageOptions,
  NativeSessionBootstrapResult,
} from './mobileSessionRuntime';

export { getOrCreateMobileDeviceInfo } from './mobileDeviceIdentity';
export type { MobileDeviceIdentityOptions } from './mobileDeviceIdentity';

export { createMobileVeyvizApi } from './veyvizPorts';
export type {
  AuthSession,
  MobileAnalyticsBucket,
  MobileAnalyticsCamera,
  MobileAnalyticsMetric,
  MobileAnalyticsPoint,
  MobileAnalyticsResponse,
  MobileAnalyticsSection,
  MobileAnalyticsStatus,
  MobileAnalyticsWindow,
  MobileDeviceInfo,
  MobileNotification,
  MobileNotificationResolution,
  MobileNotificationTarget,
  MobileTenantDiscovery,
  MobileV1NativeCredentialInput,
  MobileVeyvizApiOptions,
  VeyvizApiPorts,
} from './veyvizPorts';

export type {
  CanonicalCamera,
  CanonicalLprVisit,
  CanonicalPreferences,
  CanonicalSite,
  CanonicalZone,
} from './canonicalModels';
export type { MobileDashboardResponse, MobileLiveTarget } from '@veyviz/contracts';

export { NativeLiveGridPlaybackPool } from './nativeLiveGridPlaybackPool';
export type {
  NativeLiveGridPlaybackEvent,
  NativeLiveGridState,
  NativeLiveGridStopReason,
} from './nativeLiveGridPlaybackPool';
export { MOBILE_LIVE_EVENTS, traceMobileLiveEvent } from './live/liveTelemetry';
export type {
  MobileLiveEvent,
  MobileLiveEventContext,
  MobileLiveSurface,
} from './live/liveTelemetry';
export { NativeLiveLifecycleCoordinator } from './live/liveLifecycleCoordinator';
export type {
  LiveLifecycleCamera,
  LiveLifecycleSnapshot,
  LiveLifecycleState,
  LiveLifecycleStopReason,
  LivePlaybackPool,
  LivePoolResult,
  LiveVisibleTarget,
} from './live/liveLifecycleCoordinator';
