export type DatabaseProvider = 'mongodb' | 'postgresql' | 'redis' | 'object-storage';

export type DatabaseIsolationMode =
  | 'shared-dev-database'
  | 'logical-db-per-service'
  | 'dedicated-domain-cluster'
  | 'dedicated-service-cluster';

export type ServiceDatabaseAuthority = {
  serviceId: string;
  boundedContext: string;
  provider: DatabaseProvider;
  defaultIsolationMode: DatabaseIsolationMode;
  logicalDatabaseName: string;
  logicalUserName: string;
  clusterRef: string;
  secretRefs: readonly string[];
  ownsCollectionsOrTables: readonly string[];
  readsForeignDataThrough: readonly string[];
  notes?: string;
};

export const PRODUCTION_DEFAULT_DATABASE_ISOLATION: DatabaseIsolationMode =
  'logical-db-per-service';

export const DEVELOPMENT_DATABASE_ISOLATION: DatabaseIsolationMode = 'shared-dev-database';

export const SERVICE_DATABASE_AUTHORITIES = [
  {
    serviceId: 'mobile-experience',
    boundedContext: 'mobile-experience',
    provider: 'mongodb',
    defaultIsolationMode: PRODUCTION_DEFAULT_DATABASE_ISOLATION,
    logicalDatabaseName: 'veyviz_mobile_experience',
    logicalUserName: 'veyviz_mobile_experience_app',
    clusterRef: 'shared-managed-mongodb',
    secretRefs: [
      'MOBILE_EXPERIENCE_MONGO_URI_FILE',
      'MOBILE_EXPERIENCE_MONGO_PASSWORD_FILE',
    ],
    ownsCollectionsOrTables: [
      'mobileNotifications',
      'mobileNotificationReceipts',
    ],
    readsForeignDataThrough: [
      'alerts owner API for current resource authorization',
      'typed owner outbox events for notification projection',
    ],
  },
  {
    serviceId: 'alerts',
    boundedContext: 'alerts',
    provider: 'mongodb',
    defaultIsolationMode: PRODUCTION_DEFAULT_DATABASE_ISOLATION,
    logicalDatabaseName: 'veyviz_alerts',
    logicalUserName: 'veyviz_alerts_app',
    clusterRef: 'shared-managed-mongodb',
    secretRefs: ['ALERTS_MONGO_URI_FILE', 'ALERTS_MONGO_PASSWORD_FILE'],
    ownsCollectionsOrTables: ['alerts', 'alertTypes'],
    readsForeignDataThrough: ['topology inventory projection or API'],
    notes:
      'Current code still imports topology-shaped models for compatibility; future phase must remove foreign model ownership.',
  },
  {
    serviceId: 'analytics',
    boundedContext: 'analytics-core',
    provider: 'mongodb',
    defaultIsolationMode: PRODUCTION_DEFAULT_DATABASE_ISOLATION,
    logicalDatabaseName: 'veyviz_analytics',
    logicalUserName: 'veyviz_analytics_app',
    clusterRef: 'shared-managed-mongodb',
    secretRefs: ['ANALYTICS_MONGO_URI_FILE', 'ANALYTICS_MONGO_PASSWORD_FILE'],
    ownsCollectionsOrTables: ['perimeters', 'perimeterEvents', 'analyticsRollups'],
    readsForeignDataThrough: [
      'topology projection/API',
      'lpr events API after extraction',
      'operations ledger API after extraction',
    ],
    notes:
      'Current service still contains LPR and operations-ledger models; future bounded-context extraction must split them.',
  },
  {
    serviceId: 'lpr',
    boundedContext: 'lpr',
    provider: 'mongodb',
    defaultIsolationMode: PRODUCTION_DEFAULT_DATABASE_ISOLATION,
    logicalDatabaseName: 'veyviz_lpr',
    logicalUserName: 'veyviz_lpr_app',
    clusterRef: 'shared-managed-mongodb',
    secretRefs: ['LPR_MONGO_URI_FILE', 'LPR_MONGO_PASSWORD_FILE'],
    ownsCollectionsOrTables: [
      'lnprEvents',
      'lprVisitSessions',
      'lprVehiclePolicies',
      'lprPurposes',
    ],
    readsForeignDataThrough: ['topology projection/API', 'alerts API for derived alerts'],
    notes: 'Future service; currently embedded in analytics.',
  },
  {
    serviceId: 'operations-ledger',
    boundedContext: 'operations-ledger',
    provider: 'mongodb',
    defaultIsolationMode: PRODUCTION_DEFAULT_DATABASE_ISOLATION,
    logicalDatabaseName: 'veyviz_operations_ledger',
    logicalUserName: 'veyviz_operations_ledger_app',
    clusterRef: 'shared-managed-mongodb',
    secretRefs: ['OPERATIONS_LEDGER_MONGO_URI_FILE', 'OPERATIONS_LEDGER_MONGO_PASSWORD_FILE'],
    ownsCollectionsOrTables: [
      'ledgerEvents',
      'rules',
      'contexts',
      'evidenceHealth',
      'ledgerReports',
    ],
    readsForeignDataThrough: ['analytics event API/projection', 'topology projection/API'],
    notes:
      'Owner service now has Terraform/Helm-wired Mongo authority; analytics compatibility remains until migration and outbox are complete.',
  },
  {
    serviceId: 'topology',
    boundedContext: 'topology-inventory',
    provider: 'mongodb',
    defaultIsolationMode: PRODUCTION_DEFAULT_DATABASE_ISOLATION,
    logicalDatabaseName: 'veyviz_topology',
    logicalUserName: 'veyviz_topology_app',
    clusterRef: 'shared-managed-mongodb',
    secretRefs: ['TOPOLOGY_MONGO_URI_FILE', 'TOPOLOGY_MONGO_PASSWORD_FILE'],
    ownsCollectionsOrTables: [
      'agents',
      'cameras',
      'sites',
      'zones',
      'cameraCalibrations',
      'aiRuleCriteria',
    ],
    readsForeignDataThrough: ['device identity API', 'policy audit API'],
    notes:
      'Current service also owns device identity, legal, runtime config, and audit concerns; future phases split these.',
  },
  {
    serviceId: 'device-identity',
    boundedContext: 'device-identity',
    provider: 'postgresql',
    defaultIsolationMode: PRODUCTION_DEFAULT_DATABASE_ISOLATION,
    logicalDatabaseName: 'veyviz_device_identity',
    logicalUserName: 'veyviz_device_identity_app',
    clusterRef: 'shared-managed-postgresql',
    secretRefs: ['DEVICE_IDENTITY_DB_URL_FILE', 'DEVICE_IDENTITY_DB_PASSWORD_FILE'],
    ownsCollectionsOrTables: [
      'deviceCertificates',
      'serviceClientCertificates',
      'bootstrapTokens',
      'revocations',
    ],
    readsForeignDataThrough: ['topology inventory API for device bindings'],
    notes:
      'Future service; currently embedded in topology. PostgreSQL is preferred for certificate and revocation auditability.',
  },
  {
    serviceId: 'runtime-config',
    boundedContext: 'runtime-config',
    provider: 'mongodb',
    defaultIsolationMode: PRODUCTION_DEFAULT_DATABASE_ISOLATION,
    logicalDatabaseName: 'veyviz_runtime_config',
    logicalUserName: 'veyviz_runtime_config_app',
    clusterRef: 'shared-managed-mongodb',
    secretRefs: ['RUNTIME_CONFIG_MONGO_URI_FILE', 'RUNTIME_CONFIG_MONGO_PASSWORD_FILE'],
    ownsCollectionsOrTables: ['runtimeConfigRefreshState', 'topologySyncEvents', 'syncCounters'],
    readsForeignDataThrough: ['topology inventory API/projection'],
    notes: 'Future service split from topology/runtime-config-controller responsibility.',
  },
  {
    serviceId: 'watchlist',
    boundedContext: 'watchlist',
    provider: 'mongodb',
    defaultIsolationMode: PRODUCTION_DEFAULT_DATABASE_ISOLATION,
    logicalDatabaseName: 'veyviz_watchlist',
    logicalUserName: 'veyviz_watchlist_app',
    clusterRef: 'shared-managed-mongodb',
    secretRefs: ['WATCHLIST_MONGO_URI_FILE', 'WATCHLIST_MONGO_PASSWORD_FILE'],
    ownsCollectionsOrTables: [
      'watchlists',
      'watchlistPeople',
      'watchlistChanges',
      'watchlistMatches',
      'watchlistSyncConfig',
    ],
    readsForeignDataThrough: [
      'topology projection/API for scope validation',
      'object storage for face attachments',
    ],
  },
  {
    serviceId: 'recordings',
    boundedContext: 'recordings',
    provider: 'mongodb',
    defaultIsolationMode: PRODUCTION_DEFAULT_DATABASE_ISOLATION,
    logicalDatabaseName: 'veyviz_recordings',
    logicalUserName: 'veyviz_recordings_app',
    clusterRef: 'shared-managed-mongodb',
    secretRefs: ['RECORDINGS_MONGO_URI_FILE', 'RECORDINGS_MONGO_PASSWORD_FILE'],
    ownsCollectionsOrTables: ['recordings'],
    readsForeignDataThrough: [
      'topology projection/API for camera validation',
      'object storage signed URL service',
    ],
  },
  {
    serviceId: 'reports',
    boundedContext: 'reports',
    provider: 'mongodb',
    defaultIsolationMode: PRODUCTION_DEFAULT_DATABASE_ISOLATION,
    logicalDatabaseName: 'veyviz_reports',
    logicalUserName: 'veyviz_reports_app',
    clusterRef: 'shared-managed-mongodb',
    secretRefs: ['REPORTS_MONGO_URI_FILE', 'REPORTS_MONGO_PASSWORD_FILE'],
    ownsCollectionsOrTables: ['reportSettings', 'reports', 'reportRuns'],
    readsForeignDataThrough: [
      'alerts API/projection',
      'analytics API/projection',
      'recordings API/projection',
    ],
  },
  {
    serviceId: 'forensics',
    boundedContext: 'forensics',
    provider: 'postgresql',
    defaultIsolationMode: PRODUCTION_DEFAULT_DATABASE_ISOLATION,
    logicalDatabaseName: 'forensics',
    logicalUserName: 'forensics',
    clusterRef: 'forensics-postgresql',
    secretRefs: ['FORENSICS_DB_PASSWORD_FILE'],
    ownsCollectionsOrTables: ['forensicsSearches', 'forensicsOutbox'],
    readsForeignDataThrough: ['recordings signed URL API', 'external processor API'],
    notes: 'Current service already has stronger DB isolation than most services.',
  },
  {
    serviceId: 'legal',
    boundedContext: 'legal',
    provider: 'postgresql',
    defaultIsolationMode: PRODUCTION_DEFAULT_DATABASE_ISOLATION,
    logicalDatabaseName: 'veyviz_legal',
    logicalUserName: 'veyviz_legal_app',
    clusterRef: 'shared-managed-postgresql',
    secretRefs: ['LEGAL_DB_URL_FILE', 'LEGAL_DB_PASSWORD_FILE'],
    ownsCollectionsOrTables: ['legalDocuments', 'legalAcceptances'],
    readsForeignDataThrough: ['identity/user principal API'],
    notes: 'Future service; currently embedded in topology/api-gateway concerns.',
  },
  {
    serviceId: 'policy-audit',
    boundedContext: 'policy-audit',
    provider: 'postgresql',
    defaultIsolationMode: PRODUCTION_DEFAULT_DATABASE_ISOLATION,
    logicalDatabaseName: 'veyviz_policy_audit',
    logicalUserName: 'veyviz_policy_audit_app',
    clusterRef: 'shared-managed-postgresql',
    secretRefs: ['POLICY_AUDIT_DB_URL_FILE', 'POLICY_AUDIT_DB_PASSWORD_FILE'],
    ownsCollectionsOrTables: ['policyAuditEvents', 'securityAuditEvents'],
    readsForeignDataThrough: ['identity principal API'],
    notes: 'Future service; currently split across topology/API Gateway/security audit paths.',
  },
] as const satisfies readonly ServiceDatabaseAuthority[];

export type ServiceDatabaseAuthorityId = (typeof SERVICE_DATABASE_AUTHORITIES)[number]['serviceId'];

export function getServiceDatabaseAuthority(
  serviceId: string,
): ServiceDatabaseAuthority | undefined {
  return SERVICE_DATABASE_AUTHORITIES.find((authority) => authority.serviceId === serviceId);
}

export function requireServiceDatabaseAuthority(serviceId: string): ServiceDatabaseAuthority {
  const authority = getServiceDatabaseAuthority(serviceId);
  if (!authority) {
    throw new Error(`Unknown service database authority: ${serviceId}`);
  }
  return authority;
}

export function isProductionDatabaseIsolationMode(mode: DatabaseIsolationMode): boolean {
  return mode !== 'shared-dev-database';
}
