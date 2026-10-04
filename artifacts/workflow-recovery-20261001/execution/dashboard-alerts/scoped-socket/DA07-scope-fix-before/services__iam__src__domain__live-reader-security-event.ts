import { createHash, randomUUID } from 'node:crypto';

export const IAM_LIVE_READER_SECURITY_EVENT_VERSION = 1 as const;

export const IAM_LIVE_READER_SECURITY_EVENT_TYPES = [
  'iam.live-reader.session-revoked.v1',
  'iam.live-reader.principal-authorization-invalidated.v1',
  'iam.live-reader.tenant-sessions-revoked.v1',
] as const;

export type LiveReaderSecurityEventType =
  (typeof IAM_LIVE_READER_SECURITY_EVENT_TYPES)[number];

export type LiveReaderPrincipalType = 'user' | 'client' | 'device';
export type LiveReaderAuthorizationChange = 'reduction' | 'expansion';

export type LiveReaderSecurityEvent = {
  version: typeof IAM_LIVE_READER_SECURITY_EVENT_VERSION;
  eventId: string;
  type: LiveReaderSecurityEventType;
  tenantId: string;
  occurredAt: string;
  authzVersion: number;
  reason: string;
  principalType?: LiveReaderPrincipalType;
  principalIdHash?: string;
  sidHash?: string;
  jtiHash?: string;
  authorizationChange?: LiveReaderAuthorizationChange;
  cameraIds?: string[];
};

export type NewLiveReaderSecurityEvent = Omit<
  LiveReaderSecurityEvent,
  'version' | 'eventId' | 'occurredAt' | 'authzVersion'
> & {
  occurredAt?: Date;
  eventId?: string;
  authzVersion?: number;
};

const SAFE_REASON_RE = /^[a-z0-9][a-z0-9._:-]{0,95}$/;
const SHA256_RE = /^sha256:[a-f0-9]{64}$/;
let lastGeneratedAuthzVersion = 0;

export function buildLiveReaderSecurityEvent(
  input: NewLiveReaderSecurityEvent,
): LiveReaderSecurityEvent {
  const tenantId = requiredIdentifier(input.tenantId, 'tenantId');
  const reason = requiredReason(input.reason);
  const occurredAt = input.occurredAt ?? new Date();
  const authzVersion =
    input.authzVersion ?? nextGeneratedAuthzVersion(occurredAt.getTime());
  if (!Number.isSafeInteger(authzVersion) || authzVersion < 0) {
    throw new Error('authzVersion must be a non-negative safe integer');
  }

  const event: LiveReaderSecurityEvent = {
    version: IAM_LIVE_READER_SECURITY_EVENT_VERSION,
    eventId: input.eventId?.trim() || randomUUID(),
    type: input.type,
    tenantId,
    occurredAt: occurredAt.toISOString(),
    authzVersion,
    reason,
    ...(input.principalType ? { principalType: input.principalType } : {}),
    ...(input.principalIdHash
      ? { principalIdHash: requiredOpaqueHash(input.principalIdHash, 'principalIdHash') }
      : {}),
    ...(input.sidHash ? { sidHash: requiredOpaqueHash(input.sidHash, 'sidHash') } : {}),
    ...(input.jtiHash ? { jtiHash: requiredOpaqueHash(input.jtiHash, 'jtiHash') } : {}),
    ...(input.type === 'iam.live-reader.principal-authorization-invalidated.v1'
      ? {
          authorizationChange: input.authorizationChange ?? 'reduction',
          ...(input.cameraIds ? { cameraIds: cameraScope(input.cameraIds) } : {}),
        }
      : {}),
  };

  if (event.type === 'iam.live-reader.session-revoked.v1' && !event.sidHash && !event.jtiHash) {
    throw new Error('session-revoked requires sidHash or jtiHash');
  }
  if (
    event.type === 'iam.live-reader.principal-authorization-invalidated.v1' &&
    (!event.principalType || !event.principalIdHash)
  ) {
    throw new Error('principal-authorization-invalidated requires principalType and principalIdHash');
  }
  if (
    event.type === 'iam.live-reader.tenant-sessions-revoked.v1' &&
    (event.principalType ||
      event.principalIdHash ||
      event.sidHash ||
      event.jtiHash ||
      event.authorizationChange ||
      event.cameraIds)
  ) {
    throw new Error('tenant-sessions-revoked cannot carry principal or session identifiers');
  }
  if (
    event.type !== 'iam.live-reader.principal-authorization-invalidated.v1' &&
    (input.authorizationChange || input.cameraIds)
  ) {
    throw new Error('authorization change scope is limited to principal invalidation events');
  }
  return event;
}

function nextGeneratedAuthzVersion(candidate: number) {
  // Multiple authorization mutations can commit inside the same millisecond.
  // Keep locally-created versions strictly monotonic; the consumer also
  // accepts distinct event ids at an equal version so multiple IAM replicas
  // cannot lose a valid reduction solely because their clocks tie.
  lastGeneratedAuthzVersion = Math.max(candidate, lastGeneratedAuthzVersion + 1);
  return lastGeneratedAuthzVersion;
}

export function opaqueSecurityHash(value: string): string {
  const normalized = value.trim();
  if (!normalized) throw new Error('identifier is required');
  return `sha256:${createHash('sha256').update(normalized, 'utf8').digest('hex')}`;
}

export function assertSafeLiveReaderSecurityEvent(event: LiveReaderSecurityEvent): void {
  buildLiveReaderSecurityEvent({
    ...event,
    occurredAt: new Date(event.occurredAt),
  });
  const serialized = JSON.stringify(event);
  if (/\"(?:sid|jti|token|accessToken|refreshToken)\"\s*:/i.test(serialized)) {
    throw new Error('security event contains a forbidden raw credential field');
  }
}

function requiredIdentifier(value: string, field: string): string {
  const normalized = value?.trim();
  if (!normalized || normalized.length > 160) throw new Error(`${field} is invalid`);
  return normalized;
}

function requiredReason(value: string): string {
  const normalized = value?.trim().toLowerCase();
  if (!normalized || !SAFE_REASON_RE.test(normalized)) {
    throw new Error('reason is invalid');
  }
  return normalized;
}

function requiredOpaqueHash(value: string, field: string): string {
  const normalized = value.trim();
  if (!SHA256_RE.test(normalized)) throw new Error(`${field} must be a sha256 opaque hash`);
  return normalized;
}

function cameraScope(values: string[]): string[] {
  if (!Array.isArray(values) || values.length > 2_000) {
    throw new Error('cameraIds is invalid');
  }
  return [...new Set(values.map((value) => requiredIdentifier(value, 'cameraId')))].sort();
}
