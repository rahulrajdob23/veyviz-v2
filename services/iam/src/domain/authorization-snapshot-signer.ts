import { createHash, createHmac } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';

const SNAPSHOT_VERSION = 1 as const;
const SNAPSHOT_ALGORITHM = 'HS256' as const;
const SNAPSHOT_TTL_MS = 15_000;

export type AuthorizationSnapshotContext = {
  sessionId: string;
  sessionKind: 'sid' | 'jti';
  sessionVersion: number;
};

type SnapshotBinding = AuthorizationSnapshotContext & {
  tenantId: string;
  principalType: 'user' | 'client' | 'device';
  principalId: string;
  scopes: string[];
};

@Injectable()
export class AuthorizationSnapshotSigner {
  attach(
    response: { data: string[] },
    binding: SnapshotBinding | undefined,
  ): { data: string[]; authorizationSnapshot?: Record<string, unknown> } {
    if (!this.enabled() || !binding) return response;
    const secret = readSigningSecret();
    if (Buffer.byteLength(secret) < 32) {
      throw new ServiceUnavailableException(
        'IAM authorization snapshot signing is unavailable',
      );
    }
    if (
      !binding.tenantId.trim() ||
      !binding.principalId.trim() ||
      !binding.sessionId.trim() ||
      !['sid', 'jti'].includes(binding.sessionKind) ||
      !['user', 'client', 'device'].includes(binding.principalType) ||
      !Number.isSafeInteger(binding.sessionVersion) ||
      binding.sessionVersion < 0
    ) {
      throw new ServiceUnavailableException(
        'IAM authorization snapshot binding is unsafe',
      );
    }

    const issuedAt = Date.now();
    const unsigned = {
      version: SNAPSHOT_VERSION,
      algorithm: SNAPSHOT_ALGORITHM,
      tenantHash: opaqueHash(binding.tenantId.trim()),
      principalType: binding.principalType,
      principalHash: opaqueHash(binding.principalId.trim()),
      sessionKind: binding.sessionKind,
      sessionHash: opaqueHash(binding.sessionId.trim()),
      permissions: normalize(response.data),
      scopes: normalize(binding.scopes),
      authorizationVersion: issuedAt,
      sessionVersion: binding.sessionVersion,
      issuedAt,
      expiresAt: issuedAt + SNAPSHOT_TTL_MS,
    };
    return {
      data: response.data,
      authorizationSnapshot: {
        ...unsigned,
        signature: createHmac('sha256', secret)
          .update(JSON.stringify(unsigned), 'utf8')
          .digest('base64url'),
      },
    };
  }

  private enabled() {
    return process.env.IAM_AUTHORIZATION_SNAPSHOT_CACHE_ENABLED === 'true';
  }
}

export function parseAuthorizationSnapshotContext(
  value: unknown,
): AuthorizationSnapshotContext | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const candidate = value as Partial<AuthorizationSnapshotContext>;
  if (
    typeof candidate.sessionId !== 'string' ||
    !candidate.sessionId.trim() ||
    !['sid', 'jti'].includes(candidate.sessionKind ?? '') ||
    !Number.isSafeInteger(candidate.sessionVersion) ||
    (candidate.sessionVersion as number) < 0
  ) {
    return undefined;
  }
  return {
    sessionId: candidate.sessionId.trim(),
    sessionKind: candidate.sessionKind as 'sid' | 'jti',
    sessionVersion: candidate.sessionVersion as number,
  };
}

function normalize(values: string[]) {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))].sort();
}

function opaqueHash(value: string) {
  return `sha256:${createHash('sha256').update(value, 'utf8').digest('hex')}`;
}

function readSigningSecret() {
  const filePath =
    process.env.IAM_AUTHORIZATION_SNAPSHOT_SIGNING_SECRET_FILE?.trim() ||
    process.env.IAM_LIVE_READER_SECURITY_SIGNING_SECRET_FILE?.trim();
  if (filePath) {
    return existsSync(filePath) ? readFileSync(filePath, 'utf8').trim() : '';
  }
  return (
    process.env.IAM_AUTHORIZATION_SNAPSHOT_SIGNING_SECRET?.trim() ||
    process.env.IAM_LIVE_READER_SECURITY_SIGNING_SECRET?.trim() ||
    ''
  );
}
