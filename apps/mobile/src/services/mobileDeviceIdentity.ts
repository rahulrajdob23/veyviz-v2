import { MobileDeviceInfo } from './veyvizPorts';
import { NativeSecureStorage } from './mobileSessionRuntime';

export type MobileDeviceIdentityOptions = {
  secureStorage: NativeSecureStorage;
  platform: MobileDeviceInfo['platform'];
  appVersion: string;
  osVersion?: string;
  randomId?: () => Promise<string>;
};

const DEVICE_ID_KEY = 'veyviz.mobile.device-id.v1';

declare const require: (specifier: string) => {
  generateHexStringAsync(size: number): Promise<string>;
};

export async function getOrCreateMobileDeviceInfo(
  options: MobileDeviceIdentityOptions,
): Promise<MobileDeviceInfo> {
  const existing = await options.secureStorage.getItemAsync(DEVICE_ID_KEY);
  const deviceId = isValidStoredDeviceId(existing)
    ? existing
    : await createAndStoreDeviceId(options);

  return {
    deviceId,
    platform: options.platform,
    appVersion: options.appVersion,
    osVersion: options.osVersion,
  };
}

async function createAndStoreDeviceId(options: MobileDeviceIdentityOptions) {
  const randomId = options.randomId ?? createExpoRandomDeviceId;
  const generated = normalizeDeviceId(await randomId());
  await options.secureStorage.setItemAsync(DEVICE_ID_KEY, generated);
  return generated;
}

async function createExpoRandomDeviceId() {
  const authSession = require('expo-auth-session');
  return `mob_${await authSession.generateHexStringAsync(32)}`;
}

function normalizeDeviceId(value: string) {
  const normalized = value.trim().toLowerCase();
  if (!isValidStoredDeviceId(normalized)) {
    throw new Error('Generated mobile device id was invalid.');
  }

  return normalized;
}

function isValidStoredDeviceId(value?: string | null): value is string {
  return typeof value === 'string' && /^mob_[a-f0-9]{32,128}$/.test(value.trim().toLowerCase());
}
