export type ViewerSessionState = 'active' | 'termination_pending' | 'terminated';

export type ViewerLeaseClass = 'human' | 'machine';
export type ViewerClientSurface = 'web' | 'mobile' | 'machine';
export type ViewerTransportProtocol = 'rtsp' | 'webrtc';

export type ViewerCapacityLimits = {
  human: { perTenant: number; perSubject: number };
  machine: { perTenant: number; perSubject: number };
  surfaces: Record<ViewerClientSurface, { perSubject: number }>;
  tombstoneTtlMs: number;
};

export type ViewerSessionRecord = {
  mediaSessionId: string;
  tenantId: string;
  subjectHash: string;
  principalType: 'user' | 'client' | 'device';
  sidHash?: string;
  jtiHash?: string;
  grantJtiHash: string;
  admissionExpiresAt: number;
  leaseClass: ViewerLeaseClass;
  clientSurface: ViewerClientSurface;
  protocol: ViewerTransportProtocol;
  readerQuota?: number;
  renewalCount: number;
  renewedAt?: number;
  authorizationRevision?: number;
  agentId: string;
  cameraId: string;
  variant: string;
  path: string;
  state: ViewerSessionState;
  expiresAt: number;
  createdAt: number;
  updatedAt: number;
  terminationReason?: string;
  terminatedAt?: number;
};

export type RegisterViewerSessionInput = {
  tenantId: string;
  subjectHash: string;
  principalType: 'user' | 'client' | 'device';
  parentSidHash?: string;
  parentJtiHash?: string;
  authorizationRevision?: number;
  grantJti: string;
  expiresAt: number | string;
  agentId: string;
  cameraId: string;
  variant: string;
  path: string;
  protocol: ViewerTransportProtocol;
  clientSurface: ViewerClientSurface;
  readerQuota?: number;
  readerId: string;
};

export type RenewViewerSessionInput = {
  tenantId: string;
  subjectHash: string;
  readerId: string;
};

export type CloseViewerSessionInput = RenewViewerSessionInput;
export type ViewerSessionSelector =
  | { kind: 'sid'; tenantId: string; hash: string }
  | { kind: 'jti'; tenantId: string; hash: string }
  | { kind: 'subject'; tenantId: string; hash: string }
  | { kind: 'subject-camera'; tenantId: string; hash: string; cameraId: string }
  | { kind: 'tenant'; tenantId: string };

export type ViewerSecurityEvent = {
  eventId: string;
  type:
    | 'iam.live-reader.session-revoked.v1'
    | 'iam.live-reader.principal-authorization-invalidated.v1'
    | 'iam.live-reader.tenant-sessions-revoked.v1';
  tenantId: string;
  issuedAt: number;
  authzVersion: number;
  authorizationChange?: 'reduction' | 'expansion';
  sidHash?: string;
  jtiHash?: string;
  principalIdHash?: string;
  /**
   * A permission-reduction event can name the camera grants that were removed.
   * Omitting this remains compatible with an explicit whole-principal revocation,
   * but callers must not use omission for a mere permission expansion.
   */
  cameraIds?: string[];
  reason: string;
  signature: string;
};

export type ViewerSessionStore = {
  register(
    record: ViewerSessionRecord,
    limits: ViewerCapacityLimits,
  ): Promise<'created' | 'idempotent'>;
  get(mediaSessionId: string): Promise<ViewerSessionRecord | null>;
  listActive(limit: number): Promise<ViewerSessionRecord[]>;
  renew(
    mediaSessionId: string,
    tenantId: string,
    subjectHash: string,
    expiresAt: number,
    nowMs: number,
    tombstoneTtlMs: number,
  ): Promise<ViewerSessionRecord | null>;
  list(selector: ViewerSessionSelector, limit: number): Promise<ViewerSessionRecord[]>;
  listDue(nowMs: number, limit: number): Promise<ViewerSessionRecord[]>;
  markTerminationPending(
    mediaSessionId: string,
    tenantId: string,
    reason: string,
    nowMs: number,
  ): Promise<ViewerSessionRecord | null>;
  markTerminated(
    mediaSessionId: string,
    tenantId: string,
    reason: string,
    nowMs: number,
    tombstoneTtlMs: number,
  ): Promise<void>;
  acquireKickLock(mediaSessionId: string, owner: string, ttlMs: number): Promise<boolean>;
  releaseKickLock(mediaSessionId: string, owner: string): Promise<void>;
  claimSecurityEvent(
    event: ViewerSecurityEvent,
    retentionMs: number,
  ): Promise<'claimed' | 'duplicate' | 'stale'>;
  noteUntrackedSession(
    mediaSessionId: string,
    nowMs: number,
    graceMs: number,
    requiredPasses: number,
    rolloutEpoch?: string,
    correlationId?: string,
  ): Promise<boolean>;
  /** Cursor pagination makes large revocations exhaustive without a single huge Redis read. */
  listPage?(
    selector: ViewerSessionSelector,
    cursor: string | undefined,
    limit: number,
  ): Promise<{ records: ViewerSessionRecord[]; cursor?: string }>;
};

export class ViewerAuthorityError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfterSec?: number;

  constructor(status: number, message: string, code: string, retryAfterSec?: number) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfterSec = retryAfterSec;
  }
}
