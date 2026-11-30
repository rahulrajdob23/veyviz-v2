#!/usr/bin/env node
import childProcess from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import yaml from 'js-yaml';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');

const DEFAULT_SOURCE = 'deploy/k8s/overlays/env/prod';
const DEFAULT_OUTPUT = 'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml';

const ALLOWED_KINDS = new Set([
  'apps/v1/Deployment',
  'apps/v1/StatefulSet',
  'batch/v1/Job',
  'networking.k8s.io/v1/NetworkPolicy',
  'rbac.authorization.k8s.io/v1/Role',
  'rbac.authorization.k8s.io/v1/RoleBinding',
  'secret-sync.gke.io/v1/SecretSync',
  'secrets-store.csi.x-k8s.io/v1/SecretProviderClass',
  'v1/ConfigMap',
  'v1/Service',
  'v1/ServiceAccount',
]);

const DEFERRED_EXTERNAL_INGEST_RESOURCE_NAMES = new Set([
  'external-ingest-secret-manager-placeholder',
  'ingest-api',
  'ingest-api-config',
  'ingest-bootstrap',
  'ingest-bootstrap-config',
]);

const CONTROLLER_OWNED_RUNTIME_CONFIGMAP_NAMES = new Set([
  'runtime-config-live-transcoder-cameras',
  'runtime-config-mqtt-acl',
  'runtime-config-processor-cameras',
  'runtime-config-request',
  'runtime-config-status',
]);

const CONTROLLER_OWNED_RUNTIME_ANNOTATIONS = new Set([
  'runtime.veyviz.com/config-hash',
  'runtime.veyviz.com/expected-acl-hash',
  'runtime.veyviz.com/expected-transcoder-manifest-hash',
  'runtime.veyviz.com/generated-generation',
  'runtime.veyviz.com/processor-manifest-hash',
]);

const IMAGE_KEYS = new Map([
  ['alerts-service:phase-1-scaffold', 'alerts-service'],
  ['analytics-service:phase-1-scaffold', 'analytics-service'],
  ['api-gateway:phase-1-scaffold', 'api-gateway'],
  ['clamav/clamav:stable', 'clamav'],
  ['cloud-processor:phase-1-scaffold', 'cloud-processor'],
  ['gcr.io/cloud-sql-connectors/cloud-sql-proxy:2.18.3', 'cloud-sql-proxy'],
  ['coturn/coturn:4.5.2', 'coturn'],
  ['device-identity-service:phase-1-scaffold', 'device-identity-service'],
  ['forensics-service:phase-1-scaffold', 'forensics-service'],
  ['haproxy:3.1-alpine', 'haproxy'],
  ['integration-dispatcher:phase-1-scaffold', 'integration-dispatcher'],
  ['integration-hub-service:phase-1-scaffold', 'integration-hub-service'],
  ['live-transcoder:phase-1-scaffold', 'live-transcoder'],
  ['mqtt-bridge:phase-1-scaffold', 'mqtt-bridge'],
  ['mobile-experience-service:phase-1-scaffold', 'mobile-experience-service'],
  ['operations-ledger-service:phase-1-scaffold', 'operations-ledger-service'],
  ['quay.io/keycloak/keycloak:24.0.4', 'keycloak'],
  ['bluenviron/mediamtx:1.15.5', 'mediamtx'],
  ['recordings-service:phase-1-scaffold', 'recordings-service'],
  ['reports-service:phase-1-scaffold', 'reports-service'],
  ['runtime-config-controller:phase-1-scaffold', 'runtime-config-controller'],
  ['signaling:phase-1-scaffold', 'signaling'],
  ['tenancy-service:phase-1-scaffold', 'tenancy-service'],
  ['topology-service:phase-1-scaffold', 'topology-service'],
  ['vernemq/vernemq:1.13.0', 'vernemq'],
  ['watchlist-service:phase-1-scaffold', 'watchlist-service'],
  ['web:phase-1-scaffold', 'web'],
]);

const TEMPLATE_ANNOTATIONS = new Set([
  'identity.veyviz.com/service-account-template',
  'secrets.veyviz.com/resource-name-template',
  'workload-identity.veyviz.com/template',
]);

const EXACT_PLACEHOLDER_VALUE_PATTERN = /^<([A-Za-z][A-Za-z0-9_.:/-]*)>$/;
const PLACEHOLDER_PATTERN = /<([A-Za-z][A-Za-z0-9_.:/-]*)>/g;
const HELM_HELPER_PLACEHOLDERS = new Map([
  ['keycloak-admin-host-overlay', 'keycloakAdminUrl'],
  ['keycloak-allowed-tenants-overlay', 'allowedTenants'],
  ['tenant-menu-config-json', 'tenantMenuConfigJson'],
  ['tenant-discovery-config-json', 'tenantDiscoveryConfigJson'],
  ['tenant-workspace-catalog-json', 'tenantWorkspaceCatalogJson'],
  ['report-tenant-catalog-json', 'reportTenantCatalogJson'],
  ['operations-ledger-tenant-config-json', 'operationsLedgerTenantConfigJson'],
  ['api-gateway-core-route-groups', 'apiGatewayCoreRouteGroups'],
  ['rtsp-publish-public-base', 'machineIngressRtspPublicBase'],
  ['connector-mqtt-public-url', 'machineIngressMqttPublicUrl'],
]);

const HELM_VALUE_PLACEHOLDERS = new Map([
  ['ai-service-deployment-mode', 'include "veyviz-hub.aiServiceDeploymentMode" .'],
  ['tenant-ingest-api-base', 'printf "https://%s/ingest-api" .Values.tenant.domains.ingest'],
  ['tenant-connector-api-base', 'printf "https://%s/connector-api" .Values.tenant.domains.ingest'],
  [
    'tenant-connector-bootstrap-base',
    'printf "https://%s/connector-bootstrap" .Values.tenant.domains.ingest',
  ],
  [
    'tenant-ingest-bootstrap-base',
    'printf "https://%s/ingest-bootstrap" .Values.tenant.domains.ingest',
  ],
  ['device-identity-rollout-nonce', '.Values.deviceIdentity.rolloutNonce'],
  ['mongodb-authority-rollout-nonce', '.Values.mongodb.auth.rolloutNonce'],
  ['operations-ledger-rollout-nonce', '.Values.operationsLedger.rolloutNonce'],
  ['tenancy-rollout-nonce', '.Values.tenancy.rolloutNonce'],
  ['tenancy-operator-assertion-active-kid', '.Values.tenancy.operatorAssertionActiveKid'],
  ['api-gateway-rollout-nonce', '.Values.apiGateway.rolloutNonce'],
  ['api-rate-limit-enabled', '.Values.runtime.apiRateLimitEnabled'],
  ['live-transcoder-ownership-required', '.Values.runtime.liveTranscoderOwnershipRequired'],
  ['api-rate-limit-limit', '.Values.runtime.apiRateLimitLimit'],
  ['api-rate-limit-ttl-ms', '.Values.runtime.apiRateLimitTtlMs'],
  ['rate-limit-trusted-proxy-hops', '.Values.runtime.rateLimitTrustedProxyHops'],
  ['web-auth-rate-limit-enabled', '.Values.runtime.webAuthRateLimitEnabled'],
  ['web-auth-rate-limit-limit', '.Values.runtime.webAuthRateLimitLimit'],
  ['web-auth-rate-limit-window-ms', '.Values.runtime.webAuthRateLimitWindowMs'],
  ['web-auth-session-rate-limit-enabled', '.Values.runtime.webAuthSessionRateLimitEnabled'],
  ['web-auth-session-rate-limit-limit', '.Values.runtime.webAuthSessionRateLimitLimit'],
  ['web-auth-session-rate-limit-window-ms', '.Values.runtime.webAuthSessionRateLimitWindowMs'],
  ['web-bff-rate-limit-enabled', '.Values.runtime.webBffRateLimitEnabled'],
  ['web-bff-rate-limit-limit', '.Values.runtime.webBffRateLimitLimit'],
  ['web-bff-rate-limit-window-ms', '.Values.runtime.webBffRateLimitWindowMs'],
  ['runtime-config-sd-demand-enabled', '.Values.runtime.sdDemandEnabled'],
  ['runtime-config-sd-seed-on-demand', '.Values.runtime.sdDemandSeedOnDemand'],
  ['runtime-config-sd-demand-tenants', '.Values.runtime.sdDemandTenants'],
  ['runtime-config-sd-demand-cameras', '.Values.runtime.sdDemandCameras'],
]);

const HELM_QUOTED_VALUE_PLACEHOLDERS = new Set([
  'api-gateway-rollout-nonce',
  'device-identity-rollout-nonce',
  'mongodb-authority-rollout-nonce',
  'operations-ledger-rollout-nonce',
  'tenancy-rollout-nonce',
  // Quoted so an empty value renders `value: ''` rather than a YAML null, which is
  // not a legal container env value.
  'tenancy-operator-assertion-active-kid',
]);

const ALERT_MEDIA_UPLOAD_GCS_CHECKSUM_EXPRESSION = [
  'toJson (dict',
  '"alertsBucket" (include "veyviz-hub.runtimeValue" (dict "root" . "name" "alerts-gcs-bucket"))',
  '"recordingsBucket" (include "veyviz-hub.runtimeValue" (dict "root" . "name" "recordings-gcs-bucket"))',
  '"gcsProject" (include "veyviz-hub.runtimeValue" (dict "root" . "name" "gcs-project-id"))',
  '"signedUrlTtlSec" "300")',
  '| sha256sum',
].join(' ');

// PLATFORM_OPERATOR_REALM arrives by optional configMapKeyRef, and an env var is FIXED AT
// CONTAINER START. annotateConfigMapDependencyChecksums cannot cover it: it hashes ConfigMaps
// present in the BUNDLE, and platform-operator-realm is a standalone chart template that renders
// only when the value is non-empty, so the dependency is filtered out and no checksum is emitted.
// Without this annotation, turning the operator realm on is a values-only change that alters no
// pod template: `helm upgrade` reports success, nothing restarts, and web, the gateway and IAM all
// keep running with the variable absent. The console stays 404/403 while every signal says
// converged. Hashing the value here puts it back in the pod template, so setting it rolls the pods
// that read it.
const PLATFORM_OPERATOR_REALM_CHECKSUM_EXPRESSION =
  '.Values.platformOperator.realm | default "" | sha256sum';

const TENANT_INGEST_DOMAIN_CONFIG_MAPS = new Set([
  'api-gateway-alerts-config',
  'api-gateway-core-config',
  'device-identity-config',
]);

const TENANT_INGEST_DOMAIN_CHECKSUM_EXPRESSION =
  '.Values.tenant.domains.ingest | default "" | sha256sum';

const AI_SERVICE_CONFIG_MAPS = new Set([
  'api-gateway-alerts-config',
  'api-gateway-core-config',
  'forensics-service-config',
  'integration-dispatcher-config',
  'watchlist-service-config',
]);

const AI_SERVICE_MODE_DEPLOYMENTS = new Set([
  'api-gateway-alerts',
  'api-gateway-core',
  'forensics-service',
  'integration-dispatcher',
  'watchlist-service',
]);

const PRODUCTION_SECRET_PROVIDER_CLASS_ADOPTION_NAMES = new Map([
  ['api-gateway-alerts-secret-manager-placeholder', 'api-gateway-alerts-secret-manager-owner-v2'],
  ['api-gateway-core-secret-manager-placeholder', 'api-gateway-core-secret-manager-owner-v2'],
  [
    'device-identity-service-secret-manager-placeholder',
    'device-identity-service-secret-manager-owner-v2',
  ],
  ['runtime-config-controller-secret-manager', 'runtime-config-controller-secret-manager-owner-v2'],
  ['signaling-owner-secret-manager-placeholder', 'signaling-owner-secret-manager-owner-v2'],
  ['topology-service-secret-manager-placeholder', 'topology-service-secret-manager-owner-v2'],
]);

const SERVICE_PACKS_WITH_MODULE_GATES = new Set([
  'analytics',
  'forensics',
  'forensics-migrate',
  'integrations',
  'live-video',
  'recordings',
  'reports',
  'watchlist',
]);

// Membership here deletes spec.replicas from the rendered Deployment, so a name
// may only appear once an HPA actually owns it. reports-service is deliberately
// absent, and the reason is COST, not safety: no environment values file declares
// an HPA for it, so listing it here stripped the replica count from a workload
// nothing then scaled. More than one reports replica is now safe -- the scheduling
// tick is leased in report_scheduled_ticks and delivery is claimed in
// notification_delivery_jobs, both on tenant-scoped unique indexes. Adding an HPA
// is a spend decision for the owner, not a code blocker.
export const HPA_MANAGED_DEPLOYMENTS = new Set([
  'alerts-service',
  'analytics-service',
  'api-gateway-alerts',
  'api-gateway-core',
  'device-identity-service',
  'iam-service',
  'integration-dispatcher',
  'legal-service',
  'live-transcoder',
  'lpr-service',
  'mobile-experience-service',
  'mqtt-bridge',
  'policy-audit-service',
  'recordings-service',
  'redis-publisher-lifecycle-service',
  'signaling',
  'topology-service',
  'turn',
  'watchlist-service',
  'web',
]);

// Every Deployment in the bundle gets this, and it is not a performance knob.
//
// The Runtime phase installs in two passes. Pass 1 brings up EVERY application
// Deployment while MongoDB is still sealed behind
// `mongodb.networkPolicy.mode=closed`, so the ~10 Mongo-owning services cannot
// reach their database and crashloop for the whole bootstrap window - measured at
// ~40 minutes and 81 restarts on veyviz-staging. Kubernetes defaults
// progressDeadlineSeconds to 600, so long before pass 2 flips the policy open
// those Deployments carry a Progressing=False / ProgressDeadlineExceeded
// condition. Helm's kstatus-based waiter reads that reason as terminal Failed,
// not as "still trying", so pass 2's `--atomic --wait` aborted and rolled the
// release back to the sealed pass-1 state. No fresh install could ever converge.
//
// 4200s = pass 1's own 30m helm timeout + pass 2's 30m `--wait` + 10 minutes of
// slack. It does not license a slow rollout: `--timeout 30m` on pass 2 is still
// the real bound, and a rollout that is genuinely broken still fails there. This
// only stops Kubernetes writing a terminal verdict during a window the deploy
// script deliberately opened and is about to close.
export const DEPLOYMENT_PROGRESS_DEADLINE_SECONDS = 4200;

const CRITICAL_SCHEDULING_DEPLOYMENTS = new Set([
  'api-gateway-alerts',
  'api-gateway-core',
  'mobile-experience-service',
  'signaling',
  'topology-service',
  'web',
]);

const WORKLOAD_RESOURCE_VALUE_KEYS = new Map([
  ['analytics-service', ['analytics-service', 'analyticsService']],
  ['api-gateway-core', ['api-gateway-core', 'apiGatewayCore']],
  ['clamav', ['clamav', 'clamav']],
  ['keycloak', ['keycloak', 'keycloak']],
  ['live-transcoder', ['live-transcoder', 'liveTranscoder']],
  ['topology-service', ['topology-service', 'topologyService']],
  ['vernemq', ['vernemq', 'vernemq']],
  ['web', ['web', 'web']],
]);

const MOBILE_NOTIFICATION_SUBSCRIBER_DEPLOYMENTS = new Set([
  'alerts-service',
  'mobile-experience-service',
  'reports-service',
]);

const MOBILE_NOTIFICATION_SUBSCRIBER_SECRET_PROVIDERS = new Set([
  'alerts-service-secret-manager-placeholder',
  'mobile-experience-secret-manager-placeholder',
  'reports-service-secret-manager-placeholder',
]);

const TURN_RELAY_PORT_MIN = 49152;
const TURN_RELAY_PORT_MAX = 50175;

export function parseArgs(argv) {
  const args = {
    source: DEFAULT_SOURCE,
    output: DEFAULT_OUTPUT,
    profile: 'default',
    errors: [],
  };

  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--source') {
      args.source = argv[index + 1] ?? '';
      index += 1;
      continue;
    }

    if (value === '--out') {
      args.output = argv[index + 1] ?? '';
      index += 1;
      continue;
    }

    if (value === '--profile') {
      args.profile = argv[index + 1] ?? '';
      index += 1;
      continue;
    }

    args.errors.push(`unknown argument ${value}`);
  }

  if (!args.source) {
    args.errors.push('--source is required');
  }

  if (!args.output) {
    args.errors.push('--out is required');
  }

  if (!/^[a-z0-9][a-z0-9-]*$/.test(args.profile)) {
    args.errors.push('--profile must be a lowercase DNS-label style value');
  }

  return args;
}

export function filterRuntimeDocuments(documents) {
  const runtimeDocuments = documents
    .filter((document) => document && typeof document === 'object')
    .filter((document) => ALLOWED_KINDS.has(`${document.apiVersion}/${document.kind}`))
    .filter((document) => !isCrossNamespaceFoundationResource(document))
    .filter((document) => !isDeferredExternalIngestResource(document))
    .filter((document) => !isControllerOwnedRuntimeConfigMap(document))
    .map((document) => structuredClone(document));

  for (const document of runtimeDocuments) {
    rewriteProductionSecretProviderClassAdoptionNames(document);
    materializeAiServiceDeploymentMode(document);
  }

  annotateConfigMapDependencyChecksums(runtimeDocuments);
  annotateSecretProviderClassDependencyChecksums(runtimeDocuments);

  const usedServiceAccounts = collectUsedServiceAccounts(runtimeDocuments);
  const usedSecretProviderClasses = collectUsedSecretProviderClasses(runtimeDocuments);
  const usedKubernetesSecrets = collectUsedKubernetesSecrets(runtimeDocuments);

  return runtimeDocuments
    .filter((document) => !isUnusedServiceAccount(document, usedServiceAccounts))
    .filter((document) => !isUnusedRoleBinding(document, usedServiceAccounts))
    .filter((document) => !isUnusedSecretProviderClass(document, usedSecretProviderClasses))
    .filter((document) => !isUnusedExternalSecret(document, usedKubernetesSecrets))
    .map((document) => rewriteRuntimeDocument(structuredClone(document)));
}

function isDeferredExternalIngestResource(document) {
  return DEFERRED_EXTERNAL_INGEST_RESOURCE_NAMES.has(document?.metadata?.name);
}

function materializeAiServiceDeploymentMode(document) {
  if (
    document?.kind === 'ConfigMap' &&
    AI_SERVICE_CONFIG_MAPS.has(document.metadata?.name)
  ) {
    document.data ??= {};
    document.data.AI_SERVICE_DEPLOYMENT_MODE = '<ai-service-deployment-mode>';
    if (document.metadata.name === 'watchlist-service-config') {
      Object.assign(document.data, {
        DEVICE_IDENTITY_SERVICE_HOST: 'device-identity-service',
        DEVICE_IDENTITY_SERVICE_PORT: '7012',
        DEVICE_IDENTITY_SERVICE_TLS_ENABLED: 'true',
        MQTT_BRIDGE_INTERNAL_BASE: 'http://mqtt-bridge:4000',
      });
    }
  }
  if (document?.kind === 'Deployment' && document.metadata?.name === 'watchlist-service') {
    const container = document.spec?.template?.spec?.containers?.find(
      (entry) => entry.name === 'watchlist-service',
    );
    if (!container) throw new Error('Watchlist service container is required');
    container.env ??= [];
    for (const [name, value] of [
      [
        'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE',
        '/run/secrets/veyviz/DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN',
      ],
      [
        'MQTT_BRIDGE_INBOUND_INTERNAL_SERVICE_TOKEN_FILE',
        '/run/secrets/veyviz/INTERNAL_SERVICE_TOKEN',
      ],
    ]) {
      if (container.env.some((entry) => entry.name === name)) {
        throw new Error(`Watchlist service token binding already exists: ${name}`);
      }
      container.env.push({ name, value });
    }
  }
  if (
    document?.kind === 'SecretProviderClass' &&
    document.metadata?.name === 'watchlist-service-secret-manager-placeholder'
  ) {
    const secret = '-device-identity-internal-service-token/versions/';
    const secrets = document.spec?.parameters?.secrets;
    if (typeof secrets !== 'string' || secrets.includes(secret)) {
      throw new Error('Watchlist service-client token source must be added exactly once');
    }
    document.spec.parameters.secrets = `${secrets.trimEnd()}\n- resourceName: "projects/<project-id>/secrets/<secret-prefix>${secret}<version>"\n  path: "DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN"\n`;
  }
}

function isControllerOwnedRuntimeConfigMap(document) {
  return (
    document?.apiVersion === 'v1' &&
    document?.kind === 'ConfigMap' &&
    CONTROLLER_OWNED_RUNTIME_CONFIGMAP_NAMES.has(document?.metadata?.name)
  );
}

function isCrossNamespaceFoundationResource(document) {
  return typeof document?.metadata?.namespace === 'string' && document.metadata.namespace !== '';
}

function collectUsedServiceAccounts(documents) {
  const names = new Set();
  for (const document of documents) {
    if (!['Deployment', 'StatefulSet', 'Job'].includes(document.kind)) {
      continue;
    }
    const serviceAccountName = document?.spec?.template?.spec?.serviceAccountName;
    if (typeof serviceAccountName === 'string' && serviceAccountName.trim()) {
      names.add(serviceAccountName);
    }
  }
  return names;
}

function collectUsedSecretProviderClasses(documents) {
  const names = new Set();
  for (const document of documents) {
    if (!['Deployment', 'StatefulSet', 'Job'].includes(document.kind)) {
      continue;
    }
    const volumes = document?.spec?.template?.spec?.volumes;
    if (!Array.isArray(volumes)) {
      continue;
    }
    for (const volume of volumes) {
      const secretProviderClass = volume?.csi?.volumeAttributes?.secretProviderClass;
      if (typeof secretProviderClass === 'string' && secretProviderClass.trim()) {
        names.add(secretProviderClass);
      }
    }
  }
  return names;
}

function collectUsedKubernetesSecrets(documents) {
  const names = new Set();
  for (const document of documents) {
    if (!['Deployment', 'StatefulSet', 'Job'].includes(document.kind)) {
      continue;
    }

    const podSpec = document?.spec?.template?.spec;
    for (const secretName of collectPodSpecSecretNames(podSpec)) {
      names.add(secretName);
    }
  }
  return names;
}

function collectPodSpecSecretNames(podSpec) {
  const names = [];
  if (!podSpec || typeof podSpec !== 'object') {
    return names;
  }

  for (const container of [
    ...(Array.isArray(podSpec.initContainers) ? podSpec.initContainers : []),
    ...(Array.isArray(podSpec.containers) ? podSpec.containers : []),
  ]) {
    for (const envFrom of Array.isArray(container.envFrom) ? container.envFrom : []) {
      const name = envFrom?.secretRef?.name;
      if (typeof name === 'string' && name.trim()) {
        names.push(name);
      }
    }

    for (const env of Array.isArray(container.env) ? container.env : []) {
      const name = env?.valueFrom?.secretKeyRef?.name;
      if (typeof name === 'string' && name.trim()) {
        names.push(name);
      }
    }
  }

  for (const volume of Array.isArray(podSpec.volumes) ? podSpec.volumes : []) {
    const name = volume?.secret?.secretName;
    if (typeof name === 'string' && name.trim()) {
      names.push(name);
    }
  }

  return names;
}

function rewriteProductionSecretProviderClassAdoptionNames(value) {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const entry = value[index];
      value[index] =
        typeof entry === 'string'
          ? (PRODUCTION_SECRET_PROVIDER_CLASS_ADOPTION_NAMES.get(entry) ?? entry)
          : rewriteProductionSecretProviderClassAdoptionNames(entry);
    }
    return value;
  }
  for (const [key, entry] of Object.entries(value)) {
    value[key] =
      typeof entry === 'string'
        ? (PRODUCTION_SECRET_PROVIDER_CLASS_ADOPTION_NAMES.get(entry) ?? entry)
        : rewriteProductionSecretProviderClassAdoptionNames(entry);
  }
  return value;
}

const RUNTIME_FEATURE_CONFIG_KEYS = {
  'api-gateway-alerts-config': { dashboardStatsStream: ['DASHBOARD_STATS_STREAM_ENABLED'] },
  'api-gateway-core-config': { dashboardStatsStream: ['DASHBOARD_STATS_STREAM_ENABLED'] },
  'topology-service-config': { topologyAlerts: ['ALERTS_SERVICE_HOST', 'ALERTS_SERVICE_PORT', 'ALERTS_SERVICE_TLS_ENABLED'] },
  'device-identity-config': {
    deviceForensicsValidation: [
      'DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET_FILE',
      'FORENSICS_SERVICE_HOST',
      'FORENSICS_SERVICE_PORT',
      'FORENSICS_SERVICE_TLS_ENABLED',
    ],
  },
  'forensics-service-config': {
    deviceForensicsValidation: ['DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET_FILE'],
    forensicsAiInbox: ['FORENSICS_AI_INBOX_ENABLED'],
  },
};

function runtimeFeatureCondition(name) {
  return `eq (include "veyviz-hub.runtimeFeatureEnabled" (dict "root" . "name" "${name}")) "true"`;
}

// Hash the source body for the same feature combination that Helm renders.
// Include generated ConfigMap keys before hashing; disabling their entire
// feature then derives the prior body rather than retaining a stale checksum.
function featureBindingChecksum(document, hash) {
  const features =
    document.kind === 'ConfigMap'
      ? Object.keys(RUNTIME_FEATURE_CONFIG_KEYS[document.metadata.name] ?? {})
      : [
            'device-identity-service-secret-manager-owner-v2',
            'forensics-service-secret-manager-placeholder',
          ].includes(document.metadata.name)
        ? ['deviceForensicsValidation']
        : [];
  function branch(index, candidate) {
    if (index === features.length) return hash(candidate);
    const feature = features[index],
      held = structuredClone(candidate);
    if (held.kind === 'ConfigMap') {
      for (const key of RUNTIME_FEATURE_CONFIG_KEYS[held.metadata.name][feature])
        delete held.data[key];
    } else {
      const lines = held.spec.parameters.secrets.split('\n');
      const matches = lines
        .map((line, i) =>
          line.includes('-device-identity-forensics-validation-jwt-secret/versions/') ? i : -1,
        )
        .filter((i) => i >= 0);
      if (
        matches.length !== 1 ||
        !lines[matches[0] + 1]?.includes('path: "DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET"')
      )
        throw new Error(
          `${held.metadata.name} validation secret must have exactly one complete source binding`,
        );
      lines.splice(matches[0], 2);
      held.spec.parameters.secrets = lines.join('\n');
    }
    return `{{ if ${runtimeFeatureCondition(feature)} }}${branch(index + 1, candidate)}{{ else }}${branch(index + 1, held)}{{ end }}`;
  }
  return branch(0, document);
}

function annotateConfigMapDependencyChecksums(documents) {
  const configMapHashes = new Map();
  for (const document of documents) {
    if (
      document?.apiVersion === 'v1' &&
      document?.kind === 'ConfigMap' &&
      typeof document?.metadata?.name === 'string'
    ) {
      const binding = structuredClone(document);
      rewriteRuntimeFeatureConfigKeys(binding);
      if (binding.metadata.name === 'topology-service-config') {
        for (const [key, expected] of [['RECORDINGS_SERVICE_HOST', 'recordings-service'], ['RECORDINGS_SERVICE_PORT', '7001']]) {
          if (Object.hasOwn(binding.data, key) && binding.data[key] !== expected)
            throw new Error('Topology reviewed recording owner endpoint changed: ' + key);
        }
      }
      // Reviewed transport overrides roll through their explicit owner checksums.
      const separatelyTracked = {
        'alerts-service-config': ['OPERATIONS_LEDGER_SERVICE_TLS_ENABLED'],
        'topology-service-config': ['RECORDINGS_SERVICE_HOST', 'RECORDINGS_SERVICE_PORT', 'RECORDINGS_SERVICE_TLS_ENABLED'],
      }[binding.metadata.name] ?? [];
      for (const key of separatelyTracked) delete binding.data[key];
      configMapHashes.set(document.metadata.name, featureBindingChecksum(binding, hashConfigMap));
    }
  }

  for (const document of documents) {
    if (!['Deployment', 'StatefulSet', 'Job'].includes(document?.kind)) {
      continue;
    }
    const podTemplate = document?.spec?.template;
    const dependencies = collectPodConfigMapDependencies(podTemplate?.spec).filter((name) =>
      configMapHashes.has(name),
    );
    if (dependencies.length === 0) {
      continue;
    }

    podTemplate.metadata ??= {};
    podTemplate.metadata.annotations ??= {};
    podTemplate.metadata.annotations['checksum.veyviz.com/runtime-placeholders'] =
      '{{ toJson .Values.runtimePlaceholders | sha256sum }}';
    if (document.kind === 'Deployment' && document.metadata?.name === 'alerts-service') {
      podTemplate.metadata.annotations['checksum.veyviz.com/alerts-runtime'] =
        '{{ toJson .Values.alertsRuntime | sha256sum }}';
    }
    podTemplate.metadata.annotations['checksum.veyviz.com/tenant-catalog'] =
      '{{ toJson .Values.tenantCatalog | sha256sum }}';
    if (AI_SERVICE_MODE_DEPLOYMENTS.has(document.metadata?.name)) {
      podTemplate.metadata.annotations['checksum.veyviz.com/ai-service-deployment-mode'] =
        '{{ include "veyviz-hub.aiServiceDeploymentMode" . | sha256sum }}';
    }
    if (dependencies.some((name) => TENANT_INGEST_DOMAIN_CONFIG_MAPS.has(name))) {
      podTemplate.metadata.annotations['checksum.veyviz.com/tenant-ingest-domain'] =
        `{{ ${TENANT_INGEST_DOMAIN_CHECKSUM_EXPRESSION} }}`;
    }
    if (dependencies.includes('keycloak-config')) {
      podTemplate.metadata.annotations['checksum.veyviz.com/keycloak-admin-url'] =
        '{{ toJson (dict "hostname" (include "veyviz-hub.runtimeValue" (dict "root" . "name" "hub-domain-overlay")) "adminUrl" (include "veyviz-hub.keycloakAdminFrontendUrl" .)) | sha256sum }}';
    }
    for (const name of [...new Set(dependencies)].sort()) {
      podTemplate.metadata.annotations[configMapChecksumAnnotation(name)] =
        configMapHashes.get(name);
    }
  }
}

function collectPodConfigMapDependencies(podSpec) {
  const names = [];
  if (!podSpec || typeof podSpec !== 'object') {
    return names;
  }

  for (const volume of Array.isArray(podSpec.volumes) ? podSpec.volumes : []) {
    const name = volume?.configMap?.name;
    if (typeof name === 'string' && name.trim()) {
      names.push(name.trim());
    }
  }

  const containers = [
    ...(Array.isArray(podSpec.initContainers) ? podSpec.initContainers : []),
    ...(Array.isArray(podSpec.containers) ? podSpec.containers : []),
  ];
  for (const container of containers) {
    for (const envFrom of Array.isArray(container.envFrom) ? container.envFrom : []) {
      const name = envFrom?.configMapRef?.name;
      if (typeof name === 'string' && name.trim()) {
        names.push(name.trim());
      }
    }

    for (const env of Array.isArray(container.env) ? container.env : []) {
      const name = env?.valueFrom?.configMapKeyRef?.name;
      if (typeof name === 'string' && name.trim()) {
        names.push(name.trim());
      }
    }
  }

  return names;
}

function configMapChecksumAnnotation(name) {
  const suffix = `configmap-${name.replace(/[^A-Za-z0-9_.-]/g, '-')}`;
  if (suffix.length <= 63) {
    return `checksum.veyviz.com/${suffix}`;
  }
  const digest = crypto.createHash('sha256').update(name).digest('hex').slice(0, 12);
  return `checksum.veyviz.com/${suffix.slice(0, 50)}-${digest}`;
}

function hashConfigMap(configMap) {
  return `sha256:${crypto
    .createHash('sha256')
    .update(
      stableStringify({
        data: configMap.data ?? {},
        binaryData: configMap.binaryData ?? {},
      }),
    )
    .digest('hex')}`;
}

function annotateSecretProviderClassDependencyChecksums(documents) {
  const secretProviderClassHashes = new Map();
  for (const document of documents) {
    if (
      document?.apiVersion === 'secrets-store.csi.x-k8s.io/v1' &&
      document?.kind === 'SecretProviderClass' &&
      typeof document?.metadata?.name === 'string'
    ) {
      secretProviderClassHashes.set(
        document.metadata.name,
        featureBindingChecksum(document, hashSecretProviderClass),
      );
    }
  }

  for (const document of documents) {
    if (!['Deployment', 'StatefulSet', 'Job'].includes(document?.kind)) {
      continue;
    }
    const podTemplate = document?.spec?.template;
    const dependencies = collectPodSecretProviderClassDependencies(podTemplate?.spec).filter(
      (name) => secretProviderClassHashes.has(name),
    );
    if (dependencies.length === 0) {
      continue;
    }

    podTemplate.metadata ??= {};
    podTemplate.metadata.annotations ??= {};
    if (dependencies.includes('keycloak-config')) {
      podTemplate.metadata.annotations['checksum.veyviz.com/keycloak-admin-url'] =
        '{{ toJson (dict "hostname" (include "veyviz-hub.runtimeValue" (dict "root" . "name" "hub-domain-overlay")) "adminUrl" (include "veyviz-hub.keycloakAdminFrontendUrl" .)) | sha256sum }}';
    }
    for (const name of [...new Set(dependencies)].sort()) {
      podTemplate.metadata.annotations[secretProviderClassChecksumAnnotation(name)] =
        secretProviderClassHashes.get(name);
    }
  }
}

function collectPodSecretProviderClassDependencies(podSpec) {
  const names = [];
  if (!podSpec || typeof podSpec !== 'object') {
    return names;
  }

  for (const volume of Array.isArray(podSpec.volumes) ? podSpec.volumes : []) {
    const driver = volume?.csi?.driver;
    const secretProviderClass = volume?.csi?.volumeAttributes?.secretProviderClass;
    if (
      driver === 'secrets-store-gke.csi.k8s.io' &&
      typeof secretProviderClass === 'string' &&
      secretProviderClass.trim()
    ) {
      names.push(secretProviderClass.trim());
    }
  }

  return names;
}

function secretProviderClassChecksumAnnotation(name) {
  const suffix = `secretproviderclass-${name.replace(/[^A-Za-z0-9_.-]/g, '-')}`;
  if (suffix.length <= 63) {
    return `checksum.veyviz.com/${suffix}`;
  }
  const digest = crypto.createHash('sha256').update(name).digest('hex').slice(0, 12);
  return `checksum.veyviz.com/${suffix.slice(0, 50)}-${digest}`;
}

function hashSecretProviderClass(secretProviderClass) {
  return `sha256:${crypto
    .createHash('sha256')
    .update(
      stableStringify({
        provider: secretProviderClass.spec?.provider,
        parameters: secretProviderClass.spec?.parameters ?? {},
        secretObjects: secretProviderClass.spec?.secretObjects ?? [],
      }),
    )
    .digest('hex')}`;
}

function stableStringify(value) {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableStringify(entry)).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function isUnusedServiceAccount(document, usedServiceAccounts) {
  return document?.kind === 'ServiceAccount' && !usedServiceAccounts.has(document?.metadata?.name);
}

function isUnusedRoleBinding(document, usedServiceAccounts) {
  if (document?.kind !== 'RoleBinding' || !Array.isArray(document.subjects)) {
    return false;
  }

  const serviceAccountSubjects = document.subjects.filter(
    (subject) => subject?.kind === 'ServiceAccount',
  );
  return (
    serviceAccountSubjects.length > 0 &&
    serviceAccountSubjects.every((subject) => !usedServiceAccounts.has(subject.name))
  );
}

function isUnusedSecretProviderClass(document, usedSecretProviderClasses) {
  return (
    document?.kind === 'SecretProviderClass' &&
    !usedSecretProviderClasses.has(document?.metadata?.name)
  );
}

function isUnusedExternalSecret(document, usedKubernetesSecrets) {
  if (document?.kind !== 'ExternalSecret') {
    return false;
  }

  const targetName = document?.spec?.target?.name;
  return typeof targetName === 'string' && !usedKubernetesSecrets.has(targetName);
}

function rewriteRuntimeFeatureConfigKeys(document) {
  if (document.kind === 'ConfigMap') {
    const name = document.metadata?.name;
    if (['api-gateway-alerts-config', 'api-gateway-core-config'].includes(name)) {
      document.data.DASHBOARD_STATS_STREAM_ENABLED = '<dashboard-stats-stream-enabled>';
    } else if (name === 'topology-service-config') {
      document.data.ALERTS_SERVICE_HOST = 'alerts-service';
      document.data.ALERTS_SERVICE_PORT = '7001';
    }
    if (
      ['api-gateway-alerts-config', 'api-gateway-core-config', 'topology-service-config'].includes(
        name,
      )
    ) {
      document.data = Object.fromEntries(
        Object.entries(document.data).sort(([a], [b]) => a.localeCompare(b)),
      );
    }
  }
}

function rewriteRuntimeDocument(document) {
  rewriteRuntimeFeatureConfigKeys(document);
  rewriteTurnRelayRange(document);
  rewriteImages(document);
  rewriteWorkloadIdentity(document);
  rewriteInternalHttpPkiSecretRefs(document);
  rewriteDeploymentApplyCompatibility(document);
  rewriteServiceApplyCompatibility(document);
  pruneLegacySecretSubpathMountsUnderCsiMounts(document);
  pruneTemplateAnnotations(document);
  pruneControllerOwnedRuntimeAnnotations(document);
  return document;
}

function rewriteTurnRelayRange(document) {
  if (!document || typeof document !== 'object') {
    return;
  }

  if (document.kind === 'ConfigMap' && document.metadata?.name === 'turn-config') {
    const config = document.data?.['turnserver.conf'];
    if (typeof config === 'string') {
      document.data['turnserver.conf'] = config
        .replace(/min-port=\d+/g, `min-port=${TURN_RELAY_PORT_MIN}`)
        .replace(/max-port=\d+/g, `max-port=${TURN_RELAY_PORT_MAX}`);
    }
    return;
  }

  if (document.kind === 'Service' && document.metadata?.name === 'turn-udp') {
    document.metadata ??= {};
    document.metadata.annotations ??= {};
    document.metadata.annotations['connectivity.veyviz.com/turn-relay-port-range'] =
      `${TURN_RELAY_PORT_MIN}-${TURN_RELAY_PORT_MAX}/udp`;

    const ports = Array.isArray(document.spec?.ports) ? document.spec.ports : [];
    const basePorts = ports.filter((port) => !/^relay-\d+$/.test(String(port?.name ?? '')));
    const relayPorts = [];
    for (let port = TURN_RELAY_PORT_MIN; port <= TURN_RELAY_PORT_MAX; port += 1) {
      relayPorts.push({
        name: `relay-${port}`,
        protocol: 'UDP',
        port,
        targetPort: port,
      });
    }
    document.spec ??= {};
    document.spec.ports = [...basePorts, ...relayPorts];
    return;
  }

  if (document.kind === 'NetworkPolicy') {
    const annotations = document.metadata?.annotations;
    if (
      annotations &&
      typeof annotations['connectivity.veyviz.com/turn-relay-port-range'] === 'string'
    ) {
      annotations['connectivity.veyviz.com/turn-relay-port-range'] =
        `${TURN_RELAY_PORT_MIN}-${TURN_RELAY_PORT_MAX}/udp`;
    }

    for (const direction of ['ingress', 'egress']) {
      for (const rule of Array.isArray(document.spec?.[direction])
        ? document.spec[direction]
        : []) {
        for (const port of Array.isArray(rule.ports) ? rule.ports : []) {
          if (
            port?.protocol === 'UDP' &&
            Number(port.port) === 49160 &&
            Number(port.endPort) === 49200
          ) {
            port.port = TURN_RELAY_PORT_MIN;
            port.endPort = TURN_RELAY_PORT_MAX;
          }
        }
      }
    }
  }
}

function rewriteDeploymentApplyCompatibility(document) {
  if (document?.apiVersion !== 'apps/v1' || document?.kind !== 'Deployment') {
    return;
  }

  const name = document.metadata?.name;
  if (!name) return;

  const selectorLabels = deploymentSelectorLabels(name);
  document.spec ??= {};
  document.spec.selector = { matchLabels: selectorLabels };
  // See DEPLOYMENT_PROGRESS_DEADLINE_SECONDS. Applied here, with the selector,
  // because this is the one place every Deployment in the bundle passes through.
  document.spec.progressDeadlineSeconds = DEPLOYMENT_PROGRESS_DEADLINE_SECONDS;
  document.spec.template ??= {};
  document.spec.template.metadata ??= {};
  document.spec.template.metadata.labels = {
    ...(document.spec.template.metadata.labels ?? {}),
    ...selectorLabels,
  };

  if (HPA_MANAGED_DEPLOYMENTS.has(name)) {
    delete document.spec.replicas;
  }

  pruneLegacyTopologyRuntimePatchContainer(document);

  for (const container of document.spec.template.spec?.containers ?? []) {
    rewriteLiveCompatibleProbe(name, container);
    rewriteLiveCompatibleEnv(name, container);
    normalizeProbe(container.livenessProbe);
    normalizeProbe(container.readinessProbe);
    normalizeEnv(container.env);
  }
}

function rewriteServiceApplyCompatibility(document) {
  if (document?.apiVersion !== 'v1' || document?.kind !== 'Service') {
    return;
  }

  const name = document.metadata?.name;
  document.metadata ??= {};
  document.metadata.annotations ??= {};
  rewriteServiceIngressNegAnnotation(document);
  if (!SERVICE_SELECTOR_ALIGNED_TO_DEPLOYMENT.has(name)) {
    return;
  }

  document.spec ??= {};
  document.spec.selector = deploymentSelectorLabels(name);
  if (['api-gateway-alerts', 'api-gateway-core'].includes(name)) {
    document.metadata.annotations['cloud.google.com/backend-config'] =
      '{"default":"api-gateway-health"}';
  } else if (name === 'web') {
    document.metadata.annotations['cloud.google.com/backend-config'] =
      '{"default":"web-public-edge"}';
  }
}

function rewriteServiceIngressNegAnnotation(document) {
  const serviceName = document?.metadata?.name;
  if (!SERVICE_STANDALONE_NEG_PORTS[serviceName]) {
    return;
  }

  if (PUBLIC_INGRESS_NEG_SERVICES.has(serviceName)) {
    document.metadata.annotations['cloud.google.com/neg'] = JSON.stringify({ ingress: true });
  } else {
    delete document.metadata.annotations['cloud.google.com/neg'];
  }
}

function pruneLegacyTopologyRuntimePatchContainer(document) {
  if (document?.metadata?.name !== 'topology-service') {
    return;
  }

  const podSpec = document.spec?.template?.spec;
  if (!podSpec || !Array.isArray(podSpec.containers)) {
    return;
  }

  podSpec.containers = podSpec.containers.filter((container) => container?.name !== 'topology');

  const mountedVolumes = new Set(
    podSpec.containers.flatMap((container) =>
      (container.volumeMounts ?? []).map((mount) => mount?.name).filter(Boolean),
    ),
  );
  podSpec.volumes = (podSpec.volumes ?? []).filter((volume) => mountedVolumes.has(volume?.name));
}

function pruneLegacySecretSubpathMountsUnderCsiMounts(document) {
  if (!['Deployment', 'StatefulSet', 'Job'].includes(document?.kind)) {
    return;
  }

  const podSpec = document?.spec?.template?.spec;
  if (!podSpec || typeof podSpec !== 'object') {
    return;
  }

  const volumes = Array.isArray(podSpec.volumes) ? podSpec.volumes : [];
  const csiMountVolumeNames = new Set(
    volumes
      .filter((volume) => volume?.csi?.driver === 'secrets-store-gke.csi.k8s.io')
      .map((volume) => volume.name)
      .filter(Boolean),
  );
  if (csiMountVolumeNames.size === 0) {
    return;
  }

  const secretVolumeNames = new Set(
    volumes
      .filter((volume) => volume?.secret?.secretName)
      .map((volume) => volume.name)
      .filter(Boolean),
  );
  if (secretVolumeNames.size === 0) {
    return;
  }

  const containers = [
    ...(Array.isArray(podSpec.initContainers) ? podSpec.initContainers : []),
    ...(Array.isArray(podSpec.containers) ? podSpec.containers : []),
  ];
  const removedVolumeNames = new Set();

  for (const container of containers) {
    const mounts = Array.isArray(container.volumeMounts) ? container.volumeMounts : [];
    const csiMountPaths = mounts
      .filter(
        (mount) => csiMountVolumeNames.has(mount?.name) && typeof mount.mountPath === 'string',
      )
      .map((mount) => mount.mountPath.replace(/\/+$/, ''));
    if (csiMountPaths.length === 0) {
      continue;
    }

    container.volumeMounts = mounts.filter((mount) => {
      if (!secretVolumeNames.has(mount?.name) || typeof mount.mountPath !== 'string') {
        return true;
      }
      const mountPath = mount.mountPath.replace(/\/+$/, '');
      const nestedUnderCsi = csiMountPaths.some((csiPath) => mountPath.startsWith(`${csiPath}/`));
      if (!nestedUnderCsi) {
        return true;
      }
      removedVolumeNames.add(mount.name);
      return false;
    });
  }

  if (removedVolumeNames.size === 0) {
    return;
  }

  podSpec.volumes = volumes.filter((volume) => !removedVolumeNames.has(volume?.name));
}

function deploymentSelectorLabels(name) {
  const selector = DEPLOYMENT_SELECTOR_OVERRIDES[name];
  if (selector) return selector;

  if (name === 'keycloak') {
    return {
      'app.kubernetes.io/component': 'phase-8jk-z-auth-bootstrap',
      'app.kubernetes.io/name': 'keycloak',
    };
  }

  if (name === 'web') {
    return {
      'app.kubernetes.io/component': 'phase-8jk-y-auth-bootstrap',
      'app.kubernetes.io/name': 'web',
    };
  }

  if (name === 'runtime-config-controller') {
    return {
      'app.kubernetes.io/component': 'runtime-config',
      'app.kubernetes.io/name': 'runtime-config-controller',
    };
  }

  return { 'app.kubernetes.io/name': name };
}

const DEPLOYMENT_SELECTOR_OVERRIDES = {
  'api-gateway-alerts': {
    'app.kubernetes.io/component': 'alerts',
    'app.kubernetes.io/name': 'api-gateway-alerts',
    'app.kubernetes.io/part-of': 'veyviz-hub',
    'veyviz.io/capability-pack': 'alerts',
    'veyviz.io/service-pack': 'alerts',
  },
  'api-gateway-core': {
    'app.kubernetes.io/component': 'platform-core',
    'app.kubernetes.io/name': 'api-gateway-core',
    'app.kubernetes.io/part-of': 'veyviz-hub',
    'veyviz.io/capability-pack': 'platform-core',
    'veyviz.io/service-pack': 'platform-core',
  },
  clamav: {
    'app.kubernetes.io/component': 'reports',
    'app.kubernetes.io/name': 'clamav',
  },
  'cloud-processor': {
    'app.kubernetes.io/component': 'live-video',
    'app.kubernetes.io/name': 'cloud-processor',
    'app.kubernetes.io/part-of': 'veyviz-hub',
    'veyviz.io/capability-pack': 'live-video',
    'veyviz.io/service-pack': 'live-video',
  },
  'device-identity-service': {
    'app.kubernetes.io/component': 'platform-core',
    'app.kubernetes.io/name': 'device-identity-service',
  },
  'forensics-service': {
    'app.kubernetes.io/component': 'forensics',
    'app.kubernetes.io/name': 'forensics-service',
    'app.kubernetes.io/part-of': 'veyviz-hub',
    'veyviz.io/capability-pack': 'forensics',
    'veyviz.io/service-pack': 'forensics',
  },
  'integration-dispatcher': {
    'app.kubernetes.io/component': 'integrations',
    'app.kubernetes.io/name': 'integration-dispatcher',
  },
  'live-transcoder': {
    'app.kubernetes.io/component': 'live-video',
    'app.kubernetes.io/name': 'live-transcoder',
    'app.kubernetes.io/part-of': 'veyviz-hub',
    'veyviz.io/capability-pack': 'live-video',
    'veyviz.io/service-pack': 'live-video',
  },
  mediamtx: {
    'app.kubernetes.io/component': 'live-video',
    'app.kubernetes.io/name': 'mediamtx',
    'app.kubernetes.io/part-of': 'veyviz-hub',
    'veyviz.io/capability-pack': 'live-video',
    'veyviz.io/service-pack': 'live-video',
  },
  'mqtt-bridge': {
    'app.kubernetes.io/component': 'live-video',
    'app.kubernetes.io/name': 'mqtt-bridge',
    'app.kubernetes.io/part-of': 'veyviz-hub',
    'veyviz.io/capability-pack': 'live-video',
    'veyviz.io/service-pack': 'live-video',
  },
  signaling: {
    'app.kubernetes.io/component': 'live-video',
    'app.kubernetes.io/name': 'signaling',
    'app.kubernetes.io/part-of': 'veyviz-hub',
    'veyviz.io/capability-pack': 'live-video',
    'veyviz.io/service-pack': 'live-video',
  },
  turn: {
    'app.kubernetes.io/component': 'live-video',
    'app.kubernetes.io/name': 'turn',
    'app.kubernetes.io/part-of': 'veyviz-hub',
    'veyviz.io/capability-pack': 'live-video',
    'veyviz.io/service-pack': 'live-video',
  },
};

const SERVICE_SELECTOR_ALIGNED_TO_DEPLOYMENT = new Set([
  'api-gateway-alerts',
  'api-gateway-core',
  'keycloak',
  'web',
]);

const PUBLIC_INGRESS_NEG_SERVICES = new Set([
  'api-gateway-alerts',
  'api-gateway-core',
  'keycloak',
  'web',
]);

const SERVICE_STANDALONE_NEG_PORTS = {
  'api-gateway-alerts': 3001,
  'api-gateway-core': 3001,
  keycloak: 8080,
  'mqtt-bridge': 4000,
  signaling: 5000,
  web: 3000,
};

const SERVICE_STANDALONE_NEG_PLACEHOLDERS = {
  'api-gateway-alerts': 'neg-api-alerts-name',
  'api-gateway-core': 'neg-api-core-name',
  keycloak: 'neg-keycloak-name',
  'mqtt-bridge': 'neg-mqtt-bridge-name',
  signaling: 'neg-signaling-name',
  web: 'neg-web-name',
};

function rewriteLiveCompatibleProbe(deploymentName, container) {
  if (!container || typeof container !== 'object') return;

  if (['alerts-service', 'recordings-service', 'reports-service'].includes(deploymentName)) {
    container.livenessProbe = tcpProbe('tcp', 30, 20, 3, 1);
    container.readinessProbe = tcpProbe('tcp', 15, 10, 3, 1);
    return;
  }

  if (deploymentName === 'analytics-service') {
    // Keep the source K8s analytics probe contract. The analytics container
    // exposes port name "tcp", not "http"; rewriting this to HTTP probes
    // makes kubelet reject the probe port before the app can become Ready.
    return;
  }

  if (deploymentName === 'runtime-config-controller') {
    // The controller's HTTP endpoint reports runtime-config readiness and can
    // legitimately return 503 while idle or degraded. Keep kubelet probes at
    // TCP/socket level so Kubernetes verifies process availability without
    // restarting the controller for application-level runtime status.
    return;
  }

  if (deploymentName === 'web') {
    container.livenessProbe = tcpProbe('http', 30, 20, 3, 1);
    container.readinessProbe = httpProbe('/en/login', 'http', 10, 10, 12, 5);
    return;
  }

  if (deploymentName === 'keycloak' && container.name === 'keycloak') {
    container.livenessProbe = tcpProbe('http', 240, 20, 3, 1);
    container.readinessProbe = httpProbe('/keycloak/realms/master', 'http', 120, 10, 36, 5);
  }
}

function rewriteLiveCompatibleEnv(deploymentName, container) {
  if (!container || typeof container !== 'object') return;

  if (deploymentName === 'analytics-service') {
    // Keep the source K8s analytics env contract. It already uses tenant-scoped
    // Secret Manager CSI files; hardcoding QA Kubernetes Secrets breaks prod tenants.
    return;
  }
}

function secretEnv(name, secretName, key) {
  return {
    name,
    valueFrom: {
      secretKeyRef: {
        name: secretName,
        key,
      },
    },
  };
}

function httpProbe(
  path,
  port,
  initialDelaySeconds,
  periodSeconds,
  failureThreshold,
  timeoutSeconds,
) {
  return {
    failureThreshold,
    httpGet: {
      path,
      port,
      scheme: 'HTTP',
    },
    initialDelaySeconds,
    periodSeconds,
    successThreshold: 1,
    timeoutSeconds,
  };
}

function tcpProbe(port, initialDelaySeconds, periodSeconds, failureThreshold, timeoutSeconds) {
  return {
    failureThreshold,
    initialDelaySeconds,
    periodSeconds,
    successThreshold: 1,
    tcpSocket: { port },
    timeoutSeconds,
  };
}

function normalizeProbe(probe) {
  if (!probe || typeof probe !== 'object') return;

  const handlers = ['exec', 'grpc', 'httpGet', 'tcpSocket'].filter((handler) => probe[handler]);
  if (handlers.length <= 1) return;

  const keep = probe.httpGet ? 'httpGet' : probe.tcpSocket ? 'tcpSocket' : handlers[0];
  for (const handler of handlers) {
    if (handler !== keep) probe[handler] = null;
  }
}

function normalizeEnv(env) {
  if (!Array.isArray(env)) return;

  for (const entry of env) {
    if (!entry || typeof entry !== 'object') continue;
    if (entry.value !== undefined && entry.valueFrom !== undefined) {
      entry.valueFrom = null;
    }
  }
}

function rewriteImages(value) {
  if (!value || typeof value !== 'object') {
    return value;
  }

  if (Array.isArray(value)) {
    for (const entry of value) {
      rewriteImages(entry);
    }
    return value;
  }

  if (typeof value.image === 'string' && IMAGE_KEYS.has(value.image)) {
    const key = IMAGE_KEYS.get(value.image);
    value.image = `{{ include "veyviz-hub.image" (dict "root" . "name" "${key}" "default" "${value.image}") }}`;
  }

  for (const entry of Object.values(value)) {
    rewriteImages(entry);
  }

  return value;
}

function rewriteWorkloadIdentity(value) {
  if (!value || typeof value !== 'object') {
    return value;
  }

  if (Array.isArray(value)) {
    for (const entry of value) {
      rewriteWorkloadIdentity(entry);
    }
    return value;
  }

  const serviceAccountName =
    value?.kind === 'ServiceAccount' && typeof value?.metadata?.name === 'string'
      ? value.metadata.name
      : null;
  const annotations = value?.metadata?.annotations;
  if (
    serviceAccountName &&
    annotations &&
    typeof annotations === 'object' &&
    typeof annotations['iam.gke.io/gcp-service-account'] === 'string'
  ) {
    annotations['iam.gke.io/gcp-service-account'] =
      `{{ include "veyviz-hub.gsaEmail" (dict "root" . "name" "${serviceAccountName}") }}`;
  }

  for (const entry of Object.values(value)) {
    rewriteWorkloadIdentity(entry);
  }

  return value;
}

function rewriteInternalHttpPkiSecretRefs(value) {
  if (!value || typeof value !== 'object') {
    return value;
  }

  if (Array.isArray(value)) {
    for (const entry of value) {
      rewriteInternalHttpPkiSecretRefs(entry);
    }
    return value;
  }

  if (value.secretName === 'internal-http-pki-placeholder') {
    value.secretName = '{{ .Values.internalHttpPki.secretName }}';
  }

  for (const entry of Object.values(value)) {
    rewriteInternalHttpPkiSecretRefs(entry);
  }

  return value;
}

function pruneTemplateAnnotations(value) {
  if (!value || typeof value !== 'object') {
    return value;
  }

  if (Array.isArray(value)) {
    for (const entry of value) {
      pruneTemplateAnnotations(entry);
    }
    return value;
  }

  const annotations = value?.metadata?.annotations;
  if (annotations && typeof annotations === 'object') {
    for (const key of TEMPLATE_ANNOTATIONS) {
      delete annotations[key];
    }
  }

  for (const entry of Object.values(value)) {
    pruneTemplateAnnotations(entry);
  }

  return value;
}

function pruneControllerOwnedRuntimeAnnotations(value) {
  if (!value || typeof value !== 'object') {
    return value;
  }

  if (Array.isArray(value)) {
    for (const entry of value) {
      pruneControllerOwnedRuntimeAnnotations(entry);
    }
    return value;
  }

  const annotations = value?.metadata?.annotations;
  if (annotations && typeof annotations === 'object') {
    for (const key of CONTROLLER_OWNED_RUNTIME_ANNOTATIONS) {
      delete annotations[key];
    }
  }

  for (const entry of Object.values(value)) {
    pruneControllerOwnedRuntimeAnnotations(entry);
  }

  return value;
}

function wrapTopologyIamTlsResources(dumped, document) {
  if (document?.kind !== 'Deployment' || document?.metadata?.name !== 'topology-service') {
    return dumped;
  }
  const lines = dumped.split('\n');
  for (const marker of [
    '          name: iam-tls-client',
    '          name: extracted-owner-tls-client-proxies',
  ]) {
    const markerIndex = lines.indexOf(marker);
    if (markerIndex < 0) {
      throw new Error(`topology IAM TLS marker missing: ${marker.trim()}`);
    }
    let start = markerIndex;
    while (start >= 0 && !lines[start].startsWith('        - ')) start -= 1;
    let end = markerIndex + 1;
    while (
      end < lines.length &&
      !lines[end].startsWith('        - ') &&
      !/^\s{0,7}\S/.test(lines[end])
    ) {
      end += 1;
    }
    lines.splice(end, 0, '          {{- end }}');
    lines.splice(start, 0, '          {{- if .Values.iamService.enabled }}');
  }
  return lines.join('\n');
}

function wrapKeycloakCloudSqlProxy(dumped, document) {
  if (document?.kind !== 'Deployment' || document?.metadata?.name !== 'keycloak') {
    return dumped;
  }
  const lines = dumped.split('\n');
  const markerIndex = lines.indexOf('          name: cloud-sql-proxy');
  if (markerIndex < 0) {
    throw new Error('keycloak Cloud SQL proxy container marker missing');
  }
  let start = markerIndex;
  while (start >= 0 && !lines[start].startsWith('        - ')) start -= 1;
  let end = markerIndex + 1;
  while (
    end < lines.length &&
    !lines[end].startsWith('        - ') &&
    !/^\s{0,7}\S/.test(lines[end])
  ) {
    end += 1;
  }
  lines.splice(end, 0, '        {{- end }}');
  lines.splice(start, 0, '        {{- if eq .Values.dataPlane.postgres.backend "cloudsql" }}');
  return lines.join('\n');
}

function materializeCriticalScheduling(dumped, document) {
  const name = document?.metadata?.name;
  if (document?.kind !== 'Deployment' || !CRITICAL_SCHEDULING_DEPLOYMENTS.has(name)) {
    return dumped;
  }
  const lines = dumped.split('\n');
  const templateIndex = lines.indexOf('  template:');
  const podSpecIndex = lines.indexOf('    spec:', templateIndex + 1);
  if (templateIndex < 0 || podSpecIndex < 0) {
    throw new Error('critical scheduling pod spec marker missing for ' + name);
  }
  lines.splice(
    podSpecIndex + 1,
    0,
    '{{ include "veyviz-hub.criticalScheduling" (dict "root" . "name" "' +
      name +
      '") | nindent 6 }}',
  );
  return lines.join('\n');
}

function materializeReportsSeccomp(dumped, document) {
  if (document?.kind !== 'Deployment' || document?.metadata?.name !== 'reports-service') return dumped;
  const lines = dumped.split('\n');
  const container = lines.indexOf('          name: reports-service');
  const security = lines.indexOf('          securityContext:', container + 1);
  if (container < 0 || security < 0) throw new Error('Reports container security context missing');
  lines.splice(security + 1, 0,
    '            {{- if .Values.reportsSeccomp.enabled }}',
    '            seccompProfile:',
    '              type: Localhost',
    '              localhostProfile: veyviz-reports/{{ required "Qualified Reports profile required" (.Files.Get "files/reports-seccomp.json") | sha256sum }}.json',
    '            {{- end }}');
  const pod = lines.indexOf('    spec:', lines.indexOf('  template:') + 1);
  if (pod < 0) throw new Error('Reports pod spec missing');
  lines.splice(pod + 1, 0,
    '      {{- if .Values.reportsSeccomp.enabled }}',
    '      nodeSelector:',
    '        pool: app',
    '        kubernetes.io/os: linux',
    '        kubernetes.io/arch: amd64',
    '      {{- end }}');
  return lines.join('\n');
}

function materializeWorkloadResources(dumped, document) {
  const name = document?.metadata?.name;
  const mapping = WORKLOAD_RESOURCE_VALUE_KEYS.get(name);
  if (!mapping || !['Deployment', 'StatefulSet'].includes(document?.kind)) {
    return dumped;
  }
  const [containerName, valuesKey] = mapping;
  const lines = dumped.split('\n');
  const markerIndex = lines.indexOf('          name: ' + containerName);
  if (markerIndex < 0) {
    throw new Error('workload resource container marker missing for ' + name + '/' + containerName);
  }
  const nextContainerIndex = lines.findIndex(
    (line, index) => index > markerIndex && line.startsWith('        - '),
  );
  const resourceIndex = lines.findIndex(
    (line, index) =>
      index > markerIndex &&
      (nextContainerIndex < 0 || index < nextContainerIndex) &&
      line === '          resources:',
  );
  if (resourceIndex < 0) {
    throw new Error('workload resource block missing for ' + name + '/' + containerName);
  }
  let end = resourceIndex + 1;
  while (
    end < lines.length &&
    (lines[end].startsWith('            ') || lines[end].trim() === '')
  ) {
    end += 1;
  }
  lines.splice(
    resourceIndex,
    end - resourceIndex,
    '          resources:',
    '{{ toYaml .Values.workloadResources.' + valuesKey + ' | nindent 12 }}',
  );
  return lines.join('\n');
}

function materializeReportsPrinter(dumped, document, profile) {
  if (document?.kind !== 'Deployment' || document?.metadata?.name !== 'reports-service') return dumped;
  const preamble = '{{- $reportsPrinter := .Values.reportsPrinter | default dict }}\n';
  if (profile !== 'cost-cell') return preamble + '{{- if $reportsPrinter.enabled }}{{ fail "Reports printer requires the cost-cell resource budget" }}{{- end }}\n' + dumped;
  const pod = document.spec.template.spec;
  const owner = pod.containers.find(container => container.name === 'reports-service');
  if (pod.automountServiceAccountToken !== false ||
      owner.resources.requests.cpu !== '25m' || owner.resources.requests.memory !== '128Mi' ||
      owner.resources.limits.cpu !== '750m' || owner.resources.limits.memory !== '768Mi')
    throw new Error('Reports printer cost-cell budget or token boundary changed');
  const profilePath = 'veyviz-reports/{{ required "Qualified Reports profile required" (.Files.Get "files/reports-seccomp.json") | sha256sum }}.json';
  const printer = {
    name: 'reports-printer', image: owner.image, command: ['/app/printer/launcher'],
    stdin: false, tty: false, env: [], envFrom: [],
    securityContext: {
      runAsNonRoot: true, runAsUser: 10001, runAsGroup: 10001,
      allowPrivilegeEscalation: false, readOnlyRootFilesystem: true,
      capabilities: { drop: ['ALL'] },
      seccompProfile: { type: 'Localhost', localhostProfile: profilePath },
    },
    // Experimental partition; enable only after independent Cloud resource qualification.
    resources: { requests: { cpu: '15m', memory: '64Mi' }, limits: { cpu: '500m', memory: '512Mi' } },
    volumeMounts: [
      { name: 'reports-printer-tmp', mountPath: '/tmp' },
      { name: 'reports-printer-no-token', mountPath: '/var/run/secrets/kubernetes.io/serviceaccount', readOnly: true },
    ],
  };
  const indentYaml = (value, spaces) => yaml.dump(value, { lineWidth: -1, noRefs: true }).trimEnd().split('\n').map(line => ' '.repeat(spaces) + line).join('\n');
  const resources = /          resources:\n(?:            .*\n)+/;
  if (!resources.test(dumped)) throw new Error('Reports owner resources missing');
  dumped = dumped.replace(resources, original =>
    '          {{- if $reportsPrinter.enabled }}\n' +
    indentYaml({ resources: { requests: { cpu: '10m', memory: '64Mi' }, limits: { cpu: '250m', memory: '256Mi' } } }, 10) + '\n' +
    '          {{- else }}\n' + original + '          {{- end }}\n');
  dumped = dumped.replace(/^      securityContext:\n/m,
    '        {{- if $reportsPrinter.enabled }}\n' + indentYaml([printer], 8) + '\n        {{- end }}\n      securityContext:\n');
  dumped = dumped.replace(/^      volumes:\n/m, '      volumes:\n        {{- if $reportsPrinter.enabled }}\n' + indentYaml([
    { name: 'reports-printer-tmp', emptyDir: { medium: 'Memory', sizeLimit: '128Mi' } },
    { name: 'reports-printer-no-token', emptyDir: { medium: 'Memory', sizeLimit: '1Mi' } },
  ], 8) + '\n        {{- end }}\n');
  return preamble + '{{- if and $reportsPrinter.enabled (not .Values.reportsSeccomp.enabled) }}{{ fail "Reports printer requires qualified Reports seccomp" }}{{- end }}\n' + dumped;
}

const MOBILE_PUSH_KEY_HELM_PREAMBLE = "{{- $pushKeyEnabled := .Values.mobileApi.pushKeySecretEnabled | default false -}}\n{{- $pushKeyResource := .Values.mobileApi.pushKeySecretResource | default \"\" -}}\n{{- $pushKeyVersion := .Values.mobileApi.pushKeyVersion | default \"\" -}}\n{{- if not (kindIs \"bool\" $pushKeyEnabled) -}}{{ fail \"mobileApi.pushKeySecretEnabled must be boolean\" }}{{- end -}}\n{{- if $pushKeyEnabled -}}\n{{- if or (not (kindIs \"string\" $pushKeyResource)) (not (regexMatch \"^projects/[a-z0-9-]+/secrets/[a-zA-Z0-9_-]+/versions/[1-9][0-9]*$\" $pushKeyResource)) -}}{{ fail \"mobileApi.pushKeySecretResource must pin a numeric Secret Manager version\" }}{{- end -}}\n{{- if or (not (kindIs \"string\" $pushKeyVersion)) (not (regexMatch \"^[a-zA-Z0-9_-]+$\" $pushKeyVersion)) -}}{{ fail \"mobileApi.pushKeyVersion is required\" }}{{- end -}}\n{{- end }}\n{{- $pushTrialPolicyEnabled := .Values.mobileApi.pushTrialPolicySecretEnabled | default false -}}\n{{- $pushTrialPolicyResource := .Values.mobileApi.pushTrialPolicySecretResource | default \"\" -}}\n{{- $pushDispatchScope := \"\" -}}\n{{- if hasKey .Values.mobileApi \"pushDispatchScope\" -}}{{- $pushDispatchScope = .Values.mobileApi.pushDispatchScope -}}{{- end -}}\n{{- if or (not (kindIs \"string\" $pushDispatchScope)) (not (has $pushDispatchScope (list \"\" \"ordinary\" \"restricted-trial\"))) -}}{{ fail \"mobileApi.pushDispatchScope must be empty, ordinary or restricted-trial\" }}{{- end -}}\n{{- if and (eq $pushDispatchScope \"ordinary\") (or $pushTrialPolicyEnabled (ne $pushTrialPolicyResource \"\")) -}}{{ fail \"Ordinary mobile push dispatch cannot configure a trial policy\" }}{{- end -}}\n{{- if and (eq $pushDispatchScope \"restricted-trial\") (not $pushTrialPolicyEnabled) -}}{{ fail \"Restricted mobile push dispatch requires the pinned trial policy secret\" }}{{- end -}}\n{{- if not (kindIs \"bool\" $pushTrialPolicyEnabled) -}}{{ fail \"mobileApi.pushTrialPolicySecretEnabled must be boolean\" }}{{- end -}}\n{{- if $pushTrialPolicyEnabled -}}\n{{- if or (not (kindIs \"string\" $pushTrialPolicyResource)) (not (regexMatch \"^projects/[a-z0-9-]+/secrets/[a-zA-Z0-9_-]+/versions/[1-9][0-9]*$\" $pushTrialPolicyResource)) -}}{{ fail \"mobileApi.pushTrialPolicySecretResource must pin a numeric Secret Manager version\" }}{{- end -}}\n{{- end }}\n{{- $pushEmptyOnly := .Values.mobileApi.pushRegistrationMigrationEmptyOnly | default false -}}\n{{- $pushMigrationSource := .Values.mobileApi.pushRegistrationMigrationSourceSecretResource | default \"\" -}}\n{{- if not (kindIs \"bool\" $pushEmptyOnly) -}}{{ fail \"mobileApi.pushRegistrationMigrationEmptyOnly must be boolean\" }}{{- end -}}\n{{- if $pushEmptyOnly -}}\n{{- $pushHpa := index .Values.autoscaling.hpa.workloads \"mobile-experience-service\" | default dict -}}\n{{- $pushHpaMin := $pushHpa.minReplicas | default (.Values.autoscaling.hpa.defaults.minReplicas | default 1) -}}\n{{- $pushHpaMax := $pushHpa.maxReplicas | default (.Values.autoscaling.hpa.defaults.maxReplicas | default 3) -}}\n{{- if or (not .Values.autoscaling.hpa.enabled) (eq (toString $pushHpa.enabled) \"false\") (ne (toString $pushHpaMin) \"1\") (ne (toString $pushHpaMax) \"1\") (ne ($pushHpa.targetName | default \"mobile-experience-service\") \"mobile-experience-service\") (ne ($pushHpa.targetKind | default \"Deployment\") \"Deployment\") (ne ($pushHpa.targetApiVersion | default \"apps/v1\") \"apps/v1\") -}}{{ fail \"Empty-only push initialization requires the existing ME Deployment HPA enabled with minReplicas=maxReplicas=1\" }}{{- end -}}\n{{- if or (ne .Values.mobileApi.pushRegistrationMigrationEnabled true) (ne (.Values.mobileApi.pushRegistrationAuthority | default \"alerts\") \"mobile-experience\") (.Values.mobileApi.pushEnabled | default false) (ne (.Values.mobileApi.pushProviderMode | default \"no-send\") \"no-send\") -}}{{ fail \"Empty-only push initialization requires migration enabled, ME authority and disabled/no-send push\" }}{{- end -}}\n{{- if or (not (kindIs \"string\" $pushMigrationSource)) (not (regexMatch \"^projects/[a-z0-9-]+/secrets/[a-zA-Z0-9_-]+/versions/[1-9][0-9]*$\" $pushMigrationSource)) -}}{{ fail \"mobileApi.pushRegistrationMigrationSourceSecretResource must pin a numeric Secret Manager version\" }}{{- end -}}\n{{- else -}}\n{{- if $pushMigrationSource -}}{{ fail \"Remove temporary push migration source resource after empty-only initialization\" }}{{- end -}}\n{{- end }}\n{{- $pushStrategyBridge := .Values.mobileApi.pushBootstrapStrategyBridgeEnabled -}}\n{{- if not (kindIs \"bool\" $pushStrategyBridge) -}}{{ fail \"mobileApi.pushBootstrapStrategyBridgeEnabled must be boolean\" }}{{- end -}}\n{{- if $pushStrategyBridge -}}\n{{- if or (ne .Values.mobileApi.pushRegistrationMigrationEmptyOnly false) (ne .Values.mobileApi.pushRegistrationMigrationEnabled false) (ne (.Values.mobileApi.pushRegistrationAuthority | default \"alerts\") \"alerts\") (ne .Values.mobileApi.pushEnabled false) (ne (.Values.mobileApi.pushProviderMode | default \"no-send\") \"no-send\") (ne .Values.mobileApi.pushKeySecretEnabled false) (ne .Values.mobileApi.pushTrialPolicySecretEnabled false) $pushMigrationSource -}}{{ fail \"Push strategy bridge requires migration/empty-only disabled, Alerts authority, no-send and no new key/policy/source wiring\" }}{{- end -}}\n{{- $bridgeHpa := index .Values.autoscaling.hpa.workloads \"mobile-experience-service\" | default dict -}}\n{{- $bridgeMin := $bridgeHpa.minReplicas | default (.Values.autoscaling.hpa.defaults.minReplicas | default 1) -}}\n{{- $bridgeMax := $bridgeHpa.maxReplicas | default (.Values.autoscaling.hpa.defaults.maxReplicas | default 3) -}}\n{{- if or (not .Values.autoscaling.hpa.enabled) (and (hasKey $bridgeHpa \"minReplicas\") (ne (toString $bridgeHpa.minReplicas) \"1\")) (and (hasKey $bridgeHpa \"maxReplicas\") (ne (toString $bridgeHpa.maxReplicas) \"1\")) (eq (toString $bridgeHpa.enabled) \"false\") (ne (toString $bridgeMin) \"1\") (ne (toString $bridgeMax) \"1\") (ne ($bridgeHpa.targetName | default \"mobile-experience-service\") \"mobile-experience-service\") (ne ($bridgeHpa.targetKind | default \"Deployment\") \"Deployment\") (ne ($bridgeHpa.targetApiVersion | default \"apps/v1\") \"apps/v1\") -}}{{ fail \"Push strategy bridge requires existing ME Deployment HPA enabled with minReplicas=maxReplicas=1\" }}{{- end -}}\n{{- end }}";
const MOBILE_PUSH_KEY_ENV = "            {{- if $pushKeyEnabled }}\n            - name: MOBILE_PUSH_TOKEN_ENCRYPTION_KEY_FILE\n              value: /run/secrets/veyviz/MOBILE_PUSH_TOKEN_ENCRYPTION_KEY\n            - name: MOBILE_PUSH_TOKEN_ENCRYPTION_KEY_VERSION\n              value: {{ $pushKeyVersion | quote }}\n            {{- end }}\n            {{- if ne $pushDispatchScope \"\" }}\n            - name: MOBILE_PUSH_DISPATCH_SCOPE\n              value: {{ $pushDispatchScope | quote }}\n            {{- end }}\n            {{- if $pushTrialPolicyEnabled }}\n            - name: {{ ternary \"MOBILE_PUSH_FRESH_EVENT_POLICY_FILE\" \"MOBILE_PUSH_TRIAL_POLICY_FILE\" (eq $pushDispatchScope \"restricted-trial\") }}\n              value: /run/secrets/veyviz/MOBILE_PUSH_TRIAL_POLICY\n            {{- end }}\n            {{- if $pushEmptyOnly }}\n            - name: MOBILE_PUSH_REGISTRATION_MIGRATION_EMPTY_ONLY\n              value: \"true\"\n            - name: MOBILE_PUSH_REGISTRATION_MIGRATION_SOURCE_URI_FILE\n              value: /run/secrets/veyviz/MOBILE_PUSH_REGISTRATION_MIGRATION_SOURCE_URI\n            {{- end }}";
const MOBILE_PUSH_KEY_SECRET = "      {{- if $pushKeyEnabled }}\n      - resourceName: {{ $pushKeyResource | quote }}\n        path: \"MOBILE_PUSH_TOKEN_ENCRYPTION_KEY\"\n      {{- end }}\n      {{- if $pushTrialPolicyEnabled }}\n      - resourceName: {{ $pushTrialPolicyResource | quote }}\n        path: \"MOBILE_PUSH_TRIAL_POLICY\"\n      {{- end }}\n      {{- if $pushEmptyOnly }}\n      - resourceName: {{ $pushMigrationSource | quote }}\n        path: \"MOBILE_PUSH_REGISTRATION_MIGRATION_SOURCE_URI\"\n      {{- end }}";
const MOBILE_PUSH_KEY_CHECKSUM = "{{- if or $pushKeyEnabled $pushTrialPolicyEnabled $pushEmptyOnly (ne $pushDispatchScope \"\") (eq (.Values.mobileApi.pushRegistrationAuthority | default \"alerts\") \"mobile-experience\") }}\n{{- $pushChecksum := dict \"enabled\" $pushKeyEnabled \"resource\" $pushKeyResource \"version\" $pushKeyVersion \"trialPolicyEnabled\" $pushTrialPolicyEnabled \"trialPolicyResource\" $pushTrialPolicyResource \"emptyOnly\" $pushEmptyOnly \"migrationSource\" $pushMigrationSource \"migrationEnabled\" .Values.mobileApi.pushRegistrationMigrationEnabled \"authority\" .Values.mobileApi.pushRegistrationAuthority -}}\n{{- if ne $pushDispatchScope \"\" -}}{{- $_ := set $pushChecksum \"dispatchScope\" $pushDispatchScope -}}{{- end }}\n        checksum.veyviz.com/mobile-push-key: \u0027{{ toJson $pushChecksum | sha256sum }}\u0027\n{{- end }}";
const MOBILE_PUSH_FIRST_USE_DEPLOYMENT = "{{- if or $pushEmptyOnly $pushStrategyBridge }}\n  replicas: 1\n  strategy:\n    type: Recreate\n    rollingUpdate: null\n{{- end }}";

function materializeMobilePushKey(dumped, document) {
  const name = document?.metadata?.name;
  if (document?.kind === 'Deployment' && name === 'mobile-experience-service') {
    const specMarker = '\nspec:\n';
    if (!dumped.includes(specMarker)) throw new Error('mobile push first-use Deployment spec missing');
    dumped = dumped.replace(specMarker, specMarker + MOBILE_PUSH_FIRST_USE_DEPLOYMENT + '\n');
    const marker = '            - name: MOBILE_EXPERIENCE_MONGO_URI_FILE\n              value: /run/secrets/veyviz/MOBILE_EXPERIENCE_MONGO_URI';
    if (!dumped.includes(marker)) throw new Error('mobile push key env marker missing');
    dumped = dumped.replace(marker, marker + '\n' + MOBILE_PUSH_KEY_ENV);
    const checksumMarker = "        checksum.veyviz.com/tenant-catalog: '{{ toJson .Values.tenantCatalog | sha256sum }}'";
    if (!dumped.includes(checksumMarker)) throw new Error('mobile push key checksum marker missing');
    dumped = dumped.replace(checksumMarker, checksumMarker + '\n' + MOBILE_PUSH_KEY_CHECKSUM);
  }
  if (document?.kind === 'SecretProviderClass' && name === 'mobile-experience-secret-manager-placeholder') {
    const marker = '        path: "MOBILE_EXPERIENCE_MONGO_URI"';
    if (!dumped.includes(marker)) throw new Error('mobile push key CSI marker missing');
    dumped = dumped.replace(marker, marker + '\n' + MOBILE_PUSH_KEY_SECRET);
  }
  return dumped;
}

function wrapMobileNotificationSubscriberToken(dumped, document) {
  const name = document?.metadata?.name;
  const lines = dumped.split('\n');
  if (document?.kind === 'Deployment' && MOBILE_NOTIFICATION_SUBSCRIBER_DEPLOYMENTS.has(name)) {
    const markerIndex = lines.indexOf(
      '            - name: MOBILE_NOTIFICATION_SUBSCRIBER_TOKEN_FILE',
    );
    if (markerIndex < 0) {
      throw new Error('subscriber token env marker missing for ' + name);
    }
    let end = markerIndex + 1;
    while (end < lines.length && lines[end].startsWith('              ')) end += 1;
    lines.splice(end, 0, '            {{- end }}');
    lines.splice(
      markerIndex,
      0,
      '            {{- if .Values.mobileApi.alertFactConsumerEnabled }}',
    );
    return lines.join('\n');
  }
  if (
    document?.kind === 'SecretProviderClass' &&
    MOBILE_NOTIFICATION_SUBSCRIBER_SECRET_PROVIDERS.has(name)
  ) {
    const markerIndex = lines.findIndex(
      (line) => line.includes('path:') && line.includes('MOBILE_NOTIFICATION_SUBSCRIBER_TOKEN'),
    );
    if (markerIndex < 0) {
      throw new Error('subscriber token SecretProviderClass marker missing for ' + name);
    }
    let start = markerIndex;
    while (start >= 0 && !lines[start].startsWith('      - resourceName:')) start -= 1;
    let end = markerIndex + 1;
    while (
      end < lines.length &&
      !lines[end].startsWith('      - resourceName:') &&
      !/^\s{0,5}\S/.test(lines[end])
    ) {
      end += 1;
    }
    lines.splice(end, 0, '      {{- end }}');
    lines.splice(start, 0, '      {{- if .Values.mobileApi.alertFactConsumerEnabled }}');
    return lines.join('\n');
  }
  return dumped;
}
function materializeProfileOwnedWorkloadPolicy(dumped, document) {
  if (document?.kind !== 'Deployment' || document?.metadata?.name !== 'cloud-processor')
    return dumped;
  if (!/^  replicas: 0$/m.test(dumped))
    throw new Error('cloud-processor canonical replicas marker missing');
  const csi = '              secretProviderClass: live-video-secret-manager-placeholder';
  if (dumped.split(csi).length !== 2) throw new Error('cloud-processor read-ticket CSI binding missing or duplicate');
  return dumped.replace(/^  replicas: 0$/m, '  replicas: {{ .Values.cloudProcessor.replicas }}')
    .replace(csi, '              secretProviderClass: cloud-processor-secrets');
}

function optionalProviderCondition(runtimeValueName) {
  return `eq (include "veyviz-hub.runtimeValue" (dict "root" . "name" "${runtimeValueName}")) "true"`;
}

function wrapYamlListItem(lines, marker, condition, documentName) {
  const markerIndexes = lines
    .map((line, index) => (line.includes(marker) ? index : -1))
    .filter((index) => index >= 0);
  if (markerIndexes.length !== 1) {
    throw new Error(
      `${documentName} optional provider marker ${marker} must occur exactly once; found ${markerIndexes.length}`,
    );
  }

  const start = markerIndexes[0];
  const indentation = lines[start].match(/^(\s*)/)?.[1] ?? '';
  let end = start + 1;
  while (end < lines.length) {
    const line = lines[end];
    if (!line.trim()) {
      end += 1;
      continue;
    }
    const nextIndentation = line.match(/^(\s*)/)?.[1].length ?? 0;
    if (nextIndentation <= indentation.length) break;
    end += 1;
  }

  lines.splice(end, 0, `${indentation}{{ end }}`);
  lines.splice(start, 0, `${indentation}{{ if ${condition} }}`);
}

// Egress rules that reach Redis. The Memorystore ipBlock rule and its
// redis-core podSelector replacement are mutually exclusive: with Terraform
// redis_mode=in-cluster no google_redis_instance exists, so no Terraform output
// can fill the CIDR placeholder and an unwrapped ipBlock rule would render an
// invalid cidr. See deploy/helm/veyviz-hub/templates/redis-core.yaml.
const REDIS_CORE_EGRESS_MEMORYSTORE_MARKERS = new Map([
  ['NetworkPolicy/live-video-egress-boundary', 'cidr: <live-video-redis-ip>/32'],
  [
    'NetworkPolicy/integrations-dispatcher-egress-boundary',
    'cidr: <integration-dispatcher-redis-ip>/32',
  ],
]);

function wrapEgressRule(lines, marker, condition, documentName) {
  const matches = lines
    .map((line, index) => (line.includes(marker) ? index : -1))
    .filter((index) => index >= 0);
  if (matches.length !== 1) {
    throw new Error(
      `${documentName} redis egress marker ${marker} must occur exactly once; found ${matches.length}`,
    );
  }
  // spec.egress items sit at indentation 4 in the js-yaml dump; kustomize sorts
  // the keys so the item may start with either `ports:` or `to:`.
  let start = matches[0];
  while (start >= 0 && !/^ {4}- /.test(lines[start])) start -= 1;
  if (start < 0) {
    throw new Error(`${documentName} redis egress marker ${marker} has no enclosing egress item`);
  }
  const indentation = lines[start].match(/^(\s*)/)?.[1] ?? '';
  let end = start + 1;
  while (end < lines.length) {
    const line = lines[end];
    if (!line.trim()) {
      end += 1;
      continue;
    }
    if ((line.match(/^(\s*)/)?.[1].length ?? 0) <= indentation.length) break;
    end += 1;
  }
  lines.splice(end, 0, `${indentation}{{ end }}`);
  lines.splice(start, 0, `${indentation}{{ if ${condition} }}`);
}

function wrapRedisCoreEgress(dumped, document) {
  const documentName = document?.metadata?.name ?? '';
  const memorystoreMarker = REDIS_CORE_EGRESS_MEMORYSTORE_MARKERS.get(
    `${document?.kind ?? ''}/${documentName}`,
  );
  if (!memorystoreMarker) return dumped;

  const lines = dumped.split('\n');
  wrapEgressRule(lines, memorystoreMarker, 'not .Values.redisCore.enabled', documentName);
  wrapEgressRule(
    lines,
    'app.kubernetes.io/name: redis-core',
    '.Values.redisCore.enabled',
    documentName,
  );
  return lines.join('\n');
}

function wrapTurnTcpIngressOwnership(dumped, document) {
  if (
    document?.kind !== 'NetworkPolicy' ||
    document?.metadata?.name !== 'live-video-turn-ingress'
  ) {
    return dumped;
  }

  const lines = dumped.split('\n');
  const rules = [];
  for (let start = 0; start < lines.length; start += 1) {
    if (!/^ {4}- from:$/u.test(lines[start])) continue;
    let end = start + 1;
    while (end < lines.length && !/^ {4}- from:$/u.test(lines[end])) {
      if (/^ {2}\S/u.test(lines[end])) break;
      end += 1;
    }
    rules.push({ start, end, body: lines.slice(start, end).join('\n') });
  }

  const publicTcp = rules.filter(
    ({ body }) =>
      body.includes('cidr: 0.0.0.0/0') &&
      body.includes('protocol: TCP') &&
      !body.includes('protocol: UDP'),
  );
  const machineIngressTcp = rules.filter(({ body }) =>
    body.includes('app.kubernetes.io/name: machine-ingress-tcp-gateway'),
  );
  if (publicTcp.length !== 1 || machineIngressTcp.length !== 1) {
    throw new Error(
      `live-video-turn-ingress must contain one public TCP rule and one machine-ingress TCP rule; found ${publicTcp.length} and ${machineIngressTcp.length}`,
    );
  }

  const wrappedRules = [
    {
      ...publicTcp[0],
      condition:
        'and .Values.machineIngress.turnTcpProxy.standaloneServiceEnabled (not (.Values.machineIngress.turnTcpProxy.enabled | default false))',
    },
    {
      ...machineIngressTcp[0],
      condition: '.Values.machineIngress.turnTcpProxy.enabled | default false',
    },
  ].sort((left, right) => right.start - left.start);
  for (const rule of wrappedRules) {
    lines.splice(rule.end, 0, '    {{ end }}');
    lines.splice(rule.start, 0, `    {{ if ${rule.condition} }}`);
  }
  return lines.join('\n');
}

function wrapOptionalProviderBindings(dumped, document) {
  const documentName = document?.metadata?.name ?? '';
  const bindingKey = `${document?.kind ?? ''}/${documentName}`;
  const bindings = {
    'SecretProviderClass/alerts-service-secret-manager-placeholder': [
      ['-alerts-twilio-auth-token/versions/', 'alerts-twilio-enabled'],
      ['-provider-delivery-callback-hmac-key/versions/', 'provider-delivery-callback-v1-enabled'],
      ['-alerts-meta-app-secret/versions/', 'meta-webhook-enabled'],
      ['-alerts-meta-webhook-verify-token/versions/', 'meta-webhook-enabled'],
    ],
    'Deployment/alerts-service': [
      ['name: TWILIO_AUTH_TOKEN_FILE', 'alerts-twilio-enabled'],
      ['name: ALERTS_DELIVERY_CALLBACK_V1_SECRET_FILE', 'provider-delivery-callback-v1-enabled'],
      ['name: META_APP_SECRET_FILE', 'meta-webhook-enabled'],
      ['name: META_WEBHOOK_VERIFY_TOKEN_FILE', 'meta-webhook-enabled'],
    ],
    'SecretProviderClass/forensics-service-secret-manager-placeholder': [
      ['key: FORENSICS_PROCESSOR_BEARER_TOKEN', 'forensics-processor-enabled'],
      ['-forensics-processor-bearer-token/versions/', 'forensics-processor-enabled'],
    ],
    'Deployment/forensics-service': [
      ['name: FORENSICS_PROCESSOR_BEARER_TOKEN', 'forensics-processor-enabled'],
    ],
    'SecretProviderClass/reports-service-secret-manager-placeholder': [
      ['-reports-summary-llm-api-key/versions/', 'report-summary-llm-enabled'],
      ['-provider-delivery-callback-hmac-key/versions/', 'provider-delivery-callback-v1-enabled'],
    ],
    'Deployment/reports-service': [
      ['name: REPORT_SUMMARY_LLM_API_KEY_FILE', 'report-summary-llm-enabled'],
      ['name: REPORTS_DELIVERY_CALLBACK_V1_SECRET_FILE', 'provider-delivery-callback-v1-enabled'],
    ],
    // The only creator of `tenancy-operator-assertion-runtime-secrets` is the
    // materializer Job, and that Job is itself gated on `.Values.tenancy.enabled`
    // (templates/gke-csi-runtime-secret-materializer.yaml). A required secretKeyRef
    // that renders unconditionally would therefore leave the gateway demanding a
    // Secret nothing creates on any cell that does not run tenancy -- the gateway
    // would never start, which is the front door. Gate the consumer on the same
    // value that gates the producer.
    //
    // Deliberate failure mode: with tenancy ENABLED this stays a REQUIRED
    // secretKeyRef, so a missing key stops the pod instead of letting it serve
    // and refuse every operator approval one request at a time. `optional: true`
    // was rejected for exactly that reason -- a broken deployment must not render
    // as a healthy pod.
    //
    // The active kid rides the same gate. It names a key of that ring, so on a cell
    // with no ring it would name nothing; keeping both halves of the seam on one
    // condition is also what lets the "tenancy off" assertion check the whole seam
    // by name rather than by hope.
    'Deployment/api-gateway-core': [
      ['name: TENANCY_OPERATOR_ASSERTION_SECRETS', '.Values.tenancy.enabled'],
      ['name: TENANCY_OPERATOR_ASSERTION_ACTIVE_KID', '.Values.tenancy.enabled'],
    ],
  }[bindingKey];
  if (!bindings) return dumped;

  const lines = dumped.split('\n');
  for (const [marker, gate] of bindings) {
    // A gate starting with `.` is a raw Helm value path; anything else names a
    // runtimePlaceholder whose "true" string enables the binding.
    const forensicsProcessor = '(eq (include "veyviz-hub.forensicsIntegrationValue" (dict "root" . "key" "processorEnabled" "name" "forensics-processor-enabled")) "true")';
    const condition = gate === 'forensics-processor-enabled'
      ? (document.kind === 'SecretProviderClass'
        ? 'and ' + forensicsProcessor + ' (not (index (default dict .Values.forensicsIntegration) "processorBearerSecretName"))'
        : forensicsProcessor)
      : gate.startsWith('.') ? gate : optionalProviderCondition(gate);
    wrapYamlListItem(lines, marker, condition, documentName);
  }
  dumped = lines.join('\n');
  if (bindingKey === 'Deployment/forensics-service') {
    const marker = '                  key: FORENSICS_PROCESSOR_BEARER_TOKEN\n                  name: forensics-service-secrets-placeholder';
    if (dumped.split(marker).length !== 2) throw new Error('Forensics processor secret binding missing or duplicate');
    dumped = dumped.replace(marker, '                  key: FORENSICS_PROCESSOR_BEARER_TOKEN\n                  name: {{ index (default dict .Values.forensicsIntegration) "processorBearerSecretName" | default "forensics-service-secrets-placeholder" | quote }}');
  }
  return dumped;
}

export function wrapRuntimeFeatureBindings(dumped, document) {
  const name = document.metadata?.name;
  const lines = dumped.split('\n');
  for (const [feature, keys] of Object.entries(
    document.kind === 'ConfigMap' ? (RUNTIME_FEATURE_CONFIG_KEYS[name] ?? {}) : {},
  )) {
    for (const key of keys) {
      if (name === 'topology-service-config' && key === 'ALERTS_SERVICE_TLS_ENABLED') continue;
      const matches = lines
        .map((line, i) => (line.startsWith(`  ${key}:`) ? i : -1))
        .filter((i) => i >= 0);
      if (matches.length !== 1)
        throw new Error(`${name} feature key ${key} must occur exactly once`);
      const i = matches[0];
      const width = name === 'topology-service-config' && key === 'ALERTS_SERVICE_PORT' ? 2 : 1;
      if (width === 2 && !lines[i + 1]?.startsWith('  ALERTS_SERVICE_TLS_ENABLED:'))
        throw new Error('Topology Alerts port/TLS owner block must remain adjacent');
      lines.splice(i + width, 0, '{{- end }}');
      lines.splice(i, 0, `{{- if ${runtimeFeatureCondition(feature)} }}`);
    }
  }
  if (
    document.kind === 'SecretProviderClass' &&
    [
      'device-identity-service-secret-manager-owner-v2',
      'forensics-service-secret-manager-placeholder',
    ].includes(name)
  ) {
    const matches = lines
      .map((line, i) =>
        line.includes('-device-identity-forensics-validation-jwt-secret/versions/') ? i : -1,
      )
      .filter((i) => i >= 0);
    if (
      matches.length !== 1 ||
      !lines[matches[0] + 1]?.includes('path: "DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET"')
    )
      throw new Error(`${name} validation secret must have exactly one complete rendered binding`);
    const i = matches[0];
    lines.splice(i + 2, 0, '{{- end }}');
    lines.splice(i, 0, `{{- if ${runtimeFeatureCondition('deviceForensicsValidation')} }}`);
  }
  if (document.kind === 'Deployment' && name === 'tenancy-service')
    wrapYamlListItem(
      lines,
      'name: MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED',
      runtimeFeatureCondition('tenancyNativeCredential'),
      name,
    );
  if (document.kind === 'NetworkPolicy' && name === 'forensics-ingress-boundary')
    wrapEgressRule(
      lines,
      'app.kubernetes.io/name: device-identity-service',
      runtimeFeatureCondition('deviceForensicsValidation'),
      name,
    );
  return lines.join('\n');
}

function preserveReviewedKeycloakRuntime(dumped, document) {
  if (document.kind === 'ConfigMap' && document.metadata?.name === 'keycloak-config') {
    const pools =
      /^  KC_DB_POOL_INITIAL_SIZE:.*\n  KC_DB_POOL_MAX_SIZE:.*\n  KC_DB_POOL_MIN_SIZE:.*$/m;
    if (!pools.test(dumped)) throw new Error('cost-cell Keycloak pool defaults missing');
    return dumped.replace(pools, (defaults) =>
      [
        '{{- if $reviewedKC.enabled }}',
        '{{- range $name := list "KC_DB_POOL_INITIAL_SIZE" "KC_DB_POOL_MAX_SIZE" "KC_DB_POOL_MIN_SIZE" }}',
        '{{- if hasKey ($reviewedKC.pool | default dict) $name }}',
        '  {{ $name }}: {{ index $reviewedKC.pool $name | quote }}',
        '{{- end }}',
        '{{- end }}',
        '{{- else }}',
        defaults,
        '{{- end }}',
      ].join('\n'),
    );
  }
  if (document.kind === 'Deployment' && document.metadata?.name === 'keycloak') {
    const checksum = /^(\s*checksum\.veyviz\.com\/configmap-keycloak-config: )(.+)$/m;
    if (!checksum.test(dumped)) throw new Error('cost-cell Keycloak config checksum missing');
    return dumped.replace(
      checksum,
      (_, prefix, original) =>
        `${prefix}{{ if $reviewedKC.enabled }}{{ required "Reviewed live Keycloak checksum is required" $reviewedKC.checksum | quote }}{{ else }}${original}{{ end }}`,
    );
  }
  return dumped;
}

const CONNECTED_RELEASE_HELM_PREAMBLE = "{{- range $name := list \"i3-visit-path-qualified\" \"operations-visit-follow-up-qualified\" \"operations-visit-camera-binding-qualified\" \"operations-visit-policy-link-qualified\" \"i4-configured-path-qualified\" \"i3-health-path-qualified\" \"i3-ledger-path-qualified\" \"d4-count-path-qualified\" \"i3-predicate-path-qualified\" \"i3-generic-point-path-qualified\" \"i3-generic-initial-effect-path-qualified\" \"response-policy-staff-dispatch-enabled\" \"operations-manual-visits-enabled\" \"i4-source-cutover-permit\" \"d4-reader-capability-scope\" -}}\n{{- if hasKey ($.Values.runtimePlaceholders | default dict) $name -}}{{ fail \"connectedRelease fields must not be supplied through runtimePlaceholders\" }}{{- end -}}\n{{- end -}}\n{{- $visitGates := .Values.connectedRelease | default dict -}}\n{{- if and (hasKey .Values \"connectedRelease\") (not (kindIs \"map\" .Values.connectedRelease)) -}}{{ fail \"connectedRelease must be a map\" }}{{- end -}}\n{{- range $key, $value := $visitGates -}}{{- if or (not (has $key (list \"i3-visit-path-qualified\" \"operations-visit-follow-up-qualified\" \"operations-visit-camera-binding-qualified\" \"operations-visit-policy-link-qualified\" \"i4-configured-path-qualified\" \"i3-health-path-qualified\" \"i3-ledger-path-qualified\" \"d4-count-path-qualified\" \"i3-predicate-path-qualified\" \"i3-generic-point-path-qualified\" \"i3-generic-initial-effect-path-qualified\" \"response-policy-staff-dispatch-enabled\" \"operations-manual-visits-enabled\" \"i4-source-cutover-permit\"))) (not (kindIs \"string\" $value)) -}}{{ fail \"connectedRelease accepts only reviewed string fields\" }}{{- end -}}{{- end -}}\n{{- range $name := list \"i3-visit-path-qualified\" \"operations-visit-follow-up-qualified\" \"operations-visit-camera-binding-qualified\" \"operations-visit-policy-link-qualified\" \"i4-configured-path-qualified\" \"i3-health-path-qualified\" \"i3-ledger-path-qualified\" \"d4-count-path-qualified\" \"i3-predicate-path-qualified\" \"i3-generic-point-path-qualified\" \"i3-generic-initial-effect-path-qualified\" \"response-policy-staff-dispatch-enabled\" \"operations-manual-visits-enabled\" -}}\n{{- if hasKey $visitGates $name -}}{{- if not (has (index $visitGates $name) (list \"false\" \"true\")) -}}{{ fail \"Visit qualification gates must be true/false strings\" }}{{- end -}}{{- end -}}\n{{- end -}}\n{{- $d4Reader := .Values.d4ReaderRelease | default dict -}}\n{{- if and (hasKey .Values \"d4ReaderRelease\") (not (kindIs \"map\" .Values.d4ReaderRelease)) -}}{{ fail \"d4ReaderRelease must be a map\" }}{{- end -}}\n{{- range $key, $value := $d4Reader -}}{{- if or (not (has $key (list \"cohort\" \"permit\"))) (not (kindIs \"string\" $value)) -}}{{ fail \"d4ReaderRelease accepts only cohort and permit JSON strings\" }}{{- end -}}{{- end -}}\n{{- $d4Cohort := index $d4Reader \"cohort\" | default \"\" -}}{{- $d4Permit := index $d4Reader \"permit\" | default \"\" -}}\n{{- if ne (eq $d4Cohort \"\") (eq $d4Permit \"\") -}}{{ fail \"d4ReaderRelease requires both cohort and permit\" }}{{- end -}}";

const MEASUREMENT_V2_HELM_PREAMBLE =
  "{{- $measurementV2 := .Values.measurementV2 | default dict -}}\n{{- $measurementV2Enabled := $measurementV2.ingestEnabled | default false -}}\n{{- $measurementV2CountOnly := $measurementV2.countOnlyEnabled | default false -}}\n{{- $measurementV2Redis := $measurementV2.redisIngestEnabled | default false -}}\n{{- $measurementV2Start := $measurementV2.redisStartId | default \"\" -}}\n{{- $measurementV2SourceStart := $measurementV2.redisSourceStartId | default \"\" -}}\n{{- range $gate := list $measurementV2CountOnly $measurementV2Redis -}}{{- if not (kindIs \"bool\" $gate) -}}{{ fail \"D2 measurement gates must be boolean\" }}{{- end -}}{{- end -}}\n{{- range $cursor := list $measurementV2Start $measurementV2SourceStart -}}\n{{- if ne $cursor \"\" -}}\n{{- if or (not (kindIs \"string\" $cursor)) (not (regexMatch \"^(0|[1-9][0-9]{0,19})-(0|[1-9][0-9]{0,19})$\" $cursor)) -}}{{ fail \"D2 cutovers must be canonical unsigned stream IDs\" }}{{- end -}}\n{{- range $part := splitList \"-\" $cursor -}}{{- if and (eq (len $part) 20) (gt $part \"18446744073709551615\") -}}{{ fail \"D2 cutover exceeds unsigned 64-bit range\" }}{{- end -}}{{- end -}}\n{{- end -}}{{- end -}}\n{{- if and $measurementV2Redis (or (eq $measurementV2Start \"\") (eq $measurementV2SourceStart \"\")) -}}{{ fail \"D2 Redis activation requires both explicit numeric cutovers\" }}{{- end -}}\n{{- if and (not $measurementV2Enabled) (or $measurementV2CountOnly $measurementV2Redis) -}}{{ fail \"D2 gates require measurement ingest admission\" }}{{- end -}}\n{{- $measurementV2Mode := $measurementV2.ruleEngineMode | default \"off\" -}}\n{{- $measurementV2Tenants := $measurementV2.tenantAllowlist | default list -}}\n{{- if not (kindIs \"bool\" $measurementV2Enabled) -}}{{ fail \"measurementV2.ingestEnabled must be boolean\" }}{{- end -}}\n{{- if not (has $measurementV2Mode (list \"off\" \"shadow\" \"active\")) -}}{{ fail \"measurementV2.ruleEngineMode must be off, shadow or active\" }}{{- end -}}\n{{- if not (kindIs \"slice\" $measurementV2Tenants) -}}{{ fail \"measurementV2.tenantAllowlist must be a list\" }}{{- end -}}\n{{- range $tenant := $measurementV2Tenants -}}{{- if or (not (kindIs \"string\" $tenant)) (not (regexMatch \"^[a-z0-9][a-z0-9-]{0,179}$\" $tenant)) -}}{{ fail \"measurementV2 tenant IDs must be canonical realm IDs\" }}{{- end -}}{{- end -}}\n{{- if ne (len $measurementV2Tenants) (len (uniq $measurementV2Tenants)) -}}{{ fail \"measurementV2 tenant IDs must be unique\" }}{{- end -}}\n{{- if and $measurementV2Enabled (or (and (eq $measurementV2Mode \"off\") (not $measurementV2CountOnly)) (eq (len $measurementV2Tenants) 0)) -}}{{ fail \"Enabled measurementV2 needs a mode and explicit tenant allowlist\" }}{{- end -}}\n{{- if and (not $measurementV2Enabled) (or (ne $measurementV2Mode \"off\") (ne (len $measurementV2Tenants) 0)) -}}{{ fail \"Disabled measurementV2 must retain off mode and empty tenant allowlist\" }}{{- end }}";
const envEnabled =
  '  MEASUREMENT_V2_INGEST_ENABLED: {{ ternary "true" "false" $measurementV2Enabled | squote }}';
const envMode = '  MEASUREMENT_V2_RULE_ENGINE_MODE: {{ $measurementV2Mode | squote }}';
const envTenants =
  '  MEASUREMENT_V2_TENANT_ALLOWLIST: {{ join "," $measurementV2Tenants | squote }}';
const checksum =
  '{{- if $measurementV2Enabled }}\n        checksum.veyviz.com/measurement-v2: \'{{ toJson (dict "ingestEnabled" $measurementV2Enabled "ruleEngineMode" $measurementV2Mode "tenantAllowlist" $measurementV2Tenants "countOnlyEnabled" $measurementV2CountOnly "redisIngestEnabled" $measurementV2Redis "redisStartId" $measurementV2Start) | sha256sum }}\'\n{{- end }}';
export function materializeMeasurementV2Runtime(dumped, document) {
  const name = document?.metadata?.name;
  if (
    document?.kind === 'ConfigMap' &&
    ['analytics-service-config', 'topology-service-config'].includes(name)
  ) {
    if (
      !(
        dumped.includes("  MEASUREMENT_V2_INGEST_ENABLED: 'false'") &&
        dumped.includes("  MEASUREMENT_V2_TENANT_ALLOWLIST: ''")
      )
    )
      throw new Error('Measurement V2 source contract changed');
    dumped = dumped
      .replace("  MEASUREMENT_V2_INGEST_ENABLED: 'false'", envEnabled)
      .replace("  MEASUREMENT_V2_TENANT_ALLOWLIST: ''", envTenants);
    dumped = dumped.replace(envEnabled, envEnabled + "\n" + "  MEASUREMENT_V2_COUNT_ONLY_ENABLED: {{ ternary \"true\" \"false\" $measurementV2CountOnly | squote }}\n  MEASUREMENT_V2_REDIS_INGEST_ENABLED: {{ ternary \"true\" \"false\" $measurementV2Redis | squote }}\n  MEASUREMENT_V2_REDIS_START_ID: {{ $measurementV2Start | squote }}");
    if (name === 'analytics-service-config') {
      if (!dumped.includes("  MEASUREMENT_V2_RULE_ENGINE_MODE: 'off'"))
        throw new Error('Measurement V2 source contract changed');
      dumped = dumped.replace("  MEASUREMENT_V2_RULE_ENGINE_MODE: 'off'", envMode);
    } else
      dumped = dumped.replace(
        envEnabled,
        envEnabled + '\n{{- if $measurementV2Enabled }}\n' + envMode + '\n  ANALYTICS_SERVICE_HOST: analytics-service\n  ANALYTICS_SERVICE_PORT: \'7001\'\n  ANALYTICS_SERVICE_TLS_ENABLED: {{ include "veyviz-hub.runtimeValue" (dict "root" . "name" "analytics-service-tls-enabled") | quote }}\n{{- end }}',
      );
  }
  if (document?.kind === 'Deployment' && ['analytics-service', 'topology-service'].includes(name)) {
    const re = new RegExp(
      '^        checksum\\.veyviz\\.com/configmap-' + name + '-config:.*$',
      'm',
    );
    if (!re.test(dumped)) throw new Error('Measurement V2 source contract changed');
    const ownerChecksum = name === 'topology-service'
      ? checksum.replace('"tenantAllowlist" $measurementV2Tenants', '"tenantAllowlist" $measurementV2Tenants "analyticsServiceHost" "analytics-service" "analyticsServicePort" "7001" "analyticsServiceTlsEnabled" (include "veyviz-hub.runtimeValue" (dict "root" . "name" "analytics-service-tls-enabled"))')
      : checksum;
    dumped = dumped.replace(re, (line) => line + '\n' + ownerChecksum);
    if (name === 'analytics-service') {
      const marker = '            - name: ANALYTICS_MONGO_URI_FILE';
      if (!dumped.includes(marker)) throw new Error('Analytics outbox concurrency marker missing');
      const outboxConcurrency = `{{- if hasKey $measurementV2 "outboxConcurrency" }}
{{- $outboxConcurrency := toString $measurementV2.outboxConcurrency }}
{{- if not (has $outboxConcurrency (list "1" "2" "4")) }}{{ fail "measurementV2.outboxConcurrency must be 1, 2 or 4" }}{{ end }}
            - name: ANALYTICS_MEASUREMENT_OUTBOX_CONCURRENCY
              value: {{ $outboxConcurrency | quote }}
{{- end }}`;
      dumped = dumped.replace(marker, outboxConcurrency + '\n' + marker);
    }
  }
  return dumped;
}

export function materializeDashboardRuntime(dumped, document) {
  const name = document?.metadata?.name;
  if (document?.kind !== 'Deployment' || !['analytics-service', 'api-gateway-core', 'api-gateway-alerts'].includes(name)) return dumped;
  const marker = /^        checksum\.veyviz\.com\/runtime-placeholders:.*$/m;
  if (!marker.test(dumped)) throw new Error('Dashboard owner runtime checksum missing: ' + name);
  return dumped.replace(marker, line => line + '\n{{- if .Values.dashboardRuntime }}\n' +
    `        checksum.veyviz.com/dashboard-runtime: '{{ include "veyviz-hub.dashboardRuntimeChecksum" (dict "root" . "owner" "${name}") }}'\n{{- end }}`);
}


function materializeOwnerConfigBindings(document) {
  if (document.kind !== 'ConfigMap') return document;
  const runtime = name => `<${name}>`;
  const rules = {
    'api-gateway-core-config': ['DASHBOARD_STATS_STREAM_ENABLED', {
      DASHBOARD_STATS_TRIAL_SCOPE: runtime('dashboard-stats-trial-scope'),
      DASHBOARD_STATS_SHARING_DISABLED_TENANTS: runtime('dashboard-stats-sharing-disabled-tenants'),
    }],
    'api-gateway-alerts-config': ['DASHBOARD_STATS_STREAM_ENABLED', {
      DASHBOARD_STATS_TRIAL_SCOPE: runtime('dashboard-stats-trial-scope'),
      DASHBOARD_STATS_SHARING_DISABLED_TENANTS: runtime('dashboard-stats-sharing-disabled-tenants'),
    }],
    'reports-service-config': ['REPORTS_GATEWAY_BASE_URL', {
      REPORTS_INCIDENT_READ_MODE: runtime('reports-incident-read-mode'),
      REPORTS_FIXED_WATERMARK_REPORTS_ENABLED: runtime('reports-fixed-watermark-reports-enabled'),
    }],
    'cloud-processor-config': ['PROCESSOR_CAMERAS_FILE', {
      PROCESSOR_READ_TICKET_API_BASE: '<processor-read-ticket-api-base>',
      PROCESSOR_READ_TICKET_TOKEN_FILE: '/run/secrets/veyviz/live-video/INTERNAL_SERVICE_TOKEN',
      PROCESSOR_BACKGROUND_REFRESH_ENABLED: 'false',
    }],
    'operations-ledger-config': ['OPERATIONS_LEDGER_AUTHORITY_ENABLED', {
      OPERATIONS_LEDGER_SERVICE_TLS_ENABLED: runtime('operations-ledger-service-tls-enabled'),
    }],
    'topology-service-config': ['ALERTS_SERVICE_PORT', {
      ALERTS_SERVICE_TLS_ENABLED: runtime('alerts-service-tls-enabled'),
    }],
    'watchlist-service-config': ['ALERTS_SERVICE_PORT', {
      ALERTS_SERVICE_TLS_ENABLED: runtime('alerts-service-tls-enabled'),
    }],
  };
  let data = { ...document.data };
  const insert = (anchor, additions) => {
    const held = {};
    for (const [key, value] of Object.entries(data)) {
      if (Object.hasOwn(additions, key)) continue;
      held[key] = value;
      if (key === anchor) Object.assign(held, additions);
    }
    if (!Object.hasOwn(data, anchor)) Object.assign(held, additions);
    data = held;
  };
  const rule = rules[document.metadata.name];
  if (rule) insert(...rule);
  if (document.metadata.name === 'forensics-service-config') {
    insert('FORENSICS_CALLBACK_CLIENT_IDS_BY_TENANT_JSON', {
      FORENSICS_EVIDENCE_POLICY_BINDINGS_JSON: runtime('forensics-evidence-policy-bindings-json'),
    });
    insert('RECORDINGS_SERVICE_PORT', { RECORDINGS_SERVICE_TLS_ENABLED: runtime('recordings-service-tls-enabled') });
    insert('WATCHLIST_SERVICE_PORT', { WATCHLIST_SERVICE_TLS_ENABLED: runtime('watchlist-service-tls-enabled') });
  }
  return { ...document, data };
}

function materializeOwnerTransportBindings(dumped, document, profile) {
  const name = document.metadata?.name;
  const aiClientMqttBlock = (value) => '{{- if include "veyviz-hub.aiClientMqttEnabled" . }}\n' + value + '\n{{- end }}';
  const once = (marker, replacement) => {
    if (dumped.split(marker).length !== 2) throw new Error(name + ' owner binding missing or duplicate: ' + marker);
    dumped = dumped.replace(marker, replacement);
  };
  if (document.kind === 'ConfigMap') {
    const ownerConfigPrefixes = {
      "alerts-service-config": "  ALERTS_STORAGE_BINDINGS_JSON: {{ toJson (.Values.alertsStorageBindings | default list) | quote }}\n  ALERT_MEDIA_UPLOAD_BINDING_ID: {{ .Values.alertMediaUploadBinding.id | default \"\" | quote }}\n  ALERT_MEDIA_UPLOAD_BINDING_REVISION: {{ .Values.alertMediaUploadBinding.revision | default \"\" | quote }}\n  TENANCY_SERVICE_HOST: tenancy-service\n  TENANCY_SERVICE_PORT: '7015'\n  TENANCY_SERVICE_TLS_ENABLED: 'true'\n  TOPOLOGY_SERVICE_TLS_ENABLED: {{ include \"veyviz-hub.runtimeValue\" (dict \"root\" . \"name\" \"topology-service-tls-enabled\") | quote }}\n{{- if hasKey $visitGates \"i4-source-cutover-permit\" }}\n  I4_SOURCE_CUTOVER_PERMIT: {{ index $visitGates \"i4-source-cutover-permit\" | quote }}\n{{- end }}\n{{- if ne $d4Cohort \"\" }}\n  D4_COUNT_READER_COHORT: {{ $d4Cohort | quote }}\n  D4_COUNT_READER_PERMIT: {{ $d4Permit | quote }}\n{{- end }}\n{{- if hasKey $visitGates \"d4-reader-capability-scope\" }}\n  D4_COUNT_READER_CAPABILITY_SCOPE: {{ index $visitGates \"d4-reader-capability-scope\" | quote }}\n{{- end }}\n  I3_VISIT_PATH_QUALIFIED: {{ index $visitGates \"i3-visit-path-qualified\" | default \"false\" | quote }}\n  I4_CONFIGURED_PATH_QUALIFIED: {{ index $visitGates \"i4-configured-path-qualified\" | default \"false\" | quote }}\n  I3_HEALTH_PATH_QUALIFIED: {{ index $visitGates \"i3-health-path-qualified\" | default \"false\" | quote }}\n  I3_LEDGER_PATH_QUALIFIED: {{ index $visitGates \"i3-ledger-path-qualified\" | default \"false\" | quote }}\n  D4_COUNT_PATH_QUALIFIED: {{ index $visitGates \"d4-count-path-qualified\" | default \"false\" | quote }}\n  I3_PREDICATE_PATH_QUALIFIED: {{ index $visitGates \"i3-predicate-path-qualified\" | default \"false\" | quote }}\n  I3_GENERIC_POINT_PATH_QUALIFIED: {{ index $visitGates \"i3-generic-point-path-qualified\" | default \"false\" | quote }}\n  I3_GENERIC_INITIAL_EFFECT_PATH_QUALIFIED: {{ index $visitGates \"i3-generic-initial-effect-path-qualified\" | default \"false\" | quote }}\n  RESPONSE_POLICY_STAFF_DISPATCH_ENABLED: {{ index $visitGates \"response-policy-staff-dispatch-enabled\" | default \"false\" | quote }}\n",
      "analytics-service-config": "  I3_HEALTH_PATH_QUALIFIED: {{ index $visitGates \"i3-health-path-qualified\" | default \"false\" | quote }}\n  REDIS_PUBLISHER_LIFECYCLE_SERVICE_HOST: redis-publisher-lifecycle-service\n  REDIS_PUBLISHER_LIFECYCLE_SERVICE_PORT: '7013'\n",
      "api-gateway-alerts-config": "  ALERTS_STORAGE_BINDINGS_JSON: {{ toJson (.Values.alertsStorageBindings | default list) | quote }}\n",
      "api-gateway-core-config": "  RECORDINGS_STORAGE_BINDINGS_JSON: {{ toJson (.Values.recordingsStorageBindings | default list) | quote }}\n  ALERTS_STORAGE_BINDINGS_JSON: {{ toJson (.Values.alertsStorageBindings | default list) | quote }}\n  FORENSICS_STORAGE_BINDINGS_JSON: {{ toJson (.Values.forensicsStorageBindings | default list) | quote }}\n  RTSP_PUBLISH_JWT_ISSUER: {{ .Values.streamTicket.issuer | default \"veyviz-hub\" | quote }}\n",
      "operations-ledger-config": "  OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED: {{ index $visitGates \"operations-visit-follow-up-qualified\" | default \"false\" | quote }}\n  OPERATIONS_VISIT_CAMERA_BINDING_QUALIFIED: {{ index $visitGates \"operations-visit-camera-binding-qualified\" | default \"false\" | quote }}\n  OPERATIONS_VISIT_POLICY_LINK_QUALIFIED: {{ index $visitGates \"operations-visit-policy-link-qualified\" | default \"false\" | quote }}\n  OPERATIONS_MANUAL_VISITS_ENABLED: {{ index $visitGates \"operations-manual-visits-enabled\" | default \"false\" | quote }}\n",
      "signaling-config": "  API_GATEWAY_BASE: {{ printf \"https://%s\" (include \"veyviz-hub.runtimeValue\" (dict \"root\" . \"name\" \"hub-domain-overlay\")) | quote }}\n  RTSP_PUBLISH_JWT_ISSUER: {{ .Values.streamTicket.issuer | default \"veyviz-hub\" | quote }}\n  NODE_EXTRA_CA_CERTS: /run/gateway-authority-ca/node-extra-ca-bundle.crt\n",
    };
    if (ownerConfigPrefixes[name]) once('\ndata:\n', '\ndata:\n' + ownerConfigPrefixes[name]);
    if (name === 'recordings-service-config') {
      once('  CONFIG_PROFILE: recordings', [
        '  RECORDING_MEDIA_UPLOAD_BINDING_ID: {{ .Values.recordingMediaUploadBinding.id | default "" | quote }}',
        '  RECORDING_MEDIA_UPLOAD_BINDING_REVISION: {{ .Values.recordingMediaUploadBinding.revision | default "" | quote }}',
        '  CONFIG_PROFILE: recordings',
        '  ALERTS_SERVICE_HOST: alerts-service',
        "  ALERTS_SERVICE_PORT: '7001'",
        '  ALERTS_SERVICE_TLS_ENABLED: {{ include "veyviz-hub.runtimeValue" (dict "root" . "name" "alerts-service-tls-enabled") | quote }}',
        '  DEVICE_IDENTITY_SERVICE_HOST: device-identity-service',
        "  DEVICE_IDENTITY_SERVICE_PORT: '7012'",
        "  DEVICE_IDENTITY_SERVICE_TLS_ENABLED: 'true'",
        '  IAM_SERVICE_HOST: iam-service',
        "  IAM_SERVICE_PORT: '7013'",
        "  IAM_SERVICE_TLS_ENABLED: 'true'",
        '  TENANCY_SERVICE_HOST: tenancy-service',
        "  TENANCY_SERVICE_PORT: '7015'",
        '  TENANCY_SERVICE_TLS_ENABLED: {{ include "veyviz-hub.runtimeValue" (dict "root" . "name" "internal-service-tls-enabled") | quote }}',
        '  TOPOLOGY_SERVICE_HOST: topology-service',
        "  TOPOLOGY_SERVICE_PORT: '7001'",
        '  TOPOLOGY_SERVICE_TLS_ENABLED: {{ include "veyviz-hub.runtimeValue" (dict "root" . "name" "topology-service-tls-enabled") | quote }}',
        '  RECORDINGS_STORAGE_BINDINGS_JSON: {{ toJson (.Values.recordingsStorageBindings | default list) | quote }}',
        "  RECORDING_THUMBNAIL_WORKER_ENABLED: 'false'",
        '  RECORDING_RETENTION_WORKER_ENABLED: {{ ternary "true" "false" (.Values.recordingRetentionWorkerEnabled | default false) | quote }}',
        '  RTSP_PUBLISH_JWT_ISSUER: {{ .Values.streamTicket.issuer | default "veyviz-hub" | quote }}',
      ].join('\n'));
      once('  INTERNAL_SERVICE_CERT_DIR: /run/internal-http-pki',
        '  INTERNAL_SERVICE_CA_CERT_FILE: /run/internal-http-pki/internal-http-ca.crt\n  INTERNAL_SERVICE_CERT_DIR: /run/internal-http-pki');
    }
    if (['api-gateway-core-config', 'forensics-service-config'].includes(name) && Object.hasOwn(document.data ?? {}, 'AI_SERVICE_DEPLOYMENT_MODE')) {
      once('  AI_SERVICE_DEPLOYMENT_MODE: <ai-service-deployment-mode>',
        '  AI_SERVICE_DEPLOYMENT_MODE: {{ if (index (default dict .Values.n100ForensicsControlledMock) "enabled") }}"cloud"{{ else }}{{ include "veyviz-hub.aiServiceDeploymentMode" . | default "" | quote }}{{ end }}');
    }
    if (name === 'cloud-processor-config') {
      once('  PROCESSOR_READ_TICKET_API_BASE: <processor-read-ticket-api-base>',
        '  PROCESSOR_READ_TICKET_API_BASE: {{ printf "https://%s" (.Values.publicAppIngress.domain | default .Values.tenant.domains.hub) | quote }}');
    }
    if (name === 'forensics-service-config') {
      for (const [key, placeholder, field] of [
        ['FORENSICS_ALLOW_INTERNAL_HTTP_PROCESSOR_URLS', 'forensics-allow-internal-http-processor-urls', 'allowInternalHttpProcessorUrls'],
        ['FORENSICS_ALLOWED_PROCESSOR_BASE_URLS', 'forensics-approved-processor-base-urls', 'allowedProcessorBaseUrls'],
        ['FORENSICS_ALLOWED_SOURCE_HOSTS', 'forensics-approved-source-hosts', 'allowedSourceHosts'],
        ['FORENSICS_CALLBACK_CLIENT_IDS_BY_TENANT_JSON', 'forensics-callback-client-ids-by-tenant-json', 'callbackClientIdsByTenantJson'],
        ['FORENSICS_EVIDENCE_POLICY_BINDINGS_JSON', 'forensics-evidence-policy-bindings-json', 'evidencePolicyBindingsJson'],
        ['FORENSICS_PROCESSOR_BASE_URL', 'forensics-processor-base-url', 'processorBaseUrl'],
        ['FORENSICS_PROCESSOR_ENABLED', 'forensics-processor-enabled', 'processorEnabled'],
      ]) if (dumped.includes('  ' + key + ':')) once(`  ${key}: <${placeholder}>`,
        `  ${key}: {{ include "veyviz-hub.forensicsIntegrationValue" (dict "root" . "name" "${placeholder}" "key" "${field}") | quote }}`);
    }
    if (['mqtt-bridge-config', 'topology-service-config'].includes(name) && Object.hasOwn(document.data ?? {}, 'TOPOLOGY_SYNC_MQTT_ENABLED')) {
      once('  TOPOLOGY_SYNC_MQTT_ENABLED: <topology-sync-mqtt-enabled>',
        '  TOPOLOGY_SYNC_MQTT_ENABLED: {{ if (.Values.topologySyncMqttEnabled | default false) }}"true"{{ else }}{{ include "veyviz-hub.runtimeValue" (dict "root" . "name" "topology-sync-mqtt-enabled") | quote }}{{ end }}');
    }
    if (profile === 'cost-cell') {
      if (name === 'alerts-service-config') {
        const marker = '  ALERTS_OBJECT_PAYLOAD_AUTHORITY: gcs';
        once(marker, `{{- with .Values.alertsRuntime.ticketingReplayFixtureJson }}
{{- if not (and (eq $.Release.Namespace "veyviz-staging") (eq $.Values.global.gcpProjectId "veyviz-staging") (eq $.Values.global.environment "staging")) }}
{{- fail "The Rameez ticketing replay permit requires veyviz-staging." }}
{{- end }}
{{- $permit := mustFromJson . }}
{{- if not (and (kindIs "map" $permit) (eq (len $permit) 10)
  (eq $permit.tenantId "rameez-supermarket") (eq $permit.siteId "Supermarket-UK")
  (eq $permit.registryId "lenovo-rameez-model-tests-rs-cam-01") (eq $permit.principalId "rameez-rs-cam01-replay-qa-20261123")
  (regexMatch "^ticketing-proof-[A-Za-z0-9][A-Za-z0-9_.:-]{0,103}$" (toString $permit.eventId))
  (regexMatch "^[a-f0-9]{64}$" (toString $permit.alertTypeRevision)) (regexMatch "^[a-f0-9]{64}$" (toString $permit.bindingDigest))
  (regexMatch "^[a-f0-9]{64}$" (toString $permit.envelopeHash)) (regexMatch "^[A-Za-z0-9+/]{22}==$" (toString $permit.snapshotMd5Base64))
  (kindIs "float64" $permit.expiresAtMs) (gt (int64 $permit.expiresAtMs) (int64 0))
  (le (int64 $permit.expiresAtMs) (int64 9007199254740991)) (eq (float64 (int64 $permit.expiresAtMs)) $permit.expiresAtMs)) }}
{{- fail "The Rameez ticketing replay permit does not match the scoped fixture." }}
{{- end }}
  ALERTS_TICKETING_NOTIFICATION_FIXTURE: {{ . | quote }}
{{- end }}
${marker}`);
      }
      const enabled = "  AI_CLIENT_MQTT_ENABLED: 'true'";
      const bindings = {
        'api-gateway-core-config': ['CONNECTOR_MQTT_PUBLIC_URL', '  AI_CLIENT_MQTT_URL: {{ include "veyviz-hub.aiClientMqttPublicUrl" . | quote }}'],
        'device-identity-config': ['SERVICE_CLIENT_CONTRACT_CHANGED', enabled],
        'mqtt-bridge-config': ['MQTT_BRIDGE_PORT', '  AI_CLIENT_MQTT_FORWARD_URL: http://ai-client-mqtt:4000/bridge/ai-client-notices'],
        'topology-service-config': ['TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS', enabled],
        'watchlist-service-config': ['WATCHLIST_SYNC_CONFIG_AUTHORITY', enabled],
      };
      if (Object.hasOwn(bindings, name)) {
        const [key, value] = bindings[name];
        const markers = dumped.match(new RegExp(`^  ${key}:.*$`, 'gm')) ?? [];
        if (markers.length !== 1) throw new Error(name + ' AI MQTT binding marker missing or duplicate');
        once(markers[0], markers[0] + '\n' + aiClientMqttBlock(value));
      }
    }
  }
  if (document.kind === 'SecretProviderClass') {
    if (name === "recordings-service-secret-manager-placeholder")
      once("        path: \"MONGO_URI\"", "        path: \"MONGO_URI\"\n      - resourceName: \"projects/{{ include \"veyviz-hub.runtimeValue\" (dict \"root\" . \"name\" \"project-id\") }}/secrets/{{ include \"veyviz-hub.runtimeValue\" (dict \"root\" . \"name\" \"secret-prefix\") }}-iam-internal-service-token/versions/{{ include \"veyviz-hub.runtimeValue\" (dict \"root\" . \"name\" \"version\") }}\"\n        path: \"IAM_INTERNAL_SERVICE_TOKEN\"\n      - resourceName: \"projects/{{ include \"veyviz-hub.runtimeValue\" (dict \"root\" . \"name\" \"project-id\") }}/secrets/{{ include \"veyviz-hub.runtimeValue\" (dict \"root\" . \"name\" \"secret-prefix\") }}-api-internal-service-token/versions/{{ include \"veyviz-hub.runtimeValue\" (dict \"root\" . \"name\" \"version\") }}\"\n        path: \"ALERTS_INTERNAL_SERVICE_TOKEN\"\n      - resourceName: \"projects/{{ include \"veyviz-hub.runtimeValue\" (dict \"root\" . \"name\" \"project-id\") }}/secrets/{{ include \"veyviz-hub.runtimeValue\" (dict \"root\" . \"name\" \"secret-prefix\") }}-device-identity-internal-service-token/versions/{{ include \"veyviz-hub.runtimeValue\" (dict \"root\" . \"name\" \"version\") }}\"\n        path: \"DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN\"");
    if (name === "analytics-service-secret-manager-placeholder")
      once("        path: \"INTERNAL_SERVICE_TOKEN\"", "        path: \"INTERNAL_SERVICE_TOKEN\"\n      - resourceName: \"projects/{{ include \"veyviz-hub.runtimeValue\" (dict \"root\" . \"name\" \"project-id\") }}/secrets/{{ include \"veyviz-hub.runtimeValue\" (dict \"root\" . \"name\" \"secret-prefix\") }}-redis-publisher-lifecycle-internal-service-token/versions/{{ include \"veyviz-hub.runtimeValue\" (dict \"root\" . \"name\" \"version\") }}\"\n        path: \"REDIS_PUBLISHER_LIFECYCLE_INTERNAL_SERVICE_TOKEN\"");
  }
  if (document.kind === 'Deployment') {
    const ownerChecksums = {
      "alerts-service": "        checksum.veyviz.com/provider-storage: {{ toJson (list (.Values.alertsStorageBindings | default list) .Values.alertMediaUploadBinding) | sha256sum | quote }}\n        checksum.veyviz.com/connected-release: '{{ toJson (list (index $visitGates \"i3-visit-path-qualified\" | default \"false\") (index $visitGates \"i4-configured-path-qualified\" | default \"false\") (index $visitGates \"i3-health-path-qualified\" | default \"false\") (index $visitGates \"i3-ledger-path-qualified\" | default \"false\") (index $visitGates \"d4-count-path-qualified\" | default \"false\") (index $visitGates \"i3-predicate-path-qualified\" | default \"false\") (index $visitGates \"i3-generic-point-path-qualified\" | default \"false\") (index $visitGates \"i3-generic-initial-effect-path-qualified\" | default \"false\") (index $visitGates \"response-policy-staff-dispatch-enabled\" | default \"false\") (index $visitGates \"i4-source-cutover-permit\" | default \"\") (index $visitGates \"d4-reader-capability-scope\" | default \"\")) | sha256sum }}'\n        checksum.veyviz.com/d4-reader-continuity: '{{ toJson (list $d4Cohort $d4Permit) | sha256sum }}'",
      "analytics-service": "        checksum.veyviz.com/connected-health: '{{ toJson (list (index $visitGates \"i3-health-path-qualified\" | default \"false\")) | sha256sum }}'",
      "api-gateway-alerts": "        checksum.veyviz.com/provider-storage: {{ toJson (.Values.alertsStorageBindings | default list) | sha256sum | quote }}",
      "api-gateway-core": "        checksum.veyviz.com/stream-ticket-issuer: {{ .Values.streamTicket.issuer | default \"veyviz-hub\" | sha256sum | quote }}\n        checksum.veyviz.com/provider-storage: {{ toJson (list (.Values.recordingsStorageBindings | default list) (.Values.alertsStorageBindings | default list) (.Values.forensicsStorageBindings | default list)) | sha256sum | quote }}",
      "operations-ledger-service": "        checksum.veyviz.com/visit-policy-gates: '{{ printf \"%s|%s|%s|%s\" (index $visitGates \"operations-visit-follow-up-qualified\" | default \"false\") (index $visitGates \"operations-visit-camera-binding-qualified\" | default \"false\") (index $visitGates \"operations-visit-policy-link-qualified\" | default \"false\") (index $visitGates \"operations-manual-visits-enabled\" | default \"false\") | sha256sum }}'",
      "recordings-service": "        checksum.veyviz.com/recording-actions: {{ printf \"%s\\n%s\\n%s\\n%v\\n\" (.Values.streamTicket.issuer | default \"veyviz-hub\") (.Values.streamTicket.publicKeyPem | default \"\") (toJson (.Values.recordingsStorageBindings | default list)) (.Values.recordingRetentionWorkerEnabled | default false) | sha256sum | quote }}\n        checksum.veyviz.com/provider-storage: {{ toJson (list (.Values.recordingsStorageBindings | default list) .Values.recordingMediaUploadBinding) | sha256sum | quote }}",
      "signaling": "        checksum.veyviz.com/historical-authority: {{ printf \"%s\\n%s\\n\" (.Values.streamTicket.issuer | default \"veyviz-hub\") (include \"veyviz-hub.runtimeValue\" (dict \"root\" . \"name\" \"hub-domain-overlay\")) | sha256sum | quote }}",
      "tenancy-service": "        checksum.veyviz.com/operator-realm: {{ .Values.platformOperator.realm | default \"\" | sha256sum | quote }}",
    };
    if (ownerChecksums[name]) {
      const markers = [...dumped.matchAll(/^        checksum\.veyviz\.com\/runtime-placeholders:.*$/gm)];
      if (markers.length !== 1) throw new Error(name + ' owner runtime checksum missing or duplicate');
      once(markers[0][0], ownerChecksums[name] + '\n' + markers[0][0]);
    }
    if (name === 'recordings-service') {
      once("            - name: INTERNAL_SERVICE_TOKEN_FILE\n              value: /run/secrets/veyviz/INTERNAL_SERVICE_TOKEN", "            - name: INTERNAL_SERVICE_TOKEN_FILE\n              value: /run/secrets/veyviz/INTERNAL_SERVICE_TOKEN\n            - name: IAM_INTERNAL_SERVICE_TOKEN_FILE\n              value: /run/secrets/veyviz/IAM_INTERNAL_SERVICE_TOKEN\n            - name: ALERTS_INTERNAL_SERVICE_TOKEN_FILE\n              value: /run/secrets/veyviz/ALERTS_INTERNAL_SERVICE_TOKEN\n            - name: DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE\n              value: /run/secrets/veyviz/DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN\n            - name: RTSP_PUBLISH_JWT_PUBLIC_KEY_PEM\n              valueFrom:\n                configMapKeyRef:\n                  key: publicKeyPem\n                  name: stream-ticket-verification\n                  optional: true");
    }
    if (name === 'analytics-service')
      once("            - name: DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE", "            - name: REDIS_PUBLISHER_LIFECYCLE_INTERNAL_SERVICE_TOKEN_FILE\n              value: /run/secrets/veyviz/REDIS_PUBLISHER_LIFECYCLE_INTERNAL_SERVICE_TOKEN\n            - name: DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE");
    if (name === 'tenancy-service')
      once("            - name: TENANCY_MONGO_URI_FILE", "            - name: PLATFORM_OPERATOR_REALM\n              valueFrom:\n                configMapKeyRef:\n                  key: realm\n                  name: platform-operator-realm\n                  optional: true\n            - name: TENANCY_MONGO_URI_FILE");
    if (name === 'signaling') {
      once("          volumeMounts:", "          volumeMounts:\n            - mountPath: /run/gateway-authority-ca\n              name: gateway-authority-ca\n              readOnly: true");
      once("      volumes:", "      volumes:\n        - name: gateway-authority-ca\n          secret:\n            secretName: '{{ .Values.internalHttpPki.secretName }}'\n            items:\n              - key: node-extra-ca-bundle.crt\n                path: node-extra-ca-bundle.crt");
    }
    const configOwner = name === 'operations-ledger-service' ? 'operations-ledger'
      : name === 'device-identity-service' ? 'device-identity' : name;
    const configMarker = new RegExp('^        checksum\\.veyviz\\.com/configmap-' + configOwner + '-config:.*$', 'm');
    const afterConfig = text => {
      if (!configMarker.test(dumped)) throw new Error(name + ' owner ConfigMap checksum missing');
      dumped = dumped.replace(configMarker, line => line + '\n' + text);
    };
    if (['api-gateway-core', 'forensics-service'].includes(name)) {
      afterConfig('        {{ if (index (default dict .Values.n100ForensicsControlledMock) "enabled") }}\n' +
        '        testing.veyviz.com/n100-controlled-mock: "enabled"\n        {{ end }}' +
        (name === 'forensics-service' ? '\n        checksum.veyviz.com/forensics-owner-transport: {{ include "veyviz-hub.forensicsOwnerTransportChecksum" . | quote }}' : ''));
    }
    if (['alerts-service', 'operations-ledger-service'].includes(name)) {
      afterConfig('        checksum.veyviz.com/alerts-triage-ledger-transport: \'{{ printf "sha256:%s" (include "veyviz-hub.runtimeValue" (dict "root" . "name" "operations-ledger-service-tls-enabled") | sha256sum) }}\'');
    }
    if (['mqtt-bridge', 'topology-service'].includes(name)) {
      const mqtt = '{{- if (.Values.topologySyncMqttEnabled | default false) }}\n' +
        '        checksum.veyviz.com/topology-sync-mqtt-enabled: \'{{ "true" | sha256sum }}\'\n{{- end }}\n';
      const tls = name === 'topology-service'
        ? '        checksum.veyviz.com/alerts-service-tls-enabled: \'{{ include "veyviz-hub.runtimeValue" (dict "root" . "name" "alerts-service-tls-enabled") | sha256sum }}\'\n' : '';
      if (!configMarker.test(dumped)) throw new Error(name + ' MQTT checksum marker missing');
      dumped = dumped.replace(configMarker, line => mqtt + tls + line);
      if (name === 'topology-service') afterConfig(
        '        checksum.veyviz.com/recordings-owner: \'{{ printf "sha256:%s" (toJson (dict "RECORDINGS_SERVICE_HOST" "recordings-service" "RECORDINGS_SERVICE_PORT" "7001" "RECORDINGS_SERVICE_TLS_ENABLED" (include "veyviz-hub.runtimeValue" (dict "root" . "name" "recordings-service-tls-enabled"))) | sha256sum) }}\'');
    }
    if (name === 'watchlist-service') afterConfig(
      '        checksum.veyviz.com/watchlist-alerts-transport: \'{{ include "veyviz-hub.runtimeValue" (dict "root" . "name" "alerts-service-tls-enabled") | sha256sum }}\'');
    if (name === 'mobile-experience-service' && profile === 'cost-cell') {
      if (!configMarker.test(dumped)) throw new Error('mobile rollout checksum marker missing');
      dumped = dumped.replace(configMarker, line => '        rollout.veyviz.com/nonce: \'{{ .Values.mobileApi.rolloutNonce | default "" }}\'\n' + line);
    }
    if (profile === 'cost-cell' && ['api-gateway-core', 'device-identity-service', 'mqtt-bridge', 'topology-service', 'watchlist-service'].includes(name)) {
      const checksum = name === 'api-gateway-core'
        ? '{{ include "veyviz-hub.aiClientMqttPublicUrl" . | sha256sum | quote }}'
        : '\'{{ "true" | sha256sum }}\'';
      afterConfig(aiClientMqttBlock('        checksum.veyviz.com/ai-client-mqtt: ' + checksum));
    }
  }
  if (document.kind === 'NetworkPolicy' && name === 'tenancy-service-ingress-boundary') {
    const mobile = '        - podSelector:\n            matchLabels:\n              app.kubernetes.io/name: mobile-experience-service';
    once(mobile, '{{- if .Values.mobileApi.enabled }}\n' + mobile + '\n{{- end }}');
  }
  return dumped;
}

function materializeI5Runtime(dumped, document) {
  const name = document?.metadata?.name, kind = document?.kind;
  const gate = '{{- if $i5FactVersion }}';
  const done = '{{- end }}';
  const insert = (needle, addition) => {
    if (dumped.split(needle).length !== 2) throw new Error(`I5 ${kind}/${name} marker missing or ambiguous`);
    dumped = dumped.replace(needle, needle + '\n' + addition);
  };
  const token = (secret, version, path) =>
    `      - resourceName: "projects/<project-id>/secrets/<secret-prefix>-${secret}/versions/${version}"\n        path: "${path}"`;
  if (kind === 'ConfigMap' && name === 'operations-ledger-config') {
    insert('  CONFIG_PROFILE: platform-core', `${gate}\n  IAM_SERVICE_HOST: iam-service\n  IAM_SERVICE_PORT: '7013'\n  IAM_SERVICE_TLS_ENABLED: 'true'\n  ALERTS_SERVICE_HOST: alerts-service\n  ALERTS_SERVICE_PORT: '7001'\n  ALERTS_SERVICE_TLS_ENABLED: {{ include "veyviz-hub.runtimeValue" (dict "root" . "name" "alerts-service-tls-enabled") | quote }}\n${done}`);
  }
  if (kind === 'Deployment' && ['alerts-service', 'operations-ledger-service'].includes(name)) {
    const marker = '            - name: INTERNAL_SERVICE_TOKEN_FILE\n              value: /run/secrets/veyviz/INTERNAL_SERVICE_TOKEN';
    const reader = name === 'operations-ledger-service' ? '            - name: IAM_INTERNAL_SERVICE_TOKEN_FILE\n              value: /run/secrets/veyviz/IAM_INTERNAL_SERVICE_TOKEN\n' : '';
    insert(marker, `${gate}\n${reader}            - name: LEDGER_FACT_INTERNAL_TOKEN_FILE\n              value: /run/secrets/veyviz/LEDGER_FACT_INTERNAL_TOKEN\n${done}`);
  }
  if (kind === 'SecretProviderClass' && ['alerts-service-secret-manager-placeholder', 'operations-ledger-service-secret-manager-placeholder'].includes(name)) {
    const marker = '        path: "INTERNAL_SERVICE_TOKEN"';
    const reader = name.startsWith('operations-ledger') ? token('ledger-iam-task-role-reader-token', '{{ index .Values "i5IamTaskRoleReaderSecretVersion" }}', 'IAM_INTERNAL_SERVICE_TOKEN') + '\n' : '';
    insert(marker, `${gate}\n${reader}${token('ledger-alerts-fact-token', '{{ $i5FactVersion }}', 'LEDGER_FACT_INTERNAL_TOKEN')}\n${done}`);
  }
  if (kind === 'NetworkPolicy' && name === 'alerts-ingress-boundary') {
    dumped += `${gate}\n---\napiVersion: networking.k8s.io/v1\nkind: NetworkPolicy\nmetadata:\n  name: ledger-to-alerts-facts\nspec:\n  podSelector:\n    matchLabels:\n      app.kubernetes.io/name: alerts-service\n  policyTypes: [Ingress]\n  ingress:\n    - from:\n        - podSelector:\n            matchLabels:\n              app.kubernetes.io/name: operations-ledger-service\n      ports:\n        - port: 7001\n          protocol: TCP\n${done}\n`;
  }
  if (kind === 'Deployment' && ['alerts-service', 'analytics-service', 'api-gateway-alerts', 'api-gateway-core', 'mobile-experience-service', 'reports-service', 'operations-ledger-service'].includes(name)) {
    const marker = /^        checksum\.veyviz\.com\/runtime-placeholders:.*$/gm;
    const matches = [...dumped.matchAll(marker)];
    if (matches.length !== 1) throw new Error(`I5 ${name} runtime checksum missing or ambiguous`);
    let annotations = '';
    if (name !== 'operations-ledger-service') annotations += `{{- if include "veyviz-hub.i5Admission" . }}\n        checksum.veyviz.com/i5-alerts-tls: '{{ include "veyviz-hub.i5EffectiveAlertsTls" . | sha256sum }}'\n{{- end }}\n`;
    if (name === 'alerts-service' || name === 'operations-ledger-service') {
      const expr = name === 'alerts-service' ? 'printf "%v" (index .Values "i5LedgerFactSecretVersion")' : 'printf "%v/%v" (index .Values "i5LedgerFactSecretVersion") (index .Values "i5IamTaskRoleReaderSecretVersion")';
      annotations += `{{- if include "veyviz-hub.i5Admission" . }}\n        checksum.veyviz.com/i5-owner-credentials: '{{ ${expr} | sha256sum }}'\n{{- end }}\n`;
    }
    dumped = dumped.replace(marker, line => annotations + line);
  }
  return dumped;
}


export function assertI5AlertsTlsSources(sources) {
  const expected = [
    ...[
      'alerts-service-config', 'analytics-service-config', 'api-gateway-alerts-config',
      'api-gateway-core-config', 'device-identity-config', 'mobile-experience-service-config',
      'operations-ledger-config', 'recordings-service-config', 'reports-service-config', 'topology-service-config',
      'watchlist-service-config',
    ].map(name => `ConfigMap/${name}/ALERTS_SERVICE_TLS_ENABLED`),
    'Deployment/topology-service/checksum.veyviz.com/alerts-service-tls-enabled',
    'Deployment/watchlist-service/checksum.veyviz.com/watchlist-alerts-transport',
  ].sort();
  const actual = [...sources].sort();
  // Names prevent a missing receiver being hidden by a duplicate elsewhere.
  if (JSON.stringify(actual) !== JSON.stringify(expected))
    throw new Error(`I5 Alerts TLS source inventory changed: expected ${JSON.stringify(expected)}, actual ${JSON.stringify(actual)}`);
}

function materializeStaffGroupsTrial(dumped, document) {
  const name = document.metadata?.name;
  if (document.kind === 'ConfigMap') {
    const trialConfig = {
      'api-gateway-core-config': [
        '  TICKETING_GROUP_ROUTING_ENABLED: "true"',
        '  TICKETING_STAFF_GROUPS_TENANT_ID: {{ $staffGroupsTrial | quote }}',
      ],
      'web-config': [
        '  VEYVIZ_STAFF_GROUPS_WEB_TENANT: {{ $staffGroupsTrial | quote }}',
        '  VEYVIZ_STAFF_GROUPS_WEB_MANAGEMENT: "true"',
      ],
    }[name];
    if (trialConfig) {
      return dumped.replace('data:\n', ['data:', '{{- if $staffGroupsTrial }}', ...trialConfig, '{{- end }}', ''].join('\n'));
    }
  }
  if (document.kind === 'Deployment' && ['api-gateway-core', 'web'].includes(name)) {
    const checksum = name === 'api-gateway-core'
      ? /^        checksum\.veyviz\.com\/configmap-api-gateway-core-config:.*\n\{\{- if include "veyviz-hub\.aiClientMqttEnabled" \. \}\}\n        checksum\.veyviz\.com\/ai-client-mqtt:.*\n\{\{- end \}\}$/m
      : /^        checksum\.veyviz\.com\/configmap-web-config:.*$/m;
    if (!checksum.test(dumped)) throw new Error(`Staff Groups trial config checksum missing for ${name}`);
    return dumped.replace(checksum, (line) => [
      line,
      '        {{- if $staffGroupsTrial }}',
      '        checksum.veyviz.com/staff-groups-trial: {{ $staffGroupsTrial | sha256sum | quote }}',
      '        {{- end }}',
    ].join('\n'));
  }
  return dumped;
}

export function renderBundle(documents, { source = DEFAULT_SOURCE, profile = 'default', strictI5 = false } = {}) {
  const alertsTlsSource = 'include "veyviz-hub.runtimeValue" (dict "root" . "name" "alerts-service-tls-enabled")';
  const alertsTlsSources = [];
  const body = documents
    .map((document) => {
      let renderedDocument = document;
      if (
        profile === 'cost-cell' && document.apiVersion === 'v1' &&
        document.kind === 'Service' && document.metadata?.name === 'runtime-config-controller'
      ) {
        // Retain the reviewed upgrade-compatible Service metadata across regeneration.
        renderedDocument = structuredClone(document);
        for (const key of ['veyviz.io/gitops-entrypoint', 'veyviz.io/scaffold', 'veyviz.io/source-doc'])
          delete renderedDocument.metadata.annotations?.[key];
        for (const key of ['gitops.veyviz.com/environment', 'gitops.veyviz.com/scope', 'runtime.veyviz.com/phase', 'veyviz.io/cost-cell'])
          delete renderedDocument.metadata.labels?.[key];
        if (renderedDocument.metadata.annotations && Object.keys(renderedDocument.metadata.annotations).length === 0)
          delete renderedDocument.metadata.annotations;
      }
      renderedDocument = materializeOwnerConfigBindings(renderedDocument);
      let dumped = yaml.dump(renderedDocument, {
        lineWidth: -1,
        noRefs: true,
        sortKeys: false,
      });
      if (
        profile === 'cost-cell' &&
        document.kind === 'NetworkPolicy' &&
        document.metadata?.name === 'integrations-dispatcher-egress-boundary'
      ) {
        if (
          !Array.isArray(document.spec?.policyTypes) ||
          !document.spec.policyTypes.includes('Ingress') ||
          !Array.isArray(document.spec?.ingress) ||
          document.spec.ingress.length !== 0 ||
          dumped.split('  ingress: []\n').length - 1 !== 1
        ) {
          throw new Error('cost-cell dispatcher canonical ingress requires explicit Ingress and exactly one empty rule list');
        }
        dumped = dumped.replace(
          '  ingress: []\n',
          '  # Explicit Ingress denies inbound traffic; omit API-omitted empty rules.\n',
        );
      }
      dumped = materializeMeasurementV2Runtime(dumped, document);
      dumped = materializeDashboardRuntime(dumped, document);
      dumped = wrapTopologyIamTlsResources(dumped, document);
      dumped = wrapKeycloakCloudSqlProxy(dumped, document);
      dumped = materializeCriticalScheduling(dumped, document);
      dumped = materializeWorkloadResources(dumped, document);
      dumped = materializeReportsSeccomp(dumped, document);
      dumped = materializeReportsPrinter(dumped, document, profile);
      dumped = wrapMobileNotificationSubscriberToken(dumped, document);
      if (profile === 'cost-cell') dumped = materializeMobilePushKey(dumped, document);
      dumped = materializeProfileOwnedWorkloadPolicy(dumped, document);
      dumped = wrapOptionalProviderBindings(dumped, document);
      dumped = wrapRuntimeFeatureBindings(dumped, document);
      dumped = wrapRedisCoreEgress(dumped, document);
      dumped = wrapTurnTcpIngressOwnership(dumped, document);
      if (profile === 'cost-cell') dumped = preserveReviewedKeycloakRuntime(dumped, document);
      if (
        profile === 'cost-cell' &&
        document.kind === 'Deployment' &&
        ['analytics-service', 'api-gateway-core', 'operations-ledger-service'].includes(
          document.metadata.name,
        )
      ) {
        const marker = /^(\s*)checksum\.veyviz\.com\/configmap-(?:analytics-service|api-gateway-core|operations-ledger)-config:.*$/gm;
        if ([...dumped.matchAll(marker)].length !== 1)
          throw new Error('Operations config consumer runtime checksum missing');
        dumped = dumped.replace(
          marker,
          (original, indent) =>
            `${original}\n{{- if .Values.operationsLedger.tenantConfigOverrides }}\n${indent}checksum.veyviz.com/operations-ledger-tenant-config: {{ printf "sha256:%s" (include "veyviz-hub.operationsLedgerTenantConfigJson" . | sha256sum) | quote }}\n{{- end }}`,
        );
      }
      dumped = materializeOwnerTransportBindings(dumped, document, profile);
      if (profile === 'cost-cell') dumped = materializeStaffGroupsTrial(dumped, document);
      if (strictI5) dumped = materializeI5Runtime(dumped, document);
      if (strictI5) {
        for (const line of materializeRuntimePlaceholders(dumped).split('\n')) {
          for (let index = 0; index < line.split(alertsTlsSource).length - 1; index++)
            alertsTlsSources.push(`${document.kind}/${document.metadata.name}/${line.trim().split(':')[0]}`);
        }
      }
      const condition = helmConditionForRuntimeDocument(document);
      if (!condition) {
        return dumped;
      }
      return `${condition}\n${dumped}{{- end }}\n`;
    })
    .join('---\n');

  const materialized = materializeRuntimePlaceholders(body);
  if (strictI5) assertI5AlertsTlsSources(alertsTlsSources);
  const i5Materialized = materialized.replaceAll(alertsTlsSource, 'include "veyviz-hub.i5EffectiveAlertsTls" .');
  return [
    runtimeBundleGate(profile),
    ...(profile === 'cost-cell' ? ['{{- $staffGroupsTrial := include "veyviz-hub.staffGroupsTrialRealm" . -}}'] : []),
    '{{- $i5FactVersion := "" -}}{{- if include "veyviz-hub.i5Admission" . -}}{{- $i5FactVersion = toString (index .Values "i5LedgerFactSecretVersion") -}}{{- end -}}',
    ...(profile === 'cost-cell'
      ? ['{{- $reviewedKC := .Values.reviewedKeycloakRuntime | default dict }}']
      : []),
    CONNECTED_RELEASE_HELM_PREAMBLE,
    MEASUREMENT_V2_HELM_PREAMBLE,
    ...(profile === 'cost-cell' ? [MOBILE_PUSH_KEY_HELM_PREAMBLE] : []),
    '# Generated by tools/deploy/render-helm-runtime-bundle.mjs.',
    `# Source: ${source}. Regenerate instead of editing by hand.`,
    i5Materialized.trimEnd(),
    '{{- end }}',
    '',
  ].join('\n');
}

function helmConditionForRuntimeDocument(document) {
  // In a fixed-quota public-machine-ingress cell, HAProxy carries TURN TCP on
  // the existing machine-ingress forwarding rule and passes it through to the
  // internal `turn` Service. Keep this standalone public Service for every
  // other profile, but do not render the duplicate TCP rule in that shape.
  if (document?.kind === 'Service' && document?.metadata?.name === 'turn-tcp') {
    return '{{- if and .Values.machineIngress.turnTcpProxy.standaloneServiceEnabled (not (.Values.machineIngress.turnTcpProxy.enabled | default false)) }}';
  }
  if (
    ['ServiceAccount', 'ConfigMap', 'Deployment'].includes(document?.kind) &&
    ['cloud-processor', 'cloud-processor-config'].includes(document?.metadata?.name)
  ) {
    return '{{- if .Values.cloudProcessor.enabled }}';
  }
  // Operations Ledger ships under the always-on `platform-core` service pack, so
  // the label gate below can never drop it. Gate it by name instead, the same way
  // cloud-processor is gated.
  if (String(document?.metadata?.name ?? '').startsWith('operations-ledger')) {
    return '{{- if .Values.operationsLedger.enabled }}';
  }
  // Same reason as operations-ledger: tenancy ships under the always-on
  // `platform-core` service pack, so the label gate below can never drop it.
  // Default-off in values.yaml -- production does not run it yet.
  if (String(document?.metadata?.name ?? '').startsWith('tenancy')) {
    return '{{- if .Values.tenancy.enabled }}';
  }
  // Same reason again: the integration hub (pack 12/13 -- payment adapters, provider
  // webhook intake, money ledger) ships under the always-on `platform-core` service
  // pack. Default-off in values.yaml and off in every rendered environment -- no
  // billing code exists to run yet. The prefix cannot catch `integration-dispatcher`,
  // which is a different service in the `integrations` pack with its own module gate.
  if (String(document?.metadata?.name ?? '').startsWith('integration-hub')) {
    return '{{- if .Values.integrationHub.enabled }}';
  }
  // The forensics workload-identity ServiceAccount carries no service-pack label,
  // so it survived every forensics gate. Tie it to the same one its Deployment uses.
  if (document?.kind === 'ServiceAccount' && document?.metadata?.name === 'forensics-service') {
    return '{{- if eq (include "veyviz-hub.servicePackEnabled" (dict "root" . "servicePack" "forensics")) "true" }}';
  }
  // ClamAV is consumed by both reports and watchlist uploads (CLAMAV_REQUIRED=true
  // in the watchlist-service configmap), but it ships labelled service-pack
  // "reports" and would fail-close watchlist face enrolment if reports were ever
  // disabled alone. Gate it on either pack being on.
  if (
    ['Deployment', 'Service', 'NetworkPolicy'].includes(document?.kind) &&
    document?.metadata?.labels?.['app.kubernetes.io/name'] === 'clamav'
  ) {
    return '{{- if or (eq (include "veyviz-hub.servicePackEnabled" (dict "root" . "servicePack" "reports")) "true") (eq (include "veyviz-hub.servicePackEnabled" (dict "root" . "servicePack" "watchlist")) "true") }}';
  }
  const labels = document?.metadata?.labels;
  if (!labels || typeof labels !== 'object') {
    return '';
  }
  const servicePack =
    labels['veyviz.io/service-pack'] ?? labels['veyviz.io/service-pack-slice'] ?? '';
  if (!SERVICE_PACKS_WITH_MODULE_GATES.has(servicePack)) {
    return '';
  }
  if (
    document?.kind === 'NetworkPolicy' &&
    document?.metadata?.name === 'forensics-processor-egress-placeholder'
  ) {
    return `{{- if and (eq (include "veyviz-hub.servicePackEnabled" (dict "root" . "servicePack" "${servicePack}")) "true") (${optionalProviderCondition('forensics-processor-enabled')}) }}`;
  }
  if (document?.kind === 'Job' && document?.metadata?.name === 'forensics-migrate') {
    return `{{- if and (eq (include "veyviz-hub.servicePackEnabled" (dict "root" . "servicePack" "${servicePack}")) "true") .Values.runtime.forensicsRunMigrations }}`;
  }
  return `{{- if eq (include "veyviz-hub.servicePackEnabled" (dict "root" . "servicePack" "${servicePack}")) "true" }}`;
}

function runtimeBundleGate(profile) {
  if (profile === 'default') {
    return '{{- if and .Values.runtimeBundle.enabled (or (not .Values.runtimeBundle.profile) (eq .Values.runtimeBundle.profile "default")) }}';
  }
  return `{{- if and .Values.runtimeBundle.enabled (eq .Values.runtimeBundle.profile "${profile}") }}`;
}

export function materializeRuntimePlaceholders(text) {
  return text
    .split('\n')
    .map((line) => {
      const exactValue = line.match(/^(\s*[^#\n]*:\s*)(<[A-Za-z][A-Za-z0-9_.:/-]*>)(\s*)$/);
      if (exactValue) {
        const [, prefix, placeholder, suffix] = exactValue;
        const [, name] = placeholder.match(EXACT_PLACEHOLDER_VALUE_PATTERN);
        if (name === 'keycloak-admin-host-overlay') {
          const indentation = prefix.match(/^(\s*)/)?.[1] ?? '';
          return [
            `${indentation}{{ $keycloakAdminUrl := include "veyviz-hub.keycloakAdminFrontendUrl" . }}`,
            `${indentation}{{ if $keycloakAdminUrl }}`,
            `${prefix}{{ $keycloakAdminUrl | quote }}${suffix}`,
            `${indentation}{{ end }}`,
          ].join('\n');
        }
        return `${prefix}${helmExpressionForPlaceholder(name, true)}${suffix}`;
      }

      const exactListValue = line.match(/^(\s*-\s*)(<[A-Za-z][A-Za-z0-9_.:/-]*>)(\s*)$/);
      if (exactListValue) {
        const [, prefix, placeholder, suffix] = exactListValue;
        const [, name] = placeholder.match(EXACT_PLACEHOLDER_VALUE_PATTERN);
        return `${prefix}${helmExpressionForPlaceholder(name, true)}${suffix}`;
      }

      return line.replace(PLACEHOLDER_PATTERN, (_match, name) =>
        helmExpressionForPlaceholder(name, false),
      );
    })
    .join('\n');
}

function helmExpressionForPlaceholder(name, quoted) {
  if (name === 'alerts-whatsapp-provider' || name === 'alerts-attach-image') {
    const property = name === 'alerts-whatsapp-provider' ? 'whatsappProvider' : 'attachImage';
    const fallback = `include "veyviz-hub.runtimeValue" (dict "root" . "name" "${name}")`;
    const expression = `default (${fallback}) .Values.alertsRuntime.${property}`;
    return quoted ? `{{ ${expression} | quote }}` : `{{ ${expression} }}`;
  }

  if (name === 'runtime-config-processor-workload-optional') {
    return quoted
      ? '{{ (not .Values.cloudProcessor.enabled) | quote }}'
      : '{{ (not .Values.cloudProcessor.enabled) }}';
  }
  if (name === 'alert-media-upload-gcs-config-checksum') {
    return `'{{ ${ALERT_MEDIA_UPLOAD_GCS_CHECKSUM_EXPRESSION} }}'`;
  }
  if (name === 'platform-operator-realm-checksum') {
    return `'{{ ${PLATFORM_OPERATOR_REALM_CHECKSUM_EXPRESSION} }}'`;
  }

  const mobileBooleanValues = new Map([
    ['mobile-api-v1-enabled', '.Values.mobileApi.enabled'],
    ['mobile-native-credential-login-enabled', '.Values.mobileApi.nativeCredentialLoginEnabled'],
    ['mobile-stream-token-enabled', '.Values.mobileApi.streamEnabled'],
    ['mobile-recording-export-enabled', '.Values.mobileApi.recordingExportEnabled'],
    ['mobile-lnpr-enabled', '.Values.mobileApi.lnprEnabled'],
    ['mobile-push-enabled', '.Values.mobileApi.pushEnabled'],
    ['mobile-alert-fact-consumer-enabled', '.Values.mobileApi.alertFactConsumerEnabled'],
    [
      'mobile-push-registration-migration-enabled',
      '.Values.mobileApi.pushRegistrationMigrationEnabled',
    ],
  ]);
  const mobileBooleanValue = mobileBooleanValues.get(name);
  if (mobileBooleanValue) {
    const expression = `ternary "true" "false" (${mobileBooleanValue} | default false)`;
    return quoted ? `{{ ${expression} | quote }}` : `{{ ${expression} }}`;
  }
  if (name === 'mobile-api-v1-allowed-tenants') {
    const expression = 'join "," (.Values.mobileApi.allowedTenants | default list)';
    return quoted ? `{{ ${expression} | quote }}` : `{{ ${expression} }}`;
  }
  if (name === 'mobile-native-credential-login-allowed-tenants')
    return quoted
      ? '{{ join "," (.Values.mobileApi.nativeCredentialLoginAllowedTenants | default list) | quote }}'
      : '{{ join "," (.Values.mobileApi.nativeCredentialLoginAllowedTenants | default list) }}';
  if (name === 'policy-audit-traffic-switched') {
    const expression =
      'ternary "true" "false" (.Values.policyAuditService.trafficSwitched | default false)';
    return quoted ? `{{ ${expression} | quote }}` : `{{ ${expression} }}`;
  }
  if (name === 'mobile-push-provider-mode') {
    const expression = '.Values.mobileApi.pushProviderMode | default `no-send`';
    return quoted ? `{{ ${expression} | quote }}` : `{{ ${expression} }}`;
  }
  if (name === 'mobile-push-registration-authority') {
    const expression = '.Values.mobileApi.pushRegistrationAuthority | default `alerts`';
    return quoted ? `{{ ${expression} | quote }}` : `{{ ${expression} }}`;
  }

  const valueExpression = HELM_VALUE_PLACEHOLDERS.get(name);
  if (valueExpression) {
    const expression = `${valueExpression} | default ""`;
    if (HELM_QUOTED_VALUE_PLACEHOLDERS.has(name)) {
      return `'{{ ${expression} }}'`;
    }
    return quoted ? `{{ ${expression} | quote }}` : `{{ ${expression} }}`;
  }

  const helper = HELM_HELPER_PLACEHOLDERS.get(name);
  const expression = helper
    ? `include "veyviz-hub.${helper}" .`
    : `include "veyviz-hub.runtimeValue" (dict "root" . "name" "${name}")`;
  return quoted ? `{{ ${expression} | quote }}` : `{{ ${expression} }}`;
}

function runKubectlKustomize(sourcePath) {
  const result = childProcess.spawnSync('kubectl', ['kustomize', sourcePath], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
    maxBuffer: 64 * 1024 * 1024,
  });

  if (result.status !== 0) {
    throw new Error((result.stderr || result.stdout || 'kubectl kustomize failed').trim());
  }

  return result.stdout;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.errors.length > 0) {
    console.error('FAIL helm runtime bundle render');
    for (const issue of args.errors) {
      console.error(`- ${issue}`);
    }
    process.exitCode = 2;
    return;
  }

  const rendered = runKubectlKustomize(args.source);
  const documents = yaml.loadAll(rendered);
  const runtimeDocuments = filterRuntimeDocuments(documents);
  const output = renderBundle(runtimeDocuments, {
    profile: args.profile,
    source: args.source,
    strictI5: true,
  });
  const outputPath = path.resolve(repoRoot, args.output);

  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, output, 'utf8');

  console.log(
    `OK helm runtime bundle rendered: ${path.relative(repoRoot, outputPath)} (${runtimeDocuments.length} resources)`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
