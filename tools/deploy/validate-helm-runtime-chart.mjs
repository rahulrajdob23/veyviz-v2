#!/usr/bin/env node
import childProcess from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import yaml from 'js-yaml';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');
const DEFAULT_CHART = 'deploy/helm/veyviz-hub';
const DEFAULT_RELEASE = 'veyviz-prod';

const RUNTIME_KINDS = new Set(['Deployment', 'StatefulSet', 'Job']);
const PLACEHOLDER_PATTERN = /<[A-Za-z][A-Za-z0-9_.:/-]*>/g;
const TERRAFORM_OUTPUT_REQUIRED = 'TERRAFORM_OUTPUT_REQUIRED';

export function parseArgs(argv) {
  const args = {
    chart: DEFAULT_CHART,
    release: DEFAULT_RELEASE,
    namespace: '',
    values: [],
    setStrings: [],
    sets: [],
    requireDigests: false,
    requireDigestsIfDeclared: false,
    rejectPlaceholders: false,
    targetTfvars: '',
    errors: [],
  };

  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--chart') {
      args.chart = argv[index + 1] ?? '';
      index += 1;
      continue;
    }
    if (value === '--release') {
      args.release = argv[index + 1] ?? '';
      index += 1;
      continue;
    }
    if (value === '--namespace') {
      args.namespace = argv[index + 1] ?? '';
      index += 1;
      continue;
    }
    if (value === '--values' || value === '-f') {
      args.values.push(argv[index + 1] ?? '');
      index += 1;
      continue;
    }
    if (value === '--set-string') {
      args.setStrings.push(argv[index + 1] ?? '');
      index += 1;
      continue;
    }
    // `--set` as well as `--set-string`, because the orchestrator passes BOTH and this
    // validator must inspect the same render `helm upgrade` installs. The two are not
    // interchangeable: `--set-string` forces a string, so `operatorRealmBootstrap.enabled=true`
    // would arrive as the string "true" while the chart tests it as a boolean. Measured on
    // 2026-08-15: the operator-realm bootstrap flag had never been exercised, and its first
    // real run died here with `unknown argument --set` AFTER the mail gate had passed and
    // after tailscale had already upgraded -- a run-scoped flag that no committed profile
    // sets, so nothing in the suite had ever produced one.
    if (value === '--set') {
      args.sets.push(argv[index + 1] ?? '');
      index += 1;
      continue;
    }
    if (value === '--require-digests') {
      args.requireDigests = true;
      continue;
    }
    if (value === '--require-digests-if-declared') {
      args.requireDigestsIfDeclared = true;
      continue;
    }
    if (value === '--reject-placeholders') {
      args.rejectPlaceholders = true;
      continue;
    }
    if (value === '--target-tfvars') {
      args.targetTfvars = argv[index + 1] ?? '';
      index += 1;
      continue;
    }

    args.errors.push(`unknown argument ${value}`);
  }

  if (!args.chart) {
    args.errors.push('--chart is required');
  }
  if (!args.release) {
    args.errors.push('--release is required');
  }
  if (argv.includes('--namespace') && !args.namespace) {
    args.errors.push('--namespace requires a value');
  }
  if (args.values.some((entry) => !entry)) {
    args.errors.push('--values requires a file path');
  }
  if (args.setStrings.some((entry) => !entry.includes('='))) {
    args.errors.push('--set-string requires key=value');
  }
  if (args.sets.some((entry) => !entry.includes('='))) {
    args.errors.push('--set requires key=value');
  }
  if (argv.includes('--target-tfvars') && !args.targetTfvars) {
    args.errors.push('--target-tfvars requires a file path');
  }

  return args;
}

/**
 * The base chart legitimately ships placeholder image tags; `@sha256` digests only ever exist in
 * the release-generated image overlay. So the digest rule cannot be asserted against a bare
 * checkout. `imagePolicy.requireDigestImages` is the values stack's own declaration of whether it
 * is a release stack, so it decides whether `--require-digests-if-declared` enforces. Later values
 * files win, matching Helm's own `-f` precedence.
 */
export function resolveDeclaredDigestPolicy(valuesDocuments) {
  let declared = false;
  for (const document of valuesDocuments) {
    const value = document?.imagePolicy?.requireDigestImages;
    if (value === undefined || value === null) continue;
    // Fail closed: only an explicit false opts out, so a malformed declaration still enforces.
    declared = value !== false && value !== 'false';
  }
  return declared;
}

export function countTargetZones(tfvars) {
  const pools =
    tfvars?.node_pools && typeof tfvars.node_pools === 'object' && !Array.isArray(tfvars.node_pools)
      ? Object.values(tfvars.node_pools)
      : [];
  const zones = new Set();
  for (const pool of pools) {
    for (const zone of Array.isArray(pool?.node_locations) ? pool.node_locations : []) {
      if (typeof zone === 'string' && zone.trim()) zones.add(zone.trim());
    }
  }
  return zones.size;
}

function workloadPodSpec(document) {
  if (['Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet', 'Job'].includes(document?.kind)) {
    return document?.spec?.template?.spec;
  }
  if (document?.kind === 'CronJob') {
    return document?.spec?.jobTemplate?.spec?.template?.spec;
  }
  return null;
}

export function validateTopologySpreadConstraints(documents, targetZoneCount) {
  if (targetZoneCount == null) return [];
  if (!Number.isSafeInteger(targetZoneCount) || targetZoneCount < 1) {
    return ['target tfvars must declare at least one node_pools[].node_locations zone'];
  }

  const issues = [];
  for (const document of documents) {
    const constraints = workloadPodSpec(document)?.topologySpreadConstraints;
    if (!Array.isArray(constraints)) continue;
    for (const constraint of constraints) {
      if (
        constraint?.topologyKey !== 'topology.kubernetes.io/zone' ||
        constraint?.whenUnsatisfiable !== 'DoNotSchedule'
      ) {
        continue;
      }
      const minDomains = constraint.minDomains == null ? 1 : Number(constraint.minDomains);
      const workload = `${document.kind}/${document?.metadata?.name ?? '<unnamed>'}`;
      if (!Number.isSafeInteger(minDomains) || minDomains < 1) {
        issues.push(
          `${workload} has invalid strict zone topologySpreadConstraints minDomains=${JSON.stringify(constraint.minDomains)}`,
        );
      } else if (minDomains > targetZoneCount) {
        issues.push(
          `${workload} requires ${minDomains} topology.kubernetes.io/zone domains with DoNotSchedule, but target node pools span only ${targetZoneCount} zone(s)`,
        );
      }
    }
  }
  return issues;
}

// The one place the sanctioned coturn relay range is written down in this file.
// Its width is not arbitrary: coturn hands out one relay port per allocation, so
// the range width is the concurrent-allocation ceiling and is paired with
// total-quota=1024 in deploy/k8s/base/live-video/turn/workload.yaml. Moving either
// end is a capacity decision, not a cleanup.
const PINNED_TURN_RELAY_MIN_PORT = 49152;
const PINNED_TURN_RELAY_MAX_PORT = 50175;

export function validateGcpTurnForwardingRuleCoverage(
  forwardingRule,
  expectedAddress,
  { relayMin = PINNED_TURN_RELAY_MIN_PORT, relayMax = PINNED_TURN_RELAY_MAX_PORT } = {},
) {
  const issues = [];
  if (forwardingRule?.IPProtocol !== 'UDP') {
    issues.push('TURN forwarding rule must use UDP');
  }
  if (!expectedAddress || forwardingRule?.IPAddress !== expectedAddress) {
    issues.push('TURN forwarding rule must bind the Terraform shared media address');
  }

  const coversPort = (port) => {
    if (forwardingRule?.allPorts === true) return true;
    return (forwardingRule?.ports ?? []).some((entry) => {
      const match = String(entry).match(/^(\d+)(?:-(\d+))?$/u);
      if (!match) return false;
      const start = Number(match[1]);
      const end = Number(match[2] ?? match[1]);
      return port >= start && port <= end;
    });
  };

  for (const port of [3478, 5349]) {
    if (!coversPort(port)) issues.push(`TURN forwarding rule is missing UDP port ${port}`);
  }
  for (let port = relayMin; port <= relayMax; port += 1) {
    if (!coversPort(port)) {
      issues.push(`TURN forwarding rule is missing UDP relay port ${port}`);
      break;
    }
  }
  return issues;
}

export function validateMeasurementOwnerBindings(documents, targetTfvars = null) {
  const issues = [];
  const find = (kind, name) => documents.find(document => document?.kind === kind && document.metadata?.name === name);
  for (const owner of ['analytics-service', 'alerts-service']) {
    const pod = find('Deployment', owner)?.spec?.template?.spec;
    const container = pod?.containers?.find(item => item.name === owner);
    const config = find('ConfigMap', `${owner}-config`)?.data;
    const env = container?.env?.find(item => item.name === 'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE');
    if (!env && !config?.DEVICE_IDENTITY_SERVICE_HOST) continue;
    const refuse = suffix => issues.push(`MEASUREMENT_OWNER_${suffix}:${owner}`);
    if (env?.value !== '/run/secrets/veyviz/DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN' || pod?.serviceAccountName !== owner)
      refuse('DID_CREDENTIAL_MOUNT_REQUIRED');
    if (config?.DEVICE_IDENTITY_SERVICE_HOST !== 'device-identity-service' || config?.DEVICE_IDENTITY_SERVICE_PORT !== '7012' ||
        config?.DEVICE_IDENTITY_SERVICE_TLS_ENABLED !== 'true') refuse('DID_TRANSPORT_REQUIRED');
    const volume = pod?.volumes?.find(item => item.name === 'secret-manager-csi');
    const mount = container?.volumeMounts?.find(item => item.name === 'secret-manager-csi');
    if (mount?.mountPath !== '/run/secrets/veyviz' || mount?.readOnly !== true) refuse('DID_CREDENTIAL_MOUNT_REQUIRED');
    const provider = find('SecretProviderClass', volume?.csi?.volumeAttributes?.secretProviderClass);
    let secrets;
    try { secrets = yaml.load(provider?.spec?.parameters?.secrets ?? ''); } catch { secrets = null; }
    const matches = Array.isArray(secrets) ? secrets.filter(item => item.path === 'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN') : [];
    const resource = matches.length === 1 && /^projects\/([^/]+)\/secrets\/([^/]+-device-identity-internal-service-token)\/versions\/([^/]+)$/.exec(matches[0].resourceName ?? '');
    if (!resource) refuse('DID_SECRET_PROVIDER_REQUIRED');
    if (targetTfvars && resource && (resource[1] !== targetTfvars.gcp_project_id ||
        resource[2] !== `${targetTfvars.secret_prefix}-device-identity-internal-service-token`))
      refuse('DID_SECRET_TARGET_MISMATCH');
    const accessors = resource && targetTfvars?.secret_access_bindings?.[resource[2]];
    if (targetTfvars && (!Array.isArray(accessors) || !accessors.includes(owner)))
      refuse('DID_SECRET_ACCESS_MISSING');
  }
  return issues;
}

// Check actual rendered isolation, not a presumed cluster-wide egress policy.
export function validateOrderedProducerTimeTransport(documents) {
  const config = documents.find(d => d?.kind === 'ConfigMap' && d?.metadata?.name === 'alerts-service-config')?.data;
  if (config?.I3_GENERIC_ORDERED_PATH_QUALIFIED !== 'true') return [];
  const issues = [];
  const alerts = documents.find(d => d?.kind === 'Deployment' && d?.metadata?.name === 'alerts-service')?.spec?.template;
  const pod = alerts?.spec, labels = alerts?.metadata?.labels ?? {};
  const container = pod?.containers?.find(c => c.name === 'alerts-service');
  if (config.DEVICE_IDENTITY_SERVICE_HOST !== 'device-identity-service' || config.DEVICE_IDENTITY_SERVICE_PORT !== '7012' || config.DEVICE_IDENTITY_SERVICE_TLS_ENABLED !== 'true' || container?.env?.find(v => v.name === 'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE')?.value !== '/run/secrets/veyviz/DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN') issues.push('ORDERED_PRODUCER_TIME_OWNER_TRANSPORT_REQUIRED');
  const caMount = container?.volumeMounts?.find(v => v.name === 'internal-http-pki');
  const caVolume = pod?.volumes?.find(v => v.name === 'internal-http-pki');
  const items = caVolume?.secret?.items;
  if (caMount?.mountPath !== '/run/internal-http-pki' || caMount?.readOnly !== true || !caVolume?.secret?.secretName ||
      (items && !items.some(item => item.path === 'internal-http-ca.crt' && item.key === 'internal-http-ca.crt')) ||
      (config.INTERNAL_SERVICE_CA_CERT_FILE && config.INTERNAL_SERVICE_CA_CERT_FILE !== '/run/internal-http-pki/internal-http-ca.crt'))
    issues.push('ORDERED_PRODUCER_TIME_CA_REQUIRED');
  const policies = documents.filter(d => d?.kind === 'NetworkPolicy');
  const ingress = policies.find(d => d?.metadata?.name === 'device-identity-ingress-from-alerts-producer-time');
  if (!labelsContain(ingress?.spec?.podSelector?.matchLabels, { 'app.kubernetes.io/name': 'device-identity-service', 'app.kubernetes.io/part-of': 'veyviz-hub', 'veyviz.io/service-pack': 'platform-core' }) ||
      !allowsIngressFromPodLabelOnProtocolPort(ingress, { 'app.kubernetes.io/name': 'alerts-service', 'app.kubernetes.io/part-of': 'veyviz-hub', 'veyviz.io/service-pack': 'alerts' }, 7012, 'TCP'))
    issues.push('ORDERED_PRODUCER_TIME_INGRESS_REQUIRED');
  const selected = policies.filter(policy => {
    const spec = policy?.spec, selector = spec?.podSelector;
    if (!selector || !(spec?.policyTypes?.includes('Egress') || Array.isArray(spec?.egress))) return false;
    // Expressions are conservatively treated as potentially selecting Alerts.
    if (selector.matchExpressions?.length) return true;
    return Object.entries(selector.matchLabels ?? {}).every(([key, value]) => labels[key] === value);
  });
  const exactEgress = policy => (policy.spec.egress ?? []).some(rule =>
    (rule.to ?? []).some(target => !target.namespaceSelector && !target.ipBlock && labelsContain(target.podSelector?.matchLabels, { 'app.kubernetes.io/name': 'device-identity-service' })) &&
    (rule.ports ?? []).some(port => Number(port.port) === 7012 && String(port.protocol ?? 'TCP').toUpperCase() === 'TCP'));
  if (selected.length && !selected.some(exactEgress))
    issues.push('ORDERED_PRODUCER_TIME_EGRESS_REQUIRED');
  return issues;
}

export function analyzeRenderedManifests(
  text,
  { requireDigests = false, rejectPlaceholders = false, targetZoneCount = null, targetTfvars = null } = {},
) {
  const issues = [];
  const placeholders = collectUnresolvedPlaceholders(text);
  if (rejectPlaceholders && placeholders.length > 0) {
    issues.push(`runtime manifests contain unresolved placeholders: ${placeholders.join(', ')}`);
  }

  const documents = yaml
    .loadAll(text)
    .filter((document) => document && typeof document === 'object');

  const counts = countKinds(documents);
  const runtimeCount = [...RUNTIME_KINDS].reduce((sum, kind) => sum + (counts.get(kind) ?? 0), 0);

  if (runtimeCount === 0) {
    issues.push('Helm chart renders no Deployment, StatefulSet, or Job resources');
  }

  issues.push(...validateTopologySpreadConstraints(documents, targetZoneCount));
  issues.push(...validateMeasurementOwnerBindings(documents, targetTfvars));
  issues.push(...validateOrderedProducerTimeTransport(documents));

  const externalIngestWorkloads = documents.filter(
    (document) =>
      document?.kind === 'Deployment' &&
      ['ingest-api', 'ingest-bootstrap'].includes(document?.metadata?.name),
  );
  if (externalIngestWorkloads.length > 0) {
    issues.push('Helm chart renders deferred external-ingest scaffold Deployments');
  }

  const routeGroupIssues = validateApiGatewayRouteGroups(documents);
  issues.push(...routeGroupIssues);

  const internalTokenIssues = validateInternalServiceTokenContract(documents);
  issues.push(...internalTokenIssues);

  const forensicsJwtIssues = validateForensicsJwtContract(documents);
  issues.push(...forensicsJwtIssues);

  const serviceDiscoveryIssues = validateServiceDiscoveryContracts(documents);
  issues.push(...serviceDiscoveryIssues);

  const autoscalingIssues = validateAutoscalingContracts(documents);
  issues.push(...autoscalingIssues);

  const operationsLedgerOwnerIssues = validateOperationsLedgerOwnerContracts(documents);
  issues.push(...operationsLedgerOwnerIssues);

  const topologyConfigIssues = validateTopologyConfigContracts(documents);
  issues.push(...topologyConfigIssues);

  const topologyDeviceCaIssues = validateTopologyDeviceCaContracts(documents);
  issues.push(...topologyDeviceCaIssues);

  const networkPolicyIssues = validateNetworkPolicyContracts(documents);
  issues.push(...networkPolicyIssues);

  const machineIngressIssues = validateMachineIngressContracts(documents);
  issues.push(...machineIngressIssues);

  const liveStreamPolicyIssues = validateLiveStreamPolicyContracts(documents);
  issues.push(...liveStreamPolicyIssues);

  const turnRelayIssues = validateTurnRelayContracts(documents);
  issues.push(...turnRelayIssues);

  const mediaSecretIssues = validateMediaManifestSecretValues(documents);
  issues.push(...mediaSecretIssues);

  const liveTranscoderCapacityIssues = validateLiveTranscoderCapacityContracts(documents);
  issues.push(...liveTranscoderCapacityIssues);

  const mqttBridgeKeycloakIssues = validateMqttBridgeKeycloakClientCredentialsContracts(documents);
  issues.push(...mqttBridgeKeycloakIssues);

  const mediaMtxIssues = validateMediaMtxContracts(documents);
  issues.push(...mediaMtxIssues);

  const mediaProofIssues = validateMediaProofPublisherContracts(documents);
  issues.push(...mediaProofIssues);

  const apiGatewayTenantIssues = validateApiGatewayTenantContracts(documents);
  issues.push(...apiGatewayTenantIssues);

  const webTenantIssues = validateWebTenantContracts(documents);
  issues.push(...webTenantIssues);

  const tenantCatalogIssues = validateTenantCatalogRuntimeContracts(documents);
  issues.push(...tenantCatalogIssues);

  const webLiveIssues = validateWebLiveCredentialsContracts(documents);
  issues.push(...webLiveIssues);

  const secretProviderClassChecksumIssues = validateSecretProviderClassChecksumContracts(documents);
  issues.push(...secretProviderClassChecksumIssues);

  const ingestProofRuntimeIssues = validateIngestProofRuntimeContracts(documents);
  issues.push(...ingestProofRuntimeIssues);

  const images = collectImages(documents);
  if (requireDigests) {
    const nonDigestImages = images.filter((image) => !image.includes('@sha256:'));
    if (nonDigestImages.length > 0) {
      issues.push(
        `production digest mode requires @sha256 images; non-digest images: ${nonDigestImages.join(', ')}`,
      );
    }
  }

  const scaffoldImages = images.filter((image) => image.includes('phase-1-scaffold'));
  if (requireDigests && scaffoldImages.length > 0) {
    issues.push(`production digest mode rejects scaffold images: ${scaffoldImages.join(', ')}`);
  }

  return {
    valid: issues.length === 0,
    issues,
    counts: Object.fromEntries([...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]))),
    images,
    placeholders,
  };
}

function validateIngestProofRuntimeContracts(documents) {
  const issues = [];
  const deployments = new Map(
    documents
      .filter(
        (document) =>
          document?.kind === 'Deployment' && typeof document?.metadata?.name === 'string',
      )
      .map((document) => [document.metadata.name, document]),
  );
  const configMaps = new Map(
    documents
      .filter(
        (document) =>
          document?.kind === 'ConfigMap' && typeof document?.metadata?.name === 'string',
      )
      .map((document) => [document.metadata.name, document]),
  );

  for (const [deploymentName, configName] of [
    ['api-gateway-core', 'api-gateway-core-config'],
    ['api-gateway-alerts', 'api-gateway-alerts-config'],
  ]) {
    const deployment = deployments.get(deploymentName);
    const configMap = configMaps.get(configName);
    if (!deployment || configMap?.data?.DEVICE_MTLS_ENFORCE !== 'true') {
      continue;
    }

    const containers = deployment?.spec?.template?.spec?.containers;
    const container = Array.isArray(containers)
      ? containers.find((entry) => entry?.name === deploymentName)
      : undefined;
    if (!containerHasEnv(container, 'INGEST_EDGE_PROOF_FILE')) {
      issues.push(
        `${deploymentName} must set INGEST_EDGE_PROOF_FILE when DEVICE_MTLS_ENFORCE=true`,
      );
      continue;
    }

    const startupCommand = container?.startupProbe?.exec?.command;
    const startupText = Array.isArray(startupCommand) ? startupCommand.join(' ') : '';
    if (!startupText.includes('INGEST_EDGE_PROOF_FILE') || !startupText.includes('test -s')) {
      issues.push(
        `${deploymentName} must gate startup on INGEST_EDGE_PROOF_FILE when DEVICE_MTLS_ENFORCE=true`,
      );
    }
  }

  return issues;
}

function containerHasEnv(container, name) {
  return (
    Array.isArray(container?.env) &&
    container.env.some((entry) => entry?.name === name && typeof entry?.value === 'string')
  );
}

function validateSecretProviderClassChecksumContracts(documents) {
  const issues = [];
  const requiredWorkloads = new Set(['api-gateway-core', 'api-gateway-alerts']);
  const secretProviderClasses = new Set(
    documents
      .filter(
        (document) =>
          document?.kind === 'SecretProviderClass' && typeof document?.metadata?.name === 'string',
      )
      .map((document) => document.metadata.name),
  );

  for (const document of documents) {
    if (!RUNTIME_KINDS.has(document?.kind)) {
      continue;
    }

    const workloadName = String(document?.metadata?.name ?? '').trim() || '<unknown>';
    if (!requiredWorkloads.has(workloadName)) {
      continue;
    }
    const annotations = document?.spec?.template?.metadata?.annotations ?? {};
    const volumes = Array.isArray(document?.spec?.template?.spec?.volumes)
      ? document.spec.template.spec.volumes
      : [];
    for (const volume of volumes) {
      const driver = volume?.csi?.driver;
      const secretProviderClass = volume?.csi?.volumeAttributes?.secretProviderClass;
      if (
        driver !== 'secrets-store-gke.csi.k8s.io' ||
        typeof secretProviderClass !== 'string' ||
        !secretProviderClass.trim() ||
        !secretProviderClasses.has(secretProviderClass.trim())
      ) {
        continue;
      }

      const annotation = secretProviderClassChecksumAnnotation(secretProviderClass.trim());
      if (!annotations[annotation]) {
        issues.push(
          `${workloadName} must include ${annotation} so CSI SecretProviderClass changes roll pods`,
        );
      }
    }
  }

  return issues;
}

function secretProviderClassChecksumAnnotation(name) {
  const suffix = `secretproviderclass-${name.replace(/[^A-Za-z0-9_.-]/g, '-')}`;
  if (suffix.length <= 63) {
    return `checksum.veyviz.com/${suffix}`;
  }
  const digest = crypto.createHash('sha256').update(name).digest('hex').slice(0, 12);
  return `checksum.veyviz.com/${suffix.slice(0, 50)}-${digest}`;
}

function validateAutoscalingContracts(documents) {
  const issues = [];
  const hpas = documents.filter((document) => document?.kind === 'HorizontalPodAutoscaler');
  const vpas = documents.filter((document) => document?.kind === 'VerticalPodAutoscaler');
  const hpaTargets = new Map();
  const statefulMediaTargets = new Set(['mediamtx', 'mongodb', 'vernemq', 'ai-client-mqtt']);

  for (const hpa of hpas) {
    const hpaName = String(hpa?.metadata?.name ?? '').trim();
    const targetName = String(hpa?.spec?.scaleTargetRef?.name ?? '').trim();
    if (!targetName) {
      issues.push(
        `HorizontalPodAutoscaler ${hpaName || '<unknown>'} must define scaleTargetRef.name`,
      );
      continue;
    }
    hpaTargets.set(targetName, hpaName || `${targetName}-hpa`);
    if (statefulMediaTargets.has(targetName)) {
      issues.push(
        `HorizontalPodAutoscaler ${hpaName || '<unknown>'} must not target ${targetName}; this workload keeps connection/session state and needs an explicit sharding or clustering design before horizontal scaling`,
      );
    }
  }

  for (const vpa of vpas) {
    const vpaName = String(vpa?.metadata?.name ?? '').trim();
    const targetName = String(vpa?.spec?.targetRef?.name ?? '').trim();
    if (!targetName) {
      issues.push(`VerticalPodAutoscaler ${vpaName || '<unknown>'} must define targetRef.name`);
      continue;
    }
    const updateMode = String(vpa?.spec?.updatePolicy?.updateMode ?? 'Auto').trim();
    if (hpaTargets.has(targetName) && updateMode !== 'Off') {
      issues.push(
        `VerticalPodAutoscaler ${vpaName || '<unknown>'} targets ${targetName} with updateMode=${updateMode}, but ${hpaTargets.get(targetName)} also scales that workload on CPU/memory; use updateMode=Off for recommendations or remove the HPA`,
      );
    }
  }

  return issues;
}

function validateTopologyConfigContracts(documents) {
  const issues = [];
  const topologyConfig = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' && document?.metadata?.name === 'topology-service-config',
  );
  if (!topologyConfig) {
    return issues;
  }

  const mongoDb = String(topologyConfig?.data?.TOPOLOGY_MONGO_DB ?? '').trim();
  if (!mongoDb) {
    issues.push(
      'topology-service-config must define TOPOLOGY_MONGO_DB for service-owned database authority',
    );
    return issues;
  }

  return issues;
}

function validateTopologyDeviceCaContracts(documents) {
  const issues = [];
  const topologyDeployment = documents.find(
    (document) =>
      document?.kind === 'Deployment' && document?.metadata?.name === 'topology-service',
  );
  const topologySecrets = documents.find(
    (document) =>
      document?.kind === 'SecretProviderClass' &&
      document?.metadata?.name === 'topology-service-secret-manager-owner-v2',
  );

  if (!topologyDeployment && !topologySecrets) {
    return issues;
  }

  const topologyContainer = findContainer(topologyDeployment, 'topology-service');
  if (!containerHasExplicitEnv(topologyContainer, 'DEVICE_CA_CERT_PATH')) {
    issues.push(
      'topology-service Deployment must set DEVICE_CA_CERT_PATH so connector certs use the Terraform-owned device CA',
    );
  }
  if (!containerHasExplicitEnv(topologyContainer, 'DEVICE_CA_KEY_PATH')) {
    issues.push(
      'topology-service Deployment must set DEVICE_CA_KEY_PATH so connector certs use the Terraform-owned device CA',
    );
  }

  const secretsText = String(topologySecrets?.spec?.parameters?.secrets ?? '');
  if (
    !secretsText.includes('-live-video-device-ca-cert/versions') ||
    !secretsText.includes('path: "DEVICE_CA_CERT"')
  ) {
    issues.push(
      'topology-service SecretProviderClass must mount live-video-device-ca-cert as DEVICE_CA_CERT',
    );
  }
  if (
    !secretsText.includes('-live-video-device-ca-private-key/versions') ||
    !secretsText.includes('path: "DEVICE_CA_PRIVATE_KEY"')
  ) {
    issues.push(
      'topology-service SecretProviderClass must mount live-video-device-ca-private-key as DEVICE_CA_PRIVATE_KEY',
    );
  }

  return issues;
}

function validateWebTenantContracts(documents) {
  const issues = [];
  const webConfig = documents.find(
    (document) => document?.kind === 'ConfigMap' && document?.metadata?.name === 'web-config',
  );
  if (!webConfig) {
    return issues;
  }

  const allowedTenants = parseCsv(webConfig?.data?.KEYCLOAK_ALLOWED_TENANTS);
  const defaultTenant = String(webConfig?.data?.NEXT_PUBLIC_DEFAULT_TENANT ?? '').trim();
  if (defaultTenant && !allowedTenants.includes(defaultTenant)) {
    issues.push(
      `web-config KEYCLOAK_ALLOWED_TENANTS must include NEXT_PUBLIC_DEFAULT_TENANT ${defaultTenant}`,
    );
  }

  const bootstrapRealms = collectKeycloakBootstrapRealms(documents);
  if (bootstrapRealms.length === 0) {
    return issues;
  }

  if (allowedTenants.length === 0) {
    issues.push(
      `web-config KEYCLOAK_ALLOWED_TENANTS must include bootstrap realms: ${bootstrapRealms.join(', ')}`,
    );
    return issues;
  }

  const missingRealms = bootstrapRealms.filter((realm) => !allowedTenants.includes(realm));
  if (missingRealms.length > 0) {
    issues.push(
      `web-config KEYCLOAK_ALLOWED_TENANTS is missing bootstrap realms: ${missingRealms.join(', ')}`,
    );
  }

  return issues;
}

function validateApiGatewayTenantContracts(documents) {
  const issues = [];
  const bootstrapRealms = collectKeycloakBootstrapRealms(documents);
  if (bootstrapRealms.length === 0) {
    return issues;
  }

  for (const configName of [
    'api-gateway-core-config',
    'api-gateway-alerts-config',
    'signaling-config',
  ]) {
    const gatewayConfig = documents.find(
      (document) => document?.kind === 'ConfigMap' && document?.metadata?.name === configName,
    );
    if (!gatewayConfig) {
      continue;
    }

    const allowedTenants = parseCsv(gatewayConfig?.data?.KEYCLOAK_ALLOWED_TENANTS);
    const defaultRealm = String(gatewayConfig?.data?.KEYCLOAK_REALM ?? '').trim();
    if (defaultRealm && allowedTenants.length > 0 && !allowedTenants.includes(defaultRealm)) {
      issues.push(
        `${configName} KEYCLOAK_ALLOWED_TENANTS must include KEYCLOAK_REALM ${defaultRealm}`,
      );
    }
    if (allowedTenants.length === 0) {
      issues.push(
        `${configName} KEYCLOAK_ALLOWED_TENANTS must include bootstrap realms: ${bootstrapRealms.join(', ')}`,
      );
      continue;
    }

    const missingRealms = bootstrapRealms.filter((realm) => !allowedTenants.includes(realm));
    if (missingRealms.length > 0) {
      issues.push(
        `${configName} KEYCLOAK_ALLOWED_TENANTS is missing bootstrap realms: ${missingRealms.join(', ')}`,
      );
    }
  }

  return issues;
}

function collectKeycloakBootstrapRealms(documents) {
  return [
    ...new Set(
      documents
        .filter(
          (document) =>
            document?.kind === 'Job' &&
            String(document?.metadata?.name ?? '').startsWith('keycloak-prod-bootstrap'),
        )
        .map((job) => {
          const containers = job?.spec?.template?.spec?.containers;
          const container = Array.isArray(containers) ? containers[0] : undefined;
          return readEnvValue(container, 'KEYCLOAK_REALM');
        })
        .filter(Boolean),
    ),
  ].sort();
}

function validateTenantCatalogRuntimeContracts(documents) {
  const issues = [];
  const webConfig = documents.find(
    (document) => document?.kind === 'ConfigMap' && document?.metadata?.name === 'web-config',
  );
  const analyticsConfig = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' && document?.metadata?.name === 'analytics-service-config',
  );
  const reportsConfig = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' && document?.metadata?.name === 'reports-service-config',
  );
  const topologyConfig = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' && document?.metadata?.name === 'topology-service-config',
  );

  const allowedTenants = parseCsv(webConfig?.data?.KEYCLOAK_ALLOWED_TENANTS);
  const menuConfig = parseJsonObject(webConfig?.data?.VV_TENANT_MENU_CONFIG_JSON, {
    label: 'web-config VV_TENANT_MENU_CONFIG_JSON',
    issues,
  });
  const discoveryConfig = parseJsonObject(webConfig?.data?.TENANT_DISCOVERY_CONFIG_JSON, {
    label: 'web-config TENANT_DISCOVERY_CONFIG_JSON',
    issues,
  });
  // Mobile tenant discovery reads this key on the gateway pod, not the web pod.
  // Asserting it only on web-config is how the gateway shipped without it and
  // the app fell back to showing the tenant slug as the business name.
  const gatewayCoreConfig = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' && document?.metadata?.name === 'api-gateway-core-config',
  );
  // Only judged when the gateway ConfigMap is part of the analyzed set - real
  // renders always include it; minimal test fixtures may not.
  if (gatewayCoreConfig) {
    if (!gatewayCoreConfig.data?.TENANT_DISCOVERY_CONFIG_JSON) {
      issues.push(
        'api-gateway-core-config must carry TENANT_DISCOVERY_CONFIG_JSON so mobile tenant discovery returns human display labels',
      );
    } else if (
      webConfig?.data?.TENANT_DISCOVERY_CONFIG_JSON &&
      gatewayCoreConfig.data.TENANT_DISCOVERY_CONFIG_JSON !==
        webConfig.data.TENANT_DISCOVERY_CONFIG_JSON
    ) {
      issues.push(
        'api-gateway-core-config TENANT_DISCOVERY_CONFIG_JSON must match web-config so web and mobile name tenants identically',
      );
    }
  }
  const operationsConfig = parseJsonObject(
    analyticsConfig?.data?.OPERATIONS_LEDGER_TENANT_CONFIG_JSON,
    {
      label: 'analytics-service-config OPERATIONS_LEDGER_TENANT_CONFIG_JSON',
      issues,
    },
  );
  const reportCatalog = parseJsonObject(reportsConfig?.data?.REPORT_TENANT_CATALOG_JSON, {
    label: 'reports-service-config REPORT_TENANT_CATALOG_JSON',
    issues,
  });
  const workspaceCatalog = parseJsonObject(webConfig?.data?.TENANT_WORKSPACE_CATALOG_JSON, {
    label: 'web-config TENANT_WORKSPACE_CATALOG_JSON',
    issues,
  });
  const topologyWorkspaceCatalog = parseJsonObject(
    topologyConfig?.data?.TENANT_WORKSPACE_CATALOG_JSON,
    {
      label: 'topology-service-config TENANT_WORKSPACE_CATALOG_JSON',
      issues,
    },
  );
  const servicePackCapabilities = parseServicePackCapabilities(documents, issues);

  validateTenantDiscoveryConfig(discoveryConfig, allowedTenants, issues);
  validateTenantWorkspaceCatalog(workspaceCatalog, allowedTenants, issues);
  validateTopologyTenantWorkspaceCatalogParity(
    workspaceCatalog,
    topologyWorkspaceCatalog,
    allowedTenants,
    issues,
  );

  // REPORT_TENANT_CATALOG_JSON is the scheduler's ONLY source of tenants since
  // reports-service stopped asking the database once a minute. An absent or blank
  // value therefore means scheduled reports silently never run for anybody, which
  // the per-tenant loop below cannot report because it is guarded on the catalog
  // being present. Fail here instead of rendering a missing catalog as a pass.
  if (allowedTenants.length && !reportCatalog) {
    issues.push(
      'reports-service-config REPORT_TENANT_CATALOG_JSON is absent or blank, so scheduled reports would run for no tenant',
    );
  }

  for (const tenant of allowedTenants) {
    const reportEntry = reportCatalog?.[tenant];
    if (reportCatalog && (!reportEntry || typeof reportEntry !== 'object')) {
      issues.push(`reports-service-config REPORT_TENANT_CATALOG_JSON is missing tenant ${tenant}`);
    } else if (reportEntry && typeof reportEntry === 'object') {
      for (const key of ['siteName', 'preparedFor']) {
        if (!String(reportEntry[key] ?? '').trim()) {
          issues.push(
            `reports-service-config REPORT_TENANT_CATALOG_JSON tenant ${tenant} is missing ${key}`,
          );
        }
      }
    }

    const menuEntry =
      menuConfig?.[tenant]?.topLevel?.operationsLedger ??
      menuConfig?.default?.topLevel?.operationsLedger;
    const operationsEntry = operationsConfig?.[tenant]?.enabled;
    if (
      typeof menuEntry === 'boolean' &&
      typeof operationsEntry === 'boolean' &&
      menuEntry !== operationsEntry
    ) {
      issues.push(
        `tenant ${tenant} operationsLedger menu visibility (${menuEntry}) must match backend enabled gate (${operationsEntry})`,
      );
    }
  }

  if (servicePackCapabilities) {
    const capabilityKeys = Object.keys(servicePackCapabilities).filter((key) =>
      allowedTenants.some((tenant) => {
        const tenantTopLevel = menuConfig?.[tenant]?.topLevel;
        const defaultTopLevel = menuConfig?.default?.topLevel;
        return tenantTopLevel?.[key] !== undefined || defaultTopLevel?.[key] !== undefined;
      }),
    );
    for (const key of capabilityKeys) {
      const expectedEnabled = allowedTenants.some((tenant) => {
        const tenantValue = menuConfig?.[tenant]?.topLevel?.[key];
        const defaultValue = menuConfig?.default?.topLevel?.[key];
        return tenantValue ?? defaultValue ?? true;
      });
      if (Boolean(servicePackCapabilities[key]) !== expectedEnabled) {
        issues.push(
          `service-pack capabilities ${key} (${Boolean(servicePackCapabilities[key])}) must match tenant menu effective visibility (${expectedEnabled})`,
        );
      }
    }
  }

  for (const job of documents.filter(
    (document) =>
      document?.kind === 'Job' &&
      String(document?.metadata?.name ?? '').startsWith('keycloak-prod-bootstrap'),
  )) {
    const containers = job?.spec?.template?.spec?.containers;
    const container = Array.isArray(containers) ? containers[0] : undefined;
    const realm = readEnvValue(container, 'KEYCLOAK_REALM');
    const displayName = readEnvValue(container, 'KEYCLOAK_REALM_DISPLAY_NAME');
    if (realm && !displayName) {
      issues.push(`Keycloak bootstrap realm ${realm} must define KEYCLOAK_REALM_DISPLAY_NAME`);
    }
    if (
      realm &&
      !containerHasSecretEnv(
        container,
        'KEYCLOAK_CLIENT_SECRET_BRIDGE',
        'keycloak-runtime-secrets',
        'KEYCLOAK_CLIENT_SECRET_BRIDGE',
      )
    ) {
      issues.push(
        `Keycloak bootstrap realm ${realm} must receive KEYCLOAK_CLIENT_SECRET_BRIDGE so hub-bridge service-account credentials are provisioned`,
      );
    }
  }

  return issues;
}

function validateTenantWorkspaceCatalog(workspaceCatalog, allowedTenants, issues) {
  if (allowedTenants.length === 0) {
    return;
  }

  for (const tenant of allowedTenants) {
    const entry = workspaceCatalog?.[tenant];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      issues.push(`web-config TENANT_WORKSPACE_CATALOG_JSON is missing tenant ${tenant}`);
      continue;
    }
    const displayName = String(entry.displayName ?? '').trim();
    if (!displayName) {
      issues.push(
        `web-config TENANT_WORKSPACE_CATALOG_JSON tenant ${tenant} is missing displayName`,
      );
    }
    if ('siteName' in entry && typeof entry.siteName !== 'string') {
      issues.push(
        `web-config TENANT_WORKSPACE_CATALOG_JSON tenant ${tenant} siteName must be a string`,
      );
    }
  }
}

function validateTopologyTenantWorkspaceCatalogParity(
  workspaceCatalog,
  topologyWorkspaceCatalog,
  allowedTenants,
  issues,
) {
  if (allowedTenants.length === 0) {
    return;
  }

  if (!workspaceCatalog || !topologyWorkspaceCatalog) {
    issues.push('topology-service-config TENANT_WORKSPACE_CATALOG_JSON must match web-config');
    return;
  }

  if (stableJsonStringify(workspaceCatalog) !== stableJsonStringify(topologyWorkspaceCatalog)) {
    issues.push('topology-service-config TENANT_WORKSPACE_CATALOG_JSON must match web-config');
  }
}

function validateTenantDiscoveryConfig(discoveryConfig, allowedTenants, issues) {
  if (!discoveryConfig) {
    return;
  }
  if (!Array.isArray(discoveryConfig.tenants)) {
    issues.push('web-config TENANT_DISCOVERY_CONFIG_JSON tenants must be an array');
    return;
  }

  const discoveryRealms = new Set();
  for (const [index, tenant] of discoveryConfig.tenants.entries()) {
    if (!tenant || typeof tenant !== 'object' || Array.isArray(tenant)) {
      issues.push(`web-config TENANT_DISCOVERY_CONFIG_JSON tenants[${index}] must be an object`);
      continue;
    }
    const realm = String(tenant.realm ?? '').trim();
    const displayName = String(tenant.displayName ?? '').trim();
    if (!/^[A-Za-z0-9._-]+$/.test(realm)) {
      issues.push(`web-config TENANT_DISCOVERY_CONFIG_JSON tenants[${index}] has unsafe realm`);
      continue;
    }
    if (!displayName) {
      issues.push(`web-config TENANT_DISCOVERY_CONFIG_JSON tenant ${realm} is missing displayName`);
    }
    if (allowedTenants.length > 0 && !allowedTenants.includes(realm)) {
      issues.push(
        `web-config TENANT_DISCOVERY_CONFIG_JSON tenant ${realm} is not in KEYCLOAK_ALLOWED_TENANTS`,
      );
    }
    for (const key of ['emails', 'emailDomains']) {
      const values = tenant[key];
      if (!Array.isArray(values)) {
        issues.push(
          `web-config TENANT_DISCOVERY_CONFIG_JSON tenant ${realm} ${key} must be an array`,
        );
        continue;
      }
      if (values.some((value) => typeof value !== 'string' || !value.trim())) {
        issues.push(
          `web-config TENANT_DISCOVERY_CONFIG_JSON tenant ${realm} ${key} must contain non-empty strings`,
        );
      }
    }
    discoveryRealms.add(realm);
  }

  const missing = allowedTenants.filter((tenant) => !discoveryRealms.has(tenant));
  if (missing.length > 0) {
    issues.push(
      `web-config TENANT_DISCOVERY_CONFIG_JSON is missing allowed tenants: ${missing.join(', ')}`,
    );
  }
}

function stableJsonStringify(value) {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableJsonStringify(entry)).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJsonStringify(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function parseServicePackCapabilities(documents, issues) {
  const servicePackConfig = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' &&
      String(document?.metadata?.name ?? '').endsWith('-service-packs'),
  );
  const raw = servicePackConfig?.data?.['capabilities.yaml'];
  if (!raw) {
    return null;
  }
  try {
    const parsed = yaml.load(String(raw));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      issues.push('service-pack capabilities.yaml must be a YAML object');
      return null;
    }
    return parsed;
  } catch (error) {
    issues.push(`service-pack capabilities.yaml must be valid YAML: ${error.message}`);
    return null;
  }
}

function parseJsonObject(value, { label, issues }) {
  const raw = String(value ?? '').trim();
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      issues.push(`${label} must be a JSON object`);
      return null;
    }
    return parsed;
  } catch (error) {
    issues.push(`${label} must be valid JSON: ${error.message}`);
    return null;
  }
}

function readEnvValue(container, name) {
  const entries = Array.isArray(container?.env) ? container.env : [];
  const match = entries.find((entry) => entry?.name === name);
  return typeof match?.value === 'string' ? match.value.trim() : '';
}

function parseCsv(value) {
  return [
    ...new Set(
      String(value ?? '')
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean),
    ),
  ];
}

function validateNetworkPolicyContracts(documents) {
  const issues = [];
  const platformCorePolicy = documents.find(
    (document) =>
      document?.kind === 'NetworkPolicy' &&
      document?.metadata?.name === 'platform-core-ingress-boundary',
  );
  const iamPolicy = documents.find(
    (document) =>
      document?.kind === 'NetworkPolicy' && document?.metadata?.name === 'iam-service-boundary',
  );

  if (
    platformCorePolicy &&
    !allowsIngressFromPodOnPort(platformCorePolicy, 'api-gateway-alerts', 7001)
  ) {
    issues.push(
      'platform-core-ingress-boundary must allow api-gateway-alerts to reach topology-service on TCP 7001 for IAM/scope resolution',
    );
  }

  if (
    platformCorePolicy &&
    !allowsIngressFromPodOnPort(platformCorePolicy, 'api-gateway-alerts', 7012)
  ) {
    issues.push(
      'platform-core-ingress-boundary must allow api-gateway-alerts to reach device-identity-service on TCP 7012 for alert media mTLS certificate status checks',
    );
  }

  if (
    platformCorePolicy &&
    !allowsIngressFromPodOnPort(platformCorePolicy, 'analytics-service', 7001)
  ) {
    issues.push(
      'platform-core-ingress-boundary must allow analytics-service to reach topology-service on TCP 7001 for LNPR topology hydration',
    );
  }

  if (
    platformCorePolicy &&
    !allowsIngressFromPodOnPort(platformCorePolicy, 'alerts-service', 7001)
  ) {
    issues.push(
      'platform-core-ingress-boundary must allow alerts-service to reach topology-service on TCP 7001 for AI rule alert camera fallback',
    );
  }

  if (
    platformCorePolicy &&
    !allowsIngressFromPodOnPort(platformCorePolicy, 'device-identity-service', 7001)
  ) {
    issues.push(
      'platform-core-ingress-boundary must allow device-identity-service to reach topology-service on TCP 7001 for tenant-scoped identity reference validation',
    );
  }

  if (iamPolicy && !allowsIngressFromPodOnPort(iamPolicy, 'device-identity-service', 7013)) {
    issues.push(
      'iam-service-boundary must allow device-identity-service to reach iam-service on TCP 7013 for durable enrolled-device runtime authorization',
    );
  }

  if (platformCorePolicy && !allowsIngressFromPodOnPort(platformCorePolicy, 'iam-service', 7001)) {
    issues.push(
      'platform-core-ingress-boundary must allow iam-service to reach topology-service on TCP 7001 for authoritative camera-scope resolution',
    );
  }

  if (
    platformCorePolicy &&
    !allowsIngressFromPodOnPort(platformCorePolicy, 'topology-service', 7012)
  ) {
    issues.push(
      'platform-core-ingress-boundary must allow topology-service to reach device-identity-service on TCP 7012 for tenant-scoped runtime identity snapshots',
    );
  }

  if (
    platformCorePolicy &&
    !allowsIngressFromPodOnPort(platformCorePolicy, 'redis-publisher-bridge', 7001)
  ) {
    issues.push(
      'platform-core-ingress-boundary must allow redis-publisher-bridge to reach topology-service on TCP 7001 for publisher registry resolution',
    );
  }

  const alertsPolicy = documents.find(
    (document) =>
      document?.kind === 'NetworkPolicy' && document?.metadata?.name === 'alerts-ingress-boundary',
  );

  if (alertsPolicy && !allowsIngressFromPodOnPort(alertsPolicy, 'analytics-service', 7001)) {
    issues.push(
      'alerts-ingress-boundary must allow analytics-service to reach alerts-service on TCP 7001 for AI rule threshold alert fanout',
    );
  }

  const analyticsPolicy = documents.find(
    (document) =>
      document?.kind === 'NetworkPolicy' &&
      document?.metadata?.name === 'analytics-ingress-boundary',
  );

  if (
    analyticsPolicy &&
    !allowsIngressFromPodOnPort(analyticsPolicy, 'operations-ledger-service', 7001)
  ) {
    issues.push(
      'analytics-ingress-boundary must allow operations-ledger-service to reach analytics-service on TCP 7001 for operations-ledger compatibility reads',
    );
  }
  if (analyticsPolicy && !allowsIngressFromPodOnPort(analyticsPolicy, 'reports-service', 7001)) {
    issues.push(
      'analytics-ingress-boundary must allow reports-service to reach analytics-service on TCP 7001 for owner-backed report facts',
    );
  }
  if (analyticsPolicy && !allowsIngressFromPodOnPort(analyticsPolicy, 'lpr-service', 7001)) {
    issues.push(
      'analytics-ingress-boundary must allow lpr-service to reach analytics-service on TCP 7001 for versioned LPR summary facts',
    );
  }

  const clamavPolicy = documents.find(
    (document) =>
      document?.kind === 'NetworkPolicy' &&
      document?.metadata?.name === 'clamav-upload-scan-ingress-boundary',
  );
  const hasClamav = documents.some(
    (document) => document?.kind === 'Deployment' && document?.metadata?.name === 'clamav',
  );
  if (
    hasClamav &&
    serviceConfigUsesClamAv(documents, 'watchlist-service-config') &&
    !allowsIngressFromPodOnPort(clamavPolicy, 'watchlist-service', 3310)
  ) {
    issues.push(
      'clamav-upload-scan-ingress-boundary must allow watchlist-service to reach ClamAV on TCP 3310 for watchlist face upload scanning',
    );
  }
  if (
    hasClamav &&
    serviceConfigUsesClamAv(documents, 'reports-service-config') &&
    !allowsIngressFromPodOnPort(clamavPolicy, 'reports-service', 3310)
  ) {
    issues.push(
      'clamav-upload-scan-ingress-boundary must allow reports-service to reach ClamAV on TCP 3310 for report upload scanning',
    );
  }

  if (
    platformCorePolicy &&
    !allowsIngressFromPodLabelOnPort(
      platformCorePolicy,
      { 'veyviz.io/service-pack': 'live-video' },
      3001,
    )
  ) {
    issues.push(
      'platform-core-ingress-boundary must allow live-video pods to reach api-gateway-core on TCP 3001 for MediaMTX auth callbacks and live state updates',
    );
  }

  if (
    hasMqttBridgeKeycloakContract(documents) &&
    !allowsMqttBridgeToKeycloakTokenEndpoint(documents)
  ) {
    issues.push(
      'network policy must allow only mqtt-bridge to reach keycloak on TCP 8080 for connector heartbeat/live-state service JWT acquisition',
    );
  }

  const liveVideoPolicy = documents.find(
    (document) =>
      document?.kind === 'NetworkPolicy' &&
      document?.metadata?.name === 'live-video-private-first-boundary',
  );

  if (liveVideoPolicy && !allowsIngressFromPodOnPort(liveVideoPolicy, 'api-gateway-core', 9997)) {
    issues.push(
      'live-video-private-first-boundary must allow api-gateway-core to reach MediaMTX control API on TCP 9997 for live camera readiness',
    );
  }
  if (liveVideoPolicy && !allowsIngressFromPodOnPort(liveVideoPolicy, 'api-gateway-core', 4000)) {
    issues.push(
      'live-video-private-first-boundary must allow api-gateway-core to reach mqtt-bridge on TCP 4000 for stream-policy publish',
    );
  }
  if (liveVideoPolicy && !allowsIngressFromPodOnPort(liveVideoPolicy, 'web', 8889)) {
    issues.push(
      'live-video-private-first-boundary must allow web to reach MediaMTX WHEP on TCP 8889 for browser playback proxying',
    );
  }

  return issues;
}

function validateMachineIngressContracts(documents) {
  const issues = [];
  const apiGatewayCoreConfig = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' && document?.metadata?.name === 'api-gateway-core-config',
  );
  const exposesConnectorDeviceRoutes =
    Boolean(apiGatewayCoreConfig?.data?.CONNECTOR_API_BASE) ||
    Boolean(apiGatewayCoreConfig?.data?.CONNECTOR_BOOTSTRAP_BASE) ||
    Boolean(apiGatewayCoreConfig?.data?.DEVICE_BOOTSTRAP_CERT_ENDPOINT) ||
    Boolean(apiGatewayCoreConfig?.data?.MACHINE_INGEST_EDGE_TRUSTED_HEADER_SOURCE);
  if (apiGatewayCoreConfig && exposesConnectorDeviceRoutes) {
    const deviceMtlsEnforce = String(
      apiGatewayCoreConfig?.data?.DEVICE_MTLS_ENFORCE ?? '',
    ).toLowerCase();
    if (!['true', '1', 'yes', 'on'].includes(deviceMtlsEnforce)) {
      issues.push(
        'api-gateway-core-config must set DEVICE_MTLS_ENFORCE=true so connector device routes use mTLS identity instead of bearer auth',
      );
    }
  }

  const machineIngressService = documents.find(
    (document) =>
      document?.kind === 'Service' && document?.metadata?.name === 'machine-ingress-tailnet',
  );

  // machineIngress.mode=public-lb puts the connector gateway on a real external
  // load balancer. Connector ports must remain mutually authenticated. TURN TCP
  // may share this forwarding rule only as byte-for-byte passthrough to coturn,
  // whose time-limited credentials remain the application-layer control. The
  // exemption below is earned by evidence in the same render, not by name:
  //   - MQTT 8883 goes to VerneMQ, which must require a client certificate.
  //   - RTSP is not published at all; RTSPS is, and the gateway's own HAProxy
  //     config must verify the client certificate against the device CA.
  // If either proof is missing the Service falls back into the ban below.
  const machineIngressPublicService = documents.find(
    (document) =>
      document?.kind === 'Service' && document?.metadata?.name === 'machine-ingress-public',
  );
  const machineIngressGatewayConfig = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' &&
      document?.metadata?.name === 'machine-ingress-tcp-gateway-config',
  );
  const gatewayHaproxyConfig = String(machineIngressGatewayConfig?.data?.['haproxy.cfg'] ?? '');
  const vernemqConfig = documents.find(
    (document) => document?.kind === 'ConfigMap' && document?.metadata?.name === 'vernemq-config',
  );

  // Each proof is tied to a specific published port. Every port on the public
  // address is checked, so adding one to machineIngress.publicLb.ports cannot
  // ride in on the proof that covers a different port.
  const publicPorts = machineIngressPublicService ? servicePorts(machineIngressPublicService) : [];
  const publicIngressFailures = [];
  if (publicPorts.includes(8554)) {
    publicIngressFailures.push('it publishes plain RTSP 8554');
  }
  if (publicPorts.includes(8883) && !vernemqPortRequiresClientCertificate(vernemqConfig, 8883)) {
    publicIngressFailures.push(
      'the VerneMQ SSL listener serving 8883 does not set REQUIRE_CERTIFICATE',
    );
  }
  if (publicPorts.includes(8885) && !aiClientMqttListenerIsProtected(documents, machineIngressPublicService, gatewayHaproxyConfig)) {
    publicIngressFailures.push('public AI MQTT 8885 lacks the isolated mTLS runner, exact ingress route, or protected credential bindings');
  }
  const turnTcpPorts = new Set([3478, 5349]);
  for (const port of publicPorts.filter((entry) => turnTcpPorts.has(entry))) {
    if (!haproxyTcpPassesToService(gatewayHaproxyConfig, port, 'turn')) {
      publicIngressFailures.push(
        `machine-ingress-tcp-gateway-config does not pass public TURN TCP ${port} through to the internal turn Service`,
      );
    }
  }
  // Anything else published here is terminated by the gateway itself (RTSPS on
  // machineIngress.rtsps.port), so its own bind line has to verify the connector
  // certificate against the device CA.
  for (const port of publicPorts.filter((entry) => entry !== 8554 && entry !== 8883 && entry !== 8885)) {
    if (turnTcpPorts.has(port)) continue;
    if (!haproxyBindVerifiesClientCertificates(gatewayHaproxyConfig, port)) {
      publicIngressFailures.push(
        `machine-ingress-tcp-gateway-config has no "bind *:${port} ssl ... ca-file ... verify required" frontend for published port ${port}`,
      );
    }
  }
  const publicMachineIngressIsProtected =
    Boolean(machineIngressPublicService) && publicIngressFailures.length === 0;
  if (machineIngressPublicService && !publicMachineIngressIsProtected) {
    issues.push(
      `machine-ingress-public is a public LoadBalancer with an unproven public listener: ${publicIngressFailures.join('; ')}`,
    );
  }

  const publicRawServices = documents.filter((document) => {
    if (document?.kind !== 'Service') return false;
    if (document?.metadata?.name === 'machine-ingress-tailnet') return false;
    if (document === machineIngressPublicService && publicMachineIngressIsProtected) {
      return false;
    }
    const type = String(document?.spec?.type ?? '').trim();
    if (!['LoadBalancer', 'NodePort'].includes(type)) return false;
    return [8554, 8883, 8885].some((port) => serviceHasPort(document, port));
  });
  if (publicRawServices.length > 0) {
    issues.push(
      `raw RTSP/MQTT must not be exposed by public Services: ${publicRawServices
        .map((document) => document.metadata?.name)
        .join(', ')}`,
    );
  }

  const rawGateways = documents.filter((document) => {
    if (!['Gateway'].includes(String(document?.kind ?? ''))) return false;
    const listeners = Array.isArray(document?.spec?.listeners) ? document.spec.listeners : [];
    return listeners.some((listener) => [8554, 8883, 8885].includes(Number(listener?.port)));
  });
  if (rawGateways.length > 0) {
    issues.push(
      `raw RTSP/MQTT must not be exposed by public Gateway listeners: ${rawGateways
        .map((document) => document.metadata?.name)
        .join(', ')}`,
    );
  }

  const liveVideoPolicy = documents.find(
    (document) =>
      document?.kind === 'NetworkPolicy' &&
      document?.metadata?.name === 'live-video-private-first-boundary',
  );
  if (
    liveVideoPolicy &&
    allowsIngressFromNamespaceLabelOnPort(
      liveVideoPolicy,
      { 'platform.veyviz.com/namespace-role': 'machine-ingress' },
      5000,
    )
  ) {
    issues.push(
      'live-video-private-first-boundary must not allow machine-ingress namespace to reach TCP 5000; machine ingress is raw RTSP/MQTT only',
    );
  }

  if (!machineIngressService) {
    return issues;
  }

  if (machineIngressService?.metadata?.namespace !== 'veyviz-machine-ingress') {
    issues.push('machine-ingress-tailnet Service must live in veyviz-machine-ingress namespace');
  }
  if (machineIngressService?.spec?.type !== 'LoadBalancer') {
    issues.push(
      'machine-ingress-tailnet Service must be type LoadBalancer for Tailscale service exposure',
    );
  }
  if (machineIngressService?.spec?.loadBalancerClass !== 'tailscale') {
    issues.push('machine-ingress-tailnet Service must set loadBalancerClass: tailscale');
  }
  if (machineIngressService?.spec?.allocateLoadBalancerNodePorts !== false) {
    issues.push('machine-ingress-tailnet Service must set allocateLoadBalancerNodePorts: false');
  }
  const rawPorts = servicePorts(machineIngressService).sort((a, b) => a - b);
  if (rawPorts.join(',') !== '8554,8883') {
    issues.push('machine-ingress-tailnet Service must expose only TCP 8554 and TCP 8883');
  }
  if (
    machineIngressService?.spec?.selector?.['app.kubernetes.io/name'] !==
    'machine-ingress-tcp-gateway'
  ) {
    issues.push(
      'machine-ingress-tailnet Service must select only machine-ingress-tcp-gateway pods',
    );
  }

  const proxyGroupName =
    machineIngressService?.metadata?.annotations?.['tailscale.com/proxy-group'];
  if (proxyGroupName) {
    const proxyGroup = documents.find(
      (document) => document?.kind === 'ProxyGroup' && document?.metadata?.name === proxyGroupName,
    );
    if (!proxyGroup) {
      issues.push('machine-ingress-tailnet Service requires a matching Tailscale ProxyGroup');
    }
    if (proxyGroup?.metadata?.namespace) {
      issues.push(
        'Tailscale ProxyGroup for machine ingress must be cluster-scoped with no namespace',
      );
    }
    if (proxyGroup?.spec?.type !== 'ingress') {
      issues.push('Tailscale ProxyGroup for machine ingress must set spec.type=ingress');
    }
    if (Number(proxyGroup?.spec?.replicas ?? 0) < 2) {
      issues.push('Tailscale ProxyGroup for machine ingress must run at least 2 replicas');
    }
  }

  const gatewayDeployment = documents.find(
    (document) =>
      document?.kind === 'Deployment' && document?.metadata?.name === 'machine-ingress-tcp-gateway',
  );
  if (!gatewayDeployment) {
    issues.push('machine ingress requires machine-ingress-tcp-gateway Deployment');
  }

  const boundary = documents.find(
    (document) =>
      document?.kind === 'NetworkPolicy' &&
      document?.metadata?.name === 'machine-ingress-tcp-gateway-boundary',
  );
  if (!boundary) {
    issues.push('machine ingress requires machine-ingress-tcp-gateway-boundary NetworkPolicy');
  }

  return issues;
}

function validateLiveStreamPolicyContracts(documents) {
  const issues = [];
  const apiGatewayCoreConfig = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' && document?.metadata?.name === 'api-gateway-core-config',
  );
  if (!apiGatewayCoreConfig) {
    return issues;
  }
  const ownerBase = String(apiGatewayCoreConfig?.data?.RUNTIME_CONFIG_OWNER_BASE_URL ?? '').trim();
  if (ownerBase !== 'http://runtime-config-controller:4012') {
    issues.push(
      'api-gateway-core-config must route camera stream-policy writes to Runtime Config owner',
    );
  }

  const deployment = documents.find(
    (document) =>
      document?.kind === 'Deployment' && document?.metadata?.name === 'runtime-config-controller',
  );
  const env = Object.fromEntries(
    (deployment?.spec?.template?.spec?.containers?.[0]?.env ?? []).map((entry) => [
      entry.name,
      entry.value,
    ]),
  );
  for (const [key, expected] of [
    [
      'RUNTIME_CONFIG_INTERNAL_TOKEN_FILE',
      '/run/secrets/veyviz/RUNTIME_CONFIG_INTERNAL_SERVICE_TOKEN',
    ],
    ['AI_REDIS_URL_FILE', '/run/secrets/veyviz/AI_REDIS_URL'],
    ['MQTT_BRIDGE_INTERNAL_BASE', 'http://mqtt-bridge:4000'],
    ['MQTT_BRIDGE_INTERNAL_TOKEN_FILE', '/run/secrets/veyviz/MQTT_BRIDGE_INTERNAL_TOKEN'],
  ]) {
    if (env[key] !== expected) {
      issues.push(`runtime-config-controller must define ${key}=${expected}`);
    }
  }

  return issues;
}

function validateTurnRelayContracts(documents) {
  const issues = [];
  const turnConfig = documents.find(
    (document) => document?.kind === 'ConfigMap' && document?.metadata?.name === 'turn-config',
  );
  const turnUdp = documents.find(
    (document) => document?.kind === 'Service' && document?.metadata?.name === 'turn-udp',
  );
  const turnTcp = documents.find(
    (document) => document?.kind === 'Service' && document?.metadata?.name === 'turn-tcp',
  );
  const machineIngressPublic = documents.find(
    (document) =>
      document?.kind === 'Service' && document?.metadata?.name === 'machine-ingress-public',
  );
  const machineIngressGatewayConfig = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' &&
      document?.metadata?.name === 'machine-ingress-tcp-gateway-config',
  );
  const obsoleteTurnUdpRelay = documents.find(
    (document) => document?.kind === 'Service' && document?.metadata?.name === 'turn-udp-relay',
  );
  const relayEgress = documents.find(
    (document) =>
      document?.kind === 'NetworkPolicy' &&
      document?.metadata?.name === 'live-video-turn-edge-public-relay-egress',
  );
  const liveIngress = documents.find(
    (document) =>
      document?.kind === 'NetworkPolicy' && document?.metadata?.name === 'live-video-turn-ingress',
  );

  if (!turnConfig && !turnUdp && !obsoleteTurnUdpRelay && !relayEgress) {
    return issues;
  }

  const turnServerConfig = String(turnConfig?.data?.['turnserver.conf'] ?? '');
  // coturn's own min-port/max-port is the authority: it is the only thing that
  // decides which relay ports can ever be handed to a caller. Every public
  // expression of the range below (Service ports, the range annotation, the
  // ingress NetworkPolicy) is checked against THIS value rather than against a
  // second literal, so a range that moves in one file and not the others cannot
  // pass. The pin underneath keeps the range itself from being narrowed silently.
  const coturnMinPort = turnServerConfig.match(/^[ \t]*min-port=(\d+)[ \t]*$/mu);
  const coturnMaxPort = turnServerConfig.match(/^[ \t]*max-port=(\d+)[ \t]*$/mu);
  const relayMin = coturnMinPort ? Number(coturnMinPort[1]) : PINNED_TURN_RELAY_MIN_PORT;
  const relayMax = coturnMaxPort ? Number(coturnMaxPort[1]) : PINNED_TURN_RELAY_MAX_PORT;
  if (
    !coturnMinPort ||
    !coturnMaxPort ||
    relayMin !== PINNED_TURN_RELAY_MIN_PORT ||
    relayMax !== PINNED_TURN_RELAY_MAX_PORT
  ) {
    issues.push(
      `turn-config must keep coturn relay range at ${PINNED_TURN_RELAY_MIN_PORT}-${PINNED_TURN_RELAY_MAX_PORT}`,
    );
  }

  if (
    !turnUdp ||
    !serviceHasProtocolPort(turnUdp, 3478, 'UDP') ||
    !serviceHasProtocolPort(turnUdp, 5349, 'UDP')
  ) {
    issues.push(
      `turn-udp LoadBalancer Service must expose TURN UDP 3478/5349 and relay range ${relayMin}-${relayMax} on the existing TURN static IP`,
    );
  }
  if (turnUdp) {
    const missingRelayPorts = [];
    for (let port = relayMin; port <= relayMax; port += 1) {
      if (!serviceHasProtocolPort(turnUdp, port, 'UDP')) {
        missingRelayPorts.push(port);
      }
    }
    if (missingRelayPorts.length > 0) {
      // One issue, not one per port. The range is 1024 wide, so a per-port issue
      // buried every other finding in the same run under 55 KB of near-identical
      // lines. The first absent port plus the count is enough to act on, and it
      // matches how validateGcpTurnForwardingRuleCoverage already reports this.
      const more = missingRelayPorts.length > 1 ? ` and ${missingRelayPorts.length - 1} more` : '';
      issues.push(
        `turn-udp LoadBalancer Service is missing UDP relay port ${missingRelayPorts[0]}${more} from the coturn relay range ${relayMin}-${relayMax}`,
      );
    }
    const relayPorts = (turnUdp?.spec?.ports ?? [])
      .filter((entry) => /^relay-[0-9]+$/u.test(String(entry?.name ?? '')))
      .map((entry) => Number(entry?.port));
    const unexpectedRelayPorts = relayPorts.filter((port) => port < relayMin || port > relayMax);
    if (unexpectedRelayPorts.length > 0) {
      // Same reason as above: a range-wide disagreement lists hundreds of ports and
      // pushes every other finding off the operator's screen.
      const more =
        unexpectedRelayPorts.length > 1 ? ` and ${unexpectedRelayPorts.length - 1} more` : '';
      issues.push(
        `turn-udp LoadBalancer Service has relay ports outside ${relayMin}-${relayMax}: ${unexpectedRelayPorts[0]}${more}`,
      );
    }
    // The annotation is what an operator reads to believe the range is carried.
    // It must not be able to say one thing while the ports say another.
    const declaredRelayRange =
      turnUdp?.metadata?.annotations?.['connectivity.veyviz.com/turn-relay-port-range'];
    if (declaredRelayRange !== `${relayMin}-${relayMax}/udp`) {
      issues.push(
        `turn-udp relay-port-range annotation must read ${relayMin}-${relayMax}/udp to match the coturn relay range, not ${declaredRelayRange ?? 'an absent annotation'}`,
      );
    }
  }

  if (obsoleteTurnUdpRelay) {
    issues.push(
      'turn-udp-relay must not be rendered; relay ports must share the existing turn-udp LoadBalancer to avoid consuming another public IP',
    );
  }

  const gatewayHaproxyConfig = String(machineIngressGatewayConfig?.data?.['haproxy.cfg'] ?? '');
  const machineIngressCarriesTurnTcp =
    serviceHasProtocolPort(machineIngressPublic, 3478, 'TCP') &&
    serviceHasProtocolPort(machineIngressPublic, 5349, 'TCP') &&
    haproxyTcpPassesToService(gatewayHaproxyConfig, 3478, 'turn') &&
    haproxyTcpPassesToService(gatewayHaproxyConfig, 5349, 'turn');
  if (turnTcp && machineIngressCarriesTurnTcp) {
    issues.push(
      'TURN TCP must use one public forwarding rule: remove turn-tcp when machine-ingress-public proxies both TCP ports',
    );
  }
  if (!turnTcp && !machineIngressCarriesTurnTcp) {
    issues.push(
      'TURN TCP must be exposed either by turn-tcp or by proven machine-ingress-public passthrough on TCP 3478/5349',
    );
  }

  const mediaServices = [turnUdp, turnTcp, machineIngressPublic].filter(Boolean);
  const sharedMediaPins = mediaServices.map(
    (service) =>
      service?.metadata?.annotations?.['networking.gke.io/load-balancer-ip-addresses'] ?? '',
  );
  for (const service of mediaServices) {
    if (service?.spec?.loadBalancerClass !== 'networking.gke.io/l4-regional-external') {
      issues.push(
        `${service?.metadata?.name} must use the GKE L4 regional external load balancer class`,
      );
    }
    if (service?.spec?.loadBalancerIP != null) {
      issues.push(
        `${service?.metadata?.name} must pin the shared media address by resource name, not spec.loadBalancerIP`,
      );
    }
  }
  if (
    sharedMediaPins.some((entry) => !entry) ||
    new Set(sharedMediaPins).size !== (sharedMediaPins.length > 0 ? 1 : 0)
  ) {
    issues.push(
      'every rendered public media Service must bind the same Pack A shared media IP name',
    );
  }

  if (!networkPolicyHasIpBlockProtocolAnyPort(relayEgress, 'egress', '0.0.0.0/0', 'UDP')) {
    issues.push(
      'live-video-turn-edge-public-relay-egress must allow turn pods to send UDP relay traffic to arbitrary ICE peer destination ports',
    );
  }
  const privateRelayExclusions = [
    '10.0.0.0/8',
    '100.64.0.0/10',
    '169.254.0.0/16',
    '172.16.0.0/12',
    '192.168.0.0/16',
  ];
  if (
    !networkPolicyHasIpBlockProtocolAnyPortWithExcept(
      relayEgress,
      'egress',
      '0.0.0.0/0',
      'UDP',
      privateRelayExclusions,
    )
  ) {
    issues.push(
      'live-video-turn-edge-public-relay-egress must exclude 10.0.0.0/8, 100.64.0.0/10, 169.254.0.0/16, 172.16.0.0/12, and 192.168.0.0/16',
    );
  }

  for (const deniedRange of [
    '10.0.0.0-10.255.255.255',
    '100.64.0.0-100.127.255.255',
    '169.254.0.0-169.254.255.255',
    '172.16.0.0-172.31.255.255',
    '192.168.0.0-192.168.255.255',
  ]) {
    if (!turnServerConfig.includes(`denied-peer-ip=${deniedRange}`)) {
      issues.push(`turn-config must deny private relay peers with denied-peer-ip=${deniedRange}`);
    }
  }

  if (
    !networkPolicyHasIpBlockPortRange(
      liveIngress,
      'ingress',
      '0.0.0.0/0',
      relayMin,
      relayMax,
      'UDP',
    )
  ) {
    issues.push(
      `live-video-turn-ingress must allow public UDP relay traffic to turn pods on ${relayMin}-${relayMax}`,
    );
  }

  return issues;
}

function validateMediaManifestSecretValues(documents) {
  const mediaNames = new Set([
    'machine-ingress-rtsps-secret-provider',
    'machine-ingress-service-client-ca',
    'machine-ingress-tcp-gateway-config',
    'machine-ingress-tcp-gateway',
    'machine-ingress-public',
    'machine-ingress-tailnet',
    'turn',
    'turn-config',
    'turn-tcp',
    'turn-udp',
    'live-video-secret-manager-placeholder',
    'live-video-turn-edge-public-relay-egress',
  ]);
  const mediaDocuments = documents.filter((document) =>
    mediaNames.has(String(document?.metadata?.name ?? '')),
  );
  const serialized = JSON.stringify(mediaDocuments);
  if (/-----BEGIN (?:EC |RSA )?PRIVATE KEY-----/u.test(serialized)) {
    return ['rendered media manifests must not contain secret values or private-key PEM material'];
  }
  return [];
}

function validateMqttBridgeKeycloakClientCredentialsContracts(documents) {
  const issues = [];
  const mqttBridgeConfig = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' && document?.metadata?.name === 'mqtt-bridge-config',
  );
  const mqttBridgeDeployment = documents.find(
    (document) => document?.kind === 'Deployment' && document?.metadata?.name === 'mqtt-bridge',
  );
  if (!mqttBridgeConfig && !mqttBridgeDeployment) {
    return issues;
  }

  const keycloakBase = String(mqttBridgeConfig?.data?.KEYCLOAK_BASE_URL ?? '').trim();
  if (!keycloakBase) {
    issues.push(
      'mqtt-bridge-config must define KEYCLOAK_BASE_URL so connector heartbeats/live state can acquire a service JWT',
    );
  } else if (keycloakBase !== 'http://keycloak:8080/keycloak') {
    issues.push(
      'mqtt-bridge-config must set KEYCLOAK_BASE_URL=http://keycloak:8080/keycloak because the in-cluster Keycloak Service exposes HTTP 8080',
    );
  }
  const keycloakRealm = String(mqttBridgeConfig?.data?.KEYCLOAK_REALM ?? '').trim();
  if (!keycloakRealm) {
    issues.push(
      'mqtt-bridge-config must define KEYCLOAK_REALM so connector heartbeats/live state are scoped to the tenant realm',
    );
  }
  const bridgeClientId = String(mqttBridgeConfig?.data?.BRIDGE_CLIENT_ID ?? '').trim();
  if (bridgeClientId !== 'hub-bridge') {
    issues.push(
      'mqtt-bridge-config must set BRIDGE_CLIENT_ID=hub-bridge to use the provisioned bridge service-account client',
    );
  }

  const container = findContainer(mqttBridgeDeployment, 'mqtt-bridge');
  if (
    !containerHasSecretEnv(
      container,
      'BRIDGE_CLIENT_SECRET',
      'keycloak-runtime-secrets',
      'KEYCLOAK_CLIENT_SECRET_BRIDGE',
    )
  ) {
    issues.push(
      'mqtt-bridge Deployment must load BRIDGE_CLIENT_SECRET from keycloak-runtime-secrets/KEYCLOAK_CLIENT_SECRET_BRIDGE so live state forwarding does not fail at runtime',
    );
  }

  return issues;
}

function validateMediaMtxContracts(documents) {
  const issues = [];
  const apiGatewayCoreConfig = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' && document?.metadata?.name === 'api-gateway-core-config',
  );
  const mediaMtxConfig = documents.find(
    (document) => document?.kind === 'ConfigMap' && document?.metadata?.name === 'mediamtx-config',
  );
  const mediaMtxDeployment = documents.find(
    (document) => document?.kind === 'Deployment' && document?.metadata?.name === 'mediamtx',
  );
  const turnDeployment = documents.find(
    (document) => document?.kind === 'Deployment' && document?.metadata?.name === 'turn',
  );
  const turnConfig = documents.find(
    (document) => document?.kind === 'ConfigMap' && document?.metadata?.name === 'turn-config',
  );
  const signalingConfig = documents.find(
    (document) => document?.kind === 'ConfigMap' && document?.metadata?.name === 'signaling-config',
  );
  const keycloakLiveVideoTokenIngress = documents.find(
    (document) =>
      document?.kind === 'NetworkPolicy' &&
      document?.metadata?.name === 'platform-core-keycloak-token-ingress-from-mqtt-bridge',
  );
  const liveVideoSecrets = documents.find(
    (document) =>
      document?.kind === 'SecretProviderClass' &&
      document?.metadata?.name === 'live-video-secret-manager-placeholder',
  );
  const mediaMtxWebRtcUdpService = documents.find(
    (document) =>
      document?.kind === 'Service' && document?.metadata?.name === 'mediamtx-webrtc-udp',
  );
  const mediaMtxService = documents.find(
    (document) => document?.kind === 'Service' && document?.metadata?.name === 'mediamtx',
  );
  const mediaMtxIngressPolicy = documents.find(
    (document) =>
      document?.kind === 'NetworkPolicy' &&
      document?.metadata?.name === 'live-video-mediamtx-ingress',
  );
  const turnRelayEgressPolicy = documents.find(
    (document) =>
      document?.kind === 'NetworkPolicy' &&
      document?.metadata?.name === 'live-video-turn-edge-public-relay-egress',
  );
  const turnTcpService = documents.find(
    (document) => document?.kind === 'Service' && document?.metadata?.name === 'turn-tcp',
  );
  const liveVideoPolicy = documents.find(
    (document) =>
      document?.kind === 'NetworkPolicy' && document?.metadata?.name === 'live-video-turn-ingress',
  );
  const liveVideoEgressPolicy = documents.find(
    (document) =>
      document?.kind === 'NetworkPolicy' &&
      document?.metadata?.name === 'live-video-egress-boundary',
  );
  if (!mediaMtxConfig) {
    return issues;
  }

  const configText = String(mediaMtxConfig?.data?.['mediamtx.yml'] ?? '');
  const turnConfigText = String(turnConfig?.data?.['turnserver.conf'] ?? '');
  const turnExternalIp = turnConfigText.match(/^\s*external-ip=([^\s#]+)\s*$/m)?.[1] ?? '';
  if (!/\bauthMethod:\s*http\b/.test(configText)) {
    issues.push(
      'mediamtx-config must set authMethod: http so RTSP/WHEP auth is delegated to API Gateway',
    );
  }
  if (
    !/\bauthHTTPAddress:\s*http:\/\/api-gateway-core:3001\/api\/internal\/rtsp-auth\/mediamtx\b/.test(
      configText,
    )
  ) {
    issues.push(
      'mediamtx-config must send authHTTPAddress to http://api-gateway-core:3001/api/internal/rtsp-auth/mediamtx',
    );
  }
  if (!/authHTTPExclude:[\s\S]*-\s*action:\s*api\b/.test(configText)) {
    issues.push(
      'mediamtx-config must include authHTTPExclude with action: api so API Gateway can list MediaMTX paths',
    );
  }
  if (!/\bprotocols:\s*\[\s*tcp\s*\]/.test(configText)) {
    issues.push(
      'mediamtx-config must enforce protocols: [tcp] so connector RTSP ingest and private machine reads cannot fall back to UDP',
    );
  }
  if (/\bwebrtc:\s*yes\b/.test(configText)) {
    const privateUdpIce = /\bwebrtcLocalUDPAddress:\s*['"]?:8189['"]?\s*/.test(configText);
    if (!privateUdpIce && !/\bwebrtcLocalUDPAddress:\s*['"]{2}\s*/.test(configText)) {
      issues.push(
        "mediamtx-config must set webrtcLocalUDPAddress: '' or :8189 for private TURN-to-MediaMTX ICE",
      );
    }
    if (!/\bwebrtcLocalTCPAddress:\s*['"]{2}\s*/.test(configText)) {
      issues.push(
        "mediamtx-config must set webrtcLocalTCPAddress: '' so browser WebRTC media does not advertise private pod TCP candidates",
      );
    }
    if (!/\bwebrtcICEServers2:\s*\[\s*\]/.test(configText)) {
      issues.push(
        'mediamtx-config must keep webrtcICEServers2: [] in ConfigMap; TURN auth is injected by env from Secret Manager',
      );
    }
    if (!turnExternalIp) {
      issues.push(
        'turn-config must set external-ip so TURN advertises the public relay address, not the pod IP',
      );
    }
    const turnDeploymentText = JSON.stringify(turnDeployment ?? {});
    if (
      !/--use-auth-secret\b/.test(turnDeploymentText) ||
      !/--static-auth-secret\b/.test(turnDeploymentText)
    ) {
      issues.push(
        'turn Deployment must pass coturn --use-auth-secret and --static-auth-secret because MediaMTX uses AUTH_SECRET-generated TURN credentials',
      );
    }
    if (/--user=/.test(turnDeploymentText)) {
      issues.push(
        'turn Deployment must not configure a static coturn --user because MediaMTX AUTH_SECRET mode requires REST static-auth-secret validation',
      );
    }
    const containers = mediaMtxDeployment?.spec?.template?.spec?.containers ?? [];
    const mediaMtxContainer = containers.find((container) => container?.name === 'mediamtx');
    const env = Array.isArray(mediaMtxContainer?.env) ? mediaMtxContainer.env : [];
    if (privateUdpIce) {
      if (!/\bwebrtcIPsFromInterfaces:\s*no\b/.test(configText)) {
        issues.push('private MediaMTX ICE must avoid advertising pod interface IPs');
      }
      const icePort = mediaMtxService?.spec?.ports?.find((port) => port?.name === 'webrtc-ice');
      if (
        mediaMtxService?.spec?.type !== 'ClusterIP' ||
        icePort?.protocol !== 'UDP' ||
        Number(icePort?.port) !== 8189
      ) {
        issues.push('private MediaMTX ICE requires ClusterIP mediamtx Service UDP 8189');
      }
      if (
        env.find((entry) => entry?.name === 'MTX_WEBRTCADDITIONALHOSTS')?.value !==
          '$(MEDIAMTX_SERVICE_HOST)' ||
        env.find((entry) => entry?.name === 'MTX_WEBRTCICESERVERS2_0_CLIENTONLY')?.value !== 'true'
      ) {
        issues.push('private MediaMTX ICE requires Service-host candidate and browser-only TURN');
      }
      if (
        !turnDeploymentText.includes('--allowed-peer-ip=') ||
        !turnDeploymentText.includes('MEDIAMTX_SERVICE_HOST')
      ) {
        issues.push('TURN must allow only the mediamtx Service IP as a private peer');
      }
      if (
        !allowsIngressFromPodLabelOnProtocolPort(
          mediaMtxIngressPolicy,
          { 'app.kubernetes.io/name': 'turn', 'app.kubernetes.io/component': 'live-video' },
          8189,
          'UDP',
        ) ||
        !allowsEgressToPodLabelOnProtocolPort(
          turnRelayEgressPolicy,
          { 'app.kubernetes.io/name': 'mediamtx', 'app.kubernetes.io/component': 'live-video' },
          8189,
          'UDP',
        )
      ) {
        issues.push(
          'private MediaMTX ICE requires scoped TURN-to-MediaMTX UDP 8189 NetworkPolicies',
        );
      }
    }
    const turnUrl = env.find((entry) => entry?.name === 'MTX_WEBRTCICESERVERS2_0_URL')?.value;
    const internalTurnUrl =
      /^turn:turn(?:\.[a-z0-9-]+\.svc\.cluster\.local)?:3478\?transport=tcp$/u;
    if (!internalTurnUrl.test(String(turnUrl ?? ''))) {
      issues.push('MediaMTX TURN URL must use the internal Kubernetes Service on TCP 3478');
    }
    if (
      !allowsEgressToPodLabelOnProtocolPort(
        liveVideoEgressPolicy,
        { 'app.kubernetes.io/name': 'turn', 'app.kubernetes.io/component': 'live-video' },
        3478,
        'TCP',
      )
    ) {
      issues.push(
        'live-video-egress-boundary must allow MediaMTX to reach the internal turn Service on TCP 3478',
      );
    }
    const iceTurns = String(signalingConfig?.data?.ICE_TURNS ?? '');
    const signalingKeycloakBase = String(signalingConfig?.data?.KEYCLOAK_BASE_URL ?? '');
    const signalingIssuer = String(signalingConfig?.data?.KEYCLOAK_ISSUER ?? '');
    const signalingJwksUrl = String(signalingConfig?.data?.KEYCLOAK_JWKS_URL ?? '');
    const signalingCanReachKeycloak = (keycloakLiveVideoTokenIngress?.spec?.ingress ?? []).some(
      (rule) =>
        (rule?.ports ?? []).some(
          (port) => port?.protocol === 'TCP' && Number(port?.port) === 8080,
        ) &&
        (rule?.from ?? []).some(
          (peer) => peer?.podSelector?.matchLabels?.['app.kubernetes.io/name'] === 'signaling',
        ),
    );
    if (!signalingCanReachKeycloak) {
      issues.push(
        'Keycloak token ingress must allow signaling TCP 8080 for mobile ICE bearer verification',
      );
    }
    if (signalingKeycloakBase !== 'http://keycloak:8080/keycloak') {
      issues.push(
        'signaling-config KEYCLOAK_BASE_URL must use the in-cluster Keycloak HTTP service',
      );
    }
    if (!/^https:\/\/[^/]+\/keycloak\/realms\/[A-Za-z0-9._-]+$/.test(signalingIssuer)) {
      issues.push(
        'signaling-config KEYCLOAK_ISSUER must use the public tenant issuer so native bearer tokens verify',
      );
    }
    if (
      !/^http:\/\/keycloak:8080\/keycloak\/realms\/[A-Za-z0-9._-]+\/protocol\/openid-connect\/certs$/.test(
        signalingJwksUrl,
      )
    ) {
      issues.push(
        'signaling-config KEYCLOAK_JWKS_URL must use the in-cluster tenant JWKS endpoint',
      );
    }
    if (
      !/\bturn:turn(?:-staging)?\.veyviz\.com:3478\?transport=(?:udp|tcp)\b/u.test(iceTurns) ||
      !/\bturns:turn(?:-staging)?\.veyviz\.com:5349\?transport=tcp\b/u.test(iceTurns)
    ) {
      issues.push(
        'served ICE TURN URLs must use the public turn service name and include TURN plus TURNS',
      );
    }
    if (
      turnUrl &&
      iceTurns
        .split(',')
        .map((entry) => entry.trim())
        .includes(turnUrl)
    ) {
      issues.push('public and internal TURN URLs must be separate values');
    }
    const turnUsername = env.find(
      (entry) => entry?.name === 'MTX_WEBRTCICESERVERS2_0_USERNAME',
    )?.value;
    if (turnUsername !== 'AUTH_SECRET') {
      issues.push(
        'mediamtx Deployment must use MTX_WEBRTCICESERVERS2_0_USERNAME=AUTH_SECRET for coturn static-auth-secret integration',
      );
    }
    const turnPasswordRef = env.find((entry) => entry?.name === 'MTX_WEBRTCICESERVERS2_0_PASSWORD')
      ?.valueFrom?.secretKeyRef;
    if (
      turnPasswordRef?.name !== 'live-video-runtime-secrets' ||
      turnPasswordRef?.key !== 'TURN_STATIC_AUTH_SECRET'
    ) {
      issues.push(
        'mediamtx Deployment must read MTX_WEBRTCICESERVERS2_0_PASSWORD from live-video-runtime-secrets/TURN_STATIC_AUTH_SECRET',
      );
    }
    if (
      turnPasswordRef?.name === 'live-video-runtime-secrets' &&
      turnPasswordRef?.key === 'TURN_STATIC_AUTH_SECRET' &&
      !secretProviderSyncsKey(
        liveVideoSecrets,
        'live-video-runtime-secrets',
        'TURN_STATIC_AUTH_SECRET',
      )
    ) {
      issues.push(
        'live-video SecretProviderClass must sync TURN_STATIC_AUTH_SECRET into live-video-runtime-secrets for MediaMTX TURN auth',
      );
    }
    if (mediaMtxWebRtcUdpService) {
      issues.push(
        'mediamtx-webrtc-udp Service must not be rendered in TURN-only browser media mode',
      );
    }
    // Pack B split the public TURN ingress out of live-video-private-first-boundary
    // into its own live-video-turn-ingress policy. These issues must name the policy
    // that is actually being read, or they send an operator to edit the wrong file.
    if (allowsIngressFromIpBlockOnPort(liveVideoPolicy, '0.0.0.0/0', 8000, 'UDP')) {
      issues.push(
        'live-video-turn-ingress must not expose public UDP 8000 in TURN-only browser media mode',
      );
    }
    const requiredPublicTurnPorts = [
      { port: 3478, protocol: 'UDP' },
      { port: 5349, protocol: 'UDP' },
    ];
    for (const { port, protocol } of requiredPublicTurnPorts) {
      if (!allowsIngressFromIpBlockOnPort(liveVideoPolicy, '0.0.0.0/0', port, protocol)) {
        issues.push(
          `live-video-turn-ingress must allow public TURN ${protocol} ${port} because turn-tcp/turn-udp are browser ICE LoadBalancers`,
        );
      }
    }
    for (const port of [3478, 5349]) {
      const publicTcpAllowed = allowsIngressFromIpBlockOnPort(
        liveVideoPolicy,
        '0.0.0.0/0',
        port,
        'TCP',
      );
      if (turnTcpService && !publicTcpAllowed) {
        issues.push(
          `live-video-turn-ingress must allow public TURN TCP ${port} while turn-tcp is the browser ICE LoadBalancer`,
        );
      }
      if (!turnTcpService && publicTcpAllowed) {
        issues.push(
          `live-video-turn-ingress must not allow public-source TURN TCP ${port} when machine ingress owns the TCP forwarding rule`,
        );
      }
      if (
        !turnTcpService &&
        !allowsIngressFromPodLabelOnProtocolPort(
          liveVideoPolicy,
          {
            'app.kubernetes.io/name': 'machine-ingress-tcp-gateway',
            'app.kubernetes.io/part-of': 'veyviz-hub',
          },
          port,
          'TCP',
        )
      ) {
        issues.push(
          `live-video-turn-ingress must allow machine-ingress-tcp-gateway to reach TURN TCP ${port} when it owns the public TCP listener`,
        );
      }
    }
    if (
      !allowsIngressFromPodLabelOnProtocolPort(
        liveVideoPolicy,
        {
          'app.kubernetes.io/name': 'mediamtx',
          'app.kubernetes.io/component': 'live-video',
          'app.kubernetes.io/part-of': 'veyviz-hub',
        },
        3478,
        'TCP',
      )
    ) {
      issues.push(
        'live-video-turn-ingress must allow the MediaMTX workload to reach internal TURN TCP 3478 for relay candidate allocation',
      );
    }
    issues.push(
      ...validateTurnTcpIngressAllowlist(liveVideoPolicy, {
        machineIngressOwnsPublicTcp: !turnTcpService,
      }),
    );
  }
  const internalReadBypass = String(
    apiGatewayCoreConfig?.data?.MEDIA_MTX_INTERNAL_READ_BYPASS_ENABLED ?? '',
  )
    .trim()
    .toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(internalReadBypass)) {
    issues.push(
      'api-gateway-core-config must not enable MEDIA_MTX_INTERNAL_READ_BYPASS_ENABLED in production; use signed RTSP read tickets instead',
    );
  }
  if (String(apiGatewayCoreConfig?.data?.MEDIA_MTX_INTERNAL_READ_CIDRS ?? '').trim()) {
    issues.push(
      'api-gateway-core-config must leave MEDIA_MTX_INTERNAL_READ_CIDRS empty in production; use signed RTSP read tickets instead of pod-CIDR read bypass',
    );
  }
  const staticViewerCredentials = String(
    apiGatewayCoreConfig?.data?.MEDIA_MTX_STATIC_VIEWER_CREDENTIALS_ENABLED ?? '',
  )
    .trim()
    .toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(staticViewerCredentials)) {
    issues.push(
      'api-gateway-core-config must not enable MEDIA_MTX_STATIC_VIEWER_CREDENTIALS_ENABLED in production; use signed RTSP read tickets instead',
    );
  }
  const annotations = mediaMtxDeployment?.spec?.template?.metadata?.annotations ?? {};
  if (!annotations['checksum.veyviz.com/configmap-mediamtx-config']) {
    issues.push(
      'mediamtx Deployment must include checksum.veyviz.com/configmap-mediamtx-config so Helm rolls pods after MediaMTX config changes',
    );
  }

  return issues;
}

function validateMediaProofPublisherContracts(documents) {
  const issues = [];
  const coreConfig = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' && document?.metadata?.name === 'api-gateway-core-config',
  );
  const proofEnabled =
    String(coreConfig?.data?.MEDIA_PROOF_PUBLISHER_ENABLED ?? '').trim() === 'true';
  const configMap = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' && document?.metadata?.name === 'media-proof-publisher',
  );
  const deployment = documents.find(
    (document) =>
      document?.kind === 'Deployment' && document?.metadata?.name === 'media-proof-publisher',
  );
  if (deployment && !proofEnabled) {
    issues.push(
      'media-proof-publisher Deployment requires api-gateway-core-config MEDIA_PROOF_PUBLISHER_ENABLED=true',
    );
  }
  if (!proofEnabled) {
    return issues;
  }

  if (!configMap) {
    issues.push('MEDIA_PROOF_PUBLISHER_ENABLED=true requires media-proof-publisher ConfigMap');
  }
  if (!deployment) {
    issues.push('MEDIA_PROOF_PUBLISHER_ENABLED=true requires media-proof-publisher Deployment');
    return issues;
  }

  const podLabels = deployment?.spec?.template?.metadata?.labels ?? {};
  if (podLabels['veyviz.io/service-pack'] !== 'live-video') {
    issues.push(
      'media-proof-publisher must run under the live-video service-pack network boundary',
    );
  }
  if (deployment?.spec?.template?.spec?.serviceAccountName !== 'live-transcoder') {
    issues.push(
      'media-proof-publisher must use live-transcoder serviceAccount for the live-video WIF/secret contract',
    );
  }

  const container = findContainer(deployment, 'media-proof-publisher');
  if (!containerHasExplicitEnv(container, 'INTERNAL_SERVICE_TOKEN_FILE')) {
    issues.push('media-proof-publisher must read INTERNAL_SERVICE_TOKEN from the CSI file mount');
  }
  const ticketUrl = containerEnvValue(container, 'MEDIA_PROOF_TICKET_URL');
  if (ticketUrl !== 'http://api-gateway-core:3001/api/internal/media-proof/publish-tickets') {
    issues.push(
      'media-proof-publisher must request publish tickets from api-gateway-core internal media-proof endpoint',
    );
  }
  const variants = containerEnvValue(container, 'MEDIA_PROOF_VARIANTS')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  for (const variant of ['sd', 'hd_source']) {
    if (!variants.includes(variant)) {
      issues.push(`media-proof-publisher must publish ${variant} streams for day-one live proof`);
    }
  }
  const volumes = Array.isArray(deployment?.spec?.template?.spec?.volumes)
    ? deployment.spec.template.spec.volumes
    : [];
  const csiVolume = volumes.find((volume) => volume?.name === 'secret-manager-csi');
  if (
    csiVolume?.csi?.volumeAttributes?.secretProviderClass !==
    'live-video-secret-manager-placeholder'
  ) {
    issues.push(
      'media-proof-publisher must mount live-video-secret-manager-placeholder so it receives the shared internal token',
    );
  }

  return issues;
}

function validateWebLiveCredentialsContracts(documents) {
  const issues = [];
  const webConfig = documents.find(
    (document) => document?.kind === 'ConfigMap' && document?.metadata?.name === 'web-config',
  );
  const webDeployment = documents.find(
    (document) => document?.kind === 'Deployment' && document?.metadata?.name === 'web',
  );
  const webSecretSync = documents.find(
    (document) =>
      document?.kind === 'ExternalSecret' && document?.metadata?.name === 'web-secret-sync',
  );
  const webSecretProviderClasses = documents.filter(
    (document) =>
      document?.kind === 'SecretProviderClass' &&
      ['web-secret-manager-placeholder', 'web-runtime-secret-provider'].includes(
        document?.metadata?.name,
      ),
  );

  if (!webConfig && !webDeployment && !webSecretSync) {
    return issues;
  }

  if (!String(webConfig?.data?.TURN_EXTERNAL_IP ?? '').trim()) {
    issues.push(
      'web-config must define TURN_EXTERNAL_IP for authenticated live video ICE credentials',
    );
  }

  const webContainer = findContainer(webDeployment, 'web');
  if (
    !containerHasSecretEnv(
      webContainer,
      'TURN_STATIC_AUTH_SECRET',
      'web-runtime-secrets',
      'TURN_STATIC_AUTH_SECRET',
    )
  ) {
    issues.push(
      'web Deployment must inject TURN_STATIC_AUTH_SECRET from web-runtime-secrets for short-lived TURN ICE credentials',
    );
  }

  const webSecretSyncsTurnStaticAuth = externalSecretHasKey(
    webSecretSync,
    'TURN_STATIC_AUTH_SECRET',
    'live-video-turn-static-auth-secret',
  );
  const webSecretProviderSyncsTurnStaticAuth = webSecretProviderClasses.some(
    (secretProviderClass) =>
      secretProviderSyncsKey(
        secretProviderClass,
        'web-runtime-secrets',
        'TURN_STATIC_AUTH_SECRET',
      ) &&
      secretProviderParametersInclude(
        secretProviderClass,
        'live-video-turn-static-auth-secret',
        'TURN_STATIC_AUTH_SECRET',
      ),
  );

  if (!webSecretSyncsTurnStaticAuth && !webSecretProviderSyncsTurnStaticAuth) {
    issues.push(
      'web runtime secret sync must sync TURN_STATIC_AUTH_SECRET from the live-video-turn-static-auth-secret Secret Manager secret',
    );
  }

  return issues;
}

function validateLiveTranscoderCapacityContracts(documents) {
  const issues = [];
  const liveTranscoderConfig = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' && document?.metadata?.name === 'live-transcoder-config',
  );

  if (!liveTranscoderConfig) {
    return issues;
  }

  const maxWorkers = Number(liveTranscoderConfig?.data?.LIVE_TRANSCODER_MAX_WORKERS ?? 0);
  const sdH264MaxActiveTranscodes = Number(
    liveTranscoderConfig?.data?.SD_H264_MAX_ACTIVE_TRANSCODES ?? 0,
  );

  if (!Number.isFinite(maxWorkers) || maxWorkers < 4) {
    issues.push(
      'live-transcoder-config must set LIVE_TRANSCODER_MAX_WORKERS >= 4 so the four-camera live grid can start all demanded SD H264 compatibility streams',
    );
  }

  if (!Number.isFinite(sdH264MaxActiveTranscodes) || sdH264MaxActiveTranscodes < 4) {
    issues.push(
      'live-transcoder-config must set SD_H264_MAX_ACTIVE_TRANSCODES >= 4 so the four-camera live grid does not strand cameras behind the capacity gate',
    );
  }

  return issues;
}

function validateServiceDiscoveryContracts(documents) {
  const issues = [];
  const analyticsDeployment = documents.find(
    (document) =>
      document?.kind === 'Deployment' && document?.metadata?.name === 'analytics-service',
  );
  const analyticsConfig = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' && document?.metadata?.name === 'analytics-service-config',
  );
  const alertsDeployment = documents.find(
    (document) => document?.kind === 'Deployment' && document?.metadata?.name === 'alerts-service',
  );
  const alertsConfig = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' && document?.metadata?.name === 'alerts-service-config',
  );
  const reportsDeployment = documents.find(
    (document) => document?.kind === 'Deployment' && document?.metadata?.name === 'reports-service',
  );
  const reportsConfig = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' && document?.metadata?.name === 'reports-service-config',
  );

  if (analyticsDeployment && analyticsConfig) {
    const topologyHost = String(analyticsConfig?.data?.TOPOLOGY_SERVICE_HOST ?? '').trim();
    const topologyPort = String(analyticsConfig?.data?.TOPOLOGY_SERVICE_PORT ?? '').trim();
    const topologyTls = String(analyticsConfig?.data?.TOPOLOGY_SERVICE_TLS_ENABLED ?? '').trim();
    const alertsTls = String(analyticsConfig?.data?.ALERTS_SERVICE_TLS_ENABLED ?? '').trim();
    const lprAuthorityEnabled = String(
      analyticsConfig?.data?.LPR_SERVICE_AUTHORITY_ENABLED ?? '',
    ).trim();
    const lprHost = String(analyticsConfig?.data?.LPR_SERVICE_HOST ?? '').trim();
    const lprPort = String(analyticsConfig?.data?.LPR_SERVICE_PORT ?? '').trim();
    const lprTls = String(analyticsConfig?.data?.LPR_SERVICE_TLS_ENABLED ?? '').trim();
    const analyticsContainer = findContainer(analyticsDeployment, 'analytics-service');
    if (topologyHost !== 'topology-service') {
      issues.push(
        'analytics-service-config must define TOPOLOGY_SERVICE_HOST=topology-service for LNPR topology hydration',
      );
    }
    if (topologyPort !== '7001') {
      issues.push(
        'analytics-service-config must define TOPOLOGY_SERVICE_PORT=7001 for LNPR topology hydration',
      );
    }
    if (topologyTls.length === 0) {
      issues.push(
        'analytics-service-config must define TOPOLOGY_SERVICE_TLS_ENABLED so analytics does not inherit the wrong global internal TCP TLS mode',
      );
    }
    if (alertsTls.length === 0) {
      issues.push(
        'analytics-service-config must define ALERTS_SERVICE_TLS_ENABLED so analytics alert publishing does not inherit the wrong global internal TCP TLS mode',
      );
    }
    if (lprAuthorityEnabled.length === 0) {
      issues.push(
        'analytics-service-config must define LPR_SERVICE_AUTHORITY_ENABLED so AI-rule LPR events use the selected write authority',
      );
    }
    if (lprHost !== 'lpr-service') {
      issues.push(
        'analytics-service-config must define LPR_SERVICE_HOST=lpr-service for authoritative AI-rule LPR materialization',
      );
    }
    if (lprPort !== '7001') {
      issues.push(
        'analytics-service-config must define LPR_SERVICE_PORT=7001 for authoritative AI-rule LPR materialization',
      );
    }
    if (lprTls.length === 0) {
      issues.push(
        'analytics-service-config must define LPR_SERVICE_TLS_ENABLED so analytics uses the LPR service transport contract',
      );
    }
    const operationsLedgerHost = String(
      analyticsConfig?.data?.OPERATIONS_LEDGER_SERVICE_HOST ?? '',
    ).trim();
    const operationsLedgerPort = String(
      analyticsConfig?.data?.OPERATIONS_LEDGER_SERVICE_PORT ?? '',
    ).trim();
    const operationsLedgerTls = String(
      analyticsConfig?.data?.OPERATIONS_LEDGER_SERVICE_TLS_ENABLED ?? '',
    ).trim();
    if (operationsLedgerHost !== 'operations-ledger-service') {
      issues.push(
        'analytics-service-config must define OPERATIONS_LEDGER_SERVICE_HOST=operations-ledger-service for analytics-to-ledger event publishing',
      );
    }
    if (operationsLedgerPort !== '7001') {
      issues.push(
        'analytics-service-config must define OPERATIONS_LEDGER_SERVICE_PORT=7001 for analytics-to-ledger event publishing',
      );
    }
    if (operationsLedgerTls.length === 0) {
      issues.push(
        'analytics-service-config must define OPERATIONS_LEDGER_SERVICE_TLS_ENABLED so analytics does not inherit the wrong global internal TCP TLS mode',
      );
    }
    if (!containerHasExplicitEnv(analyticsContainer, 'TOPOLOGY_SERVICE_HOST')) {
      issues.push(
        'analytics-service must bind explicit env TOPOLOGY_SERVICE_HOST so ConfigMap discovery overrides Kubernetes service env defaults',
      );
    }
    if (!containerHasExplicitEnv(analyticsContainer, 'TOPOLOGY_SERVICE_PORT')) {
      issues.push(
        'analytics-service must bind explicit env TOPOLOGY_SERVICE_PORT so ConfigMap discovery overrides Kubernetes service env defaults',
      );
    }
  }

  if (alertsDeployment && alertsConfig) {
    const topologyHost = String(alertsConfig?.data?.TOPOLOGY_SERVICE_HOST ?? '').trim();
    const topologyPort = String(alertsConfig?.data?.TOPOLOGY_SERVICE_PORT ?? '').trim();
    const alertsContainer = findContainer(alertsDeployment, 'alerts-service');
    if (topologyHost !== 'topology-service') {
      issues.push(
        'alerts-service-config must define TOPOLOGY_SERVICE_HOST=topology-service for AI rule alert camera fallback',
      );
    }
    if (topologyPort !== '7001') {
      issues.push(
        'alerts-service-config must define TOPOLOGY_SERVICE_PORT=7001 for AI rule alert camera fallback',
      );
    }
    if (!containerHasExplicitEnv(alertsContainer, 'TOPOLOGY_SERVICE_HOST')) {
      issues.push(
        'alerts-service must bind explicit env TOPOLOGY_SERVICE_HOST so ConfigMap discovery overrides Kubernetes service env defaults',
      );
    }
    if (!containerHasExplicitEnv(alertsContainer, 'TOPOLOGY_SERVICE_PORT')) {
      issues.push(
        'alerts-service must bind explicit env TOPOLOGY_SERVICE_PORT so ConfigMap discovery overrides Kubernetes service env defaults',
      );
    }
  }

  if (reportsDeployment && reportsConfig) {
    const analyticsHost = String(reportsConfig?.data?.ANALYTICS_SERVICE_HOST ?? '').trim();
    const analyticsPort = String(reportsConfig?.data?.ANALYTICS_SERVICE_PORT ?? '').trim();
    if (analyticsHost !== 'analytics-service') {
      issues.push(
        'reports-service-config must define ANALYTICS_SERVICE_HOST=analytics-service for owner-backed report facts',
      );
    }
    if (analyticsPort !== '7001') {
      issues.push(
        'reports-service-config must define ANALYTICS_SERVICE_PORT=7001 for owner-backed report facts',
      );
    }
  }

  return issues;
}

function validateOperationsLedgerOwnerContracts(documents) {
  const issues = [];
  const gatewayConfig = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' && document?.metadata?.name === 'api-gateway-core-config',
  );
  const operationsLedgerHost = String(
    gatewayConfig?.data?.OPERATIONS_LEDGER_SERVICE_HOST ?? '',
  ).trim();
  if (!gatewayConfig || operationsLedgerHost !== 'operations-ledger-service') {
    return issues;
  }

  const operationsLedgerPort = String(
    gatewayConfig?.data?.OPERATIONS_LEDGER_SERVICE_PORT ?? '',
  ).trim();
  if (operationsLedgerPort !== '7001') {
    issues.push(
      'api-gateway-core-config must define OPERATIONS_LEDGER_SERVICE_PORT=7001 for owner-service operations-ledger routing',
    );
  }

  const deployment = documents.find(
    (document) =>
      document?.kind === 'Deployment' && document?.metadata?.name === 'operations-ledger-service',
  );
  const service = documents.find(
    (document) =>
      document?.kind === 'Service' && document?.metadata?.name === 'operations-ledger-service',
  );
  const config = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' && document?.metadata?.name === 'operations-ledger-config',
  );

  if (!deployment) {
    issues.push(
      'operations-ledger-service Deployment must render when API Gateway targets OPERATIONS_LEDGER_SERVICE_HOST=operations-ledger-service',
    );
  }
  if (!service) {
    issues.push(
      'operations-ledger-service Service must render when API Gateway targets OPERATIONS_LEDGER_SERVICE_HOST=operations-ledger-service',
    );
  }
  if (!config) {
    issues.push(
      'operations-ledger-config ConfigMap must render with private DB and analytics compatibility metadata',
    );
  }

  const container = findContainer(deployment, 'operations-ledger-service');
  if (deployment && !container) {
    issues.push(
      'operations-ledger-service Deployment must contain operations-ledger-service container',
    );
  }
  if (container && !containerHasExplicitEnv(container, 'OPERATIONS_LEDGER_MONGO_URI_FILE')) {
    issues.push(
      'operations-ledger-service must mount OPERATIONS_LEDGER_MONGO_URI_FILE from Secret Manager CSI for private DB ownership',
    );
  }
  if (config) {
    const privateDb = String(config?.data?.OPERATIONS_LEDGER_MONGO_DB ?? '').trim();
    const analyticsHost = String(config?.data?.ANALYTICS_SERVICE_HOST ?? '').trim();
    const bootstrapEnabled = String(config?.data?.OPERATIONS_LEDGER_BOOTSTRAP_ENABLED ?? '').trim();
    const tenantIds = parseCsv(config?.data?.OPERATIONS_LEDGER_TENANT_IDS);
    const tenantConfig = parseJsonObject(config?.data?.OPERATIONS_LEDGER_TENANT_CONFIG_JSON, {
      label: 'operations-ledger-config OPERATIONS_LEDGER_TENANT_CONFIG_JSON',
      issues,
    });
    if (bootstrapEnabled !== 'true') {
      issues.push(
        'operations-ledger-config must set OPERATIONS_LEDGER_BOOTSTRAP_ENABLED=true so the owner reconciles declared tenant settings',
      );
    }
    if (tenantIds.length === 0) {
      issues.push(
        'operations-ledger-config must declare OPERATIONS_LEDGER_TENANT_IDS from the tenant catalog',
      );
    }
    for (const tenantId of tenantIds) {
      if (!tenantConfig || !Object.hasOwn(tenantConfig, tenantId)) {
        issues.push(
          `operations-ledger-config OPERATIONS_LEDGER_TENANT_CONFIG_JSON is missing tenant ${tenantId}`,
        );
      }
    }

    const podAnnotations = deployment?.spec?.template?.metadata?.annotations ?? {};
    if (!String(podAnnotations['checksum.veyviz.com/tenant-catalog'] ?? '').trim()) {
      issues.push('operations-ledger-service must roll when the tenant catalog changes');
    }
    if (
      !String(podAnnotations['checksum.veyviz.com/configmap-operations-ledger-config'] ?? '').trim()
    ) {
      issues.push('operations-ledger-service must roll when operations-ledger-config changes');
    }
    const analyticsPort = String(config?.data?.ANALYTICS_SERVICE_PORT ?? '').trim();
    if (privateDb !== 'veyviz_operations_ledger') {
      issues.push(
        'operations-ledger-config must set OPERATIONS_LEDGER_MONGO_DB=veyviz_operations_ledger',
      );
    }
    if (analyticsHost !== 'analytics-service' || analyticsPort !== '7001') {
      issues.push(
        'operations-ledger-config must preserve analytics compatibility forwarding to analytics-service:7001',
      );
    }
  }

  return issues;
}

function findContainer(deployment, name) {
  const containers = deployment?.spec?.template?.spec?.containers;
  if (!Array.isArray(containers)) {
    return null;
  }
  return containers.find((container) => container?.name === name) ?? null;
}

function containerHasExplicitEnv(container, name) {
  const env = Array.isArray(container?.env) ? container.env : [];
  return env.some((entry) => entry?.name === name);
}

function containerEnvValue(container, name) {
  const env = Array.isArray(container?.env) ? container.env : [];
  const entry = env.find((item) => item?.name === name);
  return String(entry?.value ?? '').trim();
}

function containerHasSecretEnv(container, name, secretName, secretKey) {
  const env = Array.isArray(container?.env) ? container.env : [];
  return env.some(
    (entry) =>
      entry?.name === name &&
      entry?.valueFrom?.secretKeyRef?.name === secretName &&
      entry?.valueFrom?.secretKeyRef?.key === secretKey,
  );
}

function externalSecretHasKey(externalSecret, secretKey, remoteKeyFragment) {
  const data = Array.isArray(externalSecret?.spec?.data) ? externalSecret.spec.data : [];
  return data.some(
    (entry) =>
      entry?.secretKey === secretKey &&
      String(entry?.remoteRef?.key ?? '').includes(remoteKeyFragment),
  );
}

function secretProviderSyncsKey(secretProviderClass, secretName, key) {
  const secretObjects = Array.isArray(secretProviderClass?.spec?.secretObjects)
    ? secretProviderClass.spec.secretObjects
    : [];
  return secretObjects.some((object) => {
    if (object?.secretName !== secretName) return false;
    const data = Array.isArray(object?.data) ? object.data : [];
    return data.some((entry) => entry?.objectName === key && entry?.key === key);
  });
}

function secretProviderParametersInclude(secretProviderClass, secretNameFragment, path) {
  const secrets = String(secretProviderClass?.spec?.parameters?.secrets ?? '');
  return secrets.includes(secretNameFragment) && secrets.includes(`path: "${path}"`);
}

function allowsIngressFromPodOnPort(policy, podName, port) {
  return allowsIngressFromPodLabelOnPort(policy, { 'app.kubernetes.io/name': podName }, port);
}

function hasMqttBridgeKeycloakContract(documents) {
  return documents.some(
    (document) =>
      (document?.kind === 'ConfigMap' && document?.metadata?.name === 'mqtt-bridge-config') ||
      (document?.kind === 'Deployment' && document?.metadata?.name === 'mqtt-bridge'),
  );
}

function serviceConfigUsesClamAv(documents, configMapName) {
  return documents.some(
    (document) =>
      document?.kind === 'ConfigMap' &&
      document?.metadata?.name === configMapName &&
      Boolean(String(document?.data?.CLAMAV_HOST ?? '').trim()),
  );
}

function allowsMqttBridgeToKeycloakTokenEndpoint(documents) {
  return documents.some((document) => {
    if (document?.kind !== 'NetworkPolicy') return false;
    if (
      !labelsContain(document?.spec?.podSelector?.matchLabels, {
        'app.kubernetes.io/name': 'keycloak',
      })
    ) {
      return false;
    }
    return allowsIngressFromPodLabelOnPort(
      document,
      {
        'app.kubernetes.io/name': 'mqtt-bridge',
        'app.kubernetes.io/component': 'live-video',
      },
      8080,
    );
  });
}

function servicePorts(service) {
  const ports = Array.isArray(service?.spec?.ports) ? service.spec.ports : [];
  return ports.map((entry) => Number(entry?.port)).filter((port) => Number.isFinite(port));
}

function serviceHasPort(service, port) {
  return servicePorts(service).includes(port);
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

// Does the HAProxy frontend listening on this exact port verify the client
// certificate? Tied to the port rather than searched for anywhere in the file:
// "verify required" also appears on backend `server ... ssl verify required`
// lines, which authenticate an upstream and say nothing about who may connect
// inbound. A file-wide match let one of those vouch for a public bind.
function haproxyBindVerifiesClientCertificates(haproxyConfig, port) {
  const binds = String(haproxyConfig ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => new RegExp(`^bind\\s+\\S*:${port}(?:\\s|$)`, 'u').test(line));
  if (binds.length === 0) return false;
  return binds.every(
    (bind) =>
      /\bssl\b/u.test(bind) && /\bca-file\s+\S+/u.test(bind) && /\bverify\s+required\b/u.test(bind),
  );
}

// TURN authentication and TURNS server TLS stay in coturn. HAProxy is allowed
// to consolidate these ports only when the exact public bind is plain TCP
// passthrough to the same port on the internal turn Service.
function haproxyTcpPassesToService(haproxyConfig, port, serviceName) {
  const sections = String(haproxyConfig ?? '').split(/(?=^frontend\s+)/gmu);
  const frontend = sections.find((section) =>
    new RegExp(`^\\s*bind\\s+\\S*:${port}(?:\\s|$)`, 'mu').test(section),
  );
  if (!frontend) return false;
  const bind = frontend.match(new RegExp(`^\\s*bind\\s+\\S*:${port}[^\\n]*$`, 'mu'))?.[0] ?? '';
  if (/\bssl\b/u.test(bind)) return false;
  const backendName = frontend.match(/^\s*default_backend\s+(\S+)\s*$/mu)?.[1];
  if (!backendName) return false;
  const backend = String(haproxyConfig ?? '')
    .split(/(?=^backend\s+)/gmu)
    .find((section) =>
      new RegExp(`^backend\\s+${escapeRegExp(backendName)}\\s*$`, 'mu').test(section),
    );
  if (!backend) return false;
  return new RegExp(
    `^\\s*server\\s+\\S+\\s+${escapeRegExp(serviceName)}(?:\\.[^:\\s]+)?:${port}(?:\\s|$)`,
    'mu',
  ).test(backend);
}

function aiClientMqttListenerIsProtected(documents, publicService, haproxyConfig) {
  const namespace = 'veyviz-staging';
  const appName = 'app.kubernetes.io/name';
  const appPart = 'app.kubernetes.io/part-of';
  const runnerLabels = { [appName]: 'ai-client-mqtt', [appPart]: 'veyviz-hub' };
  const gatewayLabels = { [appName]: 'machine-ingress-tcp-gateway', [appPart]: 'veyviz-hub' };
  const bridgeLabels = { [appName]: 'mqtt-bridge', 'veyviz.io/service-pack': 'live-video' };
  const find = (kind, name) => documents.find((document) =>
    document?.kind === kind && document?.metadata?.name === name &&
    (document.metadata.namespace ?? namespace) === namespace,
  );
  const configuredPort = (ports, name, port, portKey) => (ports ?? []).some((entry) =>
    entry?.name === name && Number(entry[portKey]) === port && (entry.protocol ?? 'TCP') === 'TCP' &&
    (portKey === 'containerPort' || entry.targetPort === name),
  );
  if (publicService.metadata?.namespace !== namespace || publicService.spec?.type !== 'LoadBalancer' ||
      !exactLabels(publicService.spec?.selector, gatewayLabels) ||
      !configuredPort(publicService.spec?.ports, 'ai-mqtts', 8885, 'port') ||
      !haproxyTcpPassesToService(haproxyConfig, 8885, 'ai-client-mqtt')) return false;
  const backend = haproxyConfig.split(/^(?=(?:frontend|backend|listen)\s)/mu)
    .find((section) => section.startsWith('backend ai_client_mqtt\n'));
  if (backend?.split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#')).join('\n') !==
    `backend ai_client_mqtt\nserver ai-client-mqtt ai-client-mqtt.${namespace}.svc.cluster.local:8885 check`) return false;

  const proxy = find('Deployment', 'machine-ingress-tcp-gateway')?.spec?.template;
  if (!labelsContain(proxy?.metadata?.labels, gatewayLabels) ||
      !configuredPort(proxy?.spec?.containers?.find((container) => container.name === 'haproxy')?.ports, 'ai-mqtts', 8885, 'containerPort')) return false;

  const service = find('Service', 'ai-client-mqtt')?.spec;
  const deployment = find('Deployment', 'ai-client-mqtt')?.spec;
  const pod = deployment?.template?.spec;
  const runner = pod?.containers?.[0];
  const bridge = find('Deployment', 'mqtt-bridge')?.spec?.template?.spec?.containers?.find((container) => container.name === 'mqtt-bridge');
  const provider = find('SecretProviderClass', 'ai-client-mqtt-server-credentials')?.spec;
  if (service?.type !== 'ClusterIP' || service.externalIPs?.length || service.ports?.length !== 2 ||
      !exactLabels(service.selector, runnerLabels) ||
      !configuredPort(service.ports, 'http', 4000, 'port') || !configuredPort(service.ports, 'ai-mqtts', 8885, 'port') ||
      deployment?.replicas !== 1 || deployment.strategy?.type !== 'Recreate' ||
      !exactLabels(deployment.selector?.matchLabels, runnerLabels) || !labelsContain(deployment.template?.metadata?.labels, runnerLabels) ||
      pod?.containers?.length !== 1 || pod?.serviceAccountName !== 'mqtt-bridge' || pod?.automountServiceAccountToken !== false ||
      runner?.command?.join(' ') !== 'node dist/ai-client-mqtt-runner.mjs' || runner.args?.length ||
      runner.image !== bridge?.image || !/@sha256:[0-9a-f]{64}$/u.test(runner.image ?? '') ||
      !configuredPort(runner.ports, 'ai-mqtts', 8885, 'containerPort') || !configuredPort(runner.ports, 'http', 4000, 'containerPort') ||
      runner.startupProbe?.tcpSocket?.port !== 'ai-mqtts' || runner.readinessProbe?.httpGet?.path !== '/healthz' ||
      runner.readinessProbe.httpGet.port !== 'http' || provider?.provider !== 'gke' || provider.secretObjects?.length) return false;

  const mount = runner.volumeMounts?.find((entry) => entry.name === 'ai-mqtt-credentials');
  const volume = pod.volumes?.find((entry) => entry.name === 'ai-mqtt-credentials')?.csi;
  const mountPath = '/run/secrets/veyviz/ai-client-mqtt';
  if (mount?.mountPath !== mountPath || mount.readOnly !== true || mount.subPath || mount.subPathExpr ||
      volume?.driver !== 'secrets-store-gke.csi.k8s.io' || volume.readOnly !== true ||
      volume.volumeAttributes?.secretProviderClass !== 'ai-client-mqtt-server-credentials') return false;
  const env = Object.fromEntries((runner.env ?? []).map((entry) => [entry.name, entry.value]));
  const bindings = {
    AI_CLIENT_MQTT_CA_FILE: ['SERVICE_CLIENT_CA_CERT', 'topology-service-client-ca-cert'],
    AI_CLIENT_MQTT_CERT_FILE: ['MQTT_SERVER_CERT', 'live-video-mqtt-server-cert'],
    AI_CLIENT_MQTT_KEY_FILE: ['MQTT_SERVER_KEY', 'live-video-mqtt-server-key'],
    INTERNAL_SERVICE_TOKEN_FILE: ['API_INTERNAL_SERVICE_TOKEN', 'api-internal-service-token'],
    MQTT_BRIDGE_INBOUND_INTERNAL_SERVICE_TOKEN_FILE: ['API_INTERNAL_SERVICE_TOKEN', 'api-internal-service-token'],
  };
  const config = find('ConfigMap', 'mqtt-bridge-config')?.data;
  if (env.AI_CLIENT_MQTT_LISTEN_PORT !== '8885' || !/^[1-9][0-9]{2,3}$/u.test(env.AI_CLIENT_MQTT_RECHECK_MS ?? '') ||
      Number(env.AI_CLIENT_MQTT_RECHECK_MS) > 5000 || env.API_GATEWAY_BASE !== 'http://api-gateway-core:3001' ||
      env.MQTT_BRIDGE_HOST !== '0.0.0.0' || env.MQTT_BRIDGE_PORT !== '4000' ||
      config?.AI_CLIENT_MQTT_FORWARD_URL !== 'http://ai-client-mqtt:4000/bridge/ai-client-notices') return false;
  let secrets;
  try {
    secrets = yaml.load(provider.parameters?.secrets ?? '');
  } catch {
    return false;
  }
  if (!Array.isArray(secrets) || secrets.length !== new Set(Object.values(bindings).map(([file]) => file)).size ||
      !Object.entries(bindings).every(([name, [file, suffix]]) => env[name] === `${mountPath}/${file}` &&
        secrets.some((entry) => entry.path === file &&
          new RegExp(`^projects/veyviz-staging/secrets/veyviz-staging-premium-cell-${suffix}/versions/(?:latest|[1-9][0-9]*)$`, 'u').test(entry.resourceName)))) return false;

  const matchRule = (rule, port, labels) => rule?.ports?.length === 1 && rule.ports[0]?.port === port &&
    rule.ports[0]?.protocol === 'TCP' && !rule.ports[0]?.endPort && rule.from?.length === 1 &&
    Object.keys(rule.from[0]).length === 1 && !rule.from[0].podSelector?.matchExpressions?.length &&
    exactLabels(rule.from[0].podSelector?.matchLabels, labels);
  const policy = find('NetworkPolicy', 'ai-client-mqtt-boundary')?.spec;
  if (!exactLabels(policy?.podSelector?.matchLabels, runnerLabels) || !policy.policyTypes?.includes('Ingress') ||
      policy.ingress?.length !== 2 || !policy.ingress.some((rule) => matchRule(rule, 8885, gatewayLabels)) ||
      !policy.ingress.some((rule) => matchRule(rule, 4000, bridgeLabels))) return false;
  return !documents.some((document) => {
    if (document?.kind !== 'NetworkPolicy' || (document.metadata?.namespace ?? namespace) !== namespace ||
        document.spec === policy || !document.spec?.ingress?.length) return false;
    const selector = document.spec.podSelector;
    const labels = deployment.template.metadata.labels;
    return selector?.matchExpressions?.length || labelsContain(labels, selector?.matchLabels ?? {});
  });
}

function vernemqSslListenerNames(data) {
  const prefix = 'DOCKER_VERNEMQ_LISTENER__SSL__';
  return [
    ...new Set(
      Object.keys(data)
        .filter((key) => key.startsWith(prefix))
        .map((key) => key.slice(prefix.length).split('__')[0])
        .filter(Boolean),
    ),
  ];
}

// Does the VerneMQ listener serving this port require a client certificate?
//
// Every SSL listener that is not provably bound to some OTHER port has to
// require one. A listener whose address this validator cannot read counts as
// serving the port, which is the fail-closed half: the previous check asked
// whether ANY listener required certificates, so the internal 8884 listener
// vouched for the public 8883 one and anonymous MQTT from the internet passed.
function vernemqPortRequiresClientCertificate(vernemqConfig, port) {
  const data = vernemqConfig?.data ?? {};
  const serving = vernemqSslListenerNames(data).filter((name) => {
    const declared = /:(\d+)$/u.exec(String(data[`DOCKER_VERNEMQ_LISTENER__SSL__${name}`] ?? ''));
    return !declared || Number(declared[1]) === port;
  });
  if (serving.length === 0) return false;
  return serving.every((name) =>
    ['on', 'true', '1'].includes(
      String(data[`DOCKER_VERNEMQ_LISTENER__SSL__${name}__REQUIRE_CERTIFICATE`] ?? '')
        .trim()
        .toLowerCase(),
    ),
  );
}

function serviceHasProtocolPort(service, port, protocol) {
  const ports = Array.isArray(service?.spec?.ports) ? service.spec.ports : [];
  return ports.some(
    (entry) =>
      Number(entry?.port) === port &&
      String(entry?.protocol ?? 'TCP').toUpperCase() === protocol.toUpperCase(),
  );
}

function allowsIngressFromIpBlockOnPort(policy, cidr, port, protocol) {
  const rules = Array.isArray(policy?.spec?.ingress) ? policy.spec.ingress : [];
  return rules.some((rule) => {
    const from = Array.isArray(rule?.from) ? rule.from : [];
    const sourceMatches = from.some((source) => String(source?.ipBlock?.cidr ?? '') === cidr);
    if (!sourceMatches) return false;

    const ports = Array.isArray(rule?.ports) ? rule.ports : [];
    return ports.some(
      (entry) =>
        Number(entry?.port) === port &&
        String(entry?.protocol ?? 'TCP').toUpperCase() === protocol.toUpperCase(),
    );
  });
}

function networkPolicyHasIpBlockPortRange(policy, direction, cidr, port, endPort, protocol) {
  const rules = Array.isArray(policy?.spec?.[direction]) ? policy.spec[direction] : [];
  const peerKey = direction === 'egress' ? 'to' : 'from';
  return rules.some((rule) => {
    const peers = Array.isArray(rule?.[peerKey]) ? rule[peerKey] : [];
    const peerMatches = peers.some((peer) => String(peer?.ipBlock?.cidr ?? '') === cidr);
    if (!peerMatches) return false;

    const ports = Array.isArray(rule?.ports) ? rule.ports : [];
    return ports.some(
      (entry) =>
        Number(entry?.port) === port &&
        Number(entry?.endPort) === endPort &&
        String(entry?.protocol ?? 'TCP').toUpperCase() === protocol.toUpperCase(),
    );
  });
}

function networkPolicyHasIpBlockPort(policy, direction, cidr, port, protocol) {
  const rules = Array.isArray(policy?.spec?.[direction]) ? policy.spec[direction] : [];
  const peerKey = direction === 'egress' ? 'to' : 'from';
  return rules.some((rule) => {
    const peers = Array.isArray(rule?.[peerKey]) ? rule[peerKey] : [];
    const peerMatches = peers.some((peer) => String(peer?.ipBlock?.cidr ?? '') === cidr);
    if (!peerMatches) return false;

    const ports = Array.isArray(rule?.ports) ? rule.ports : [];
    return ports.some(
      (entry) =>
        Number(entry?.port) === port &&
        String(entry?.protocol ?? 'TCP').toUpperCase() === protocol.toUpperCase(),
    );
  });
}

function networkPolicyHasIpBlockProtocolAnyPort(policy, direction, cidr, protocol) {
  const rules = Array.isArray(policy?.spec?.[direction]) ? policy.spec[direction] : [];
  const peerKey = direction === 'egress' ? 'to' : 'from';
  return rules.some((rule) => {
    const peers = Array.isArray(rule?.[peerKey]) ? rule[peerKey] : [];
    const peerMatches = peers.some((peer) => String(peer?.ipBlock?.cidr ?? '') === cidr);
    if (!peerMatches) return false;

    const ports = Array.isArray(rule?.ports) ? rule.ports : [];
    return ports.some(
      (entry) =>
        entry?.port == null &&
        entry?.endPort == null &&
        String(entry?.protocol ?? 'TCP').toUpperCase() === protocol.toUpperCase(),
    );
  });
}

function networkPolicyHasIpBlockProtocolAnyPortWithExcept(
  policy,
  direction,
  cidr,
  protocol,
  requiredExcept,
) {
  const rules = Array.isArray(policy?.spec?.[direction]) ? policy.spec[direction] : [];
  const peerKey = direction === 'egress' ? 'to' : 'from';
  return rules.some((rule) => {
    const peers = Array.isArray(rule?.[peerKey]) ? rule[peerKey] : [];
    const peer = peers.find((entry) => String(entry?.ipBlock?.cidr ?? '') === cidr);
    if (!peer) return false;
    const exclusions = new Set(peer.ipBlock?.except ?? []);
    if (!requiredExcept.every((entry) => exclusions.has(entry))) return false;
    const ports = Array.isArray(rule?.ports) ? rule.ports : [];
    return ports.some(
      (entry) =>
        entry?.port == null &&
        entry?.endPort == null &&
        String(entry?.protocol ?? 'TCP').toUpperCase() === protocol.toUpperCase(),
    );
  });
}

function allowsIngressFromPodLabelOnPort(policy, matchLabels, port) {
  return allowsIngressFromPodLabelOnProtocolPort(policy, matchLabels, port, 'TCP');
}

function validateTurnTcpIngressAllowlist(policy, { machineIngressOwnsPublicTcp }) {
  const issues = [];
  const rules = Array.isArray(policy?.spec?.ingress) ? policy.spec.ingress : [];
  const namedPorts = new Map([
    ['turn-tcp', 3478],
    ['turns-tcp', 5349],
  ]);
  const machineIngressLabels = {
    'app.kubernetes.io/name': 'machine-ingress-tcp-gateway',
    'app.kubernetes.io/part-of': 'veyviz-hub',
  };
  const mediaMtxLabels = {
    'app.kubernetes.io/name': 'mediamtx',
    'app.kubernetes.io/component': 'live-video',
    'app.kubernetes.io/part-of': 'veyviz-hub',
  };

  rules.forEach((rule, ruleIndex) => {
    const ports = Array.isArray(rule?.ports) ? rule.ports : [];
    if (ports.length === 0) {
      issues.push(
        `live-video-turn-ingress rule ${ruleIndex + 1} must name each approved TURN TCP port explicitly; omitted ports grant all TCP ports`,
      );
      return;
    }
    ports.forEach((entry) => {
      if (String(entry?.protocol ?? 'TCP').toUpperCase() !== 'TCP') return;
      if (entry?.port == null) {
        issues.push(
          `live-video-turn-ingress rule ${ruleIndex + 1} must name each approved TURN TCP port explicitly; a TCP entry without port grants all TCP ports`,
        );
        return;
      }
      const start = namedPorts.get(String(entry.port)) ?? Number(entry.port);
      if (!Number.isFinite(start)) return;
      const end = entry?.endPort == null ? start : Number(entry.endPort);
      if (!Number.isFinite(end)) return;
      const coversTurnTcp = [3478, 5349].some((port) => port >= start && port <= end);
      if (coversTurnTcp && start !== end) {
        issues.push(
          `live-video-turn-ingress rule ${ruleIndex + 1} must name TURN TCP 3478 and 5349 individually; TCP ranges are forbidden`,
        );
      }
    });
  });

  for (const port of [3478, 5349]) {
    rules.forEach((rule, ruleIndex) => {
      if (!networkPolicyRuleSelectsTcpPort(rule, port, namedPorts)) return;

      const sources = Array.isArray(rule?.from) ? rule.from : [];
      if (sources.length === 0) {
        issues.push(
          `live-video-turn-ingress rule ${ruleIndex + 1} allows TURN TCP ${port} from every source because it has no explicit from allowlist`,
        );
        return;
      }

      sources.forEach((source, sourceIndex) => {
        const sourceKeys = Object.entries(source ?? {})
          .filter(([, value]) => value != null)
          .map(([key]) => key);
        const ipBlock = source?.ipBlock;
        const publicSourceAllowed =
          !machineIngressOwnsPublicTcp &&
          sourceKeys.length === 1 &&
          sourceKeys[0] === 'ipBlock' &&
          String(ipBlock?.cidr ?? '') === '0.0.0.0/0' &&
          (!Array.isArray(ipBlock?.except) || ipBlock.except.length === 0);
        const selector = source?.podSelector;
        const selectorHasNoExpressions =
          !Array.isArray(selector?.matchExpressions) || selector.matchExpressions.length === 0;
        const podSourceOnly =
          sourceKeys.length === 1 && sourceKeys[0] === 'podSelector' && selectorHasNoExpressions;
        const machineIngressSourceAllowed =
          machineIngressOwnsPublicTcp &&
          podSourceOnly &&
          exactLabels(selector?.matchLabels, machineIngressLabels);
        const mediaMtxSourceAllowed =
          port === 3478 && podSourceOnly && exactLabels(selector?.matchLabels, mediaMtxLabels);

        if (!publicSourceAllowed && !machineIngressSourceAllowed && !mediaMtxSourceAllowed) {
          issues.push(
            `live-video-turn-ingress rule ${ruleIndex + 1} source ${sourceIndex + 1} is not approved for TURN TCP ${port}; allow only the selected public owner, machine-ingress, or MediaMTX on internal TCP 3478`,
          );
        }
      });
    });
  }
  return issues;
}

function networkPolicyRuleSelectsTcpPort(rule, targetPort, namedPorts) {
  const ports = Array.isArray(rule?.ports) ? rule.ports : [];
  if (ports.length === 0) return true;
  return ports.some((entry) => {
    if (String(entry?.protocol ?? 'TCP').toUpperCase() !== 'TCP') return false;
    if (entry?.port == null) return true;
    const start = namedPorts.get(String(entry.port)) ?? Number(entry.port);
    if (!Number.isFinite(start)) return false;
    const end = entry?.endPort == null ? start : Number(entry.endPort);
    return Number.isFinite(end) && targetPort >= start && targetPort <= end;
  });
}

function exactLabels(actual, expected) {
  if (!actual || typeof actual !== 'object') return false;
  const actualEntries = Object.entries(actual);
  const expectedEntries = Object.entries(expected);
  return (
    actualEntries.length === expectedEntries.length &&
    expectedEntries.every(([key, value]) => actual[key] === value)
  );
}

function allowsEgressToPodLabelOnProtocolPort(policy, matchLabels, port, protocol) {
  const rules = Array.isArray(policy?.spec?.egress) ? policy.spec.egress : [];
  return rules.some((rule) => {
    const targets = Array.isArray(rule?.to) ? rule.to : [];
    if (!targets.some((target) => labelsContain(target?.podSelector?.matchLabels, matchLabels))) {
      return false;
    }
    return (rule?.ports ?? []).some(
      (entry) =>
        Number(entry?.port) === port &&
        String(entry?.protocol ?? 'TCP').toUpperCase() === protocol.toUpperCase(),
    );
  });
}

function allowsIngressFromPodLabelOnProtocolPort(policy, matchLabels, port, protocol) {
  const rules = Array.isArray(policy?.spec?.ingress) ? policy.spec.ingress : [];
  return rules.some((rule) => {
    const from = Array.isArray(rule?.from) ? rule.from : [];
    const sourceMatches = from.some((source) =>
      labelsContain(source?.podSelector?.matchLabels, matchLabels),
    );
    if (!sourceMatches) return false;

    const ports = Array.isArray(rule?.ports) ? rule.ports : [];
    return ports.some(
      (entry) =>
        Number(entry?.port) === port &&
        String(entry?.protocol ?? 'TCP').toUpperCase() === protocol.toUpperCase(),
    );
  });
}

function allowsIngressFromNamespaceLabelOnPort(policy, matchLabels, port) {
  const rules = Array.isArray(policy?.spec?.ingress) ? policy.spec.ingress : [];
  return rules.some((rule) => {
    const from = Array.isArray(rule?.from) ? rule.from : [];
    const sourceMatches = from.some((source) =>
      labelsContain(source?.namespaceSelector?.matchLabels, matchLabels),
    );
    if (!sourceMatches) return false;

    const ports = Array.isArray(rule?.ports) ? rule.ports : [];
    return ports.some(
      (entry) =>
        Number(entry?.port) === port && String(entry?.protocol ?? 'TCP').toUpperCase() === 'TCP',
    );
  });
}

function labelsContain(actual, expected) {
  if (!actual || typeof actual !== 'object') {
    return false;
  }
  return Object.entries(expected).every(([key, value]) => actual[key] === value);
}

function validateApiGatewayRouteGroups(documents) {
  const issues = [];
  const coreConfig = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' && document?.metadata?.name === 'api-gateway-core-config',
  );

  if (coreConfig) {
    const configuredGroups = String(coreConfig?.data?.API_GATEWAY_ROUTE_GROUPS ?? '')
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
    const requiredCoreGroups = [
      'core',
      'recordings',
      'watchlist',
      'forensics',
      'reports',
      'topology',
      'analytics',
    ];
    const missing = requiredCoreGroups.filter(
      (group) => !configuredGroups.includes(group) && !configuredGroups.includes('all'),
    );
    if (missing.length > 0) {
      issues.push(
        `api-gateway-core-config API_GATEWAY_ROUTE_GROUPS is missing day-one product routes: ${missing.join(', ')}`,
      );
    }
  }

  return issues;
}

function validateInternalServiceTokenContract(documents) {
  const issues = [];
  const sharedTokenWorkloads = new Map([
    ['api-gateway-core', '-api-internal-service-token/versions'],
    ['api-gateway-alerts', '-api-internal-service-token/versions'],
    ['alerts-service', '-api-internal-service-token/versions'],
    ['analytics-service', '-api-internal-service-token/versions'],
    ['recordings-service', '-api-internal-service-token/versions'],
    ['watchlist-service', '-api-internal-service-token/versions'],
    ['reports-service', '-api-internal-service-token/versions'],
    ['topology-service', '-api-internal-service-token/versions'],
    ['live-video', '-live-video-internal-service-token/versions'],
  ]);

  for (const [workload, expectedToken] of sharedTokenWorkloads) {
    const secretProviderClass = documents.find(
      (document) =>
        document?.kind === 'SecretProviderClass' &&
        document?.metadata?.name === `${workload}-secret-manager-placeholder`,
    );
    if (!secretProviderClass) continue;

    const secretsText = String(secretProviderClass?.spec?.parameters?.secrets ?? '');
    const internalTokenLine = secretsText
      .split('\n')
      .find((line) => line.includes('-internal-service-token/versions'));
    if (!internalTokenLine) {
      issues.push(`${secretProviderClass.metadata.name} does not mount INTERNAL_SERVICE_TOKEN`);
      continue;
    }
    if (!internalTokenLine.includes(expectedToken)) {
      issues.push(
        `${secretProviderClass.metadata.name} must mount ${expectedToken} for internal RPC auth`,
      );
    }
  }

  const mqttBridgeDeployment = documents.find(
    (document) => document?.kind === 'Deployment' && document?.metadata?.name === 'mqtt-bridge',
  );
  if (mqttBridgeDeployment) {
    const mqttBridgeContainer = findContainer(mqttBridgeDeployment, 'mqtt-bridge');
    const tokenFile = containerEnvValue(mqttBridgeContainer, 'INTERNAL_SERVICE_TOKEN_FILE');
    const inboundTokenFile = containerEnvValue(
      mqttBridgeContainer,
      'MQTT_BRIDGE_INBOUND_INTERNAL_SERVICE_TOKEN_FILE',
    );
    const volumes = Array.isArray(mqttBridgeDeployment?.spec?.template?.spec?.volumes)
      ? mqttBridgeDeployment.spec.template.spec.volumes
      : [];
    const mounts = Array.isArray(mqttBridgeContainer?.volumeMounts)
      ? mqttBridgeContainer.volumeMounts
      : [];
    const hasLiveVideoVolume = volumes.some(
      (volume) =>
        volume?.name === 'secret-manager-csi' &&
        volume?.csi?.volumeAttributes?.secretProviderClass ===
          'live-video-secret-manager-placeholder',
    );
    const hasLiveVideoMount = mounts.some(
      (mount) =>
        mount?.name === 'secret-manager-csi' &&
        mount?.mountPath === '/run/secrets/veyviz/live-video' &&
        mount?.readOnly === true,
    );
    if (
      tokenFile !== '/run/secrets/veyviz/live-video/INTERNAL_SERVICE_TOKEN' ||
      !hasLiveVideoVolume ||
      !hasLiveVideoMount
    ) {
      issues.push(
        'mqtt-bridge must use the live-video internal token through the shared read-only live-video CSI mount for heartbeat and live-state authentication',
      );
    }
    const hasInboundVolume = volumes.some(
      (volume) =>
        volume?.name === 'mqtt-bridge-inbound-token' &&
        volume?.csi?.volumeAttributes?.secretProviderClass ===
          'mqtt-bridge-inbound-secret-manager-placeholder',
    );
    const hasInboundMount = mounts.some(
      (mount) =>
        mount?.name === 'mqtt-bridge-inbound-token' &&
        mount?.mountPath === '/run/secrets/veyviz/mqtt-bridge-callers' &&
        mount?.readOnly === true,
    );
    const inboundSecretProviderClass = documents.find(
      (document) =>
        document?.kind === 'SecretProviderClass' &&
        document?.metadata?.name === 'mqtt-bridge-inbound-secret-manager-placeholder',
    );
    const inboundSecretsText = String(inboundSecretProviderClass?.spec?.parameters?.secrets ?? '');
    if (
      inboundTokenFile !== '/run/secrets/veyviz/mqtt-bridge-callers/INTERNAL_SERVICE_TOKEN' ||
      !hasInboundVolume ||
      !hasInboundMount ||
      !inboundSecretsText.includes('-api-internal-service-token/versions') ||
      !inboundSecretsText.includes('path: INTERNAL_SERVICE_TOKEN')
    ) {
      issues.push(
        'mqtt-bridge must mount the shared API internal token through a separate read-only inbound CSI path for preview-ticket and PTZ caller authentication',
      );
    }
  }

  const forensicsDependencySecrets = documents.find(
    (document) =>
      document?.kind === 'SecretProviderClass' &&
      document?.metadata?.name === 'forensics-dependency-facade-secrets-owner-v2',
  );
  if (forensicsDependencySecrets) {
    const secretsText = String(forensicsDependencySecrets?.spec?.parameters?.secrets ?? '');
    if (!secretsText.includes('-api-internal-service-token/versions')) {
      issues.push(
        'forensics-dependency-facade-secrets-owner-v2 must mount shared internal auth for its fixed command adapter',
      );
    }
  }

  return issues;
}

function validateForensicsJwtContract(documents) {
  const issues = [];
  const gatewayConfig = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' && document?.metadata?.name === 'api-gateway-core-config',
  );
  const forensicsConfig = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' && document?.metadata?.name === 'forensics-service-config',
  );
  if (!gatewayConfig || !forensicsConfig) {
    return issues;
  }

  for (const key of [
    'FORENSICS_SERVICE_JWT_AUDIENCE',
    'FORENSICS_SERVICE_JWT_ISSUER',
    'FORENSICS_SERVICE_JWT_SUBJECT',
  ]) {
    const gatewayValue = String(gatewayConfig?.data?.[key] ?? '').trim();
    const forensicsValue = String(forensicsConfig?.data?.[key] ?? '').trim();
    if (!gatewayValue) {
      issues.push(`api-gateway-core-config must define ${key} for forensics internal JWT auth`);
      continue;
    }
    if (forensicsValue && gatewayValue !== forensicsValue) {
      issues.push(
        `api-gateway-core-config ${key} must match forensics-service-config ${key} for forensics internal JWT auth`,
      );
    }
  }

  return issues;
}

function collectUnresolvedPlaceholders(text) {
  // Helm carries template comments straight into its output, and chart comments
  // legitimately write things like `google_compute_disk "<cluster>-mongodb-data"`
  // when they explain what a value is supposed to look like. Those are prose, not
  // a value that failed to render, and treating them as unresolved blocked a
  // deploy over three lines of documentation.
  //
  // Only whole-line comments are dropped. A line whose first non-space character
  // is `#` is unambiguously a comment in YAML, whereas a `#` further along a line
  // can sit inside a quoted string - so an inline `<placeholder>` still fails,
  // which is the case that would actually reach the cluster.
  const scannable = text
    .split('\n')
    .filter((line) => !/^\s*#/u.test(line))
    .join('\n');
  const placeholders = scannable.match(PLACEHOLDER_PATTERN) ?? [];
  if (scannable.includes(TERRAFORM_OUTPUT_REQUIRED)) {
    placeholders.push(TERRAFORM_OUTPUT_REQUIRED);
  }
  return [...new Set(placeholders)].sort();
}

function countKinds(documents) {
  const counts = new Map();
  for (const document of documents) {
    counts.set(document.kind, (counts.get(document.kind) ?? 0) + 1);
  }
  return counts;
}

function collectImages(value, images = []) {
  if (!value || typeof value !== 'object') {
    return images;
  }

  if (Array.isArray(value)) {
    for (const entry of value) {
      collectImages(entry, images);
    }
    return images;
  }

  if (typeof value.image === 'string') {
    images.push(value.image);
  }

  for (const entry of Object.values(value)) {
    collectImages(entry, images);
  }

  return [...new Set(images)].sort();
}

function findHelm() {
  const candidates = [
    process.env.HELM_BIN,
    'helm',
    path.join(
      process.env.LOCALAPPDATA ?? '',
      'Microsoft',
      'WinGet',
      'Packages',
      'Helm.Helm_Microsoft.Winget.Source_8wekyb3d8bbwe',
      'windows-amd64',
      'helm.exe',
    ),
  ].filter(Boolean);

  for (const candidate of candidates) {
    const probe = childProcess.spawnSync(candidate, ['version', '--short'], {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
    });
    if (probe.status === 0) {
      return candidate;
    }
  }

  throw new Error('helm binary not found; set HELM_BIN or install Helm');
}

/**
 * The `helm template` argument list this validator will run.
 *
 * Exported so the FORWARDING can be asserted directly. A test that renders through `helm` itself
 * proves what Helm does, not what this file does -- it stays green while the forwarding is broken,
 * which is the defect class this repository keeps finding.
 */
export function buildHelmTemplateArgs(args) {
  const helmArgs = ['template', args.release, args.chart];
  if (args.namespace) helmArgs.push('--namespace', args.namespace);
  for (const valueFile of args.values) {
    helmArgs.push('-f', valueFile);
  }
  // Run-scoped overrides the deploy orchestrator also passes to `helm upgrade`. Without
  // them this validator would inspect a DIFFERENT render from the one that deploys, and
  // --reject-placeholders would be blind to exactly the inputs a human types by hand.
  for (const override of args.setStrings) {
    helmArgs.push('--set-string', override);
  }
  // Forwarded as `--set`, deliberately NOT folded into the `--set-string` loop above: the
  // difference is the whole reason the orchestrator passes both. Typed values reach the chart
  // as booleans and numbers here, exactly as they do on `helm upgrade`. Folding them together
  // would make `operatorRealmBootstrap.enabled=false` the non-empty STRING "false", which Helm
  // treats as true, and would render an authorised-only Job on a routine upgrade.
  for (const override of args.sets) {
    helmArgs.push('--set', override);
  }
  return helmArgs;
}

function renderWithHelm(args) {
  const helm = findHelm();
  const helmArgs = buildHelmTemplateArgs(args);

  const result = childProcess.spawnSync(helm, helmArgs, {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
  });

  if (result.status !== 0) {
    throw new Error((result.stderr || result.stdout || 'helm template failed').trim());
  }

  return result.stdout;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.errors.length > 0) {
    console.error('FAIL helm runtime chart validation');
    for (const issue of args.errors) {
      console.error(`- ${issue}`);
    }
    process.exitCode = 2;
    return;
  }

  const bundlePath = path.resolve(repoRoot, args.chart, 'templates', 'runtime-bundle.yaml');
  if (!fs.existsSync(bundlePath)) {
    console.error('FAIL helm runtime chart validation');
    console.error(`- missing generated runtime bundle at ${path.relative(repoRoot, bundlePath)}`);
    process.exitCode = 1;
    return;
  }

  const rendered = renderWithHelm(args);

  let requireDigests = args.requireDigests;
  if (args.requireDigestsIfDeclared && !requireDigests) {
    requireDigests = resolveDeclaredDigestPolicy(
      args.values.map((valueFile) =>
        yaml.load(fs.readFileSync(path.resolve(repoRoot, valueFile), 'utf8')),
      ),
    );
    if (!requireDigests) {
      console.log(
        'SKIP digest enforcement: these values declare imagePolicy.requireDigestImages: false, so ' +
          'this is a base chart stack whose images legitimately carry placeholder tags. @sha256 ' +
          'digests exist only in the release-generated image overlay. The rule is enforced against ' +
          'the full release stack (base + product values + runtime overlay + image overlay) by ' +
          'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1, which runs this validator with ' +
          '--reject-placeholders --require-digests before every Helm upgrade.',
      );
    }
  }

  const targetTfvars = args.targetTfvars
    ? JSON.parse(fs.readFileSync(path.resolve(repoRoot, args.targetTfvars), 'utf8'))
    : null;
  const targetZoneCount = targetTfvars ? countTargetZones(targetTfvars) : null;
  const result = analyzeRenderedManifests(rendered, {
    rejectPlaceholders: args.rejectPlaceholders,
    requireDigests,
    targetZoneCount,
    targetTfvars,
  });

  if (!result.valid) {
    console.error('FAIL helm runtime chart validation');
    for (const issue of result.issues) {
      console.error(`- ${issue}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log('OK helm runtime chart validation');
  console.log(`resources: ${JSON.stringify(result.counts)}`);
  console.log(`images: ${result.images.length}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
