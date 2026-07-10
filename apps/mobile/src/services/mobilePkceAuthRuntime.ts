import {
  AuthSession,
  MobileDeviceInfo,
  VeyvizApiPorts,
} from './veyvizPorts';
import { MobileApiResult } from './mobileApiClient';
import { NativeMobileSessionRuntime } from './mobileSessionRuntime';

export type NativePkceAuthConfig = {
  issuer: string;
  clientId: string;
  redirectUri: string;
  tenantId?: string;
  scopes?: string[];
  device: MobileDeviceInfo;
};

export type NativePkceAuthorization = {
  code: string;
  codeVerifier: string;
  redirectUri: string;
};

export type NativePkceAuthorizationClient = {
  authorize(config: NativePkceAuthConfig): Promise<NativePkceAuthorization>;
};

export type NativePkceAuthRuntimeOptions = {
  api: VeyvizApiPorts;
  sessionRuntime: Pick<NativeMobileSessionRuntime, 'saveSession' | 'clearLocalState'>;
  authorizationClient: NativePkceAuthorizationClient;
};

declare const require: (specifier: string) => Record<string, unknown>;

export class NativePkceAuthRuntime {
  private readonly api: VeyvizApiPorts;
  private readonly sessionRuntime: Pick<NativeMobileSessionRuntime, 'saveSession' | 'clearLocalState'>;
  private readonly authorizationClient: NativePkceAuthorizationClient;

  constructor(options: NativePkceAuthRuntimeOptions) {
    this.api = options.api;
    this.sessionRuntime = options.sessionRuntime;
    this.authorizationClient = options.authorizationClient;
  }

  async startLogin(config: NativePkceAuthConfig): Promise<MobileApiResult<AuthSession>> {
    const validationError = validateConfig(config);
    if (validationError) {
      await this.sessionRuntime.clearLocalState();
      return validationError;
    }

    try {
      const authorization = await this.authorizationClient.authorize(config);
      const result = await this.api.exchangeAuthorizationCode({
        code: authorization.code,
        codeVerifier: authorization.codeVerifier,
        redirectUri: authorization.redirectUri,
        tenantId: config.tenantId,
        device: config.device,
      });

      if (!result.ok) {
        await this.sessionRuntime.clearLocalState();
        return result;
      }

      await this.sessionRuntime.saveSession(result.data);
      return result;
    } catch (error) {
      await this.sessionRuntime.clearLocalState();
      return {
        ok: false,
        error: {
          code: 'MOBILE_UNAUTHENTICATED',
          message: error instanceof Error ? error.message : 'Native PKCE sign-in failed.',
          retryable: true,
        },
        meta: {},
      };
    }
  }
}

export function createExpoPkceAuthorizationClient(): NativePkceAuthorizationClient {
  return {
    async authorize(config) {
      const authSession = require('expo-auth-session') as {
        ResponseType: { Code: string };
        loadAsync(request: Record<string, unknown>, issuerOrDiscovery: string): Promise<{
          codeVerifier?: string;
          promptAsync(discovery: Record<string, unknown>): Promise<{
            type: string;
            params?: Record<string, string>;
          }>;
        }>;
        resolveDiscoveryAsync(issuer: string): Promise<Record<string, unknown>>;
      };
      const discovery = await authSession.resolveDiscoveryAsync(config.issuer);
      const request = await authSession.loadAsync(
        {
          clientId: config.clientId,
          redirectUri: config.redirectUri,
          responseType: authSession.ResponseType.Code,
          scopes: config.scopes ?? ['openid', 'profile', 'offline_access'],
          usePKCE: true,
        },
        config.issuer,
      );
      const result = await request.promptAsync(discovery);
      if (result.type !== 'success' || !result.params?.code || !request.codeVerifier) {
        throw new Error('Native PKCE sign-in did not return an authorization code.');
      }

      return {
        code: result.params.code,
        codeVerifier: request.codeVerifier,
        redirectUri: config.redirectUri,
      };
    },
  };
}

export function createPkceConfigFromEnv(device: MobileDeviceInfo): NativePkceAuthConfig {
  return {
    issuer: process.env.EXPO_PUBLIC_MOBILE_OIDC_ISSUER ?? '',
    clientId: process.env.EXPO_PUBLIC_MOBILE_OIDC_CLIENT_ID ?? '',
    redirectUri: process.env.EXPO_PUBLIC_MOBILE_AUTH_REDIRECT_URI ?? 'veyviz://auth/callback',
    tenantId: process.env.EXPO_PUBLIC_MOBILE_TENANT_ID,
    device,
  };
}

function validateConfig(config: NativePkceAuthConfig): MobileApiResult<AuthSession> | null {
  if (!config.issuer.trim() || !config.clientId.trim() || !config.redirectUri.trim()) {
    return localValidationError('Native PKCE issuer, client id, and redirect URI are required.');
  }

  try {
    new URL(config.issuer);
    new URL(config.redirectUri);
  } catch {
    return localValidationError('Native PKCE issuer and redirect URI must be absolute URLs.');
  }

  if (!config.device.deviceId.trim() || !config.device.appVersion.trim()) {
    return localValidationError('Native device id and app version are required for mobile auth.');
  }

  return null;
}

function localValidationError(message: string): MobileApiResult<AuthSession> {
  return {
    ok: false,
    error: {
      code: 'MOBILE_VALIDATION_FAILED',
      message,
      retryable: false,
    },
    meta: {},
  };
}
