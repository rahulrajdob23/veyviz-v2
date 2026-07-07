export const LIVE_HD_LEASE_STORE = Symbol('LIVE_HD_LEASE_STORE');
export const LIVE_HD_LEASE_NOW = Symbol('LIVE_HD_LEASE_NOW');

export type LiveHdLeasePurpose =
  | 'active_playback'
  | 'warm_visible'
  | 'warm_focused'
  | 'warm_fullscreen'
  | 'legacy';

export type LiveHdTargetWarmLevel = 'source' | 'hevc';

export type LiveHdReleaseReason =
  | 'user_selected_sd'
  | 'camera_changed'
  | 'fullscreen_closed'
  | 'route_changed'
  | 'page_unload'
  | 'tab_hidden_timeout'
  | 'playback_failed'
  | 'lease_owner_replaced';

export type LiveHdLeaseState = 'active' | 'released' | 'missing';

export type LiveHdLease = {
  leaseId: string;
  tenantId: string;
  agentId: string;
  cameraId: string;
  ownerSubject: string;
  principalType: 'user' | 'client' | 'device';
  surfaceId: string;
  tabId: string;
  idempotencyKey: string;
  purpose: LiveHdLeasePurpose;
  targetWarmLevel: LiveHdTargetWarmLevel;
  expiresAt: number;
  createdAt: number;
  updatedAt: number;
};

export type LiveHdLeaseCreateInput = {
  agentId: string;
  cameraId: string;
  ttlSec?: number;
  surfaceId?: string;
  tabId?: string;
  idempotencyKey?: string;
  purpose?: LiveHdLeasePurpose;
  targetWarmLevel?: LiveHdTargetWarmLevel;
  reason?: string;
};

export type LiveHdLeaseRenewInput = {
  ttlSec?: number;
  reason?: string;
};

export type LiveHdLeaseReleaseInput = {
  reason?: LiveHdReleaseReason | string;
};

export type LiveHdLeaseAggregate = {
  activeLeaseCount: number;
  warmLeaseCount: number;
  connectorDesired: boolean;
  desiredWarmLevel: LiveHdTargetWarmLevel | 'none';
  nextLeaseExpiresAt: number | null;
  leases: LiveHdLease[];
};

export type LiveHdLeaseResponse = {
  leaseId: string;
  state: LiveHdLeaseState;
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

export type LiveHdStatusResponse = {
  viewerHd: {
    state:
      | 'cold'
      | 'warming_source'
      | 'waiting_for_hd_source'
      | 'probing_hd_source'
      | 'transcoding'
      | 'hd_hevc_ready'
      | 'hd_source_unavailable'
      | 'hd_source_stopped'
      | 'hd_hevc_unavailable'
      | 'transcoder_failed'
      | 'mediamtx_control_unavailable';
    activeLeaseCount: number;
    warmLeaseCount: number;
    connectorDesired: boolean;
    desiredWarmLevel: LiveHdTargetWarmLevel | 'none';
    nextLeaseExpiresAt: string | null;
    hdSource: {
      path: string;
      ready: boolean;
    };
    hdHevc: {
      path: string;
      ready: boolean;
    };
    failureReason: string;
  };
};

export interface LiveHdLeaseStore {
  getLease(tenantId: string, leaseId: string): Promise<LiveHdLease | null>;
  setLease(lease: LiveHdLease): Promise<void>;
  deleteLease(tenantId: string, leaseId: string): Promise<void>;
  getIdempotentLeaseId(
    tenantId: string,
    ownerSubject: string,
    key: string,
  ): Promise<string | null>;
  setIdempotentLeaseId(
    tenantId: string,
    ownerSubject: string,
    key: string,
    leaseId: string,
    expiresAt: number,
  ): Promise<void>;
  addCameraLease(lease: LiveHdLease): Promise<void>;
  removeCameraLease(
    tenantId: string,
    agentId: string,
    cameraId: string,
    leaseId: string,
  ): Promise<void>;
  pruneCameraLeases(
    tenantId: string,
    agentId: string,
    cameraId: string,
    nowMs: number,
  ): Promise<void>;
  listCameraLeaseIds(
    tenantId: string,
    agentId: string,
    cameraId: string,
  ): Promise<string[]>;
}
