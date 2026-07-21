export type PkceLoginConfiguration = {
  issuer?: string;
  clientId?: string;
  redirectUri?: string;
  tenantId?: string;
};

export type PkceLoginFailure = {
  code?: string;
};

/**
 * Reject an incomplete customer-build configuration before opening a browser.
 * Values come only from the signed app configuration; this module deliberately
 * has no defaults and never derives a tenant from a display label or URL.
 */
export function pkceConfigurationError(config: PkceLoginConfiguration): string | null {
  if (!nonEmpty(config.issuer) || !nonEmpty(config.clientId) || !nonEmpty(config.redirectUri)) {
    return 'Sign-in is not configured for this app. Contact your administrator.';
  }

  if (!nonEmpty(config.tenantId) || !/^[A-Za-z0-9._-]+$/.test(config.tenantId.trim())) {
    return 'Sign-in is not configured for a valid tenant.';
  }

  return null;
}

/**
 * Browser and gateway diagnostics stay internal. The UI receives a safe,
 * actionable message while preserving cancellation as a non-error outcome.
 */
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

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim());
}
