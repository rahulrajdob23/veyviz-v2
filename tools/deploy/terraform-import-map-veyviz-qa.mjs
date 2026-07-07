#!/usr/bin/env node

const PROJECT_ID = 'veyviz-qa';
const REGION = 'asia-south1';
const BACKEND = {
  bucket: 'veyviz-tfstate-veyviz-qa',
  prefix: 'preonboarding/premium-cell',
};

export const metadata = {
  phase: '12N',
  projectId: PROJECT_ID,
  terraformDir: 'deploy/terraform/envs/prod',
  tfvarsPath: 'deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json',
  backend: BACKEND,
  safeToApply: true,
  terraformAdcAvailable: true,
  terraformBackendInitialized: true,
  terraformStateWorkspace: 'default',
  terraformStateResourceCount: 415,
  terraformImportMapAttempted: 162,
  terraformImportMapImportedOrPresent: 162,
  terraformImportMapFailed: 0,
  terraformPlanClassificationComplete: true,
  terraformPlanSafeToApply: true,
  terraformPlanCreateActionsBeforeImport: 547,
  terraformPlanCreateActionsAfterImport: 0,
  terraformPlanUpdateActionsAfterPartialApply: 0,
  terraformPlanCredentialMaterialCreatesAfterPartialApply: 0,
  terraformPlanReplaceActionsAfterImport: 0,
  terraformFirstGuardedApplyAttempted: true,
  terraformFirstGuardedApplyPartialConvergence: false,
  source:
    'current veyviz-qa backend init/apply/no-op plan proof plus deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json and Secret Manager write-only DB-user runner',
  helm: {
    releaseName: 'veyviz-qa',
    namespace: 'veyviz-qa',
    releaseRevision: 67,
    status: 'deployed',
    secretSyncRuntimeReconciled: true,
  },
};

const workloadServiceAccounts = [
  ['alerts-service', 'veyviz-alerts-service-97ab69@veyviz-qa.iam.gserviceaccount.com'],
  ['analytics-service', 'veyviz-analytics-servic-7ed53c@veyviz-qa.iam.gserviceaccount.com'],
  ['api-gateway-alerts', 'veyviz-api-gateway-aler-8edc96@veyviz-qa.iam.gserviceaccount.com'],
  ['api-gateway-core', 'veyviz-api-gateway-core-846879@veyviz-qa.iam.gserviceaccount.com'],
  ['cloud-processor', 'veyviz-cloud-processor-6d88ad@veyviz-qa.iam.gserviceaccount.com'],
  ['device-identity-service', 'veyviz-device-identity-c2cbc8@veyviz-qa.iam.gserviceaccount.com'],
  ['external-secrets', 'veyviz-external-secrets-4d26b3@veyviz-qa.iam.gserviceaccount.com'],
  ['forensics-service', 'veyviz-forensics-servic-13411b@veyviz-qa.iam.gserviceaccount.com'],
  ['integration-dispatcher', 'veyviz-integration-disp-7d9054@veyviz-qa.iam.gserviceaccount.com'],
  ['keycloak', 'veyviz-keycloak-d1081e@veyviz-qa.iam.gserviceaccount.com'],
  ['live-transcoder', 'veyviz-live-transcoder-7479ba@veyviz-qa.iam.gserviceaccount.com'],
  ['mediamtx', 'veyviz-mediamtx-003888@veyviz-qa.iam.gserviceaccount.com'],
  ['mqtt-bridge', 'veyviz-mqtt-bridge-816bdb@veyviz-qa.iam.gserviceaccount.com'],
  ['operations-ledger-service', 'veyviz-operations-ledge-89d3a3@veyviz-qa.iam.gserviceaccount.com'],
  ['policy-audit-service', 'veyviz-policy-audit-ser-c73044@veyviz-qa.iam.gserviceaccount.com'],
  ['recordings-service', 'veyviz-recordings-servi-7995b8@veyviz-qa.iam.gserviceaccount.com'],
  ['reports-service', 'veyviz-reports-service-d0a5b3@veyviz-qa.iam.gserviceaccount.com'],
  ['runtime-config-controller', 'veyviz-runtime-config-c-40eef6@veyviz-qa.iam.gserviceaccount.com'],
  ['signaling', 'veyviz-signaling-1c478f@veyviz-qa.iam.gserviceaccount.com'],
  ['topology-service', 'veyviz-topology-service-9d0388@veyviz-qa.iam.gserviceaccount.com'],
  ['turn', 'veyviz-turn-b09c73@veyviz-qa.iam.gserviceaccount.com'],
  ['vernemq', 'veyviz-vernemq-68a931@veyviz-qa.iam.gserviceaccount.com'],
  ['watchlist-service', 'veyviz-watchlist-servic-c80dad@veyviz-qa.iam.gserviceaccount.com'],
  ['web', 'veyviz-web-ca84d1@veyviz-qa.iam.gserviceaccount.com'],
];

const liveSecretNames = [
  'veyviz-qa-premium-cell-alerts-internal-service-token',
  'veyviz-qa-premium-cell-alerts-mongo-uri',
  'veyviz-qa-premium-cell-alerts-redis-url',
  'veyviz-qa-premium-cell-alerts-smtp-password',
  'veyviz-qa-premium-cell-alerts-twilio-auth-token',
  'veyviz-qa-premium-cell-analytics-internal-service-token',
  'veyviz-qa-premium-cell-analytics-mongo-uri',
  'veyviz-qa-premium-cell-analytics-redis-url',
  'veyviz-qa-premium-cell-api-alerts-internal-service-token',
  'veyviz-qa-premium-cell-api-alerts-jwt-signing-private-key',
  'veyviz-qa-premium-cell-api-alerts-metrics-internal-token',
  'veyviz-qa-premium-cell-api-alerts-ws-ticket-secret',
  'veyviz-qa-premium-cell-api-internal-service-token',
  'veyviz-qa-premium-cell-api-jwt-signing-private-key',
  'veyviz-qa-premium-cell-api-metrics-internal-token',
  'veyviz-qa-premium-cell-api-redis-url',
  'veyviz-qa-premium-cell-api-rtsp-publish-jwt-private-key',
  'veyviz-qa-premium-cell-api-ws-ticket-secret',
  'veyviz-qa-premium-cell-device-identity-db-password',
  'veyviz-qa-premium-cell-device-identity-db-url',
  'veyviz-qa-premium-cell-forensics-db-ca-cert',
  'veyviz-qa-premium-cell-forensics-db-password',
  'veyviz-qa-premium-cell-forensics-processor-bearer-token',
  'veyviz-qa-premium-cell-forensics-service-jwt-secret',
  'veyviz-qa-premium-cell-forensics-service-jwt-secrets',
  'veyviz-qa-premium-cell-integrations-mongo-uri',
  'veyviz-qa-premium-cell-integrations-redis-url',
  'veyviz-qa-premium-cell-integrations-webhook-signing-secret',
  'veyviz-qa-premium-cell-keycloak-admin-password',
  'veyviz-qa-premium-cell-keycloak-admin-username',
  'veyviz-qa-premium-cell-keycloak-api-client-secret',
  'veyviz-qa-premium-cell-keycloak-bridge-client-secret',
  'veyviz-qa-premium-cell-keycloak-bootstrap-admin-password',
  'veyviz-qa-premium-cell-keycloak-bootstrap-lnpr-denied-password',
  'veyviz-qa-premium-cell-keycloak-bootstrap-viewer-password',
  'veyviz-qa-premium-cell-keycloak-db-password',
  'veyviz-qa-premium-cell-keycloak-db-username',
  'veyviz-qa-premium-cell-keycloak-e2e-client-secret',
  'veyviz-qa-premium-cell-keycloak-smtp-password',
  'veyviz-qa-premium-cell-live-video-device-ca-cert',
  'veyviz-qa-premium-cell-live-video-device-ca-private-key',
  'veyviz-qa-premium-cell-live-video-internal-http-ca-cert',
  'veyviz-qa-premium-cell-live-video-internal-service-token',
  'veyviz-qa-premium-cell-live-video-mediamtx-webrtc-cert',
  'veyviz-qa-premium-cell-live-video-mediamtx-webrtc-key',
  'veyviz-qa-premium-cell-live-video-mqtt-client-cert',
  'veyviz-qa-premium-cell-live-video-mqtt-client-key',
  'veyviz-qa-premium-cell-live-video-mqtt-password',
  'veyviz-qa-premium-cell-live-video-mqtt-server-cert',
  'veyviz-qa-premium-cell-live-video-mqtt-server-key',
  'veyviz-qa-premium-cell-live-video-processor-ai-bearer-token',
  'veyviz-qa-premium-cell-live-video-redis-url',
  'veyviz-qa-premium-cell-live-video-turn-pass',
  'veyviz-qa-premium-cell-live-video-turn-static-auth-secret',
  'veyviz-qa-premium-cell-live-video-turn-tls-cert',
  'veyviz-qa-premium-cell-live-video-turn-tls-key',
  'veyviz-qa-premium-cell-live-video-ws-ticket-secret',
  'veyviz-qa-premium-cell-operations-ledger-mongo-uri',
  'veyviz-qa-premium-cell-policy-audit-db-password',
  'veyviz-qa-premium-cell-policy-audit-db-url',
  'veyviz-qa-premium-cell-recordings-internal-service-token',
  'veyviz-qa-premium-cell-recordings-mongo-uri',
  'veyviz-qa-premium-cell-reports-internal-service-token',
  'veyviz-qa-premium-cell-reports-mongo-uri',
  'veyviz-qa-premium-cell-reports-smtp-pass',
  'veyviz-qa-premium-cell-reports-smtp-user',
  'veyviz-qa-premium-cell-reports-summary-llm-api-key',
  'veyviz-qa-premium-cell-runtime-config-mongo-uri',
  'veyviz-qa-premium-cell-topology-mongo-uri',
  'veyviz-qa-premium-cell-topology-redis-url',
  'veyviz-qa-premium-cell-topology-service-client-ca-cert',
  'veyviz-qa-premium-cell-topology-service-client-ca-private-key',
  'veyviz-qa-premium-cell-watchlist-internal-service-token',
  'veyviz-qa-premium-cell-watchlist-mongo-uri',
  'veyviz-qa-premium-cell-watchlist-redis-url',
  'veyviz-qa-premium-cell-web-auth-redis-url',
  'veyviz-qa-premium-cell-web-nextauth-secret',
  'veyviz-qa-premium-cell-web-oidc-client-secret',
];

function importEntry(address, importId) {
  return {
    address,
    importId,
    command: `terraform import ${JSON.stringify(address)} ${JSON.stringify(importId)}`,
  };
}

const workloadIdentityImports = workloadServiceAccounts.map(([workload, email]) => {
  const namespace = workload === 'external-secrets' ? 'external-secrets' : 'veyviz-qa';
  return importEntry(
    `module.tenant_cell.google_service_account_iam_member.workload_identity[${JSON.stringify(workload)}]`,
    `projects/${PROJECT_ID}/serviceAccounts/${email} roles/iam.workloadIdentityUser serviceAccount:${PROJECT_ID}.svc.id.goog[${namespace}/${workload}]`,
  );
});

const liveWorkloadIdentityImports = workloadIdentityImports.filter(
  (entry) => !entry.address.includes('"external-secrets"'),
);

const serviceAccountImports = workloadServiceAccounts.map(([workload, email]) =>
  importEntry(
    `module.tenant_cell.google_service_account.workload[${JSON.stringify(workload)}]`,
    `projects/${PROJECT_ID}/serviceAccounts/${email}`,
  ),
);

const secretImports = liveSecretNames.map((name) =>
  importEntry(
    `module.tenant_cell.google_secret_manager_secret.tenant[${JSON.stringify(name)}]`,
    `projects/${PROJECT_ID}/secrets/${name}`,
  ),
);

export const IMPORTS = [
  importEntry(
    'module.foundation[0].google_artifact_registry_repository.images[0]',
    `projects/${PROJECT_ID}/locations/${REGION}/repositories/veyviz-qa`,
  ),
  importEntry(
    'module.foundation[0].google_compute_global_address.private_service_access[0]',
    `projects/${PROJECT_ID}/global/addresses/google-managed-services-veyviz-qa`,
  ),
  importEntry(
    'module.foundation[0].google_compute_network.this[0]',
    `projects/${PROJECT_ID}/global/networks/veyviz-qa-vpc`,
  ),
  importEntry(
    'module.foundation[0].google_compute_subnetwork.gke[0]',
    `projects/${PROJECT_ID}/regions/${REGION}/subnetworks/veyviz-qa-gke-subnet`,
  ),
  importEntry(
    'module.foundation[0].google_container_cluster.this[0]',
    `projects/${PROJECT_ID}/locations/${REGION}/clusters/veyviz-qa-gke-asia-south1`,
  ),
  importEntry(
    'module.foundation[0].google_container_node_pool.pool["app-n2-a"]',
    `projects/${PROJECT_ID}/locations/${REGION}/clusters/veyviz-qa-gke-asia-south1/nodePools/app-n2-a`,
  ),
  importEntry(
    'module.foundation[0].google_container_node_pool.pool["app-n4-a"]',
    `projects/${PROJECT_ID}/locations/${REGION}/clusters/veyviz-qa-gke-asia-south1/nodePools/app-n4-a`,
  ),
  importEntry(
    'module.foundation[0].google_service_account.node[0]',
    `projects/${PROJECT_ID}/serviceAccounts/veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com`,
  ),
  ...[
    'artifactregistry.googleapis.com',
    'certificatemanager.googleapis.com',
    'cloudbuild.googleapis.com',
    'compute.googleapis.com',
    'container.googleapis.com',
    'logging.googleapis.com',
    'monitoring.googleapis.com',
    'redis.googleapis.com',
    'secretmanager.googleapis.com',
    'servicenetworking.googleapis.com',
    'sqladmin.googleapis.com',
  ].map((service) =>
    importEntry(
      `module.foundation[0].google_project_service.required[${JSON.stringify(service)}]`,
      `${PROJECT_ID}/${service}`,
    ),
  ),
  importEntry(
    'module.global_edge[0].google_certificate_manager_certificate.ingest[0]',
    `projects/${PROJECT_ID}/locations/global/certificates/veyviz-qa-ingest`,
  ),
  importEntry(
    'module.global_edge[0].google_certificate_manager_certificate_map.ingest[0]',
    `projects/${PROJECT_ID}/locations/global/certificateMaps/veyviz-qa-ingest-map`,
  ),
  importEntry(
    'module.global_edge[0].google_certificate_manager_certificate_map_entry.ingest[0]',
    `projects/${PROJECT_ID}/locations/global/certificateMaps/veyviz-qa-ingest-map/certificateMapEntries/veyviz-qa-ingest-entry`,
  ),
  importEntry(
    'module.global_edge[0].google_certificate_manager_trust_config.ingest[0]',
    `projects/${PROJECT_ID}/locations/global/trustConfigs/veyviz-qa-service-client-mtls`,
  ),
  importEntry(
    'module.global_edge[0].google_compute_backend_service.edge["ingest-api-core"]',
    `projects/${PROJECT_ID}/global/backendServices/veyviz-qa-ingest-api-core`,
  ),
  importEntry(
    'module.global_edge[0].google_compute_global_forwarding_rule.ingest[0]',
    `projects/${PROJECT_ID}/global/forwardingRules/veyviz-qa-ingest-https`,
  ),
  importEntry(
    'module.global_edge[0].google_compute_health_check.backend["api-core"]',
    `projects/${PROJECT_ID}/global/healthChecks/veyviz-qa-ingest-api-core-hc`,
  ),
  importEntry(
    'module.global_edge[0].google_compute_target_https_proxy.ingest[0]',
    `projects/${PROJECT_ID}/global/targetHttpsProxies/veyviz-qa-ingest`,
  ),
  importEntry(
    'module.global_edge[0].google_compute_url_map.ingest[0]',
    `projects/${PROJECT_ID}/global/urlMaps/veyviz-qa-ingest`,
  ),
  importEntry(
    'module.global_edge[0].google_network_security_server_tls_policy.ingest[0]',
    `projects/${PROJECT_ID}/locations/global/serverTlsPolicies/veyviz-qa-ingest-mtls`,
  ),
  ...serviceAccountImports,
  ...liveWorkloadIdentityImports,
  importEntry(
    'module.tenant_cell.google_project_iam_member.cloud_sql_client["forensics-service"]',
    `${PROJECT_ID} roles/cloudsql.client serviceAccount:veyviz-forensics-servic-13411b@veyviz-qa.iam.gserviceaccount.com`,
  ),
  importEntry(
    'module.tenant_cell.google_project_iam_member.cloud_sql_client["keycloak"]',
    `${PROJECT_ID} roles/cloudsql.client serviceAccount:veyviz-keycloak-d1081e@veyviz-qa.iam.gserviceaccount.com`,
  ),
  ...secretImports,
  importEntry(
    'module.tenant_cell.google_sql_database_instance.forensics[0]',
    `projects/${PROJECT_ID}/instances/veyviz-veyviz-qa-forensics-pg`,
  ),
  importEntry(
    'module.tenant_cell.google_sql_database_instance.keycloak[0]',
    `projects/${PROJECT_ID}/instances/veyviz-veyviz-qa-keycloak-pg`,
  ),
  importEntry(
    'module.tenant_cell.google_sql_database.forensics[0]',
    `projects/${PROJECT_ID}/instances/veyviz-veyviz-qa-forensics-pg/databases/forensics`,
  ),
  importEntry(
    'module.tenant_cell.google_sql_database.keycloak[0]',
    `projects/${PROJECT_ID}/instances/veyviz-veyviz-qa-keycloak-pg/databases/keycloak`,
  ),
  importEntry(
    'module.tenant_cell.google_sql_user.forensics[0]',
    `${PROJECT_ID}/veyviz-veyviz-qa-forensics-pg/forensics_app`,
  ),
  importEntry(
    'module.tenant_cell.google_sql_user.keycloak[0]',
    `${PROJECT_ID}/veyviz-veyviz-qa-keycloak-pg/keycloak`,
  ),
].sort((a, b) => a.address.localeCompare(b.address));

export const BLOCKERS = [];

function validate() {
  const errors = [];
  const seen = new Set();
  for (const entry of IMPORTS) {
    if (!entry.address || !entry.importId)
      errors.push(`Incomplete import entry: ${JSON.stringify(entry)}`);
    if (seen.has(entry.address)) errors.push(`Duplicate address: ${entry.address}`);
    seen.add(entry.address);
  }
  const serialized = JSON.stringify({ IMPORTS, BLOCKERS, metadata });
  for (const fragment of ['BEGIN PRIVATE KEY', 'Bearer ', 'Cookie:', '.eyJ']) {
    if (serialized.includes(fragment))
      errors.push(`Forbidden sensitive fragment present: ${fragment}`);
  }
  if (metadata.safeToApply !== true) errors.push('metadata.safeToApply must be true after final no-op plan proof.');
  if (metadata.backend.bucket !== 'veyviz-tfstate-veyviz-qa') {
    errors.push('backend bucket must be veyviz-tfstate-veyviz-qa.');
  }
  if (errors.length) {
    console.error('Phase 12N veyviz-qa Terraform import map check failed:');
    for (const error of errors) console.error(`- ${error}`);
    process.exit(1);
  }
  console.log('Phase 12N veyviz-qa Terraform import map check passed.');
  console.log(`Import mappings: ${IMPORTS.length}`);
  console.log(`Blockers: ${BLOCKERS.length}`);
}

if (import.meta.url === `file:///${process.argv[1]?.replaceAll('\\', '/')}`) validate();
