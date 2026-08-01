#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import yaml from 'js-yaml';

import { EXTERNAL_IMAGES } from './generate-helm-image-values.mjs';
import { EXPECTED_IMAGES } from './validate-cloudbuild-images.mjs';

export const PROJECT_ID = 'veyviz-product';
export const TENANT_IDS = ['bhive-workspace', 'sparemate', 'kgf-studio', 'pukalakkatt-builders'];
export const QUARANTINED_TENANT_IDS = ['indian-oil-corp'];

const PROJECT_REGISTRY = `asia-south1-docker.pkg.dev/${PROJECT_ID}/veyviz`;
const PROJECT_NAMESPACE = PROJECT_ID;
const PROJECT_SECRET_PREFIX = 'veyviz-product-premium-cell';
const SHA256_DIGEST = /^sha256:[a-f0-9]{64}$/;
const TERRAFORM_OUTPUT_REQUIRED = 'TERRAFORM_OUTPUT_REQUIRED';
const RUNTIME_OUTPUT_KEYS = [
  'alerts-redis-host',
  'analytics-redis-host',
  'api-redis-host',
  'forensics-cloudsql-connection-name',
  'forensics-cloudsql-postgres-host-or-proxy',
  'forensics-cloudsql-private-ip',
  'forensics-redis-ip',
  'integration-dispatcher-redis-ip',
  'keycloak-cloudsql-connection-name',
  'live-video-redis-ip',
  'mediamtx-webrtc-turn-url-overlay',
  'topology-redis-host',
  'turn-external-ip-overlay-only',
  'turn-uris-overlay',
  'watchlist-redis-host',
];
const RUNTIME_OVERLAY_TOP_LEVEL_KEYS = new Set([
  'global',
  'mongodb',
  'publicAppIngress',
  'runtimePlaceholders',
  'tenant',
]);
const LEGACY_RESOURCE_PATTERN = /\b(?:vevyiz-tenants|veyviz-tenants)(?:\b|[-.])/i;
const LEGACY_VALUES = [
  '10.175.0.5',
  '10.176.202.147',
  '34.100.128.15',
  '6afafe66ef025599023bf59e48532ec33abc34e3b307622bb86db1113fb4fed2',
  '20260712-policy-audit-owner',
  'device-identity-runtime-projection-outbox-20260713',
  'migrated-certificate-expiry-20260712',
  'mongodb-authority-v1',
  'recording-validation-http-400-20260712',
  'tpc-ledger-replay-20260711',
];
const PROVIDER_ENABLE_KEYS = [
  'alerts-email-enabled',
  'alerts-twilio-enabled',
  'forensics-processor-enabled',
  'report-email-enabled',
  'report-summary-llm-enabled',
];

export const DEFAULT_PATHS = {
  tfvars: 'deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json',
  backend: 'deploy/terraform/envs/prod/backend-veyviz-product.hcl',
  helm: 'deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml',
};

export function validateVeyvizProductGreenfieldConfig({
  tfvars,
  backend,
  helm,
  runtimeOverlay = null,
  digestOverlay = null,
  sourceTexts = {},
}) {
  const issues = [];

  validateTerraform(tfvars, issues);
  validateBackend(backend, issues);
  validateHelm(helm, issues);
  validateTenantCrossSurface(tfvars, helm, issues);
  if (runtimeOverlay !== null) validateRuntimeOverlay(helm, runtimeOverlay, issues);
  if (digestOverlay !== null) validateDigestOverlay(digestOverlay, issues);

  for (const [name, value] of Object.entries({ tfvars, helm, runtimeOverlay, digestOverlay })) {
    if (value !== null) validateNoLegacyLeakage(value, name, issues);
  }
  validateNoLegacySourceLeakage(sourceTexts, issues);

  return { valid: issues.length === 0, issues };
}

function validateTerraform(tfvars, issues) {
  requireRecord(tfvars, 'tfvars', issues);
  requireEqual(tfvars?.gcp_project_id, PROJECT_ID, 'tfvars.gcp_project_id', issues);
  requireEqual(tfvars?.tenant_id, PROJECT_ID, 'tfvars.tenant_id', issues);
  requireEqual(
    tfvars?.kubernetes_namespace,
    PROJECT_NAMESPACE,
    'tfvars.kubernetes_namespace',
    issues,
  );
  requireEqual(
    tfvars?.cluster_name,
    'veyviz-product-gke-asia-south1',
    'tfvars.cluster_name',
    issues,
  );
  requireEqual(
    tfvars?.artifact_registry_location,
    'asia-south1',
    'tfvars.artifact_registry_location',
    issues,
  );
  requireEqual(
    tfvars?.artifact_registry_repository,
    'veyviz',
    'tfvars.artifact_registry_repository',
    issues,
  );

  const nodePools = record(tfvars?.node_pools);
  requireExactSet(Object.keys(nodePools), ['app-e2', 'rollout-e2'], 'tfvars.node_pools', issues);
  const appPool = record(nodePools['app-e2']);
  requireEqual(
    appPool.machine_type,
    'e2-standard-4',
    'tfvars.node_pools.app-e2.machine_type',
    issues,
  );
  requireExactSet(
    appPool.node_locations,
    ['asia-south1-a', 'asia-south1-b'],
    'tfvars.node_pools.app-e2.node_locations',
    issues,
  );
  requireEqual(
    appPool.total_min_node_count,
    1,
    'tfvars.node_pools.app-e2.total_min_node_count',
    issues,
  );
  requireEqual(
    appPool.total_max_node_count,
    6,
    'tfvars.node_pools.app-e2.total_max_node_count',
    issues,
  );
  requireEqual(
    appPool.location_policy,
    'BALANCED',
    'tfvars.node_pools.app-e2.location_policy',
    issues,
  );
  if ('min_node_count' in appPool || 'max_node_count' in appPool) {
    issues.push(
      'tfvars.node_pools.app-e2 must use total node autoscaling, not per-zone min_node_count/max_node_count',
    );
  }
  const rolloutPool = record(nodePools['rollout-e2']);
  requireEqual(
    rolloutPool.machine_type,
    'e2-standard-2',
    'tfvars.node_pools.rollout-e2.machine_type',
    issues,
  );
  requireExactSet(
    rolloutPool.node_locations,
    ['asia-south1-b'],
    'tfvars.node_pools.rollout-e2.node_locations',
    issues,
  );
  requireEqual(
    rolloutPool.total_min_node_count,
    1,
    'tfvars.node_pools.rollout-e2.total_min_node_count',
    issues,
  );
  requireEqual(
    rolloutPool.total_max_node_count,
    1,
    'tfvars.node_pools.rollout-e2.total_max_node_count',
    issues,
  );
  requireEqual(
    rolloutPool.location_policy,
    'BALANCED',
    'tfvars.node_pools.rollout-e2.location_policy',
    issues,
  );
  if ('min_node_count' in rolloutPool || 'max_node_count' in rolloutPool) {
    issues.push(
      'tfvars.node_pools.rollout-e2 must use total node autoscaling, not per-zone min_node_count/max_node_count',
    );
  }
  requireEqual(
    tfvars?.edge_enable_browser_admin_edge,
    true,
    'tfvars.edge_enable_browser_admin_edge',
    issues,
  );
  requireExactSet(
    tfvars?.edge_browser_admin_domains,
    ['hub.veyviz.com'],
    'tfvars.edge_browser_admin_domains',
    issues,
  );
  requireExactSet(tfvars?.edge_hub_domains, ['hub.veyviz.com'], 'tfvars.edge_hub_domains', issues);
  for (const secretName of [
    'veyviz-product-premium-cell-tailscale-oauth-client-id',
    'veyviz-product-premium-cell-tailscale-oauth-client-secret',
  ]) {
    if (!Array.isArray(tfvars?.secret_names) || !tfvars.secret_names.includes(secretName)) {
      issues.push(`tfvars.secret_names must include ${secretName}`);
    }
    const bindings = tfvars?.secret_access_bindings?.[secretName];
    requireExactSet(
      bindings,
      ['tailscale-operator'],
      `tfvars.secret_access_bindings.${secretName}`,
      issues,
    );
  }
  const requiredMaterializerBindings = {
    'veyviz-product-premium-cell-forensics-db-password': 'secret-materializer-forensics',
    'veyviz-product-premium-cell-forensics-service-jwt-secret': 'secret-materializer-forensics',
    'veyviz-product-premium-cell-forensics-service-jwt-secrets': 'secret-materializer-forensics',
  };
  for (const [secretName, serviceAccount] of Object.entries(requiredMaterializerBindings)) {
    if (!Array.isArray(tfvars?.secret_names) || !tfvars.secret_names.includes(secretName)) {
      issues.push(`tfvars.secret_names must include ${secretName}`);
    }
    requireIncludes(
      tfvars?.secret_access_bindings?.[secretName],
      serviceAccount,
      `tfvars.secret_access_bindings.${secretName}`,
      issues,
    );
  }
  if (
    !Array.isArray(tfvars?.workload_service_accounts) ||
    !tfvars.workload_service_accounts.includes('tailscale-operator')
  ) {
    issues.push('tfvars.workload_service_accounts must include tailscale-operator');
  }
  requireEqual(
    tfvars?.workload_identity_namespaces?.['tailscale-operator'],
    'tailscale',
    'tfvars.workload_identity_namespaces.tailscale-operator',
    issues,
  );
  requireEqual(
    tfvars?.workload_identity_service_account_names?.['tailscale-operator'],
    'operator',
    'tfvars.workload_identity_service_account_names.tailscale-operator',
    issues,
  );
}

function validateBackend(backend, issues) {
  if (typeof backend !== 'string') {
    issues.push('backend must be HCL source text');
    return;
  }
  const assignments = new Map(
    [...backend.matchAll(/^\s*([a-zA-Z0-9_]+)\s*=\s*"([^"]*)"\s*$/gm)].map((match) => [
      match[1],
      match[2],
    ]),
  );
  requireExactSet([...assignments.keys()], ['bucket', 'prefix'], 'backend attributes', issues);
  requireEqual(
    assignments.get('bucket'),
    'veyviz-tfstate-veyviz-product',
    'backend.bucket',
    issues,
  );
  requireEqual(assignments.get('prefix'), 'premium-shared-cost', 'backend.prefix', issues);
  validateNoLegacyString(backend, 'backend', issues);
}

function validateHelm(helm, issues) {
  requireRecord(helm, 'helm', issues);
  requireEqual(helm?.runtimeBundle?.profile, 'cost-cell', 'helm.runtimeBundle.profile', issues);
  const hpaWorkloads = record(helm?.autoscaling?.hpa?.workloads);
  for (const workload of [
    'web',
    'api-gateway-core',
    'api-gateway-alerts',
    'topology-service',
    'signaling',
    'mobile-experience-service',
  ]) {
    requireEqual(
      hpaWorkloads[workload]?.minReplicas,
      1,
      `helm.autoscaling.hpa.workloads.${workload}.minReplicas`,
      issues,
    );
  }
  // The machine ingress is the only door cameras and MQTT clients come in through, so it
  // keeps a spare: with two, one can restart without cutting every site off. Its disruption
  // budget insists one stays up, so at a single replica the node can never be drained at
  // all. Two is the chart default and what production ships; dropping back to one is a
  // silent outage risk, not a saving.
  requireEqual(
    helm?.machineIngress?.tailscale?.gateway?.replicas,
    2,
    'helm.machineIngress.tailscale.gateway.replicas',
    issues,
  );
  requireEqual(helm?.global?.gcpProjectId, PROJECT_ID, 'helm.global.gcpProjectId', issues);
  requireEqual(helm?.global?.imageRegistry, PROJECT_REGISTRY, 'helm.global.imageRegistry', issues);
  requireEqual(helm?.tenant?.id, PROJECT_ID, 'helm.tenant.id', issues);
  requireEqual(helm?.tenant?.namespace, PROJECT_NAMESPACE, 'helm.tenant.namespace', issues);
  requireEqual(helm?.publicAppIngress?.enabled, false, 'helm.publicAppIngress.enabled', issues);
  requireEqual(
    helm?.terraformEdgeServices?.enabled,
    true,
    'helm.terraformEdgeServices.enabled',
    issues,
  );

  const mobile = record(helm?.mobileApi);
  for (const key of [
    'enabled',
    'nativeCredentialClientEnabled',
    'nativeCredentialLoginEnabled',
    'streamEnabled',
    'recordingExportEnabled',
    'lnprEnabled',
  ]) {
    requireEqual(mobile[key], true, `helm.mobileApi.${key}`, issues);
  }
  requireExactSet(mobile.allowedTenants, TENANT_IDS, 'helm.mobileApi.allowedTenants', issues);
  requireExactSet(
    mobile.nativeCredentialLoginAllowedTenants,
    ['kgf-studio', 'pukalakkatt-builders', 'sparemate'],
    'helm.mobileApi.nativeCredentialLoginAllowedTenants',
    issues,
  );

  const catalogTenants = Array.isArray(helm?.tenantCatalog?.tenants)
    ? helm.tenantCatalog.tenants.map((tenant) => tenant?.realm)
    : [];
  requireExactSet(catalogTenants, TENANT_IDS, 'helm.tenantCatalog.tenants[].realm', issues);

  const sparemate = Array.isArray(helm?.tenantCatalog?.tenants)
    ? helm.tenantCatalog.tenants.find((tenant) => tenant?.realm === 'sparemate')
    : null;
  requireEqual(
    sparemate?.displayName,
    'Sparemate',
    'helm.tenantCatalog.sparemate.displayName',
    issues,
  );
  requireExactSet(
    sparemate?.discovery?.emails,
    ['sparemate-admin@veyviz.com', 'sparemate-viewer@veyviz.com'],
    'helm.tenantCatalog.sparemate.discovery.emails',
    issues,
  );
  requireExactSet(
    sparemate?.discovery?.emailDomains,
    [],
    'helm.tenantCatalog.sparemate.discovery.emailDomains',
    issues,
  );
  for (const [key, expected] of Object.entries({
    adminUsername: 'sparemate-admin@veyviz.com',
    viewerUsername: 'sparemate-viewer@veyviz.com',
    adminPasswordSecret: 'veyviz-product-premium-cell-keycloak-bootstrap-sparemate-admin-password',
    viewerPasswordSecret:
      'veyviz-product-premium-cell-keycloak-bootstrap-sparemate-viewer-password',
    workloadServiceAccount: 'keycloak-bootstrap-sparemate',
  })) {
    requireEqual(
      sparemate?.keycloak?.[key],
      expected,
      `helm.tenantCatalog.sparemate.keycloak.${key}`,
      issues,
    );
  }
  requireIncludes(
    helm?.workloadIdentity?.deriveGoogleServiceAccounts,
    'keycloak-bootstrap-sparemate',
    'helm.workloadIdentity.deriveGoogleServiceAccounts',
    issues,
  );
  for (const [key, expected] of Object.entries({
    siteName: 'Sparemate',
    siteLocation: 'sparemate-veyviz-product',
    preparedFor: 'Sparemate Operations',
    siteScope: 'pre-onboarding',
  })) {
    requireEqual(
      sparemate?.report?.[key],
      expected,
      `helm.tenantCatalog.sparemate.report.${key}`,
      issues,
    );
  }
  for (const moduleName of [
    'dashboard',
    'alerts',
    'watchlist',
    'analytics',
    'live',
    'lnpr',
    'recordings',
    'siteTopology',
    'iam',
    'settings',
  ]) {
    requireEqual(
      sparemate?.modules?.[moduleName],
      true,
      `helm.tenantCatalog.sparemate.modules.${moduleName}`,
      issues,
    );
  }
  for (const moduleName of ['operationsLedger', 'forensics']) {
    requireEqual(
      sparemate?.modules?.[moduleName],
      false,
      `helm.tenantCatalog.sparemate.modules.${moduleName}`,
      issues,
    );
  }

  const keycloakTenants = [
    helm?.runtimePlaceholders?.['tenant-realm-overlay'],
    ...(Array.isArray(helm?.keycloakBootstrap?.extraRealms)
      ? helm.keycloakBootstrap.extraRealms.map((tenant) => tenant?.realm)
      : []),
  ];
  requireExactSet(keycloakTenants, TENANT_IDS, 'helm.keycloakBootstrap realms', issues);
  const sparemateRealm = Array.isArray(helm?.keycloakBootstrap?.extraRealms)
    ? helm.keycloakBootstrap.extraRealms.find((tenant) => tenant?.realm === 'sparemate')
    : null;
  requireEqual(
    sparemateRealm?.displayName,
    'Sparemate',
    'helm.keycloakBootstrap.sparemate.displayName',
    issues,
  );
  requireEqual(
    sparemateRealm?.adminUsername,
    'sparemate-admin@veyviz.com',
    'helm.keycloakBootstrap.sparemate.adminUsername',
    issues,
  );
  requireEqual(
    sparemateRealm?.viewerUsername,
    'sparemate-viewer@veyviz.com',
    'helm.keycloakBootstrap.sparemate.viewerUsername',
    issues,
  );

  requireExactSet(
    String(helm?.runtimePlaceholders?.['keycloak-allowed-tenants-overlay'] ?? '')
      .split(',')
      .filter(Boolean),
    TENANT_IDS,
    'helm.runtimePlaceholders.keycloak-allowed-tenants-overlay',
    issues,
  );
  for (const quarantinedTenant of QUARANTINED_TENANT_IDS) {
    for (const [pathName, activeTenants] of Object.entries({
      'helm.mobileApi.allowedTenants': mobile.allowedTenants,
      'helm.mobileApi.nativeCredentialLoginAllowedTenants':
        mobile.nativeCredentialLoginAllowedTenants,
      'helm.tenantCatalog.tenants[].realm': catalogTenants,
      'helm.keycloakBootstrap realms': keycloakTenants,
      'helm.runtimePlaceholders.keycloak-allowed-tenants-overlay': String(
        helm?.runtimePlaceholders?.['keycloak-allowed-tenants-overlay'] ?? '',
      )
        .split(',')
        .filter(Boolean),
    })) {
      if (Array.isArray(activeTenants) && activeTenants.includes(quarantinedTenant)) {
        issues.push(`${pathName} must not activate quarantined tenant ${quarantinedTenant}`);
      }
    }
  }

  validateBaseRuntimePlaceholders(helm, issues);
  validateProviderIsolation(helm, issues);
  validateBaseImages(helm, issues);
  validateEmptyNoncesAndFingerprints(helm, issues);
}

function validateBaseRuntimePlaceholders(helm, issues) {
  const placeholders = record(helm?.runtimePlaceholders);
  for (const key of RUNTIME_OUTPUT_KEYS) {
    requireEqual(
      placeholders[key],
      TERRAFORM_OUTPUT_REQUIRED,
      `helm.runtimePlaceholders.${key}`,
      issues,
    );
  }
}

function validateProviderIsolation(helm, issues) {
  const placeholders = record(helm?.runtimePlaceholders);
  for (const key of PROVIDER_ENABLE_KEYS) {
    const value = placeholders[key];
    if (value !== undefined && value !== false && value !== 'false') {
      issues.push(`helm.runtimePlaceholders.${key} must be disabled in the base profile`);
    }
  }
}

function validateBaseImages(helm, issues) {
  if (helm?.imagePolicy?.requireDigestImages !== true) {
    issues.push('helm.imagePolicy.requireDigestImages must be true');
  }
  const images = record(helm?.images);
  for (const image of EXPECTED_IMAGES) {
    const entry = record(images[image]);
    requireEqual(
      entry.repository,
      `${PROJECT_REGISTRY}/${image}`,
      `helm.images.${image}.repository`,
      issues,
    );
    if (entry.digest !== '') {
      issues.push(`helm.images.${image}.digest must be empty in the base profile`);
    }
  }
}

function validateEmptyNoncesAndFingerprints(helm, issues) {
  visitLeaves(helm, (value, pathName) => {
    const key = pathName.split('.').at(-1) ?? '';
    if (/(?:nonce|fingerprint|expectedCaSha256)$/i.test(key) && value !== '' && value !== null) {
      issues.push(`helm.${pathName} must be empty in a greenfield base profile`);
    }
  });
}

function validateRuntimeOverlay(helm, overlay, issues) {
  requireRecord(overlay, 'runtimeOverlay', issues);
  requireExactAllowedKeys(overlay, RUNTIME_OVERLAY_TOP_LEVEL_KEYS, 'runtimeOverlay', issues);
  requireEqual(
    overlay?.global?.gcpProjectId,
    PROJECT_ID,
    'runtimeOverlay.global.gcpProjectId',
    issues,
  );
  requireEqual(
    overlay?.global?.imageRegistry,
    PROJECT_REGISTRY,
    'runtimeOverlay.global.imageRegistry',
    issues,
  );
  requireEqual(
    overlay?.tenant?.namespace,
    PROJECT_NAMESPACE,
    'runtimeOverlay.tenant.namespace',
    issues,
  );

  const placeholders = record(overlay?.runtimePlaceholders);
  requireEqual(
    placeholders['project-id'],
    PROJECT_ID,
    'runtimeOverlay.runtimePlaceholders.project-id',
    issues,
  );
  requireEqual(
    placeholders['gcs-project-id'],
    PROJECT_ID,
    'runtimeOverlay.runtimePlaceholders.gcs-project-id',
    issues,
  );
  requireEqual(
    placeholders.namespace,
    PROJECT_NAMESPACE,
    'runtimeOverlay.runtimePlaceholders.namespace',
    issues,
  );
  requireEqual(
    placeholders['secret-prefix'],
    PROJECT_SECRET_PREFIX,
    'runtimeOverlay.runtimePlaceholders.secret-prefix',
    issues,
  );
  for (const key of RUNTIME_OUTPUT_KEYS) {
    const value = placeholders[key];
    if (typeof value !== 'string' || value.length === 0 || value === TERRAFORM_OUTPUT_REQUIRED) {
      issues.push(`runtimeOverlay.runtimePlaceholders.${key} must contain Terraform output`);
    }
  }
  validateProviderIsolation({ runtimePlaceholders: placeholders }, issues);

  const baseRequired = Object.entries(record(helm?.runtimePlaceholders))
    .filter(([, value]) => value === TERRAFORM_OUTPUT_REQUIRED)
    .map(([key]) => key);
  for (const key of baseRequired) {
    if (!Object.hasOwn(placeholders, key)) {
      issues.push(`runtimeOverlay.runtimePlaceholders.${key} must override the base placeholder`);
    }
  }
}

function validateDigestOverlay(overlay, issues) {
  requireRecord(overlay, 'digestOverlay', issues);
  requireExactAllowedKeys(overlay, new Set(['imagePolicy', 'images']), 'digestOverlay', issues);
  requireEqual(
    overlay?.imagePolicy?.requireDigestImages,
    true,
    'digestOverlay.imagePolicy.requireDigestImages',
    issues,
  );
  const images = record(overlay?.images);
  const allowedImages = new Set([...EXPECTED_IMAGES, ...EXTERNAL_IMAGES]);
  for (const image of Object.keys(images)) {
    if (!allowedImages.has(image)) issues.push(`digestOverlay.images.${image} is unexpected`);
  }
  for (const image of allowedImages) {
    const entry = record(images[image]);
    requireEqual(
      entry.repository,
      `${PROJECT_REGISTRY}/${image}`,
      `digestOverlay.images.${image}.repository`,
      issues,
    );
    if (!SHA256_DIGEST.test(entry.digest ?? '')) {
      issues.push(`digestOverlay.images.${image}.digest must be a sha256 digest`);
    }
  }
}

// Enforces the four-surface agreement that
// docs/operations/hosted-tenant-provisioning-handbook.md section 10.4 requires:
//   tenant id -> Helm tenantCatalog[].keycloak.workloadServiceAccount
//             -> Helm workloadIdentity.deriveGoogleServiceAccounts
//             -> Terraform workload_service_accounts
//             -> Terraform secret_names + secret_access_bindings
// Only tenants that declare an isolated `keycloak:` block are checked. Tenants
// on the older shared-bootstrap shape have no per-tenant identity to reconcile.
function validateTenantCrossSurface(tfvars, helm, issues) {
  const catalog = Array.isArray(helm?.tenantCatalog?.tenants) ? helm.tenantCatalog.tenants : [];
  const derived = helm?.workloadIdentity?.deriveGoogleServiceAccounts;
  const credentials = record(tfvars?.keycloak_realm_bootstrap_credentials);
  const secretNames = Array.isArray(tfvars?.secret_names) ? tfvars.secret_names : [];
  const bindings = record(tfvars?.secret_access_bindings);
  const serviceAccounts = tfvars?.workload_service_accounts;

  for (const tenant of TENANT_IDS) {
    const entry = catalog.find((candidate) => candidate?.realm === tenant);
    const keycloak = entry?.keycloak;
    if (!isRecord(keycloak)) continue;

    const account = `keycloak-bootstrap-${tenant}`;
    const adminSecret = `${PROJECT_SECRET_PREFIX}-keycloak-bootstrap-${tenant}-admin-password`;
    const viewerSecret = `${PROJECT_SECRET_PREFIX}-keycloak-bootstrap-${tenant}-viewer-password`;
    const label = `tenant ${tenant}`;

    requireEqual(
      keycloak.workloadServiceAccount,
      account,
      `${label}: helm.tenantCatalog.keycloak.workloadServiceAccount`,
      issues,
    );
    requireEqual(
      keycloak.adminPasswordSecret,
      adminSecret,
      `${label}: helm.tenantCatalog.keycloak.adminPasswordSecret`,
      issues,
    );
    requireEqual(
      keycloak.viewerPasswordSecret,
      viewerSecret,
      `${label}: helm.tenantCatalog.keycloak.viewerPasswordSecret`,
      issues,
    );
    requireIncludes(
      derived,
      account,
      `${label}: helm.workloadIdentity.deriveGoogleServiceAccounts`,
      issues,
    );
    requireIncludes(serviceAccounts, account, `${label}: tfvars.workload_service_accounts`, issues);
    requireEqual(
      record(credentials[tenant]).admin_password_secret_name,
      adminSecret,
      `${label}: tfvars.keycloak_realm_bootstrap_credentials.admin_password_secret_name`,
      issues,
    );
    requireEqual(
      record(credentials[tenant]).viewer_password_secret_name,
      viewerSecret,
      `${label}: tfvars.keycloak_realm_bootstrap_credentials.viewer_password_secret_name`,
      issues,
    );

    for (const secret of [adminSecret, viewerSecret]) {
      requireIncludes(secretNames, secret, `${label}: tfvars.secret_names`, issues);
      requireExactSet(
        bindings[secret],
        [account],
        `${label}: tfvars.secret_access_bindings.${secret}`,
        issues,
      );
    }

    // Handbook section 10.3: the bootstrap identity is appended to these two
    // shared secrets so the realm job can reach the gateway and the mobile
    // native-direct client.
    for (const shared of [
      `${PROJECT_SECRET_PREFIX}-api-internal-service-token`,
      `${PROJECT_SECRET_PREFIX}-keycloak-mobile-native-direct-client-secret`,
    ]) {
      requireIncludes(
        bindings[shared],
        account,
        `${label}: tfvars.secret_access_bindings.${shared}`,
        issues,
      );
    }
  }
}

function validateNoLegacyLeakage(value, sourceName, issues) {
  visitLeaves(value, (leaf, pathName) => {
    if (typeof leaf === 'string') validateNoLegacyString(leaf, `${sourceName}.${pathName}`, issues);
  });
}

function validateNoLegacySourceLeakage(sourceTexts, issues) {
  for (const [name, text] of Object.entries(sourceTexts)) {
    if (typeof text !== 'string') continue;
    validateNoLegacyString(text, `sourceTexts.${name}`, issues);
  }
}

function validateNoLegacyString(value, pathName, issues) {
  if (LEGACY_RESOURCE_PATTERN.test(value)) {
    issues.push(`${pathName} contains a legacy vevyiz-tenants resource reference`);
  }
  for (const legacyValue of LEGACY_VALUES) {
    if (value.includes(legacyValue)) {
      issues.push(`${pathName} contains legacy runtime value ${legacyValue}`);
    }
  }
}

function requireRecord(value, pathName, issues) {
  if (!isRecord(value)) issues.push(`${pathName} must be an object`);
}

function requireEqual(actual, expected, pathName, issues) {
  if (actual !== expected) issues.push(`${pathName} must equal ${JSON.stringify(expected)}`);
}

function requireExactSet(actual, expected, pathName, issues) {
  if (!Array.isArray(actual)) {
    issues.push(`${pathName} must be an array`);
    return;
  }
  const normalized = [...actual].sort();
  const expectedNormalized = [...expected].sort();
  if (
    normalized.length !== expectedNormalized.length ||
    normalized.some((value, index) => value !== expectedNormalized[index])
  ) {
    issues.push(`${pathName} must contain exactly ${expectedNormalized.join(', ')}`);
  }
}

function requireIncludes(actual, expected, pathName, issues) {
  if (!Array.isArray(actual) || !actual.includes(expected)) {
    issues.push(`${pathName} must include ${expected}`);
  }
}

function requireExactAllowedKeys(value, allowed, pathName, issues) {
  for (const key of Object.keys(record(value))) {
    if (!allowed.has(key)) issues.push(`${pathName}.${key} is not allowed`);
  }
}

function record(value) {
  return isRecord(value) ? value : {};
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function visitLeaves(value, visitor, pathName = '') {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => visitLeaves(entry, visitor, `${pathName}[${index}]`));
    return;
  }
  if (isRecord(value)) {
    for (const [key, entry] of Object.entries(value)) {
      visitLeaves(entry, visitor, pathName ? `${pathName}.${key}` : key);
    }
    return;
  }
  visitor(value, pathName);
}

export function parseArgs(argv) {
  const args = { ...DEFAULT_PATHS, runtimeOverlay: '', digestOverlay: '', json: false, errors: [] };
  const pathFlags = new Map([
    ['--tfvars', 'tfvars'],
    ['--backend', 'backend'],
    ['--helm', 'helm'],
    ['--runtime-overlay', 'runtimeOverlay'],
    ['--digest-overlay', 'digestOverlay'],
  ]);
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--json') {
      args.json = true;
      continue;
    }
    const name = pathFlags.get(value);
    if (!name) {
      args.errors.push(`unknown argument ${value}`);
      continue;
    }
    const next = argv[index + 1] ?? '';
    if (!next || next.startsWith('--')) args.errors.push(`${value} requires a path`);
    else {
      args[name] = next;
      index += 1;
    }
  }
  return args;
}

async function readInputs(repoRoot, args) {
  const sourceTexts = {
    tfvars: await fs.readFile(path.resolve(repoRoot, args.tfvars), 'utf8'),
    backend: await fs.readFile(path.resolve(repoRoot, args.backend), 'utf8'),
    helm: await fs.readFile(path.resolve(repoRoot, args.helm), 'utf8'),
  };
  if (args.runtimeOverlay) {
    sourceTexts.runtimeOverlay = await fs.readFile(
      path.resolve(repoRoot, args.runtimeOverlay),
      'utf8',
    );
  }
  if (args.digestOverlay) {
    sourceTexts.digestOverlay = await fs.readFile(
      path.resolve(repoRoot, args.digestOverlay),
      'utf8',
    );
  }
  return {
    tfvars: JSON.parse(sourceTexts.tfvars),
    backend: sourceTexts.backend,
    helm: yaml.load(sourceTexts.helm),
    runtimeOverlay: sourceTexts.runtimeOverlay ? yaml.load(sourceTexts.runtimeOverlay) : null,
    digestOverlay: sourceTexts.digestOverlay ? yaml.load(sourceTexts.digestOverlay) : null,
    sourceTexts,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.errors.length > 0) {
    console.error('FAIL Veyviz Product greenfield config validation');
    args.errors.forEach((entry) => console.error(`- ${entry}`));
    process.exitCode = 2;
    return;
  }
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const result = validateVeyvizProductGreenfieldConfig(await readInputs(repoRoot, args));
  if (args.json) console.log(JSON.stringify(result, null, 2));
  else if (result.valid) console.log('OK Veyviz Product greenfield config');
  else {
    console.error('FAIL Veyviz Product greenfield config validation');
    result.issues.forEach((entry) => console.error(`- ${entry}`));
  }
  if (!result.valid) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
