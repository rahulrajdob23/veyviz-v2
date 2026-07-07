export const SERVICE_PACK_STATES = ['deployed', 'shared-reference', 'omitted'] as const;
export const SERVICE_PACK_PLACEMENTS = ['shared', 'tenant-dedicated'] as const;

export type ServicePackState = (typeof SERVICE_PACK_STATES)[number];
export type ServicePackPlacement = (typeof SERVICE_PACK_PLACEMENTS)[number];

export interface ServicePackCatalogEntry {
  id: string;
  version: string;
  services: readonly string[];
  allowedPlacements: readonly ServicePackPlacement[];
  sharedDependencies: readonly string[];
  tenantDedicatedResources: readonly string[];
  validationChecks: readonly string[];
  sharedReferenceAllowed: boolean;
}

export const SERVICE_PACK_CATALOG = [
  {
    id: 'platform-core',
    version: 'v1',
    services: ['web', 'api-gateway-core', 'topology-service', 'keycloak'],
    allowedPlacements: ['shared', 'tenant-dedicated'],
    sharedDependencies: ['managed-mongo', 'managed-redis', 'cloud-sql-keycloak'],
    tenantDedicatedResources: ['keycloak-realm', 'tenant-host-routing', 'tenant-secret-refs'],
    validationChecks: ['workload-identity-enabled', 'secret-manager-enabled'],
    sharedReferenceAllowed: true,
  },
  {
    id: 'integrations',
    version: 'v1',
    services: ['integration-dispatcher'],
    allowedPlacements: ['shared', 'tenant-dedicated'],
    sharedDependencies: ['managed-mongo', 'managed-redis', 'approved-webhook-egress'],
    tenantDedicatedResources: [
      'tenant-webhook-egress-allowlist',
      'tenant-secret-refs',
      'tenant-network-policy',
    ],
    validationChecks: [
      'integrations-capability-enabled',
      'webhook-egress-default-deny',
      'redis-watchlist-stream-transient-only',
    ],
    sharedReferenceAllowed: true,
  },
  {
    id: 'dashboard',
    version: 'v1',
    services: [
      'web',
      'api-gateway-core',
      'topology-service',
      'alerts-service',
      'analytics-service',
    ],
    allowedPlacements: ['shared', 'tenant-dedicated'],
    sharedDependencies: ['managed-mongo', 'managed-redis'],
    tenantDedicatedResources: ['tenant-menu-projection', 'tenant-route-guards'],
    validationChecks: ['menu-projection-capability-backed'],
    sharedReferenceAllowed: true,
  },
  {
    id: 'alerts',
    version: 'v1',
    services: ['api-gateway-alerts', 'alerts-service'],
    allowedPlacements: ['shared', 'tenant-dedicated'],
    sharedDependencies: ['managed-mongo', 'managed-redis', 'gcs-alerts'],
    tenantDedicatedResources: ['alert-policy-scope', 'tenant-alert-stream-scope'],
    validationChecks: ['alerts-capability-enabled'],
    sharedReferenceAllowed: true,
  },
  {
    id: 'live-video',
    version: 'v1',
    services: ['signaling', 'mqtt-bridge', 'vernemq', 'mediamtx', 'turn', 'live-transcoder'],
    allowedPlacements: ['shared', 'tenant-dedicated'],
    sharedDependencies: ['managed-redis'],
    tenantDedicatedResources: ['media-namespace-policy', 'tenant-device-route-scope'],
    validationChecks: ['media-plane-connectivity-mode-supported'],
    sharedReferenceAllowed: true,
  },
  {
    id: 'recordings',
    version: 'v1',
    services: ['recordings-service', 'mediamtx'],
    allowedPlacements: ['shared', 'tenant-dedicated'],
    sharedDependencies: ['gcs-recordings', 'managed-mongo'],
    tenantDedicatedResources: ['recording-prefix-scope', 'recording-retention-policy'],
    validationChecks: ['recording-storage-scope-present'],
    sharedReferenceAllowed: true,
  },
  {
    id: 'site-topology',
    version: 'v1',
    services: ['topology-service', 'mqtt-bridge', 'vernemq', 'mediamtx'],
    allowedPlacements: ['shared', 'tenant-dedicated'],
    sharedDependencies: ['managed-mongo', 'managed-redis'],
    tenantDedicatedResources: ['tenant-inventory-scope'],
    validationChecks: ['topology-scope-present'],
    sharedReferenceAllowed: true,
  },
  {
    id: 'analytics',
    version: 'v1',
    services: ['analytics-service'],
    allowedPlacements: ['shared', 'tenant-dedicated'],
    sharedDependencies: ['managed-mongo', 'managed-redis'],
    tenantDedicatedResources: ['analytics-query-scope'],
    validationChecks: ['analytics-redis-not-durable-truth'],
    sharedReferenceAllowed: true,
  },
  {
    id: 'lnpr',
    version: 'v1',
    services: ['analytics-service', 'alerts-service'],
    allowedPlacements: ['shared', 'tenant-dedicated'],
    sharedDependencies: ['managed-redis', 'managed-mongo'],
    tenantDedicatedResources: ['lnpr-stream-scope', 'lnpr-policy-scope'],
    validationChecks: ['lnpr-capability-enabled', 'lnpr-machine-auth-separated'],
    sharedReferenceAllowed: true,
  },
  {
    id: 'watchlist',
    version: 'v1',
    services: ['watchlist-service', 'alerts-service'],
    allowedPlacements: ['shared', 'tenant-dedicated'],
    sharedDependencies: ['managed-mongo', 'gcs-watchlist'],
    tenantDedicatedResources: ['watchlist-policy-scope'],
    validationChecks: ['watchlist-capability-enabled'],
    sharedReferenceAllowed: true,
  },
  {
    id: 'forensics',
    version: 'v1',
    services: ['forensics-service', 'processor-adapter', 'watchlist-service', 'recordings-service'],
    allowedPlacements: ['shared', 'tenant-dedicated'],
    sharedDependencies: ['cloud-sql-forensics', 'gcs-forensics', 'managed-mongo'],
    tenantDedicatedResources: ['forensics-case-scope', 'forensics-callback-scope'],
    validationChecks: ['forensics-capability-enabled'],
    sharedReferenceAllowed: true,
  },
  {
    id: 'reports',
    version: 'v1',
    services: ['reports-service', 'clamav'],
    allowedPlacements: ['shared', 'tenant-dedicated'],
    sharedDependencies: ['gcs-reports', 'managed-mongo'],
    tenantDedicatedResources: ['report-job-scope', 'report-upload-scope'],
    validationChecks: ['reports-capability-enabled'],
    sharedReferenceAllowed: true,
  },
  {
    id: 'admin-iam',
    version: 'v1',
    services: ['topology-service', 'api-gateway-core', 'keycloak'],
    allowedPlacements: ['shared', 'tenant-dedicated'],
    sharedDependencies: ['cloud-sql-keycloak', 'managed-mongo'],
    tenantDedicatedResources: ['keycloak-realm', 'tenant-iam-bindings'],
    validationChecks: ['human-auth-realm-present'],
    sharedReferenceAllowed: true,
  },
  {
    id: 'external-ingest',
    version: 'v1',
    services: ['ingress', 'api-gateway-core', 'api-gateway-alerts', 'service-client-ca-bindings'],
    allowedPlacements: ['shared', 'tenant-dedicated'],
    sharedDependencies: ['secret-manager'],
    tenantDedicatedResources: ['machine-auth-issuer', 'service-client-ca-binding'],
    validationChecks: ['machine-auth-route-not-human-auth'],
    sharedReferenceAllowed: true,
  },
] as const satisfies readonly ServicePackCatalogEntry[];

export type KnownServicePackId = (typeof SERVICE_PACK_CATALOG)[number]['id'];

export const SERVICE_PACK_CATALOG_BY_ID: Readonly<Record<string, ServicePackCatalogEntry>> =
  Object.freeze(Object.fromEntries(SERVICE_PACK_CATALOG.map((entry) => [entry.id, entry])));

export function getServicePackCatalogEntry(id: string): ServicePackCatalogEntry | undefined {
  return SERVICE_PACK_CATALOG_BY_ID[id];
}

export function isKnownServicePackId(id: string): id is KnownServicePackId {
  return id in SERVICE_PACK_CATALOG_BY_ID;
}
