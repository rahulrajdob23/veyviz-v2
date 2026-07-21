import {
  NativePkceAuthRuntime,
  createExpoPkceAuthorizationClient,
} from '@veyviz/mobile/src/services/mobilePkceAuthRuntime';
import { NativeMobileSessionRuntime, createExpoSecureSessionStorage } from '@veyviz/mobile/src/services/mobileSessionRuntime';
import { createMobileVeyvizApi } from '@veyviz/mobile/src/services/veyvizPorts';

const apiBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL?.trim() || process.env.EXPO_PUBLIC_API_URL?.trim();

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
