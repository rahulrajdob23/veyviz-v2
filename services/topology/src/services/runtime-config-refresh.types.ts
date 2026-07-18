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

export type RuntimeConfigRefreshRequestConfigMap = {
  generation: number;
  targets: RuntimeConfigRefreshTarget[];
  requestedAt: string;
  requestedByActions: string[];
  mode: RuntimeConfigRefreshMode;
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
    devices?: Array<Record<string, unknown> & { tenantId: string }>;
    agentBindings?: Array<Record<string, unknown> & { tenantId: string }>;
    cameraBindings?: Array<Record<string, unknown> & { tenantId: string }>;
    cameras?: Array<Record<string, unknown> & { tenantId: string }>;
  };
};

export type RuntimeConfigK8sConfigMap = {
  data?: Record<string, string>;
  metadata?: {
    name?: string;
    namespace?: string;
    resourceVersion?: string;
  };
};

export interface RuntimeConfigK8sConfigMapClient {
  readConfigMap(name: string, namespace: string): Promise<RuntimeConfigK8sConfigMap | undefined>;
  upsertConfigMapData(name: string, namespace: string, data: Record<string, string>): Promise<void>;
}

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
