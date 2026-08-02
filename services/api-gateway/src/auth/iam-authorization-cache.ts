import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

export const AUTHORIZATION_SNAPSHOT_VERSION = 1 as const;
const SNAPSHOT_ALGORITHM = 'HS256' as const;
const MAX_FRESH_MS = 15_000;
const MAX_STALE_MS = 15_000;
const MAX_FUTURE_SKEW_MS = 5_000;
const HASH_RE = /^sha256:[a-f0-9]{64}$/;

export type AuthorizationPrincipalType = 'user' | 'client' | 'device';
export type AuthorizationSessionKind = 'sid' | 'jti';

export type AuthorizationSnapshotBinding = {
  command: string;
  tenantId: string;
  principalType: AuthorizationPrincipalType;
  principalId: string;
  sessionId?: string;
  sessionKind?: AuthorizationSessionKind;
  sessionVersion?: number;
  scopes: string[];
};

export type SignedAuthorizationSnapshot = {
  version: typeof AUTHORIZATION_SNAPSHOT_VERSION;
  algorithm: typeof SNAPSHOT_ALGORITHM;
  tenantHash: string;
  principalType: AuthorizationPrincipalType;
  principalHash: string;
  sessionKind: AuthorizationSessionKind;
  sessionHash: string;
  permissions: string[];
  scopes: string[];
  authorizationVersion: number;
  sessionVersion: number;
  issuedAt: number;
  expiresAt: number;
  signature: string;
};

export type SignedAuthorizationRevocation = {
  eventId: string;
  type:
    | 'iam.live-reader.session-revoked.v1'
    | 'iam.live-reader.principal-authorization-invalidated.v1'
    | 'iam.live-reader.tenant-sessions-revoked.v1';
  tenantId: string;
  issuedAt: number;
  authzVersion: number;
  reason: string;
  sidHash?: string;
  jtiHash?: string;
  principalIdHash?: string;
  authorizationChange?: 'reduction' | 'expansion';
  cameraIds?: string[];
  signature: string;
};

export class AuthorizationSnapshotRejectedError extends Error {
  constructor(readonly reason: string) {
    super(`Authorization snapshot rejected (${reason}).`);
    this.name = 'AuthorizationSnapshotRejectedError';
  }
}

type HashedBinding = {
  command: string;
  tenantHash: string;
  principalType: AuthorizationPrincipalType;
  principalHash: string;
  sessionKind: AuthorizationSessionKind;
  sessionHash: string;
  sessionVersion: number;
  scopes: string[];
};

type CacheEntry = {
  binding: HashedBinding;
  permissions: string[];
  authorizationVersion: number;
  freshUntil: number;
  staleUntil: number;
};

export type AuthorizationCacheLookup =
  | { status: 'miss' }
  | { status: 'reject'; reason: string }
  | { status: 'hit' | 'stale'; permissions: string[] };

type CacheOptions = {
  enabled?: boolean;
  signingSecret?: string;
  now?: () => number;
};

export class AuthorizationSnapshotCache {
  private readonly enabled: boolean;
  private readonly signingSecret: string;
  private readonly now: () => number;
  private readonly entries = new Map<string, CacheEntry>();
  private readonly tenantFloors = new Map<string, number>();
  private readonly principalFloors = new Map<string, number>();
  private readonly sessionFloors = new Map<string, number>();
  private revocationStreamHealthy = false;

  constructor(options: CacheOptions = {}) {
    this.enabled =
      options.enabled ??
      process.env.IAM_AUTHORIZATION_SNAPSHOT_CACHE_ENABLED === 'true';
    this.signingSecret =
      options.signingSecret ?? (this.enabled ? readSigningSecret() : '');
    this.now = options.now ?? Date.now;
  }

  isEnabled() {
    return this.enabled;
  }

  setRevocationStreamHealthy(healthy: boolean) {
    if (!healthy) this.entries.clear();
    this.revocationStreamHealthy = healthy;
  }

  isRevocationStreamHealthy() {
    return this.revocationStreamHealthy;
  }

  lookup(
    binding: AuthorizationSnapshotBinding,
    allowStale = false,
  ): AuthorizationCacheLookup {
    if (!this.enabled) return { status: 'miss' };
    if (Buffer.byteLength(this.signingSecret) < 32) {
      return { status: 'reject', reason: 'signing_secret_unavailable' };
    }
    if (!this.revocationStreamHealthy) {
      return { status: 'reject', reason: 'revocation_stream_unhealthy' };
    }
    const hashed = this.hashBinding(binding);
    if (!hashed) return { status: 'reject', reason: 'binding_unsafe' };
    const key = cacheKey(hashed);
    const entry = this.entries.get(key);
    if (!entry) return { status: 'miss' };
    const now = this.now();
    if (now <= entry.freshUntil) {
      return { status: 'hit', permissions: [...entry.permissions] };
    }
    if (allowStale && now <= entry.staleUntil) {
      return { status: 'stale', permissions: [...entry.permissions] };
    }
    if (now > entry.staleUntil) this.entries.delete(key);
    return { status: 'miss' };
  }

  verifyAndStore(
    response: { data?: unknown; authorizationSnapshot?: unknown },
    binding: AuthorizationSnapshotBinding,
  ): string[] {
    if (!this.enabled) {
      throw new AuthorizationSnapshotRejectedError('cache_disabled');
    }
    if (Buffer.byteLength(this.signingSecret) < 32) {
      throw new AuthorizationSnapshotRejectedError(
        'signing_secret_unavailable',
      );
    }
    const hashed = this.hashBinding(binding);
    if (!hashed) {
      throw new AuthorizationSnapshotRejectedError('binding_unsafe');
    }
    const permissions = exactStringArray(response.data, 'response_malformed');
    const snapshot = this.parseSnapshot(response.authorizationSnapshot);
    if (
      snapshot.tenantHash !== hashed.tenantHash ||
      snapshot.principalType !== hashed.principalType ||
      snapshot.principalHash !== hashed.principalHash ||
      snapshot.sessionKind !== hashed.sessionKind ||
      snapshot.sessionHash !== hashed.sessionHash ||
      snapshot.sessionVersion !== hashed.sessionVersion ||
      !sameStrings(snapshot.scopes, hashed.scopes) ||
      !sameStrings(snapshot.permissions, [...permissions].sort())
    ) {
      throw new AuthorizationSnapshotRejectedError('snapshot_binding_mismatch');
    }

    const now = this.now();
    if (
      snapshot.issuedAt > now + MAX_FUTURE_SKEW_MS ||
      snapshot.expiresAt <= snapshot.issuedAt ||
      snapshot.expiresAt - snapshot.issuedAt > MAX_FRESH_MS ||
      snapshot.expiresAt < now
    ) {
      throw new AuthorizationSnapshotRejectedError('snapshot_expired');
    }
    this.assertVersionNotRevoked(snapshot);
    this.assertSnapshotSignature(snapshot);

    if (this.revocationStreamHealthy) {
      this.entries.set(cacheKey(hashed), {
        binding: hashed,
        permissions: [...permissions],
        authorizationVersion: snapshot.authorizationVersion,
        freshUntil: snapshot.expiresAt,
        staleUntil: snapshot.expiresAt + MAX_STALE_MS,
      });
    }
    return permissions;
  }

  evict(binding: AuthorizationSnapshotBinding) {
    const hashed = this.hashBinding(binding);
    if (!hashed) return false;
    return this.entries.delete(cacheKey(hashed));
  }

  applySignedRevocation(value: unknown): boolean {
    if (!this.enabled) return false;
    const event = parseRevocation(value);
    if (!event || !this.verifyRevocationSignature(event)) return false;
    const tenantHash = opaqueHash(event.tenantId);
    setFloor(this.tenantFloors, tenantHash, event.authzVersion);
    if (event.principalIdHash) {
      setFloor(
        this.principalFloors,
        `${tenantHash}|${event.principalIdHash}`,
        event.authzVersion,
      );
    }
    for (const sessionHash of [event.sidHash, event.jtiHash].filter(
      (entry): entry is string => Boolean(entry),
    )) {
      setFloor(
        this.sessionFloors,
        `${tenantHash}|${sessionHash}`,
        event.authzVersion,
      );
    }
    for (const [key, entry] of this.entries) {
      if (entry.binding.tenantHash !== tenantHash) continue;
      const matches =
        event.type === 'iam.live-reader.tenant-sessions-revoked.v1' ||
        (event.type ===
          'iam.live-reader.principal-authorization-invalidated.v1' &&
          entry.binding.principalHash === event.principalIdHash) ||
        (event.type === 'iam.live-reader.session-revoked.v1' &&
          (entry.binding.sessionHash === event.sidHash ||
            entry.binding.sessionHash === event.jtiHash));
      if (matches) this.entries.delete(key);
    }
    return true;
  }

  private hashBinding(
    binding: AuthorizationSnapshotBinding,
  ): HashedBinding | null {
    const tenantId = binding.tenantId.trim();
    const principalId = binding.principalId.trim();
    const sessionId = binding.sessionId?.trim();
    const sessionVersion = binding.sessionVersion;
    const scopes = normalizeStrings(binding.scopes);
    if (
      !tenantId ||
      !principalId ||
      !sessionId ||
      !binding.sessionKind ||
      !Number.isSafeInteger(sessionVersion) ||
      (sessionVersion as number) < 0 ||
      scopes.length !== binding.scopes.length
    ) {
      return null;
    }
    return {
      command: binding.command,
      tenantHash: opaqueHash(tenantId),
      principalType: binding.principalType,
      principalHash: opaqueHash(principalId),
      sessionKind: binding.sessionKind,
      sessionHash: opaqueHash(sessionId),
      sessionVersion: sessionVersion as number,
      scopes,
    };
  }

  private parseSnapshot(value: unknown): SignedAuthorizationSnapshot {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new AuthorizationSnapshotRejectedError('snapshot_missing');
    }
    const snapshot = value as Partial<SignedAuthorizationSnapshot>;
    if (
      snapshot.version !== AUTHORIZATION_SNAPSHOT_VERSION ||
      snapshot.algorithm !== SNAPSHOT_ALGORITHM
    ) {
      throw new AuthorizationSnapshotRejectedError('snapshot_version_unknown');
    }
    const permissions = exactStringArray(
      snapshot.permissions,
      'snapshot_malformed',
    ).sort();
    const scopes = exactStringArray(
      snapshot.scopes,
      'snapshot_malformed',
    ).sort();
    if (
      !HASH_RE.test(snapshot.tenantHash ?? '') ||
      !HASH_RE.test(snapshot.principalHash ?? '') ||
      !HASH_RE.test(snapshot.sessionHash ?? '') ||
      !['user', 'client', 'device'].includes(snapshot.principalType ?? '') ||
      !['sid', 'jti'].includes(snapshot.sessionKind ?? '') ||
      !Number.isSafeInteger(snapshot.authorizationVersion) ||
      (snapshot.authorizationVersion as number) < 0 ||
      !Number.isSafeInteger(snapshot.sessionVersion) ||
      (snapshot.sessionVersion as number) < 0 ||
      !Number.isSafeInteger(snapshot.issuedAt) ||
      !Number.isSafeInteger(snapshot.expiresAt) ||
      typeof snapshot.signature !== 'string'
    ) {
      throw new AuthorizationSnapshotRejectedError('snapshot_malformed');
    }
    return {
      ...(snapshot as SignedAuthorizationSnapshot),
      permissions,
      scopes,
    };
  }

  private assertVersionNotRevoked(snapshot: SignedAuthorizationSnapshot) {
    const floors = [
      this.tenantFloors.get(snapshot.tenantHash) ?? -1,
      this.principalFloors.get(
        `${snapshot.tenantHash}|${snapshot.principalHash}`,
      ) ?? -1,
      this.sessionFloors.get(
        `${snapshot.tenantHash}|${snapshot.sessionHash}`,
      ) ?? -1,
    ];
    if (floors.some((floor) => snapshot.authorizationVersion <= floor)) {
      throw new AuthorizationSnapshotRejectedError('snapshot_version_revoked');
    }
  }

  private assertSnapshotSignature(snapshot: SignedAuthorizationSnapshot) {
    const { signature, ...unsigned } = snapshot;
    const expected = createHmac('sha256', this.signingSecret)
      .update(canonicalAuthorizationSnapshot(unsigned), 'utf8')
      .digest();
    const supplied = decodeSignature(signature);
    if (
      !supplied ||
      supplied.length !== expected.length ||
      !timingSafeEqual(supplied, expected)
    ) {
      throw new AuthorizationSnapshotRejectedError(
        'snapshot_signature_invalid',
      );
    }
  }

  private verifyRevocationSignature(event: SignedAuthorizationRevocation) {
    const { signature, ...unsigned } = event;
    const expected = createHmac('sha256', this.signingSecret)
      .update(canonicalAuthorizationRevocation(unsigned), 'utf8')
      .digest();
    const supplied = decodeSignature(signature);
    return Boolean(
      supplied &&
        supplied.length === expected.length &&
        timingSafeEqual(supplied, expected),
    );
  }
}

export class IamCircuitBreaker {
  private failures = 0;
  private openedAt: number | null = null;

  constructor(
    private readonly threshold = 3,
    private readonly resetAfterMs = 2_000,
    private readonly now: () => number = Date.now,
  ) {}

  canRequest() {
    return (
      this.openedAt === null || this.now() - this.openedAt >= this.resetAfterMs
    );
  }

  recordSuccess() {
    this.failures = 0;
    this.openedAt = null;
  }

  recordFailure() {
    this.failures += 1;
    if (this.failures >= this.threshold) this.openedAt = this.now();
  }

  isOpen() {
    return !this.canRequest();
  }
}

export function canonicalAuthorizationSnapshot(
  snapshot: Omit<SignedAuthorizationSnapshot, 'signature'>,
) {
  return JSON.stringify({
    version: snapshot.version,
    algorithm: snapshot.algorithm,
    tenantHash: snapshot.tenantHash,
    principalType: snapshot.principalType,
    principalHash: snapshot.principalHash,
    sessionKind: snapshot.sessionKind,
    sessionHash: snapshot.sessionHash,
    permissions: snapshot.permissions,
    scopes: snapshot.scopes,
    authorizationVersion: snapshot.authorizationVersion,
    sessionVersion: snapshot.sessionVersion,
    issuedAt: snapshot.issuedAt,
    expiresAt: snapshot.expiresAt,
  });
}

export function canonicalAuthorizationRevocation(
  event: Omit<SignedAuthorizationRevocation, 'signature'>,
) {
  return JSON.stringify({
    eventId: event.eventId,
    type: event.type,
    tenantId: event.tenantId,
    issuedAt: event.issuedAt,
    authzVersion: event.authzVersion,
    ...(event.authorizationChange
      ? { authorizationChange: event.authorizationChange }
      : {}),
    ...(event.cameraIds ? { cameraIds: [...event.cameraIds].sort() } : {}),
    ...(event.sidHash ? { sidHash: event.sidHash } : {}),
    ...(event.jtiHash ? { jtiHash: event.jtiHash } : {}),
    ...(event.principalIdHash
      ? { principalIdHash: event.principalIdHash }
      : {}),
    reason: event.reason,
  });
}

export function opaqueAuthorizationHash(value: string) {
  return opaqueHash(value);
}

function parseRevocation(value: unknown): SignedAuthorizationRevocation | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const event = value as Partial<SignedAuthorizationRevocation>;
  if (
    typeof event.eventId !== 'string' ||
    ![
      'iam.live-reader.session-revoked.v1',
      'iam.live-reader.principal-authorization-invalidated.v1',
      'iam.live-reader.tenant-sessions-revoked.v1',
    ].includes(event.type ?? '') ||
    typeof event.tenantId !== 'string' ||
    !event.tenantId.trim() ||
    !Number.isSafeInteger(event.issuedAt) ||
    !Number.isSafeInteger(event.authzVersion) ||
    (event.authzVersion as number) < 0 ||
    typeof event.reason !== 'string' ||
    typeof event.signature !== 'string' ||
    (event.sidHash !== undefined && !HASH_RE.test(event.sidHash)) ||
    (event.jtiHash !== undefined && !HASH_RE.test(event.jtiHash)) ||
    (event.principalIdHash !== undefined &&
      !HASH_RE.test(event.principalIdHash)) ||
    (event.authorizationChange !== undefined &&
      !['reduction', 'expansion'].includes(event.authorizationChange)) ||
    (event.cameraIds !== undefined &&
      (!Array.isArray(event.cameraIds) ||
        event.cameraIds.some(
          (cameraId) => typeof cameraId !== 'string' || !cameraId.trim(),
        )))
  ) {
    return null;
  }
  if (
    event.type === 'iam.live-reader.session-revoked.v1' &&
    !event.sidHash &&
    !event.jtiHash
  ) {
    return null;
  }
  if (
    event.type === 'iam.live-reader.principal-authorization-invalidated.v1' &&
    !event.principalIdHash
  ) {
    return null;
  }
  return event as SignedAuthorizationRevocation;
}

function exactStringArray(value: unknown, reason: string): string[] {
  if (
    !Array.isArray(value) ||
    value.some((entry) => typeof entry !== 'string' || !entry.trim())
  ) {
    throw new AuthorizationSnapshotRejectedError(reason);
  }
  return value.map((entry) => entry.trim());
}

function normalizeStrings(value: string[]) {
  return [
    ...new Set(value.map((entry) => entry.trim()).filter(Boolean)),
  ].sort();
}

function sameStrings(left: string[], right: string[]) {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function cacheKey(binding: HashedBinding) {
  return [
    binding.command,
    binding.tenantHash,
    binding.principalType,
    binding.principalHash,
    binding.sessionKind,
    binding.sessionHash,
    String(binding.sessionVersion),
    opaqueHash(JSON.stringify(binding.scopes)),
  ].join('|');
}

function setFloor(map: Map<string, number>, key: string, version: number) {
  map.set(key, Math.max(map.get(key) ?? -1, version));
}

function opaqueHash(value: string) {
  return `sha256:${createHash('sha256').update(value, 'utf8').digest('hex')}`;
}

function decodeSignature(value: string): Buffer | null {
  try {
    return Buffer.from(value, 'base64url');
  } catch {
    return null;
  }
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
