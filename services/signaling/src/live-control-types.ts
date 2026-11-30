export type LivePrincipalType = 'user' | 'client' | 'device';
export type LiveLeaseKind = 'hd' | 'sd_h264' | 'sd_viewer';
export type LiveHdPurpose =
  | 'active_playback'
  | 'warm_visible'
  | 'warm_focused'
  | 'warm_fullscreen'
  | 'legacy';
export type LiveHdWarmLevel = 'source' | 'hevc';

export type LiveControlLease = {
  leaseId: string;
  kind: LiveLeaseKind;
  tenantId: string;
  agentId: string;
  cameraId: string;
  ownerSubject: string;
  principalType: LivePrincipalType;
  surfaceId: string;
  tabId: string;
  idempotencyKey: string;
  cloudActive?: boolean;
  purpose?: LiveHdPurpose;
  targetWarmLevel?: LiveHdWarmLevel;
  expiresAt: number;
  createdAt: number;
  updatedAt: number;
};

export type LiveControlIdentity = {
  tenantId: string;
  ownerSubject: string;
  principalType: LivePrincipalType;
};

export type TranscoderTargetClaim = {
  targetPath: string;
  ownerId: string;
  claimId: string;
  fence: number;
  expiresAt: number;
  acquired: boolean;
};

export type LiveHdLeaseResponse = {
  leaseId: string;
  state: 'active' | 'released' | 'missing';
  agentId: string;
  cameraId: string;
  expiresAt: string;
  renewAfterMs: number;
  activeLeaseCount: number;
  warmLeaseCount: number;
  connectorDesired: boolean;
  controlSent: boolean;
  playback: {
    sourceVariant: 'hd_source';
    targetVariant: 'hd_hevc';
    sourcePath: string;
    targetPath: string;
  };
};

export type LiveSdLeaseResponse = {
  leaseId: string;
  state: 'active' | 'released' | 'missing';
  agentId: string;
  cameraId: string;
  expiresAt: string;
  renewAfterMs: number;
  activeLeaseCount: number;
  playback: {
    sourceVariant: 'sd';
    targetVariant: 'sd_h264';
    sourcePath: string;
    targetPath: string;
  };
};

export interface LiveControlStore {
  getLease(
    kind: LiveLeaseKind,
    tenantId: string,
    leaseId: string,
  ): Promise<LiveControlLease | null>;
  setLease(lease: LiveControlLease): Promise<void>;
  refreshViewerLease(lease: LiveControlLease): Promise<boolean>;
  deleteLease(kind: LiveLeaseKind, tenantId: string, leaseId: string): Promise<void>;
  getIdempotentLeaseId(
    kind: LiveLeaseKind,
    tenantId: string,
    ownerSubject: string,
    key: string,
  ): Promise<string | null>;
  claimIdempotentLeaseId(
    kind: LiveLeaseKind,
    tenantId: string,
    ownerSubject: string,
    key: string,
    leaseId: string,
    expiresAt: number,
  ): Promise<string>;
  setIdempotentLeaseId(
    kind: LiveLeaseKind,
    tenantId: string,
    ownerSubject: string,
    key: string,
    leaseId: string,
    expiresAt: number,
  ): Promise<void>;
  addCameraLease(lease: LiveControlLease): Promise<void>;
  removeCameraLease(lease: LiveControlLease): Promise<void>;
  pruneCameraLeases(
    kind: LiveLeaseKind,
    tenantId: string,
    agentId: string,
    cameraId: string,
    nowMs: number,
  ): Promise<void>;
  listCameraLeaseIds(
    kind: LiveLeaseKind,
    tenantId: string,
    agentId: string,
    cameraId: string,
    nowMs: number,
  ): Promise<string[]>;
  claimTranscoderTarget(
    targetPath: string,
    ownerId: string,
    candidateClaimId: string,
    ttlMs: number,
    nowMs: number,
  ): Promise<TranscoderTargetClaim | null>;
  getTranscoderTargetClaim(targetPath: string): Promise<TranscoderTargetClaim | null>;
  releaseTranscoderTarget(targetPath: string, ownerId: string, claimId: string): Promise<boolean>;
}
