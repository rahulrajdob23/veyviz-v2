// Putting this handset on file so a notification can reach it.
//
// v2 never did this, so no device token existed for any phone running it. That is not a
// cosmetic gap: on the day FCM and APNs credentials are approved there would be nothing to
// send to, and the first anyone would know is that no alert ever arrived.
//
// None of the work is written here. services/mobileDeviceRegistrationRuntime.ts already
// builds the device record, asks for the notification permission, reads the push token and
// posts it to the gateway. This file only decides whether to run it, and loads it on demand.
//
// On demand on purpose. expo-notifications resolves its native modules at import time and
// nothing mocks them under jest, so a top-level import from the signed-in tree would take
// every screen test down with "Cannot find native module". Push is off unless both switches
// below are set, so on a test run - and on any build without push credentials - nothing
// native is ever loaded.
import type { NativeSecureStorage } from '../../services/mobileSessionRuntime';
import type { AuthSession, MobileDeviceInfo, VeyvizApiPorts } from '../../services/veyvizPorts';

// Same declaration protectedStorage.ts uses to reach expo-secure-store: Metro resolves this
// at call time, the type checker never sees a module it would otherwise pull in eagerly.
declare const require: (specifier: string) => unknown;

type RegistrationModule = typeof import('../../services/mobileDeviceRegistrationRuntime');

export type PushRegistrationPorts = {
  api: Pick<VeyvizApiPorts, 'registerDevice' | 'unregisterDevice'>;
  secureStorage: NativeSecureStorage;
  platform: MobileDeviceInfo['platform'];
  appVersion: string;
};

// Both halves have to be there for a token to exist at all: the build has to have push
// switched on, and it has to know which Expo project the token belongs to. The token
// provider checks the same two; repeating them here is what keeps the native module out of
// the graph until they are actually set.
export function pushRegistrationEnabled(): boolean {
  return (
    process.env.EXPO_PUBLIC_MOBILE_PUSH_ENABLED === 'true' &&
    Boolean(process.env.EXPO_PUBLIC_EAS_PROJECT_ID?.trim())
  );
}

function registrationRuntime(ports: PushRegistrationPorts, requestPermission = true) {
  const module = require('../../services/mobileDeviceRegistrationRuntime') as RegistrationModule;
  return new module.NativeMobileDeviceRegistrationRuntime({
    api: ports.api,
    secureStorage: ports.secureStorage,
    platform: ports.platform,
    appVersion: ports.appVersion,
    pushTokenProvider: module.createOptionalExpoPushTokenProvider({ requestPermission }),
  });
}

// Never throws, never blocks a sign-in. A refused notification permission, a build with no
// push credentials and a gateway that rejects the record all end the same way: this handset
// is simply not on file. Nothing anywhere tells the owner a notification was delivered - the
// only claim being made is that the phone is registered to receive one.
export async function registerDeviceForPush(
  ports: PushRegistrationPorts,
  session: AuthSession,
  isCurrent: () => boolean = () => true,
  requestPermission = true,
): Promise<'registered' | 'retry' | 'permission-required' | 'stopped'> {
  if (!pushRegistrationEnabled() || !isCurrent()) return 'stopped';
  try {
    const result = await registrationRuntime(ports, requestPermission).registerCurrentDevice(session, isCurrent);
    return result.ok ? 'registered' : result.error.retryable ? 'retry' : 'stopped';
  } catch (error) {
    if ((error as { code?: string } | null)?.code === 'NATIVE_PUSH_PERMISSION_DENIED') return 'permission-required';
    return (error as { retryable?: boolean } | null)?.retryable === false ? 'stopped' : 'retry';
  }
}

// Signing out has to take the phone off the list too, or the account keeps a handset
// registered that nobody is signed in on any more.
export async function unregisterDeviceForPush(
  ports: PushRegistrationPorts,
  session: AuthSession,
): Promise<void> {
  if (!pushRegistrationEnabled()) return;
  try {
    await registrationRuntime(ports).unregisterCurrentDevice(session);
  } catch {
    // The session is being thrown away regardless; a failed cleanup must not hold that up.
  }
}
