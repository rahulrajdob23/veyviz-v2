import crypto from 'node:crypto';

export type StreamTokenClaims = {
  sub: string;
  tenant: string;
  agentId: string;
  cameraId: string;
  iat: number;
  exp: number;
  jti: string;
};

const HEADER = {
  alg: 'HS256',
  typ: 'JWT',
} as const;

function toBase64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function fromBase64Url(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4;
  const padded = pad ? normalized + '='.repeat(4 - pad) : normalized;
  return Buffer.from(padded, 'base64');
}

function sign(input: string, secret: string): string {
  return toBase64Url(crypto.createHmac('sha256', secret).update(input).digest());
}

/**
 * Single place the stream-token signing secret is resolved. Three routes used to carry their
 * own copy of this; if the precedence or the required check ever changes it has to change once.
 */
export function streamTokenSecret(): string {
  const secret =
    process.env.LIVE_STREAM_TOKEN_SECRET?.trim() || process.env.NEXTAUTH_SECRET?.trim() || '';
  if (!secret) {
    throw new Error('LIVE_STREAM_TOKEN_SECRET or NEXTAUTH_SECRET is required');
  }
  return secret;
}

export function issueStreamToken(input: {
  sub: string;
  tenant: string;
  agentId: string;
  cameraId: string;
  ttlSec: number;
  secret: string;
}): { token: string; exp: number } {
  const now = Math.floor(Date.now() / 1000);
  const exp = now + Math.max(5, Math.floor(input.ttlSec));
  const payload: StreamTokenClaims = {
    sub: input.sub,
    tenant: input.tenant,
    agentId: input.agentId,
    cameraId: input.cameraId,
    iat: now,
    exp,
    jti: crypto.randomUUID(),
  };
  const encodedHeader = toBase64Url(JSON.stringify(HEADER));
  const encodedPayload = toBase64Url(JSON.stringify(payload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = sign(signingInput, input.secret);
  return {
    token: `${signingInput}.${signature}`,
    exp,
  };
}

export function verifyStreamToken(
  token: string,
  secret: string,
  options?: {
    expirationLeewaySec?: number;
  },
): StreamTokenClaims | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [encodedHeader, encodedPayload, signature] = parts;
  if (!encodedHeader || !encodedPayload || !signature) return null;

  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const expectedSignature = sign(signingInput, secret);
  const expected = Buffer.from(expectedSignature);
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length) return null;
  if (!crypto.timingSafeEqual(expected, actual)) return null;

  try {
    const header = JSON.parse(fromBase64Url(encodedHeader).toString('utf8')) as {
      alg?: string;
      typ?: string;
    };
    if (header.alg !== 'HS256' || header.typ !== 'JWT') {
      return null;
    }

    const payload = JSON.parse(
      fromBase64Url(encodedPayload).toString('utf8'),
    ) as Partial<StreamTokenClaims>;
    const now = Math.floor(Date.now() / 1000);
    if (
      typeof payload.sub !== 'string' ||
      typeof payload.tenant !== 'string' ||
      typeof payload.agentId !== 'string' ||
      typeof payload.cameraId !== 'string' ||
      typeof payload.iat !== 'number' ||
      typeof payload.exp !== 'number' ||
      typeof payload.jti !== 'string'
    ) {
      return null;
    }
    const expirationLeewaySec = Math.max(0, Math.floor(options?.expirationLeewaySec ?? 0));
    if (payload.exp + expirationLeewaySec <= now) {
      return null;
    }
    return payload as StreamTokenClaims;
  } catch {
    return null;
  }
}
