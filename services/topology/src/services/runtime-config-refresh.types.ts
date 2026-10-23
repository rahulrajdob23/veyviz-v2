import type { TenantPurgeResult } from '@veyviz/contracts';

export const RUNTIME_CONFIG_GLOBAL_STATE_ID = 'global';

export const RUNTIME_CONFIG_REFRESH_SERVICE_OPTIONS = 'RUNTIME_CONFIG_REFRESH_SERVICE_OPTIONS';

export const RUNTIME_CONFIG_REFRESH_TARGETS = ['acl', 'processor', 'transcoder'] as const;

export type RuntimeConfigRefreshTarget = (typeof RUNTIME_CONFIG_REFRESH_TARGETS)[number];

export type RuntimeConfigRefreshMode = 'shadow' | 'enforce' | 'suspend';

export type RuntimeConfigTargetApplyState =
  | 'Pending'
  | 'Rendering'
  | 'ShadowDiff'
  | 'Applied'
  | 'Degraded'
  | 'Suspended';

export type RuntimeConfigTargetStatus = {
  state: RuntimeConfigTargetApplyState;
  hash?: string;
  lastAppliedAt?: string;
  reason?: string;
  message?: string;
};

export type RuntimeConfigStatusCondition = {
  type: string;
  status: string;
  reason?: string;
  message?: string;
};

export type RuntimeConfigRefreshStateSnapshot = {
  id: string;
  aclPending: boolean;
  processorPending: boolean;
  transcoderPending: boolean;
  requestedAt?: Date;
  requestedByActions: string[];
  generation: number;
  appliedGeneration: number;
  inProgress: boolean;
  lastSuccessAt?: Date;
  lastFailureAt?: Date;
  lastFailureReason?: string;
  mode?: RuntimeConfigRefreshMode;
  targetStates?: Partial<Record<RuntimeConfigRefreshTarget, RuntimeConfigTargetStatus>>;
  conditions?: RuntimeConfigStatusCondition[];
};

export type RuntimeConfigRefreshStatusConfigMap = {
  observedGeneration?: number;
  appliedGeneration?: number;
  mode?: RuntimeConfigRefreshMode;
  targets?: Partial<Record<RuntimeConfigRefreshTarget, RuntimeConfigTargetStatus>>;
  conditions?: RuntimeConfigStatusCondition[];
};

export type RuntimeConfigTopologySnapshotEnvelope = {
  tenantId: string;
  version: number;
  sourceEventId: string;
  observedAt: string;
  snapshot: {
    aiWakeAssociations?: Array<Record<string, unknown> & { tenantId: string }>;
    devices?: Array<Record<string, unknown> & { tenantId: string }>;
    agentBindings?: Array<Record<string, unknown> & { tenantId: string }>;
    cameraBindings?: Array<Record<string, unknown> & { tenantId: string }>;
    cameras?: Array<Record<string, unknown> & { tenantId: string }>;
  };
};

export interface RuntimeConfigRefreshBackend {
  requestRefresh(
    targets: RuntimeConfigRefreshTarget[],
    action: string,
    requestId?: string,
  ): Promise<RuntimeConfigRefreshStateSnapshot>;
  getState(forceFresh?: boolean): Promise<RuntimeConfigRefreshStateSnapshot>;
  waitForAppliedGeneration(
    targets: RuntimeConfigRefreshTarget[],
    generation: number,
    timeoutMs?: number,
  ): Promise<RuntimeConfigRefreshStateSnapshot>;
  publishTopologySnapshot?(
    input: RuntimeConfigTopologySnapshotEnvelope,
  ): Promise<{ idempotent?: boolean; version?: number }>;
  /**
   * The runtime-config half of `topology.tenant.purge`. See `tenant-purge.service.ts` for why the
   * runtime-config store is emptied through topology rather than by a purge command of its own.
   *
   * Returns the owner's own `TenantPurgeResult`, unedited: the counts belong to the runtime-config
   * store and topology relays them rather than restating them. Optional like
   * `publishTopologySnapshot`, so a test backend that only cares about refreshes stays small.
   */
  purgeTenant?(tenantId: string): Promise<TenantPurgeResult>;
  confirmCameraWithdrawal?(tenantId: string, cameraIds: string[]): Promise<boolean>;
}

export type RuntimeConfigRefreshServiceOptions = {
  ownerBackend?: RuntimeConfigRefreshBackend;
};

export function normalizeRuntimeConfigRefreshTargets(targets: RuntimeConfigRefreshTarget[]) {
  return Array.from(
    new Set(
      targets.filter((target): target is RuntimeConfigRefreshTarget =>
        RUNTIME_CONFIG_REFRESH_TARGETS.includes(target),
      ),
    ),
  );
}

export function normalizeRuntimeConfigRefreshAction(action: string) {
  return typeof action === 'string' && action.trim() ? action.trim() : 'unknown';
}
