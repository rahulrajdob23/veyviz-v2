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
  getRandomBytesAsync(byteCount: number): Promise<Uint8Array>;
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

// expo-crypto, not expo-auth-session. The latter defines generateHexStringAsync in
// PKCE.ts but its index does not re-export it, so the call resolved to undefined and
// threw at the first sign-in on a device - swallowed upstream into a generic failure.
// 32 bytes is 64 hex characters, inside the 32-128 the stored-id pattern accepts.
async function createExpoRandomDeviceId() {
  const crypto = require('expo-crypto');
  const bytes = await crypto.getRandomBytesAsync(32);
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `mob_${hex}`;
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
