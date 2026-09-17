import { randomUUID } from 'crypto';
import {
  SignJWT,
  decodeProtectedHeader,
  jwtVerify,
  type JWTPayload,
} from 'jose';

export type InternalServiceJwtClaims = JWTPayload & {
  tokenUse?: 'internal_service';
  purpose: string;
  tenantId?: string;
  requestedBy?: {
    sub: string;
    email?: string;
    principalType?: 'user' | 'client' | 'device';
    sid?: string;
    jti?: string;
  };
};

export type InternalServiceJwtInput = {
  audience: string;
  purpose: string;
  subject?: string;
  claims?: Record<string, unknown>;
  issuer?: string;
  ttlSeconds?: number;
  activeKid?: string;
  secretEnvKey?: string;
  secretsEnvKey?: string;
  /**
   * The environment variable the active `kid` is read from when `activeKid` is not supplied.
   *
   * Absent, this falls back to `FORENSICS_SERVICE_JWT_ACTIVE_KID`, which is correct for forensics
   * and wrong for every other key ring: a caller that overrode `secretEnvKey`/`secretsEnvKey` but
   * left its own active-kid variable unset would stamp the FORENSICS `kid` onto a token signed
   * with somebody else's secret, and the verifier on the other side — holding no key by that name
   * — refuses the whole ring. Naming the variable is how a caller opts out of the forensics
   * default without having to read the variable itself and pass `undefined` when it is unset,
   * which is the same bug written one layer up.
   */
  activeKidEnvKey?: string;
  /**
   * Parse `secretsEnvKey` under the STRICT ring grammar rather than this file's permissive one.
   *
   * The permissive grammar accepts a bare secret with no `kid=`, silently drops empty entries and
   * allows one `kid` to name two secrets. `services/tenancy/src/operator-assertion.ts:387` refuses
   * all three outright. A ring that only one side accepts deploys healthy and fails on the first
   * signed call, which is the worst place to discover it — so a caller whose verifier is strict
   * says so here, and the mint fails at the same configuration the verifier would have refused.
   */
  strictKeyRing?: boolean;
};

export type InternalServiceJwtVerificationInput = {
  token: string;
  audience: string;
  issuer?: string;
  subject?: string;
  expectedPurpose?: string;
  clockToleranceSeconds?: number;
  activeKid?: string;
  secretEnvKey?: string;
  secretsEnvKey?: string;
};

type InternalServiceJwtKey = {
  kid?: string;
  secret: Uint8Array;
};

type KeyRingInput = {
  activeKid?: string;
  activeKidEnvKey?: string;
  secretEnvKey?: string;
  secretsEnvKey?: string;
  strictKeyRing?: boolean;
};

const DEFAULT_ISSUER = 'veyviz-api-gateway';
const DEFAULT_SUBJECT = 'api-gateway';
const DEFAULT_TTL_SECONDS = 120;
const DEFAULT_CLOCK_TOLERANCE_SECONDS = 15;
const DEFAULT_SECRET_ENV_KEY = 'FORENSICS_SERVICE_JWT_SECRET';
const DEFAULT_SECRETS_ENV_KEY = 'FORENSICS_SERVICE_JWT_SECRETS';
const DEFAULT_ACTIVE_KID_ENV_KEY = 'FORENSICS_SERVICE_JWT_ACTIVE_KID';

export async function issueInternalServiceJwt(
  input: InternalServiceJwtInput,
): Promise<string> {
  const { key } = resolveSigningKey({
    activeKid: input.activeKid,
    activeKidEnvKey: input.activeKidEnvKey,
    secretEnvKey: input.secretEnvKey,
    secretsEnvKey: input.secretsEnvKey,
    strictKeyRing: input.strictKeyRing,
  });
  const issuer = input.issuer?.trim() || DEFAULT_ISSUER;
  const ttlSeconds = clampTtlSeconds(input.ttlSeconds ?? DEFAULT_TTL_SECONDS);
  const subject = input.subject?.trim() || DEFAULT_SUBJECT;
  const now = Math.floor(Date.now() / 1000);
  const exp = now + ttlSeconds;

  return new SignJWT({
    tokenUse: 'internal_service',
    purpose: input.purpose,
    ...(input.claims ?? {}),
  })
    .setProtectedHeader({
      alg: 'HS256',
      typ: 'JWT',
      ...(key.kid ? { kid: key.kid } : {}),
    })
    .setIssuer(issuer)
    .setAudience(input.audience)
    .setSubject(subject)
    .setIssuedAt(now)
    .setExpirationTime(exp)
    .setJti(randomUUID())
    .sign(key.secret);
}

export async function verifyInternalServiceJwt(
  input: InternalServiceJwtVerificationInput,
): Promise<InternalServiceJwtClaims> {
  const issuer = input.issuer?.trim() || DEFAULT_ISSUER;
  const subject = input.subject?.trim() || undefined;
  const protectedHeader = decodeProtectedHeader(input.token);
  const candidateKeys = resolveVerificationKeys(
    typeof protectedHeader.kid === 'string' ? protectedHeader.kid : undefined,
    {
      activeKid: input.activeKid,
      secretEnvKey: input.secretEnvKey,
      secretsEnvKey: input.secretsEnvKey,
    },
  );
  const clockTolerance =
    clampClockToleranceSeconds(input.clockToleranceSeconds) ??
    DEFAULT_CLOCK_TOLERANCE_SECONDS;

  let lastError: unknown;
  for (const key of candidateKeys) {
    try {
      const { payload } = await jwtVerify(input.token, key.secret, {
        issuer,
        audience: input.audience,
        subject,
        algorithms: ['HS256'],
        clockTolerance,
      });
      assertInternalServiceClaims(payload, input.expectedPurpose);
      return payload as InternalServiceJwtClaims;
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('Unable to verify internal service JWT.');
}

function assertInternalServiceClaims(
  payload: JWTPayload,
  expectedPurpose?: string,
) {
  if (payload.tokenUse !== 'internal_service') {
    throw new Error(
      'Internal service JWT must include tokenUse=internal_service.',
    );
  }
  if (typeof payload.purpose !== 'string' || !payload.purpose.trim()) {
    throw new Error('Internal service JWT must include a purpose claim.');
  }
  if (expectedPurpose && payload.purpose !== expectedPurpose) {
    throw new Error(
      `Internal service JWT purpose "${payload.purpose}" does not match "${expectedPurpose}".`,
    );
  }
}

function resolveSigningKey(input: KeyRingInput): {
  key: InternalServiceJwtKey;
} {
  const { activeKid, keys } = resolveKeyRing(input);
  if (!keys.length) {
    throw new Error('At least one internal service JWT secret is required.');
  }
  if (activeKid) {
    const activeKey = keys.find((key) => key.kid === activeKid);
    if (!activeKey) {
      throw new Error(
        `No internal service JWT secret matches active kid "${activeKid}".`,
      );
    }
    return { key: activeKey };
  }
  return { key: keys[0]! };
}

function resolveVerificationKeys(
  tokenKid: string | undefined,
  input: KeyRingInput,
): InternalServiceJwtKey[] {
  const { keys } = resolveKeyRing(input);
  if (!keys.length) {
    throw new Error('At least one internal service JWT secret is required.');
  }
  if (!tokenKid) {
    return keys;
  }
  const matching = keys.filter((key) => key.kid === tokenKid);
  if (!matching.length) {
    throw new Error(
      `No internal service JWT secret matches token kid "${tokenKid}".`,
    );
  }
  return matching;
}

function resolveKeyRing(input: KeyRingInput): {
  activeKid?: string;
  keys: InternalServiceJwtKey[];
} {
  const activeKidEnvKey =
    input.activeKidEnvKey?.trim() || DEFAULT_ACTIVE_KID_ENV_KEY;
  const activeKid =
    input.activeKid?.trim() || process.env[activeKidEnvKey]?.trim();
  const secretsEnvKey = input.secretsEnvKey?.trim() || DEFAULT_SECRETS_ENV_KEY;
  const secretEnvKey = input.secretEnvKey?.trim() || DEFAULT_SECRET_ENV_KEY;
  const ringValue = process.env[secretsEnvKey]?.trim();
  if (ringValue) {
    return {
      activeKid,
      keys: parseKeyRing(ringValue, secretsEnvKey, input.strictKeyRing),
    };
  }

  const fallbackSecret = process.env[secretEnvKey]?.trim();
  if (!fallbackSecret) {
    throw new Error(
      `${secretsEnvKey} or ${secretEnvKey} is required for internal service JWTs.`,
    );
  }
  return {
    activeKid,
    keys: [
      {
        kid: activeKid || undefined,
        secret: new TextEncoder().encode(fallbackSecret),
      },
    ],
  };
}

/**
 * `strict` mirrors `services/tenancy/src/operator-assertion.ts:387` claim for claim: every entry
 * must be `kid=secret` with both halves non-empty, no entry may be empty, and no `kid` may appear
 * twice. That file is the authority; this is the restatement, and the two are held equal by
 * `platform-tenants.service.spec.ts` (gateway half) and `tenancy-command.controller.spec.ts`
 * (verifier half) feeding the same ring strings to their own side.
 */
function parseKeyRing(
  value: string,
  envKey: string,
  strict?: boolean,
): InternalServiceJwtKey[] {
  const seen = new Set<string>();
  const keys: InternalServiceJwtKey[] = [];
  for (const rawEntry of value.split(',')) {
    const entry = rawEntry.trim();
    if (!entry && !strict) {
      continue;
    }
    const separatorIndex = entry.indexOf('=');
    const rawKid =
      separatorIndex >= 0 ? entry.slice(0, separatorIndex).trim() : undefined;
    const rawSecret =
      separatorIndex >= 0 ? entry.slice(separatorIndex + 1).trim() : entry;
    if (strict && (!rawKid || seen.has(rawKid))) {
      throw new Error(`${envKey} is not a well-formed kid=secret key ring.`);
    }
    if (!rawSecret) {
      throw new Error(
        `${envKey} contains an empty secret entry${rawKid ? ` for kid "${rawKid}"` : ''}.`,
      );
    }
    if (rawKid) {
      seen.add(rawKid);
    }
    keys.push({
      kid: rawKid || undefined,
      secret: new TextEncoder().encode(rawSecret),
    });
  }
  return keys;
}

function clampTtlSeconds(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return DEFAULT_TTL_SECONDS;
  }
  return Math.max(30, Math.min(300, Math.floor(value)));
}

function clampClockToleranceSeconds(
  value: number | undefined,
): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Number.isFinite(value) || value < 0) {
    return DEFAULT_CLOCK_TOLERANCE_SECONDS;
  }
  return Math.max(0, Math.min(120, Math.floor(value)));
}
