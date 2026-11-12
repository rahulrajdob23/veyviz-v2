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
  /**
   * The service that purges THIS authority's tenant data, when this authority cannot be sent a
   * purge command of its own.
   *
   * SET ON EXACTLY ONE AUTHORITY TODAY (`runtime-config`), AND IT IS A STATEMENT ABOUT TRANSPORT
   * RATHER THAN ABOUT OWNERSHIP. The tenancy purge driver speaks Nest TCP to
   * `<OWNER>_SERVICE_HOST`/`_PORT` and nothing else, deriving the address from the command rather
   * than tabulating it (`services/tenancy/src/purge/rpc-purge.port.ts`). An authority whose service
   * opens no internal-RPC listener has no address that driver can reach, so a purge command for it
   * is a walk step nothing can ever answer — which is what a purge parked forever looks like.
   *
   * WHY A DECLARED FIELD RATHER THAN SILENCE. The alternative was to leave the authority out of
   * `TENANT_PURGE_COMMANDS` with no record of who covers it, which is precisely the shape that lets
   * a customer's data survive a completed deletion with nothing red anywhere. Declared here, the
   * gate (`tools/contracts/tenancy-contract-set.test.mjs`) folds this authority's collections into
   * the delegate's command list, so `readPurgeResult` refuses the delegate's reply unless it carries
   * a count for every one of them. The delegation is what makes the coverage enforceable.
   *
   * NOT AN ESCAPE HATCH FOR A MISSING CREDENTIAL. `device-identity` and `forensics` are absent from
   * the tenancy ConfigMap for a different reason — they have listeners, tenancy lacks the credential
   * each one accepts — and they PARK, which a deploy resolves. Delegating those would hide a
   * deployment gap behind another service instead of fixing it.
   */
  tenantPurgeDelegatedTo?: string;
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
    secretRefs: ['MOBILE_EXPERIENCE_MONGO_URI_FILE', 'MOBILE_EXPERIENCE_MONGO_PASSWORD_FILE'],
    ownsCollectionsOrTables: ['mobileNotifications', 'mobileNotificationReceipts'],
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
    ownsCollectionsOrTables: ['alerts', 'alertTypes', 'taxonomyOperations', 'alertTriageReceipts', 'alertPreferences', 'alertPreferenceReceipts', 'alertsWorkflowOutbox', 'alertsResponsePolicyRecords', 'alert_media_upload_grants'],
    readsForeignDataThrough: ['topology inventory projection or API'],
    notes:
      'Current code still imports topology-shaped models for compatibility. Workspace purge unsets only its five new triage fields on retained incident rows; modified rows are not counted as deleted documents. alert_triage_generations retains only tenantId, generation, concurrencyVersion and purgedAt to fence late writes. Future phase must remove foreign model ownership.',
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
    ownsCollectionsOrTables: ['perimeters', 'perimeterEvents', 'measurementConfigProjections', 'measurementConfigHandoffReceipts', 'measurementDeliveryReceipts', 'measurementInbox', 'measurementCurrentState', 'measurementHistory', 'ruleEpisodes', 'analyticsBusinessOutbox', 'measurementDeadLetters', 'measurementWorkFences', 'measurementRuleCheckpoints', 'measurementRuleDecisions', 'measurementRuleActionableOperations', 'policyCoverageCurrent', 'policyCoverageJournal', 'policyCoverageDelivery', 'measurementCaptureClocks', 'measurementConfiguredActions', 'analyticsLegacyReplay', 'analyticsQueueIncidentDetections', 'analyticsQueueIncidentCursors'],
    readsForeignDataThrough: [
      'topology projection/API',
      'lpr events API after extraction',
      'operations ledger API after extraction',
    ],
    notes:
      'Current service still contains LPR and operations-ledger models; future bounded-context extraction must split them. ' +
      "UNDER-DECLARED, MEASURED 2026-08-19: this service registers thirteen models (services/analytics/src/modules/shared-domain-imports.ts:22-36) against the two collections declared above. 'analyticsRollups' was removed from this list because it has no model and no collection anywhere — the purge handler returned a hard-coded 0 purely to satisfy the reply-shape check, and a declared name nothing owns is worse than a missing one. " +
      'Closing the REST of the gap is not a declaration edit: adding a name here obliges the purge handler to really delete it, and four of the undeclared models (lnpr_events, lpr_visit_sessions, lpr_vehicle_policies, lpr_purpose_catalog) are already declared owned by lpr.tenant.purge, so declaring them here would make two services authorities for one logical collection — which tools/contracts/tenancy-contract-set.test.mjs now refuses. That check was added 2026-08-19 because this note previously credited validate-mongodb-authority with holding the invariant and it never did: its script does not read ownsCollectionsOrTables at all, and its subject vevyiz-tenants is not a deploy target. Live consequence, written up in full at services/analytics/src/services/analytics-queries.service.ts:2814-2831: a completed purge answers ok for every owner while a deleted customer plate text stays in veyviz_analytics. Needs a data-authority decision (pack-14 ADR-009 decision 7).',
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
      'taskWorkflows',
      'rules',
      'contexts',
      'evidenceHealth',
      'ledgerReports',
      'visits',
      'alertTriageTransitions',
    ],
    readsForeignDataThrough: ['analytics event API/projection', 'topology projection/API'],
    notes:
      'Owner service now has Terraform/Helm-wired Mongo authority; analytics compatibility remains until migration and outbox are complete. ' +
      'The alert-triage tenant fence retains only tenant identity, purge time and concurrency version after deletion, so a late claimed event cannot recreate purged customer facts.',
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
    // `topologySyncEvents` and `syncCounters` were declared under `runtime-config` until 2026-08-18
    // and are not runtime-config's: `topology_sync_events` and `sync_counters` are models in
    // `services/topology/src/models/`, in `veyviz_topology`, written by
    // `services/topology/src/services/topology-sync-outbox.service.ts`. Nothing purged them the whole
    // time they were misfiled, because the owner they were filed under could not see them.
    //
    // `sync_counters` has NO `tenantId` FIELD — the tenant is encoded in the primary key as
    // `tenant:<tenantId>:topology`. Its purge filters on `_id`, and a `deleteMany({tenantId})` there
    // matches nothing while reporting a truthful-looking zero.
    ownsCollectionsOrTables: [
      'agents',
      'cameras',
      'sites',
      'supervisionConfigurationHeads',
      'supervisionConfigurationRevisions',
      'policyLocationHeads',
      'policyLocationRevisions',
      'site_operator_fact_configurations',
      'zones',
      'cameraCalibrations',
      'cameraCalibrationFrames',
      'cameraCalibrationAssignmentReadiness',
      'aiRuleCriteria',
      'aiSyncReports',
      'topologySyncEvents',
      'syncCounters',
      // pack-14 Phase B, physical names `drawing_geometry_revisions`,
      // `measurement_binding_revisions`, `drawing_rule_revisions` and
      // `measurement_config_projection_outbox`. Declared in the same change that creates them (R4).
      //
      // The outbox is NOT `measurementConfigProjections`. That logical name belongs to the analytics
      // authority (`MEASUREMENT_V2_ANALYTICS_COLLECTIONS`, Phase C) and declaring it under two
      // owners is what `tools/contracts/tenancy-contract-set.test.mjs` now refuses. This is what
      // topology has to hand over; that one is the handed-over copy.
      'drawingGeometryRevisions',
      'measurementBindingRevisions',
      'drawingRuleRevisions',
      'measurementConfigProjectionOutbox',
      'taxonomyFences',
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
      'device_identity_ai_assignment_audit',
      'device_identity_measurement_work_members',
      'device_identity_measurement_work_commands',
      'device_identity_measurement_work',
      'device_identity_measurement_plan_commands',
      'device_identity_measurement_plan_control',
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
    // CORRECTED 2026-08-18, and all three previous names were wrong in three different ways.
    // `runtimeConfigRefreshState` (`runtime_config_refresh_states`) is a SINGLE document keyed
    // `_id: 'global'`, shared by every tenant and carrying no `tenantId` — no tenant owns any of it,
    // so it is now declared by nobody; deleting it on a purge would reset the refresh generation for
    // every other customer on the cell. `topologySyncEvents` and `syncCounters` are
    // `services/topology`'s collections in `services/topology`'s database and have moved to that
    // authority, where something can actually reach them.
    //
    // These three are what this store really keeps per tenant, read from
    // `services/runtime-config-controller/src/authority-store.ts` rather than inferred:
    // `runtime_config_topology_snapshots` (unique on `tenantId`),
    // `runtime_config_camera_stream_policies` (unique on `tenantId, cameraRecordId`) and
    // `runtime_config_stream_policy_outbox`. The snapshot is the one with teeth: `loadSnapshot`
    // renders every tenant's into the MQTT ACL, so a purged tenant whose row survives keeps its
    // devices authorised to publish.
    ownsCollectionsOrTables: [
      'runtimeConfigTopologySnapshots',
      'runtimeConfigCameraStreamPolicies',
      'runtimeConfigStreamPolicyOutbox',
    ],
    readsForeignDataThrough: ['topology inventory API/projection'],
    // `services/runtime-config-controller` is a plain Kubernetes controller: zero `@MessagePattern`,
    // no internal-RPC listener, and the one Service it publishes (port 4012) is HTTP. It cannot be
    // sent a purge command. Topology is the delegate because it is the only internal-RPC speaker
    // that already holds `RUNTIME_CONFIG_INTERNAL_TOKEN`, is already admitted on 4012 by this
    // controller's NetworkPolicy, and already calls that door — and because every byte in these
    // collections came from topology in the first place. See the field's own doc comment above.
    tenantPurgeDelegatedTo: 'topology',
    notes:
      'Deployed as services/runtime-config-controller with its own veyviz_runtime_config database. ' +
      'Authoritative for camera stream policy — topology carries the mirror, not the other way round ' +
      '(services/api-gateway/src/common/runtime-config-stream-policy.ts). The previous note called it ' +
      'a future split; the split has happened.',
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
    ownsCollectionsOrTables: ['recordings', 'recording_deletion_intents', 'recording_retention_policies', 'recording_historical_sessions', 'recording_historical_sources', 'recording_export_jobs', 'recording_site_write_barriers', 'recording_upload_grants', 'recording_thumbnail_jobs'],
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
    ownsCollectionsOrTables: [
      'forensicsSearches',
      'forensicsOutbox',
      'forensicsAiJobs',
      'forensicsAiNotices',
      'forensicsAiExecutionConfigs',
    ],
    readsForeignDataThrough: ['recordings signed URL API', 'external processor API'],
    notes: 'Current service already has stronger DB isolation than most services.',
  },
  {
    serviceId: 'legal',
    boundedContext: 'legal',
    provider: 'mongodb',
    defaultIsolationMode: PRODUCTION_DEFAULT_DATABASE_ISOLATION,
    logicalDatabaseName: 'veyviz_legal',
    logicalUserName: 'veyviz_legal_app',
    clusterRef: 'shared-managed-mongodb',
    secretRefs: ['LEGAL_MONGO_URI_FILE'],
    ownsCollectionsOrTables: ['legalDocuments', 'legalAcceptances'],
    readsForeignDataThrough: ['identity/user principal API'],
    notes:
      'Active standalone Legal owner: services/legal/src/config/mongo.module.ts uses LEGAL Mongo configuration and veyviz_legal. LEGAL_MONGO_URI_FILE is the active mounted connection reference. Logical user and cluster reference remain schema-only assumptions, not verified roles or deployed cluster names. This catalog correction changes no startup, secret, provider, collection or purge behavior.',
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
  {
    serviceId: 'tenancy',
    boundedContext: 'platform-control-plane',
    provider: 'mongodb',
    defaultIsolationMode: PRODUCTION_DEFAULT_DATABASE_ISOLATION,
    logicalDatabaseName: 'veyviz_tenancy',
    logicalUserName: 'veyviz_tenancy_app',
    clusterRef: 'shared-managed-mongodb',
    secretRefs: ['TENANCY_MONGO_URI_FILE', 'TENANCY_MONGO_PASSWORD_FILE'],
    ownsCollectionsOrTables: [
      'tenants',
      'tenant_operations',
      'tenant_create_requests',
      'ai_integrations',
    ],
    readsForeignDataThrough: [
      'iam commands for realm and role bootstrap',
      'component-status reports from each catalog consumer',
    ],
    notes:
      'Platform control plane (pack 01). Mostly cross-tenant by nature: tenants, tenant_operations and tenant_create_requests are tenant metadata and operation timelines, never tenant business payloads. ai_integrations (pack 07 WI-1) is the exception and DOES hold tenant business data — which cameras a customer bought AI for — which is why the purge question on it is called out in TENANT_PURGE_SURVIVORS and is still open. Listed in TENANT_PURGE_SURVIVORS — tenancy keeps the tombstone proving a tenant existed and was deleted, so it must never grow a tenant.purge command.',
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
