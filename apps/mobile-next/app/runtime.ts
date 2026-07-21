import {
  NativePkceAuthRuntime,
  createExpoPkceAuthorizationClient,
} from '@veyviz/mobile/src/services/mobilePkceAuthRuntime';
import { NativeMobileSessionRuntime, createExpoSecureSessionStorage } from '@veyviz/mobile/src/services/mobileSessionRuntime';
import { createMobileVeyvizApi } from '@veyviz/mobile/src/services/veyvizPorts';

export const api = createMobileVeyvizApi({ baseUrl: process.env.EXPO_PUBLIC_API_URL || 'https://api.veyviz.com' });
export const secureStorage = createExpoSecureSessionStorage();
export const sessionRuntime = new NativeMobileSessionRuntime({ api, secureStorage });
export const authorizationClient = createExpoPkceAuthorizationClient();

export const authRuntime = new NativePkceAuthRuntime({
  api,
  sessionRuntime,
  authorizationClient,
});
