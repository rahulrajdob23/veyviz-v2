import { ForbiddenException } from '@nestjs/common';
import { existsSync, readFileSync } from 'node:fs';

import { decodeProtectedHeader, errors as joseErrors, jwtVerify, type JWTPayload } from 'jose';

export type InternalMessage = {
  tenantId?: string;
  internalToken?: string;
};

export type InternalServiceJwtClaims = JWTPayload & {
  tokenUse?: 'internal_service';
  purpose?: string;
  tenantId?: string;
  requestedBy?: {
    sub: string;
    email?: string;
    principalType?: 'user' | 'client' | 'device';
    principalIds?: string[];
    sid?: string;
    jti?: string;
  };
};

type RequireInternalServiceTokenOptions = {
  serviceLabel?: string;
  expectedPurpose?: string;
};

type InternalServiceJwtKey = {
  kid?: string;
  secret: Uint8Array;
};

type InternalServiceJwtConfig = {
  issuer: string;
  audience: string;
  subject: string;
  clockToleranceSeconds: number;
  keys: InternalServiceJwtKey[];
};

type InternalJwtVerificationResult =
  | {
      ok: true;
      payload: InternalServiceJwtClaims;
      protectedHeaderAlg: string;
    }
  | {
      ok: false;
      detail: string;
      protectedHeaderAlg?: string;
    };

const DEFAULT_ISSUER = 'veyviz-api-gateway';
const DEFAULT_AUDIENCE = 'veyviz-forensics-service';
const DEFAULT_SUBJECT = 'api-gateway';
const DEFAULT_CLOCK_TOLERANCE_SECONDS = 15;

export async function requireInternalServiceJwt(
  payload: InternalMessage,
  options: RequireInternalServiceTokenOptions = {},
): Promise<InternalServiceJwtClaims> {
  const serviceLabel = options.serviceLabel ?? 'forensics service';
  const token = normalizeToken(
    typeof payload?.internalToken === 'string' ? payload.internalToken : '',
  );
  if (!token) {
    throw new ForbiddenException(`invalid internal token for ${serviceLabel}`);
  }

  const config = resolveInternalServiceJwtConfig(serviceLabel);
  const verification = await verifyInternalJwt(token, config);
  if (!verification.ok) {
    throw new ForbiddenException(
      `invalid internal token for ${serviceLabel}: ${verification.detail}`,
    );
  }

  const claimsError = validateInternalClaims(
    verification.payload,
    payload.tenantId,
    options.expectedPurpose,
  );
  if (claimsError) {
    throw new ForbiddenException(`invalid internal token for ${serviceLabel}: ${claimsError}`);
  }

  return verification.payload;
}

export function assertInternalServiceJwtConfig(serviceLabel = 'forensics service') {
  resolveInternalServiceJwtConfig(serviceLabel);
}

function normalizeToken(value: string): string {
  return value.trim();
}

function resolveInternalServiceJwtConfig(serviceLabel: string): InternalServiceJwtConfig {
  const issuer =
    readFirstEnv(['FORENSICS_SERVICE_JWT_ISSUER', 'FORENSICS_INTERNAL_JWT_ISSUER']) ??
    DEFAULT_ISSUER;
  const audience =
    readFirstEnv(['FORENSICS_SERVICE_JWT_AUDIENCE', 'FORENSICS_INTERNAL_JWT_AUDIENCE']) ??
    DEFAULT_AUDIENCE;
  const subject =
    readFirstEnv(['FORENSICS_SERVICE_JWT_SUBJECT', 'FORENSICS_INTERNAL_JWT_SUBJECT']) ??
    DEFAULT_SUBJECT;
  const clockToleranceSeconds = clampClockToleranceSeconds(
    readFirstNumberEnv([
      'FORENSICS_SERVICE_JWT_CLOCK_SKEW_SEC',
      'FORENSICS_INTERNAL_JWT_CLOCK_SKEW_SEC',
    ]),
  );

  return {
    issuer,
    audience,
    subject,
    clockToleranceSeconds,
    keys: resolveKeyRing(serviceLabel),
  };
}

async function verifyInternalJwt(
  token: string,
  config: InternalServiceJwtConfig,
): Promise<InternalJwtVerificationResult> {
  if (token.split('.').length !== 3) {
    return {
      ok: false,
      detail: 'token must use compact JWT structure with three segments',
    };
  }

  let protectedHeaderAlg = '';
  let tokenKid: string | undefined;
  try {
    const header = decodeProtectedHeader(token);
    protectedHeaderAlg = typeof header?.alg === 'string' ? header.alg.trim() : '';
    tokenKid = typeof header?.kid === 'string' ? header.kid.trim() : undefined;
  } catch {
    return {
      ok: false,
      detail: 'unable to parse JWT protected header',
    };
  }

  if (!protectedHeaderAlg || protectedHeaderAlg.toLowerCase() === 'none') {
    return {
      ok: false,
      detail: 'unsigned JWT assertions are rejected',
      protectedHeaderAlg,
    };
  }

  if (protectedHeaderAlg !== 'HS256') {
    return {
      ok: false,
      detail: `algorithm ${protectedHeaderAlg} is not allowlisted`,
      protectedHeaderAlg,
    };
  }

  let candidateKeys: InternalServiceJwtKey[];
  try {
    candidateKeys = resolveVerificationKeys(config.keys, tokenKid);
  } catch (error) {
    return {
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
      protectedHeaderAlg,
    };
  }

  let lastError: unknown;
  for (const key of candidateKeys) {
    try {
      const verified = await jwtVerify(token, key.secret, {
        issuer: config.issuer,
        audience: config.audience,
        subject: config.subject,
        algorithms: ['HS256'],
        clockTolerance: config.clockToleranceSeconds,
      });

      return {
        ok: true,
        payload: verified.payload as InternalServiceJwtClaims,
        protectedHeaderAlg,
      };
    } catch (error) {
      lastError = error;
    }
  }

  return {
    ok: false,
    detail: mapJoseError(lastError),
    protectedHeaderAlg,
  };
}

function resolveVerificationKeys(
  keys: InternalServiceJwtKey[],
  tokenKid?: string,
): InternalServiceJwtKey[] {
  if (!tokenKid) {
    return keys;
  }
  const matching = keys.filter((key) => key.kid === tokenKid);
  if (!matching.length) {
    throw new Error(`No internal service JWT secret matches token kid "${tokenKid}".`);
  }
  return matching;
}

function resolveKeyRing(serviceLabel: string): InternalServiceJwtKey[] {
  const activeKid = readFirstEnv([
    'FORENSICS_SERVICE_JWT_ACTIVE_KID',
    'FORENSICS_INTERNAL_JWT_ACTIVE_KID',
  ]);
  const ringValue = readFirstEnv([
    'FORENSICS_SERVICE_JWT_SECRETS',
    'FORENSICS_SERVICE_JWT_SECRETS_FILE',
    'FORENSICS_INTERNAL_JWT_SECRETS',
    'FORENSICS_INTERNAL_JWT_SECRETS_FILE',
  ]);
  if (ringValue) {
    const keys = parseKeyRing(ringValue, serviceLabel);
    if (activeKid && !keys.some((key) => key.kid === activeKid)) {
      throw new Error(
        `No internal service JWT secret matches active kid "${activeKid}" for ${serviceLabel}.`,
      );
    }
    return keys;
  }

  const secret = readFirstEnv([
    'FORENSICS_SERVICE_JWT_SECRET',
    'FORENSICS_SERVICE_JWT_SECRET_FILE',
    'FORENSICS_INTERNAL_JWT_SECRET',
    'FORENSICS_INTERNAL_JWT_SECRET_FILE',
  ]);
  if (!secret) {
    throw new Error(
      `FORENSICS_SERVICE_JWT_SECRETS or FORENSICS_SERVICE_JWT_SECRET is required for ${serviceLabel}.`,
    );
  }
  return [
    {
      kid: activeKid || undefined,
      secret: new TextEncoder().encode(secret),
    },
  ];
}

function parseKeyRing(value: string, serviceLabel: string): InternalServiceJwtKey[] {
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const separatorIndex = entry.indexOf('=');
      const rawKid = separatorIndex >= 0 ? entry.slice(0, separatorIndex).trim() : undefined;
      const rawSecret = separatorIndex >= 0 ? entry.slice(separatorIndex + 1).trim() : entry;
      if (!rawSecret) {
        throw new Error(`Empty internal service JWT secret entry configured for ${serviceLabel}.`);
      }
      return {
        kid: rawKid || undefined,
        secret: new TextEncoder().encode(rawSecret),
      };
    });
}

function validateInternalClaims(
  payload: InternalServiceJwtClaims,
  payloadTenantId: string | undefined,
  expectedPurpose?: string,
): string | null {
  if (payload.tokenUse !== 'internal_service') {
    return 'tokenUse must be internal_service';
  }
  if (!payload.purpose?.trim()) {
    return 'purpose claim is required';
  }
  if (expectedPurpose && payload.purpose !== expectedPurpose) {
    return `purpose ${payload.purpose} does not match ${expectedPurpose}`;
  }

  const messageTenant = payloadTenantId?.trim();
  const tokenTenant = typeof payload.tenantId === 'string' ? payload.tenantId.trim() : '';
  if (messageTenant && !tokenTenant) {
    return 'tenantId claim is required';
  }
  if (messageTenant && tokenTenant && messageTenant !== tokenTenant) {
    return 'tenantId claim does not match the message payload';
  }
  if (!tokenTenant) return 'tenantId claim is required';

  const principal = payload.requestedBy;
  if (!principal || typeof principal !== 'object' || Array.isArray(principal)) {
    return 'requestedBy claim is required';
  }
  if (typeof principal.sub !== 'string' || !principal.sub.trim()) {
    return 'requestedBy.sub claim is required';
  }
  if (
    principal.principalIds !== undefined &&
    (!Array.isArray(principal.principalIds) ||
      principal.principalIds.some((value) => typeof value !== 'string' || !value.trim()))
  ) {
    return 'requestedBy.principalIds claim is invalid';
  }

  return null;
}

function mapJoseError(error: unknown): string {
  if (error instanceof joseErrors.JWSSignatureVerificationFailed) {
    return 'invalid signature';
  }
  if (error instanceof joseErrors.JWTExpired) {
    return 'token expired';
  }
  if (error instanceof joseErrors.JWTClaimValidationFailed) {
    return 'claims validation failed';
  }
  if (error instanceof joseErrors.JWTInvalid) {
    return 'malformed token';
  }
  return error instanceof Error ? error.message : String(error);
}

function readFirstEnv(keys: string[]): string | undefined {
  for (const key of keys) {
    if (key.endsWith('_FILE')) {
      const fileValue = readSecretFile(process.env[key]);
      if (fileValue) {
        return fileValue;
      }
      continue;
    }
    const value = process.env[key]?.trim();
    if (value) {
      return value;
    }
  }
  return undefined;
}

function readSecretFile(path: string | undefined): string | undefined {
  const trimmedPath = path?.trim();
  if (!trimmedPath || !existsSync(trimmedPath)) {
    return undefined;
  }
  return readFileSync(trimmedPath, 'utf8').trim();
}

function readFirstNumberEnv(keys: string[]): number | undefined {
  for (const key of keys) {
    const value = process.env[key]?.trim();
    if (!value) {
      continue;
    }
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return undefined;
}

function clampClockToleranceSeconds(value: number | undefined): number {
  if (value === undefined) {
    return DEFAULT_CLOCK_TOLERANCE_SECONDS;
  }
  if (!Number.isFinite(value) || value < 0) {
    return DEFAULT_CLOCK_TOLERANCE_SECONDS;
  }
  return Math.max(0, Math.min(120, Math.floor(value)));
}
