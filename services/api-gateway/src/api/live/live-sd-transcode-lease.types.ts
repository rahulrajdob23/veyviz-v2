export type LiveSdTranscodeReleaseReason =
  | 'camera_changed'
  | 'route_changed'
  | 'page_unload'
  | 'tab_hidden_timeout'
  | 'playback_failed'
  | 'lease_owner_replaced';

export type LiveSdTranscodeLeaseState = 'active' | 'released' | 'missing';

export type LiveSdTranscodeLease = {
  leaseId: string;
  tenantId: string;
  agentId: string;
  cameraId: string;
  ownerSubject: string;
  principalType: 'user' | 'client' | 'device';
  surfaceId: string;
  tabId: string;
  idempotencyKey: string;
  expiresAt: number;
  createdAt: number;
  updatedAt: number;
};

export type LiveSdTranscodeLeaseCreateInput = {
  agentId: string;
  cameraId: string;
  ttlSec?: number;
  surfaceId?: string;
  tabId?: string;
  idempotencyKey?: string;
  reason?: string;
};

export type LiveSdTranscodeLeaseRenewInput = {
  ttlSec?: number;
  reason?: string;
};

export type LiveSdTranscodeLeaseReleaseInput = {
  reason?: LiveSdTranscodeReleaseReason | string;
};

export type LiveSdTranscodeLeaseAggregate = {
  activeLeaseCount: number;
  nextLeaseExpiresAt: number | null;
  leases: LiveSdTranscodeLease[];
};

export type LiveSdTranscodeLeaseResponse = {
  leaseId: string;
  state: LiveSdTranscodeLeaseState;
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
