export function parseAllowedOrigins(raw: string | undefined): string[] {
  const allowedOrigins = raw?.split(',').map((value) => value.trim()).filter(Boolean) ?? [];
  if (!raw || allowedOrigins.length === 0) {
    throw new Error('CRITICAL FATAL: CORS_ALLOWED_ORIGINS environment variable is missing.');
  }
  if (allowedOrigins.includes('*')) {
    throw new Error(
      'CRITICAL FATAL: CORS wildcard origin (*) is not allowed in signaling service. Use explicit origin list.',
    );
  }
  return allowedOrigins;
}

export function isAllowedOrigin(origin: string | undefined, allowedOrigins: string[]): boolean {
  if (!origin) {
    return true;
  }
  return allowedOrigins.includes(origin);
}

export function validateWsOriginHeader(
  origin: string | string[] | undefined,
  allowedOrigins: string[],
): { ok: true } | { ok: false; code: number; reason: string } {
  const normalizedOrigin = Array.isArray(origin) ? origin[0] : origin;
  if (!normalizedOrigin) {
    return { ok: false, code: 401, reason: 'missing_origin' };
  }
  if (!allowedOrigins.includes(normalizedOrigin)) {
    return { ok: false, code: 403, reason: 'origin_denied' };
  }
  return { ok: true };
}
