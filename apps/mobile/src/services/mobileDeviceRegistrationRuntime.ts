import type { MobileApiResult } from './mobileApiClient';
import type { NativeMobileSessionRuntime, NativeSecureStorage } from './mobileSessionRuntime';
import type { AuthSession, MobileDeviceInfo, VeyvizApiPorts } from './veyvizPorts';
import { getOrCreateMobileDeviceInfo } from './mobileDeviceIdentity';

export type NativePushTokenProvider = () => Promise<string | undefined>;

export type NativeMobileDeviceRegistrationRuntimeOptions = {
  api: Pick<VeyvizApiPorts, 'registerDevice'>;
  secureStorage: NativeSecureStorage;
  platform: MobileDeviceInfo['platform'];
  appVersion: string;
  osVersion?: string;
  pushTokenProvider?: NativePushTokenProvider;
};

type RegisterDeviceResult = MobileApiResult<unknown>;

export class NativeMobileDeviceRegistrationRuntime {
  private readonly api: Pick<VeyvizApiPorts, 'registerDevice'>;
  private readonly secureStorage: NativeSecureStorage;
  private readonly platform: MobileDeviceInfo['platform'];
  private readonly appVersion: string;
  private readonly osVersion?: string;
  private readonly pushTokenProvider?: NativePushTokenProvider;

  constructor(options: NativeMobileDeviceRegistrationRuntimeOptions) {
    this.api = options.api;
    this.secureStorage = options.secureStorage;
    this.platform = options.platform;
    this.appVersion = options.appVersion;
    this.osVersion = options.osVersion;
    this.pushTokenProvider = options.pushTokenProvider;
  }

  async buildDeviceInfo(): Promise<MobileDeviceInfo> {
    const device = await getOrCreateMobileDeviceInfo({
      secureStorage: this.secureStorage,
      platform: this.platform,
      appVersion: this.appVersion,
      osVersion: this.osVersion,
    });
    const pushToken = await this.safePushToken();
    return pushToken ? { ...device, pushToken } : device;
  }

  async registerCurrentDevice(session: AuthSession): Promise<RegisterDeviceResult> {
    const device = await this.buildDeviceInfo();
    return this.api.registerDevice(session, device);
  }

  async registerCurrentDeviceOrRevokeSession(
    session: AuthSession,
    sessionRuntime: Pick<NativeMobileSessionRuntime, 'revokeSessionAfterRegistrationFailure'>,
  ): Promise<RegisterDeviceResult> {
    try {
      const result = await this.registerCurrentDevice(session);
      if (!result.ok) {
        await sessionRuntime.revokeSessionAfterRegistrationFailure(session);
      }
      return result;
    } catch (error) {
      await sessionRuntime.revokeSessionAfterRegistrationFailure(session);
      return {
        ok: false,
        error: {
          code: 'MOBILE_UPSTREAM_UNAVAILABLE',
          message: error instanceof Error ? error.message : 'Device registration failed.',
          retryable: true,
        },
        meta: {},
      };
    }
  }

  private async safePushToken() {
    try {
      const token = await this.pushTokenProvider?.();
      return typeof token === 'string' && token.trim() ? token.trim() : undefined;
    } catch {
      return undefined;
    }
  }
}

export function createOptionalExpoPushTokenProvider(): NativePushTokenProvider {
  return async () => {

    try {
      const notifications = require('expo-notifications') as {
        getPermissionsAsync?: () => Promise<{ status?: string }>;
        requestPermissionsAsync?: () => Promise<{ status?: string }>;
        getExpoPushTokenAsync?: () => Promise<{ data?: string }>;
      };
      const existing = await notifications.getPermissionsAsync?.();
      const permission =
        existing?.status === 'granted'
          ? existing
          : await notifications.requestPermissionsAsync?.();
      if (permission?.status !== 'granted') {
        return undefined;
      }
      return (await notifications.getExpoPushTokenAsync?.())?.data;
    } catch {
      return undefined;
    }
  };
}

declare const require: (specifier: string) => unknown;
