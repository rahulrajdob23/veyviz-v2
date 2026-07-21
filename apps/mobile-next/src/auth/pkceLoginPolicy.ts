import type { MobileDeviceInfo, NativePkceAuthConfig } from '@veyviz/mobile-runtime';

export type TenantAuthConfigResponse = {
  tenantId?: unknown;
  issuer?: unknown;
  clientId?: unknown;
  redirectUri?: unknown;
  scopes?: unknown;
  pkceMethod?: unknown;
};

export type PkceLoginConfiguration = {
  issuer?: string;
  clientId?: string;
  redirectUri?: string;
  tenantId?: string;
};

export type PkceLoginFailure = {
  code?: string;
};

/** Build solely from the tenant-bound server response. No value is read from
 * display data, tenant naming conventions, or release-time endpoint defaults. */
export function createTenantBoundPkceConfig(
  selectedTenantId: string,
  response: TenantAuthConfigResponse,
  device: MobileDeviceInfo,
): NativePkceAuthConfig {
  const tenantId = boundedIdentifier(response.tenantId);
  const issuer = boundedString(response.issuer, 2_048);
  const clientId = boundedString(response.clientId, 256);
  const redirectUri = boundedString(response.redirectUri, 2_048);
  const scopes = boundedScopes(response.scopes);

  if (
    !tenantId ||
    tenantId !== selectedTenantId ||
    !issuer ||
    !clientId ||
    !redirectUri ||
    !scopes ||
    response.pkceMethod !== 'S256'
  ) {
    throw new Error('MOBILE_AUTH_CONFIG_INVALID');
  }

  return { tenantId, issuer, clientId, redirectUri, scopes, device };
}

/** Reject an incomplete customer-build configuration before opening a browser. */
export function pkceConfigurationError(config: PkceLoginConfiguration): string | null {
  if (!nonEmpty(config.issuer) || !nonEmpty(config.clientId) || !nonEmpty(config.redirectUri)) {
    return 'Sign-in is not configured for this app. Contact your administrator.';
  }

  if (!nonEmpty(config.tenantId) || !/^[A-Za-z0-9._-]+$/.test(config.tenantId.trim())) {
    return 'Sign-in is not configured for a valid tenant.';
  }

  return null;
}

/** Browser and gateway diagnostics stay internal while cancellation is silent. */
export function userSafePkceFailure(error: PkceLoginFailure): string | null {
  switch (error.code) {
    case 'MOBILE_AUTH_CANCELLED':
      return null;
    case 'MOBILE_VALIDATION_FAILED':
      return 'Sign-in configuration is not valid for this app.';
    case 'MOBILE_AUTHORITY_MISMATCH':
    case 'MOBILE_INVALID_AUTH_SESSION':
      return 'This account is not authorized for the selected tenant.';
    case 'MOBILE_AUTH_TIMEOUT':
      return 'Sign-in timed out. Check your connection and try again.';
    case 'MOBILE_UPSTREAM_UNAVAILABLE':
      return 'Sign-in is temporarily unavailable. Try again shortly.';
    default:
      return 'Sign-in could not be completed. Try again.';
  }
}

export function userSafeAuthConfigFailure(code?: string): string {
  if (code === 'MOBILE_UPSTREAM_UNAVAILABLE' || code === 'NETWORK_ERROR' || code === 'HTTP_503') {
    return 'Veyviz could not load secure sign-in. Check your connection and retry.';
  }
  if (code === 'HTTP_404') {
    return 'Secure sign-in is not available for the selected tenant.';
  }
  return 'Veyviz could not verify secure sign-in for this tenant.';
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim());
}

function boundedString(value: unknown, maximum: number): string | null {
  return typeof value === 'string' &&
    value.length > 0 &&
    value.length <= maximum &&
    value === value.trim()
    ? value
    : null;
}

function boundedIdentifier(value: unknown): string | null {
  const text = boundedString(value, 256);
  return text && /^[A-Za-z0-9._-]+$/.test(text) ? text : null;
}

function boundedScopes(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 16) return null;
  const scopes = value.map((scope) => boundedString(scope, 128));
  if (scopes.some((scope) => !scope)) return null;
  const exactScopes = scopes as string[];
  if (new Set(exactScopes).size !== exactScopes.length) return null;
  return exactScopes;
}
