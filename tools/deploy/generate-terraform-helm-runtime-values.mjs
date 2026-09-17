#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import yaml from 'js-yaml';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');

const BUCKET_PLACEHOLDERS = new Map([
  ['alerts', 'alerts-gcs-bucket'],
  ['recordings', 'recordings-gcs-bucket'],
  ['reports', 'reports-gcs-bucket'],
  ['watchlist', 'watchlist-gcs-bucket'],
]);
const REDIS_MAIN_HOST_PLACEHOLDERS = [
  'api-redis-host',
  'topology-redis-host',
  'alerts-redis-host',
  'analytics-redis-host',
  'watchlist-redis-host',
  'forensics-redis-ip',
  'integration-dispatcher-redis-ip',
  'live-video-redis-ip',
];
const REDIS_MAIN_PORT_PLACEHOLDERS = [
  'api-redis-port',
  'topology-redis-port',
  'alerts-redis-port',
  'analytics-redis-port',
  'watchlist-redis-port',
];
const NEG_PLACEHOLDERS = new Map([
  ['api-alerts', 'neg-api-alerts-name'],
  ['api-core', 'neg-api-core-name'],
  ['keycloak', 'neg-keycloak-name'],
  ['web', 'neg-web-name'],
  ['signaling', 'neg-signaling-name'],
  ['mqtt-bridge', 'neg-mqtt-bridge-name'],
]);
const ALLOWED_RUNTIME_KEYS = new Set([
  'project_id',
  'namespace',
  'registry',
  'secret_prefix',
  'bucket_names',
  'backend_neg_names',
  'browser_ip',
  'redis',
  'cloud_sql',
  'turn',
]);
const FORBIDDEN_KEY = /(?:password|private_key|token|credential|secret_value|cert_pem|key_pem)/i;
const FORBIDDEN_VALUE =
  /-----BEGIN [A-Z ]+-----|(?:mongodb(?:\+srv)?|redis|rediss|postgres(?:ql)?):\/\/[^\s/]+:[^\s@]+@/i;

export function parseArgs(argv) {
  const args = { input: '', mediaInput: '', out: '', errors: [] };

  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--input' || value === '--media-input' || value === '--out') {
      const next = argv[index + 1] ?? '';
      if (!next || next.startsWith('--')) {
        args.errors.push(`${value} requires a path`);
      } else {
        const key = value === '--media-input' ? 'mediaInput' : value.slice(2);
        args[key] = next;
        index += 1;
      }
      continue;
    }
    args.errors.push(`unknown argument ${value}`);
  }

  if (!args.input) args.errors.push('--input is required');
  if (!args.out) args.errors.push('--out is required');
  return args;
}

export function buildHelmRuntimeValues(terraformOutput, mediaTerraformOutput = null) {
  const issues = [];
  const wrapper = terraformOutput?.helm_runtime_values;
  const runtime = isObject(wrapper) ? wrapper.value : terraformOutput;
  const mediaWrapper = terraformOutput?.helm_media_runtime_values;
  const mediaRuntime =
    mediaTerraformOutput !== null
      ? mediaTerraformOutput
      : isObject(mediaWrapper)
        ? mediaWrapper.value
        : null;
  if (isObject(wrapper) && wrapper.sensitive !== false) {
    issues.push('helm_runtime_values must be explicitly non-sensitive');
  }
  if (isObject(mediaWrapper) && mediaWrapper.sensitive !== false) {
    issues.push('helm_media_runtime_values must be explicitly non-sensitive');
  }
  if (!isObject(runtime)) {
    return failure(
      'terraform output JSON must be helm_runtime_values or contain helm_runtime_values.value',
    );
  }

  for (const key of Object.keys(runtime)) {
    if (!ALLOWED_RUNTIME_KEYS.has(key)) issues.push(`unexpected helm_runtime_values key ${key}`);
  }
  findUnsafeData(runtime, 'helm_runtime_values.value', issues);
  if (mediaRuntime !== null) {
    if (!isObject(mediaRuntime)) {
      issues.push('helm_media_runtime_values.value must be an object');
    } else {
      findUnsafeData(mediaRuntime, 'helm_media_runtime_values.value', issues);
    }
  }

  const projectId = requiredString(runtime.project_id, 'project_id', issues);
  const namespace = requiredString(runtime.namespace, 'namespace', issues);
  const registry = requiredString(runtime.registry, 'registry', issues);
  const secretPrefix = requiredString(runtime.secret_prefix, 'secret_prefix', issues);
  const values = {
    global: {
      gcpProjectId: projectId,
      imageRegistry: registry,
    },
    tenant: {
      namespace,
    },
    runtimePlaceholders: {
      'project-id': projectId,
      'gcs-project-id': projectId,
      namespace,
      'secret-prefix': secretPrefix,
    },
  };

  addBuckets(values, runtime.bucket_names, issues);
  addRedis(values.runtimePlaceholders, runtime.redis, issues);
  addCloudSql(values.runtimePlaceholders, runtime.cloud_sql, issues);
  addTurn(values.runtimePlaceholders, runtime.turn, issues);
  if (isObject(mediaRuntime)) {
    addFixedFourIpMedia(values, mediaRuntime, runtime.turn, { projectId, namespace }, issues);
  }
  addNegs(values.runtimePlaceholders, runtime.backend_neg_names, issues);

  const browserIpName = optionalString(runtime.browser_ip?.name, 'browser_ip.name', issues);
  optionalString(runtime.browser_ip?.address, 'browser_ip.address', issues);
  if (browserIpName) values.publicAppIngress = { staticIpName: browserIpName };

  return { valid: issues.length === 0, issues, values: issues.length === 0 ? values : null };
}

function addBuckets(values, bucketNames, issues) {
  if (!Array.isArray(bucketNames)) {
    issues.push('bucket_names must be an array');
    return;
  }
  const names = bucketNames.map((name, index) =>
    requiredString(name, `bucket_names[${index}]`, issues),
  );
  for (const [purpose, placeholder] of BUCKET_PLACEHOLDERS) {
    const bucket = uniqueBucketForPurpose(names, purpose, issues);
    if (bucket) values.runtimePlaceholders[placeholder] = bucket;
  }
  const backupBucket = uniqueBucketForPurpose(names, 'mongodb-backups', issues);
  if (backupBucket) values.mongodb = { backup: { bucket: backupBucket } };
}

function uniqueBucketForPurpose(names, purpose, issues) {
  const matches = names.filter((name) => name.endsWith(`-${purpose}`));
  if (matches.length > 1) issues.push(`multiple bucket_names match ${purpose}`);
  return matches.length === 1 ? matches[0] : '';
}

function addRedis(placeholders, redis, issues) {
  if (!isObject(redis)) {
    issues.push('redis must be an object');
    return;
  }
  const mainHost = optionalString(redis.main?.host, 'redis.main.host', issues);
  const mainPort = optionalPort(redis.main?.port, 'redis.main.port', issues);
  optionalString(redis.auth?.host, 'redis.auth.host', issues);
  optionalPort(redis.auth?.port, 'redis.auth.port', issues);
  if (mainHost) {
    for (const key of REDIS_MAIN_HOST_PLACEHOLDERS) placeholders[key] = mainHost;
  }
  if (mainPort) {
    for (const key of REDIS_MAIN_PORT_PLACEHOLDERS) placeholders[key] = mainPort;
  }
}

function addCloudSql(placeholders, cloudSql, issues) {
  if (!isObject(cloudSql)) {
    issues.push('cloud_sql must be an object');
    return;
  }
  const keycloakConnection = optionalString(
    cloudSql.keycloak?.connection_name,
    'cloud_sql.keycloak.connection_name',
    issues,
  );
  optionalString(cloudSql.keycloak?.private_ip, 'cloud_sql.keycloak.private_ip', issues);
  const forensicsConnection = optionalString(
    cloudSql.forensics?.connection_name,
    'cloud_sql.forensics.connection_name',
    issues,
  );
  const forensicsIp = optionalString(
    cloudSql.forensics?.private_ip,
    'cloud_sql.forensics.private_ip',
    issues,
  );
  if (keycloakConnection) placeholders['keycloak-cloudsql-connection-name'] = keycloakConnection;
  if (forensicsConnection) placeholders['forensics-cloudsql-connection-name'] = forensicsConnection;
  if (forensicsIp) {
    placeholders['forensics-cloudsql-private-ip'] = forensicsIp;
    placeholders['forensics-cloudsql-postgres-host-or-proxy'] = forensicsIp;
  }
}

function addTurn(placeholders, turn, issues) {
  if (!isObject(turn)) {
    issues.push('turn must be an object');
    return;
  }
  const name = optionalString(turn.name, 'turn.name', issues);
  const ip = optionalString(turn.ip, 'turn.ip', issues);
  if (name) placeholders['turn-static-ip-name-overlay-only'] = name;
  if (ip) {
    placeholders['turn-external-ip-overlay-only'] = ip;
    placeholders['turn-uris-overlay'] =
      `turn:${ip}:3478?transport=udp,turn:${ip}:3478?transport=tcp`;
    placeholders['mediamtx-webrtc-turn-url-overlay'] = `turn:${ip}:3478?transport=tcp`;
  }
}

function addFixedFourIpMedia(values, mediaRuntime, legacyTurn, environment, issues) {
  const allowedKeys = new Set(['shared_media_ip', 'cloud_nat_ip']);
  for (const key of Object.keys(mediaRuntime)) {
    if (!allowedKeys.has(key)) {
      issues.push(`unexpected helm_media_runtime_values key ${key}`);
    }
  }

  const sharedName = requiredString(
    mediaRuntime.shared_media_ip?.name,
    'helm_media_runtime_values.shared_media_ip.name',
    issues,
  );
  const sharedAddress = requiredIpv4(
    mediaRuntime.shared_media_ip?.address,
    'helm_media_runtime_values.shared_media_ip.address',
    issues,
  );
  optionalString(
    mediaRuntime.cloud_nat_ip?.name,
    'helm_media_runtime_values.cloud_nat_ip.name',
    issues,
  );
  optionalIpv4(
    mediaRuntime.cloud_nat_ip?.address,
    'helm_media_runtime_values.cloud_nat_ip.address',
    issues,
  );

  const legacyName = optionalString(legacyTurn?.name, 'turn.name', issues);
  const legacyAddress = optionalIpv4(legacyTurn?.ip, 'turn.ip', issues);
  if (legacyName && sharedName && legacyName !== sharedName) {
    issues.push('legacy turn name must not differ from shared media name');
  }
  if (legacyAddress && sharedAddress && legacyAddress !== sharedAddress) {
    issues.push('legacy turn address must not differ from shared media address');
  }

  const serviceNames = mediaServiceNames(environment.projectId, issues);
  if (!sharedName || !sharedAddress || !serviceNames) return;

  values.machineIngress = {
    publicLb: {
      annotations: {
        'networking.gke.io/load-balancer-ip-addresses': sharedName,
      },
    },
    tailscale: {
      rtspPublicBase: `rtsps://${serviceNames.stream}:8555`,
      mqttPublicUrl: `mqtts://${serviceNames.mqtt}:8883`,
    },
  };

  values.runtimePlaceholders['turn-static-ip-name-overlay-only'] = sharedName;
  values.runtimePlaceholders['turn-external-ip-overlay-only'] = sharedAddress;
  values.runtimePlaceholders['stun-uris-overlay'] = `stun:${serviceNames.turn}:3478`;
  values.runtimePlaceholders['turn-uris-overlay'] = [
    `turn:${serviceNames.turn}:3478?transport=udp`,
    `turn:${serviceNames.turn}:3478?transport=tcp`,
    `turns:${serviceNames.turn}:5349?transport=tcp`,
  ].join(',');
  values.runtimePlaceholders['mediamtx-webrtc-turn-url-overlay'] =
    `turn:turn.${environment.namespace}.svc.cluster.local:3478?transport=tcp`;
}

function mediaServiceNames(projectId, issues) {
  if (projectId === 'veyviz-product') {
    return {
      stream: 'stream-ingest.veyviz.com',
      mqtt: 'mqtt-ingest.veyviz.com',
      turn: 'turn.veyviz.com',
    };
  }
  if (projectId === 'veyviz-staging') {
    return {
      stream: 'stream-ingest-staging.veyviz.com',
      mqtt: 'mqtt-ingest-staging.veyviz.com',
      turn: 'turn-staging.veyviz.com',
    };
  }
  issues.push(
    'fixed-four-IP media DNS names are not declared for project_id ' + JSON.stringify(projectId),
  );
  return null;
}

function addNegs(placeholders, negNames, issues) {
  if (!isObject(negNames)) {
    issues.push('backend_neg_names must be an object');
    return;
  }
  for (const [terraformKey, helmKey] of NEG_PLACEHOLDERS) {
    const name = optionalString(
      negNames[terraformKey],
      `backend_neg_names.${terraformKey}`,
      issues,
    );
    if (name) placeholders[helmKey] = name;
  }
}

function findUnsafeData(value, pathName, issues) {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => findUnsafeData(entry, `${pathName}[${index}]`, issues));
    return;
  }
  if (isObject(value)) {
    for (const [key, entry] of Object.entries(value)) {
      if (FORBIDDEN_KEY.test(key))
        issues.push(`${pathName}.${key} is not permitted in Helm runtime values`);
      findUnsafeData(entry, `${pathName}.${key}`, issues);
    }
    return;
  }
  if (typeof value === 'string' && FORBIDDEN_VALUE.test(value)) {
    issues.push(`${pathName} contains secret, credential, or PEM material`);
  }
}

function requiredString(value, name, issues) {
  const result = optionalString(value, name, issues);
  if (!result) issues.push(`${name} is required`);
  return result;
}

function optionalString(value, name, issues) {
  if (value == null || value === '') return '';
  if (typeof value !== 'string') {
    issues.push(`${name} must be a string or null`);
    return '';
  }
  return value;
}

function optionalPort(value, name, issues) {
  if (value == null || value === '') return '';
  if ((typeof value !== 'number' && typeof value !== 'string') || !/^\d+$/.test(String(value))) {
    issues.push(`${name} must be a numeric port or null`);
    return '';
  }
  return String(value);
}

function requiredIpv4(value, name, issues) {
  const result = optionalIpv4(value, name, issues);
  if (!result) issues.push(`${name} is required`);
  return result;
}

function optionalIpv4(value, name, issues) {
  const result = optionalString(value, name, issues);
  if (!result) return '';
  const octets = result.split('.');
  if (
    octets.length !== 4 ||
    octets.some(
      (octet) =>
        !/^[0-9]{1,3}$/u.test(octet) || String(Number(octet)) !== octet || Number(octet) > 255,
    )
  ) {
    issues.push(`${name} must be a concrete IPv4 address`);
    return '';
  }
  return result;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function failure(issue) {
  return { valid: false, issues: [issue], values: null };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.errors.length > 0) return reportFailure(args.errors, 2);

  const inputPath = path.resolve(repoRoot, args.input);
  const terraformOutput = JSON.parse(await fs.readFile(inputPath, 'utf8'));
  const mediaTerraformOutput = args.mediaInput
    ? JSON.parse(await fs.readFile(path.resolve(repoRoot, args.mediaInput), 'utf8'))
    : null;
  const result = buildHelmRuntimeValues(terraformOutput, mediaTerraformOutput);
  if (!result.valid) return reportFailure(result.issues, 1);

  const outputPath = path.resolve(repoRoot, args.out);
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(
    outputPath,
    yaml.dump(result.values, { lineWidth: 120, noRefs: true }),
    'utf8',
  );
  console.log(`OK Terraform Helm runtime values written: ${path.relative(repoRoot, outputPath)}`);
}

function reportFailure(issues, exitCode) {
  console.error('FAIL Terraform Helm runtime values generation');
  for (const issue of issues) console.error(`- ${issue}`);
  process.exitCode = exitCode;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
