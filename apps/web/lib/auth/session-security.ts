import { decodeJwtPayload } from '@/lib/auth/keycloak';

export type SessionSecurityContext = {
  subject?: string;
  sessionId?: string;
  authTime?: number;
};

function parseNumberClaim(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function parseStringClaim(value: unknown): string | undefined {
  const normalized = typeof value === 'string' ? value.trim() : '';
  return normalized || undefined;
}

export function resolveSessionSecurityContext(params: {
  accessToken?: string;
  idToken?: string;
}): SessionSecurityContext {
  const idTokenPayload = decodeJwtPayload(params.idToken);
  const accessTokenPayload = decodeJwtPayload(params.accessToken);

  return {
    subject:
      parseStringClaim(accessTokenPayload.sub) ??
      parseStringClaim(idTokenPayload.sub),
    sessionId:
      parseStringClaim(accessTokenPayload.sid) ??
      parseStringClaim(idTokenPayload.sid) ??
      parseStringClaim(accessTokenPayload.session_state),
    authTime:
      parseNumberClaim(idTokenPayload.auth_time) ??
      parseNumberClaim(accessTokenPayload.auth_time),
  };
}

export function isRecentReauthentication(
  authTimeSeconds: number | undefined,
  maxAgeSeconds: number,
): boolean {
  if (!authTimeSeconds || authTimeSeconds <= 0) {
    return false;
  }
  const nowSeconds = Math.floor(Date.now() / 1000);
  return nowSeconds - authTimeSeconds <= maxAgeSeconds;
}
