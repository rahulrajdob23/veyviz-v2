export type RuntimeConfigTarget = 'acl' | 'processor' | 'transcoder';

export type RuntimeConfigMode = 'shadow' | 'enforce' | 'suspend';

export type RuntimeConfigTargetState =
  | 'Pending'
  | 'Rendering'
  | 'ShadowDiff'
  | 'Applied'
  | 'Degraded'
  | 'Suspended';

export interface RuntimeConfigDevice {
  tenantId?: string | null;
  deviceId?: string | null;
  mqttIdentityEnabled?: boolean | null;
}

export interface RuntimeConfigAgentBinding {
  tenantId?: string | null;
  deviceId?: string | null;
  agentId?: string | null;
}

export interface RuntimeConfigCameraBinding {
  tenantId?: string | null;
  deviceId?: string | null;
  cameraId?: string | null;
  agentId?: string | null;
}

export interface RuntimeConfigCamera {
  tenantId?: string | null;
  id?: string | null;
  cameraId?: string | null;
  agentId?: string | null;
  permitted?: boolean | null;
  siteArchived?: boolean;
  sdPath?: string | null;
  streamPolicy?: {
    sdEnabled?: boolean | null;
    sdMode?: 'always' | 'on_demand' | null;
    aiHdEnabled?: boolean | null;
    version?: number | null;
    updatedAt?: number | null;
    updatedBy?: string | null;
  } | null;
}

export interface RuntimeConfigTopologySnapshot {
  aiWakeAssociations?: RuntimeConfigAiWakeAssociation[];
  devices?: RuntimeConfigDevice[];
  agentBindings?: RuntimeConfigAgentBinding[];
  cameraBindings?: RuntimeConfigCameraBinding[];
  cameras?: RuntimeConfigCamera[];
}

/** Structural projection from the current Device Identity authority, with no secrets or job data. */
export interface RuntimeConfigAiWakeAssociation {
  family?: 'topology' | 'watchlist';
  tenantId: string;
  connectorDeviceId: string;
  connectorAgentId: string;
  serviceClientId: string;
  associationVersion: number;
  enabled: true;
}

export interface MqttAclRule {
  access: 'read' | 'write';
  topic: string;
}

export interface MqttAclSummaryEntry {
  kind: 'device' | 'internal';
  tenantId?: string;
  principal: string;
  topics: number;
}

export interface RenderResult<TSummary> {
  text: string;
  summary: TSummary;
}

export interface ProcessorCameraManifestItem {
  tenantId: string;
  agentId: string;
  cameraId: string;
  sdPath: string;
}

export interface LiveTranscoderManifestItem {
  tenantId: string;
  agentId: string;
  cameraId: string;
  sourcePath: string;
  targetPath: string;
}

export interface RuntimeConfigRenderOptions {
  internalUsers?: string[];
  internalAclMode?: string | null;
  internalAclStrict?: string | boolean | null;
  bridgeUser?: string | null;
  signalingUser?: string | null;
  processorUser?: string | null;
  sdPathTemplate?: string | null;
  sourcePathTemplate?: string | null;
  targetPathTemplate?: string | null;
  sdH264Enabled?: boolean | null;
  sdH264SourcePathTemplate?: string | null;
  sdH264TargetPathTemplate?: string | null;
}

export interface RuntimeConfigRequest {
  generation: number;
  targets: RuntimeConfigTarget[];
  requestedAt: string;
  requestedByActions: string[];
  mode: RuntimeConfigMode;
}

export interface RuntimeConfigTargetStatus {
  state: RuntimeConfigTargetState;
  hash?: string;
  message?: string;
  lastAppliedAt?: string;
}

export interface RuntimeConfigCondition {
  type: string;
  status: 'True' | 'False' | 'Unknown';
  reason: string;
  message?: string;
}

export interface RuntimeConfigStatus {
  observedGeneration: number;
  appliedGeneration: number;
  mode: RuntimeConfigMode;
  lastReconcileAt: string;
  targets: Partial<Record<RuntimeConfigTarget, RuntimeConfigTargetStatus>>;
  conditions: RuntimeConfigCondition[];
}

export interface RuntimeConfigMapRef {
  name: string;
  key: string;
}

export interface GeneratedRuntimeConfigMap {
  name: string;
  data: Record<string, string>;
  annotations: Record<string, string>;
}
