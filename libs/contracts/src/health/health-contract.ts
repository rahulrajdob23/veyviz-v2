export const HEALTH_LIVE_PATH = '/health/live' as const;
export const HEALTH_READY_PATH = '/health/ready' as const;
export const HEALTH_DEEP_PATH = '/health/deep' as const;

export const HEALTH_LIVE_COMMAND = 'health.live' as const;
export const HEALTH_READY_COMMAND = 'health.ready' as const;
export const HEALTH_DEEP_COMMAND = 'health.deep' as const;

export const HEALTH_SCHEMA_VERSION = 'veyviz.health.v1' as const;

export type HealthCheckKind = 'live' | 'ready' | 'deep';
export type HealthStatus = 'pass' | 'warn' | 'fail';
export type HealthDependencyCriticality = 'required' | 'optional';
export type HealthProbeMode = 'none' | 'synthetic' | 'metadata-only';

export type HealthServiceId =
  | 'api-gateway'
  | 'reports'
  | 'alerts'
  | 'recordings'
  | 'analytics'
  | 'topology'
  | 'watchlist'
  | 'forensics'
  | 'lpr'
  | 'operations-ledger'
  | 'device-identity'
  | 'runtime-config';

export type HealthSafeMetadataKey =
  | 'dependency'
  | 'provider'
  | 'mode'
  | 'region'
  | 'cluster'
  | 'version'
  | 'pendingCount'
  | 'maxAttempts'
  | 'oldestPendingSeconds'
  | 'staleAfterSeconds'
  // How old the value a check is reporting on is, in seconds. Additive: no existing check emits it.
  | 'ageSeconds';

export type HealthSafeMetadata = Partial<Record<HealthSafeMetadataKey, string | number | boolean>>;

export interface HealthTenantSafety {
  readonly probeMode: HealthProbeMode;
  readonly tenantDataExposed: false;
  readonly tenantAuthorizationBypassed: false;
  readonly crossTenantVisibilityClaimed: false;
}

export interface HealthExternalContractSafety {
  readonly externalContractsChanged: false;
  readonly serviceClientSecretsExposed: false;
  readonly redisCredentialsExposed: false;
  readonly mtlsMaterialExposed: false;
  readonly internalTokensExposed: false;
}

export interface HealthCheckResult {
  readonly name: string;
  readonly status: HealthStatus;
  readonly criticality: HealthDependencyCriticality;
  readonly durationMs?: number;
  readonly reasonCode?: string;
  readonly metadata?: HealthSafeMetadata;
}

export interface HealthResponse {
  readonly schemaVersion: typeof HEALTH_SCHEMA_VERSION;
  readonly serviceId: HealthServiceId;
  readonly kind: HealthCheckKind;
  readonly status: HealthStatus;
  readonly checkedAt: string;
  readonly durationMs: number;
  readonly tenantSafety: HealthTenantSafety;
  readonly externalContractSafety: HealthExternalContractSafety;
  readonly checks: readonly HealthCheckResult[];
}

export const HEALTH_HTTP_PATHS = [HEALTH_LIVE_PATH, HEALTH_READY_PATH, HEALTH_DEEP_PATH] as const;

export const HEALTH_TCP_COMMANDS = [
  HEALTH_LIVE_COMMAND,
  HEALTH_READY_COMMAND,
  HEALTH_DEEP_COMMAND,
] as const;

export const HEALTH_SERVICE_IDS = [
  'api-gateway',
  'reports',
  'alerts',
  'recordings',
  'analytics',
  'topology',
  'watchlist',
  'forensics',
  'lpr',
  'operations-ledger',
  'device-identity',
  'runtime-config',
] as const;
