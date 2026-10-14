import type { MobileApiResult } from './mobileApiClient';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import type { NativeMobileSessionRuntime, NativeSecureStorage } from './mobileSessionRuntime';
import type { AuthSession, MobileDeviceInfo, VeyvizApiPorts } from './veyvizPorts';
import { getOrCreateMobileDeviceInfo } from './mobileDeviceIdentity';

export type NativePushTokenProvider = () => Promise<string | undefined>;

export type ExpoPushTokenProviderOptions = {
  enabled?: boolean;
  projectId?: string;
  requestPermission?: boolean;
};

export type NativeMobileDeviceRegistrationRuntimeOptions = {
  api: Pick<VeyvizApiPorts, 'registerDevice' | 'unregisterDevice'>;
  secureStorage: NativeSecureStorage;
  platform: MobileDeviceInfo['platform'];
  appVersion: string;
  osVersion?: string;
  pushTokenProvider?: NativePushTokenProvider;
};

type RegisterDeviceResult = MobileApiResult<unknown>;

export class NativeMobileDeviceRegistrationRuntime {
  private readonly api: Pick<VeyvizApiPorts, 'registerDevice' | 'unregisterDevice'>;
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
    return device;
  }

  async registerCurrentDevice(session: AuthSession, isCurrent: () => boolean = () => true): Promise<RegisterDeviceResult> {
    if (!isCurrent()) return staleRegistration();
    const pushToken = await this.pushTokenProvider?.();
    if (!isCurrent()) return staleRegistration();
    if (!pushToken) return unavailableRegistration();
    const device = await this.buildDeviceInfo();
    if (!isCurrent()) return staleRegistration();
    return this.api.registerDevice(session, { ...device, pushToken });
  }

  async unregisterCurrentDevice(session: AuthSession): Promise<RegisterDeviceResult> {
    const device = await this.buildDeviceInfo();
    return this.api.unregisterDevice(session, device.deviceId);
  }

  async registerCurrentDeviceOrRevokeSession(
    session: AuthSession,
    sessionRuntime: Pick<NativeMobileSessionRuntime, 'revokeSessionAfterRegistrationFailure'>,
  ): Promise<RegisterDeviceResult> {
    let result: RegisterDeviceResult;
    try {
      result = await this.registerCurrentDevice(session);
    } catch {
      result = {
        ok: false,
        error: {
          code: 'NATIVE_PUSH_REGISTRATION_FAILED',
          message: 'Native push device registration could not be completed.',
          retryable: true,
        },
        meta: {},
      };
    }
    if (!result.ok) await sessionRuntime.revokeSessionAfterRegistrationFailure(session);
    return result;
  }
}

export function createOptionalExpoPushTokenProvider(
  options: ExpoPushTokenProviderOptions = {},
): NativePushTokenProvider {
  const enabled = options.enabled ?? process.env.EXPO_PUBLIC_MOBILE_PUSH_ENABLED === 'true';
  const projectId = options.projectId ?? process.env.EXPO_PUBLIC_EAS_PROJECT_ID?.trim();

  return async () => {
    if (!enabled || !projectId) return undefined;

    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('veyviz-alerts', {
        name: 'Veyviz alerts',
        importance: Notifications.AndroidImportance.DEFAULT,
      });
    }
    let permission = await Notifications.getPermissionsAsync();
    if (permission.status !== 'granted' && options.requestPermission !== false) {
      permission = await Notifications.requestPermissionsAsync();
    }
    if (permission.status !== 'granted') {
      throw Object.assign(new Error('Notification permission is not granted.'), {
        code: 'NATIVE_PUSH_PERMISSION_DENIED', retryable: false,
      });
    }

    const token = await Notifications.getExpoPushTokenAsync({ projectId });
    return typeof token.data === 'string' && token.data.length > 0 ? token.data : undefined;
  };
}

function staleRegistration(): RegisterDeviceResult {
  return {
    ok: false,
    error: { code: 'MOBILE_CONTEXT_CHANGED', message: 'Push registration was superseded.', retryable: false },
    meta: {},
  };
}

function unavailableRegistration(): RegisterDeviceResult {
  return {
    ok: false,
    error: {
      code: 'NATIVE_PUSH_TOKEN_UNAVAILABLE',
      message: 'Push permission or provider registration is unavailable on this device.',
      retryable: false,
    },
    meta: {},
  };
}
