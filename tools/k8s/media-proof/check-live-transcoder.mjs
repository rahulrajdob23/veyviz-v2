#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

const DEFAULT_PATHS = [
  path.join(repoRoot, 'deploy/k8s/base/runtime-config'),
  path.join(repoRoot, 'deploy/k8s/base/runtime-config-controller'),
  path.join(repoRoot, 'deploy/k8s/base/live-video'),
];

const LIVE_TRANSCODER_CONFIG_MAP = 'runtime-config-live-transcoder-cameras';
const LIVE_TRANSCODER_CONFIG_KEY = 'live-transcoder-cameras.json';
const LIVE_TRANSCODER_MOUNT_PATH = '/run/runtime-config';
const LIVE_TRANSCODER_FILE = `${LIVE_TRANSCODER_MOUNT_PATH}/${LIVE_TRANSCODER_CONFIG_KEY}`;
const LIVE_TRANSCODER_SOURCE_TEMPLATE = 'tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_source';
const LIVE_TRANSCODER_TARGET_TEMPLATE = 'tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_hevc';
const PUBLIC_SERVICE_TYPES = new Set(['LoadBalancer', 'NodePort']);
const RAW_MEDIA_PORTS = new Set([8554, 8883, 9001]);

export async function validateLiveTranscoderProof(input = {}) {
  const baseRoot = input.repoRoot ? path.resolve(input.repoRoot) : repoRoot;
  const manifestPaths = input.paths?.length
    ? input.paths.map((entry) => path.resolve(process.cwd(), entry))
    : [
        path.join(baseRoot, 'deploy/k8s/base/runtime-config'),
        path.join(baseRoot, 'deploy/k8s/base/runtime-config-controller'),
        path.join(baseRoot, 'deploy/k8s/base/live-video'),
      ];

  const files = await collectYamlFiles(manifestPaths);
  const documents = [];

  for (const filePath of files) {
    const contents = await fs.readFile(filePath, 'utf8');
    for (const document of parseYamlDocuments(contents)) {
      if (isObject(document)) {
        documents.push({ ...document, __source: toPosixPath(path.relative(baseRoot, filePath)) });
      }
    }
  }

  return validateLiveTranscoderProofDocuments(documents);
}

export function validateLiveTranscoderProofDocuments(documents) {
  const objects = documents.filter(isKubernetesLikeObject);
  const issues = [];
  const summary = {
    generatedConfigMaps: [],
    liveTranscoderConsumesGeneratedConfigMap: false,
    pathTemplates: {
      source: null,
      target: null,
    },
    liveTranscoderDeployment: 'missing',
    liveTranscoderServicePlaceholder: 'missing',
    publicExposureFindings: [],
  };

  validateGeneratedConfigMap(objects, issues, summary);
  validateLiveTranscoderConsumer(objects, issues, summary);
  validatePathTemplates(objects, issues, summary);
  validatePlaceholders(objects, issues, summary);
  validateNoPublicMediaExposure(objects, issues, summary);

  return {
    valid: issues.length === 0,
    issues,
    summary,
  };
}

function validateGeneratedConfigMap(objects, issues, summary) {
  const configMap = findObject(objects, 'ConfigMap', LIVE_TRANSCODER_CONFIG_MAP);
  if (!configMap) {
    issues.push(
      issue(
        `ConfigMap/${LIVE_TRANSCODER_CONFIG_MAP}`,
        'missing-runtime-config-live-transcoder-manifest',
        `Runtime-config live-transcoder manifest ConfigMap/${LIVE_TRANSCODER_CONFIG_MAP} is missing`,
      ),
    );
    return;
  }

  summary.generatedConfigMaps.push(LIVE_TRANSCODER_CONFIG_MAP);

  if (!Object.hasOwn(configMap.data ?? {}, LIVE_TRANSCODER_CONFIG_KEY)) {
    issues.push(
      issue(
        objectPath(configMap),
        'missing-live-transcoder-config-key',
        `ConfigMap/${LIVE_TRANSCODER_CONFIG_MAP} must contain data.${LIVE_TRANSCODER_CONFIG_KEY}`,
      ),
    );
  }

  const annotations = configMap.metadata?.annotations ?? {};
  requireEqual(
    annotations['runtime.veyviz.com/target'],
    'transcoder',
    issues,
    objectPath(configMap),
    'runtime-config-target',
    `ConfigMap/${LIVE_TRANSCODER_CONFIG_MAP} must be annotated as target=transcoder`,
  );
  requireString(
    annotations['runtime.veyviz.com/config-hash'],
    issues,
    objectPath(configMap),
    'missing-config-hash',
    `ConfigMap/${LIVE_TRANSCODER_CONFIG_MAP} must carry runtime.veyviz.com/config-hash`,
  );
  requireString(
    annotations['runtime.veyviz.com/generated-generation'],
    issues,
    objectPath(configMap),
    'missing-generated-generation',
    `ConfigMap/${LIVE_TRANSCODER_CONFIG_MAP} must carry runtime.veyviz.com/generated-generation`,
  );
}

function validateLiveTranscoderConsumer(objects, issues, summary) {
  const deployment = findObject(objects, 'Deployment', 'live-transcoder');
  const configMap = findObject(objects, 'ConfigMap', 'live-transcoder-config');
  if (!deployment) {
    issues.push(
      issue(
        'Deployment/live-transcoder',
        'missing-live-transcoder-deployment',
        'Deployment/live-transcoder placeholder is missing',
      ),
    );
    return;
  }
  summary.liveTranscoderDeployment = 'present';

  if (!configMap) {
    issues.push(
      issue(
        'ConfigMap/live-transcoder-config',
        'missing-live-transcoder-config',
        'ConfigMap/live-transcoder-config is required so the workload knows its generated manifest path',
      ),
    );
  } else {
    const configData = configMap.data ?? {};
    requireEqual(
      configData.LIVE_TRANSCODER_CAMERAS_FILE,
      LIVE_TRANSCODER_FILE,
      issues,
      objectPath(configMap),
      'live-transcoder-manifest-file',
      `LIVE_TRANSCODER_CAMERAS_FILE must point at ${LIVE_TRANSCODER_FILE}`,
    );
    requireEqual(
      configData.RUNTIME_CONFIG_SOURCE,
      'runtime-config-controller',
      issues,
      objectPath(configMap),
      'live-transcoder-runtime-config-source',
      'RUNTIME_CONFIG_SOURCE must be runtime-config-controller',
    );
    requireEqual(
      configMap.metadata?.annotations?.['runtime.veyviz.com/generated-configmap-ref'],
      LIVE_TRANSCODER_CONFIG_MAP,
      issues,
      objectPath(configMap),
      'live-transcoder-config-generated-ref',
      `live-transcoder-config must reference ${LIVE_TRANSCODER_CONFIG_MAP}`,
    );
  }

  const podSpec = deployment.spec?.template?.spec;
  const containers = arrayOfObjects(podSpec?.containers);
  const container = containers.find((entry) => entry.name === 'live-transcoder') ?? containers[0];
  if (!container) {
    issues.push(
      issue(
        objectPath(deployment),
        'missing-live-transcoder-container',
        'Deployment/live-transcoder must define a live-transcoder container',
      ),
    );
    return;
  }

  const envFrom = arrayOfObjects(container.envFrom);
  if (!envFrom.some((entry) => entry.configMapRef?.name === 'live-transcoder-config')) {
    issues.push(
      issue(
        objectPath(deployment),
        'missing-live-transcoder-envfrom',
        'live-transcoder container must consume ConfigMap/live-transcoder-config through envFrom',
      ),
    );
  }

  const volumes = arrayOfObjects(podSpec?.volumes);
  const runtimeVolume = volumes.find(
    (entry) => entry.configMap?.name === LIVE_TRANSCODER_CONFIG_MAP,
  );
  if (!runtimeVolume) {
    issues.push(
      issue(
        objectPath(deployment),
        'missing-generated-manifest-volume',
        `Deployment/live-transcoder must mount ConfigMap/${LIVE_TRANSCODER_CONFIG_MAP}`,
      ),
    );
    return;
  }

  const items = arrayOfObjects(runtimeVolume.configMap?.items);
  if (
    !items.some(
      (entry) =>
        entry.key === LIVE_TRANSCODER_CONFIG_KEY && entry.path === LIVE_TRANSCODER_CONFIG_KEY,
    )
  ) {
    issues.push(
      issue(
        objectPath(deployment),
        'missing-generated-manifest-item',
        `${LIVE_TRANSCODER_CONFIG_MAP} volume must project ${LIVE_TRANSCODER_CONFIG_KEY}`,
      ),
    );
  }

  const mounts = arrayOfObjects(container.volumeMounts);
  const runtimeMount = mounts.find((entry) => entry.name === runtimeVolume.name);
  if (!runtimeMount) {
    issues.push(
      issue(
        objectPath(deployment),
        'missing-generated-manifest-mount',
        `live-transcoder container must mount volume ${runtimeVolume.name}`,
      ),
    );
    return;
  }

  requireEqual(
    runtimeMount.mountPath,
    LIVE_TRANSCODER_MOUNT_PATH,
    issues,
    objectPath(deployment),
    'generated-manifest-mount-path',
    `Generated manifest volume must mount at ${LIVE_TRANSCODER_MOUNT_PATH}`,
  );
  requireEqual(
    runtimeMount.readOnly,
    true,
    issues,
    objectPath(deployment),
    'generated-manifest-readonly',
    'Generated manifest volume must be mounted readOnly',
  );
  if (runtimeMount.subPath) {
    issues.push(
      issue(
        objectPath(deployment),
        'generated-manifest-subpath',
        'live-transcoder must not use subPath for generated ConfigMap manifest updates',
      ),
    );
  }

  const annotations = {
    ...(deployment.metadata?.annotations ?? {}),
    ...(deployment.spec?.template?.metadata?.annotations ?? {}),
  };
  requireEqual(
    annotations['runtime.veyviz.com/generated-configmap-ref'],
    LIVE_TRANSCODER_CONFIG_MAP,
    issues,
    objectPath(deployment),
    'deployment-generated-configmap-ref',
    `Deployment/live-transcoder must reference ${LIVE_TRANSCODER_CONFIG_MAP}`,
  );
  requireEqual(
    annotations['runtime.veyviz.com/generated-config-key'],
    LIVE_TRANSCODER_CONFIG_KEY,
    issues,
    objectPath(deployment),
    'deployment-generated-config-key',
    `Deployment/live-transcoder must reference generated key ${LIVE_TRANSCODER_CONFIG_KEY}`,
  );
  requireEqual(
    deployment.metadata?.annotations?.['runtime.veyviz.com/expected-transcoder-manifest-hash'],
    'sha256:pending',
    issues,
    objectPath(deployment),
    'deployment-transcoder-hash-placeholder',
    'Deployment/live-transcoder must carry expected-transcoder-manifest-hash placeholder metadata annotation',
  );

  summary.liveTranscoderConsumesGeneratedConfigMap = issues.every(
    (entry) =>
      ![
        'live-transcoder-manifest-file',
        'live-transcoder-runtime-config-source',
        'live-transcoder-config-generated-ref',
        'missing-live-transcoder-envfrom',
        'missing-generated-manifest-volume',
        'missing-generated-manifest-item',
        'missing-generated-manifest-mount',
        'generated-manifest-mount-path',
        'generated-manifest-readonly',
        'generated-manifest-subpath',
        'deployment-generated-configmap-ref',
        'deployment-generated-config-key',
        'deployment-transcoder-hash-placeholder',
      ].includes(entry.code),
  );
}

function validatePathTemplates(objects, issues, summary) {
  const controller = findObject(objects, 'Deployment', 'runtime-config-controller');
  if (!controller) {
    issues.push(
      issue(
        'Deployment/runtime-config-controller',
        'missing-runtime-config-controller-deployment',
        'Deployment/runtime-config-controller is required to render live-transcoder path templates',
      ),
    );
    return;
  }

  const containers = arrayOfObjects(controller.spec?.template?.spec?.containers);
  const container =
    containers.find((entry) => entry.name === 'runtime-config-controller') ?? containers[0];
  const env = Object.fromEntries(
    arrayOfObjects(container?.env).map((entry) => [entry.name, entry.value]),
  );
  summary.pathTemplates = {
    source: env.LIVE_TRANSCODER_SOURCE_PATH_TEMPLATE ?? null,
    target: env.LIVE_TRANSCODER_TARGET_PATH_TEMPLATE ?? null,
  };

  requireEqual(
    env.LIVE_TRANSCODER_SOURCE_PATH_TEMPLATE,
    LIVE_TRANSCODER_SOURCE_TEMPLATE,
    issues,
    objectPath(controller),
    'live-transcoder-source-path-template',
    `runtime-config-controller must set LIVE_TRANSCODER_SOURCE_PATH_TEMPLATE=${LIVE_TRANSCODER_SOURCE_TEMPLATE}`,
  );
  requireEqual(
    env.LIVE_TRANSCODER_TARGET_PATH_TEMPLATE,
    LIVE_TRANSCODER_TARGET_TEMPLATE,
    issues,
    objectPath(controller),
    'live-transcoder-target-path-template',
    `runtime-config-controller must set LIVE_TRANSCODER_TARGET_PATH_TEMPLATE=${LIVE_TRANSCODER_TARGET_TEMPLATE}`,
  );
}

function validatePlaceholders(objects, issues, summary) {
  const servicePack = findObject(objects, 'ServicePack', 'live-video');
  const servicePackEntry = arrayOfObjects(servicePack?.spec?.services).find(
    (entry) => entry.name === 'live-transcoder',
  );
  const kubernetesService = findObject(objects, 'Service', 'live-transcoder');

  if (servicePackEntry) {
    summary.liveTranscoderServicePlaceholder = 'service-pack';
    requireEqual(
      servicePackEntry.kind,
      'Deployment',
      issues,
      objectPath(servicePack),
      'service-pack-live-transcoder-kind',
      'ServicePack live-transcoder placeholder must point at Deployment/live-transcoder',
    );
    if (!arrayOfStrings(servicePackEntry.runtimeConfigTargets).includes('transcoder')) {
      issues.push(
        issue(
          objectPath(servicePack),
          'service-pack-live-transcoder-runtime-target',
          'ServicePack live-transcoder placeholder must declare runtimeConfigTargets: transcoder',
        ),
      );
    }
    const surfaces = arrayOfStrings(servicePackEntry.connectivitySurfaces);
    for (const publicSurface of ['public-https', 'private-machine-media', 'turn-edge']) {
      if (surfaces.includes(publicSurface)) {
        issues.push(
          issue(
            objectPath(servicePack),
            'service-pack-live-transcoder-public-surface',
            `live-transcoder service placeholder must not expose ${publicSurface}`,
          ),
        );
      }
    }
  } else if (kubernetesService) {
    summary.liveTranscoderServicePlaceholder = 'kubernetes-service';
  } else {
    issues.push(
      issue(
        'ServicePack/live-video',
        'missing-live-transcoder-service-placeholder',
        'live-transcoder service placeholder is missing from ServicePack/live-video',
      ),
    );
  }
}

function validateNoPublicMediaExposure(objects, issues, summary) {
  for (const object of objects) {
    validateRawMediaAnnotations(object, issues, summary);
    validateServiceExposure(object, issues, summary);
    validateRouteExposure(object, issues, summary);
    validateExposureProfiles(object, issues, summary);
  }
}

function validateRawMediaAnnotations(object, issues, summary) {
  const annotations = object.metadata?.annotations ?? {};
  for (const [key, value] of Object.entries(annotations)) {
    const loweredKey = key.toLowerCase();
    if (!loweredKey.includes('raw-rtsp-public') && !loweredKey.includes('raw-mqtt-public')) {
      continue;
    }
    if (isFalseLike(value)) {
      continue;
    }
    addPublicExposureIssue(
      issues,
      summary,
      object,
      'public-raw-media-annotation',
      `${objectPath(object)} annotation ${key} must be false, got ${String(value)}`,
    );
  }
}

function validateServiceExposure(object, issues, summary) {
  if (object.kind !== 'Service') return;

  const serviceType = object.spec?.type ?? 'ClusterIP';
  if (!PUBLIC_SERVICE_TYPES.has(serviceType)) return;

  const rawPorts = arrayOfObjects(object.spec?.ports).filter((entry) => isRawMediaPort(entry));
  if (!rawPorts.length) return;

  addPublicExposureIssue(
    issues,
    summary,
    object,
    'public-raw-media-service',
    `${objectPath(object)} exposes raw media port(s) ${rawPorts
      .map((entry) => `${entry.name ?? 'unnamed'}:${entry.port}`)
      .join(', ')} through Service type ${serviceType}`,
  );
}

function validateRouteExposure(object, issues, summary) {
  if (!['Ingress', 'Gateway', 'HTTPRoute', 'TCPRoute', 'TLSRoute'].includes(object.kind)) {
    return;
  }

  const serialized = JSON.stringify(object).toLowerCase();
  if (!/(rtsp|mqtt|8554|8883|9001)/.test(serialized)) return;

  addPublicExposureIssue(
    issues,
    summary,
    object,
    'public-raw-media-route',
    `${objectPath(object)} must not route raw RTSP or MQTT media surfaces`,
  );
}

function validateExposureProfiles(object, issues, summary) {
  if (object.kind === 'PrivateMediaIngressBindingProfile') {
    const denied = object.spec?.deniedPublicExposure ?? {};
    if (denied.rawRtspPublish !== true || denied.rawMqtt !== true) {
      addPublicExposureIssue(
        issues,
        summary,
        object,
        'private-media-denials',
        `${objectPath(object)} must deny public raw RTSP publish and raw MQTT exposure`,
      );
    }
  }

  if (object.kind === 'ServicePack' && object.metadata?.name === 'live-video') {
    const guardrails = object.spec?.guardrails ?? {};
    if (
      guardrails.rawRtspPublicExposureAllowedByDefault !== false ||
      guardrails.rawMqttPublicExposureAllowedByDefault !== false
    ) {
      addPublicExposureIssue(
        issues,
        summary,
        object,
        'service-pack-public-media-guardrails',
        `${objectPath(object)} must keep raw RTSP and raw MQTT public exposure disabled by default`,
      );
    }
  }
}

async function collectYamlFiles(manifestPaths) {
  const files = [];

  for (const manifestPath of manifestPaths) {
    const stat = await fs.stat(manifestPath);
    if (stat.isDirectory()) {
      files.push(...(await collectYamlFilesFromDirectory(manifestPath)));
      continue;
    }
    if (isYamlFile(manifestPath)) {
      files.push(manifestPath);
    }
  }

  return files.sort();
}

async function collectYamlFilesFromDirectory(directoryPath) {
  const entries = await fs.readdir(directoryPath, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const entryPath = path.join(directoryPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectYamlFilesFromDirectory(entryPath)));
      continue;
    }
    if (entry.isFile() && isYamlFile(entryPath)) {
      files.push(entryPath);
    }
  }

  return files;
}

function isYamlFile(filePath) {
  return /\.ya?ml$/i.test(filePath);
}

function parseYamlDocuments(contents) {
  return contents
    .replace(/^\uFEFF/, '')
    .split(/^---\s*$/m)
    .map((document) => parseYamlDocument(document))
    .filter(Boolean);
}

function parseYamlDocument(document) {
  const lines = document.replace(/\r\n/g, '\n').split('\n');
  const [parsed] = parseYamlBlock(lines, 0, firstContentIndent(lines, 0) ?? 0);
  return parsed;
}

function parseYamlBlock(lines, startIndex, indent) {
  let index = skipEmptyLines(lines, startIndex);
  if (index >= lines.length) return [undefined, index];

  const lineIndent = leadingSpaces(lines[index]);
  if (lineIndent < indent) return [undefined, index];
  if (lines[index].trimStart().startsWith('- ')) {
    return parseYamlArray(lines, index, lineIndent);
  }
  return parseYamlObject(lines, index, lineIndent);
}

function parseYamlObject(lines, startIndex, indent) {
  const object = {};
  let index = startIndex;

  while (index < lines.length) {
    if (isEmptyOrComment(lines[index])) {
      index += 1;
      continue;
    }

    const lineIndent = leadingSpaces(lines[index]);
    if (lineIndent < indent) break;
    if (lineIndent > indent) break;

    const trimmed = lines[index].trim();
    if (trimmed.startsWith('- ')) break;

    const parsed = parseKeyValue(trimmed);
    if (!parsed) {
      index += 1;
      continue;
    }

    const [key, rawValue] = parsed;
    if (isBlockScalarIndicator(rawValue)) {
      const [value, nextIndex] = parseBlockScalar(lines, index + 1, lineIndent);
      object[key] = value;
      index = nextIndex;
      continue;
    }

    if (rawValue === '') {
      const [value, nextIndex] = parseYamlBlock(lines, index + 1, lineIndent + 2);
      object[key] = value ?? {};
      index = nextIndex;
      continue;
    }

    object[key] = parseYamlScalar(rawValue);
    index += 1;
  }

  return [object, index];
}

function parseYamlArray(lines, startIndex, indent) {
  const array = [];
  let index = startIndex;

  while (index < lines.length) {
    if (isEmptyOrComment(lines[index])) {
      index += 1;
      continue;
    }

    const lineIndent = leadingSpaces(lines[index]);
    const trimmed = lines[index].trim();
    if (lineIndent < indent || lineIndent > indent || !trimmed.startsWith('- ')) break;

    const rawItem = trimmed.slice(2).trim();
    if (rawItem === '') {
      const [value, nextIndex] = parseYamlBlock(lines, index + 1, lineIndent + 2);
      array.push(value);
      index = nextIndex;
      continue;
    }

    const parsed = parseKeyValue(rawItem);
    if (!parsed) {
      array.push(parseYamlScalar(rawItem));
      index += 1;
      continue;
    }

    const item = {};
    const [key, rawValue] = parsed;
    if (isBlockScalarIndicator(rawValue)) {
      const [value, nextIndex] = parseBlockScalar(lines, index + 1, lineIndent);
      item[key] = value;
      index = nextIndex;
    } else if (rawValue === '') {
      const [value, nextIndex] = parseYamlBlock(lines, index + 1, lineIndent + 2);
      item[key] = value ?? {};
      index = nextIndex;
    } else {
      item[key] = parseYamlScalar(rawValue);
      index += 1;
    }

    const [continuation, nextIndex] = parseYamlObject(lines, index, lineIndent + 2);
    Object.assign(item, continuation);
    array.push(item);
    index = nextIndex;
  }

  return [array, index];
}

function parseBlockScalar(lines, startIndex, parentIndent) {
  const valueLines = [];
  let index = startIndex;

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      valueLines.push('');
      index += 1;
      continue;
    }

    const lineIndent = leadingSpaces(line);
    if (lineIndent <= parentIndent) break;
    valueLines.push(line.slice(Math.min(parentIndent + 2, line.length)));
    index += 1;
  }

  return [valueLines.join('\n'), index];
}

function parseKeyValue(trimmedLine) {
  const separatorIndex = trimmedLine.indexOf(':');
  if (separatorIndex < 0) return null;
  const key = trimmedLine.slice(0, separatorIndex).trim();
  const value = trimmedLine.slice(separatorIndex + 1).trim();
  return [key, value];
}

function parseYamlScalar(value) {
  if (value === '""' || value === "''") return '';
  if (value.startsWith('"') && value.endsWith('"')) return value.slice(1, -1);
  if (value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1);
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  if (value.startsWith('[') || value.startsWith('{')) {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  return value;
}

function isBlockScalarIndicator(value) {
  return value === '|' || value === '|-' || value === '|+' || value === '>' || value === '>-';
}

function firstContentIndent(lines, startIndex) {
  for (let index = startIndex; index < lines.length; index += 1) {
    if (!isEmptyOrComment(lines[index])) return leadingSpaces(lines[index]);
  }
  return null;
}

function skipEmptyLines(lines, startIndex) {
  let index = startIndex;
  while (index < lines.length && isEmptyOrComment(lines[index])) {
    index += 1;
  }
  return index;
}

function isEmptyOrComment(line) {
  const trimmed = line.trim();
  return trimmed === '' || trimmed.startsWith('#');
}

function leadingSpaces(line) {
  const match = line.match(/^ */);
  return match ? match[0].length : 0;
}

function findObject(objects, kind, name) {
  return objects.find((object) => object.kind === kind && object.metadata?.name === name);
}

function isObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function isKubernetesLikeObject(value) {
  return Boolean(isObject(value) && typeof value.kind === 'string' && isObject(value.metadata));
}

function arrayOfObjects(value) {
  return Array.isArray(value) ? value.filter(isObject) : [];
}

function arrayOfStrings(value) {
  return Array.isArray(value) ? value.filter((entry) => typeof entry === 'string') : [];
}

function objectPath(object) {
  return `${object.kind}/${object.metadata?.name ?? '<unnamed>'}`;
}

function issue(location, code, message) {
  return {
    location,
    code,
    message,
  };
}

function requireString(value, issues, location, code, message) {
  if (typeof value !== 'string' || value.length === 0) {
    issues.push(issue(location, code, message));
  }
}

function requireEqual(actual, expected, issues, location, code, message) {
  if (actual !== expected) {
    issues.push(issue(location, code, message));
  }
}

function isFalseLike(value) {
  const normalized = String(value).trim().toLowerCase();
  return ['false', 'no', 'none', 'not-public', 'disabled', '0'].includes(normalized);
}

function isRawMediaPort(port) {
  const name = String(port.name ?? '').toLowerCase();
  const portNumber = Number(port.port ?? port.targetPort);
  return (
    RAW_MEDIA_PORTS.has(portNumber) ||
    name.includes('rtsp') ||
    name.includes('mqtt') ||
    name === 'mqtts'
  );
}

function addPublicExposureIssue(issues, summary, object, code, message) {
  const validationIssue = issue(objectPath(object), code, message);
  issues.push(validationIssue);
  summary.publicExposureFindings.push(validationIssue);
}

function toPosixPath(value) {
  return value.split(path.sep).join('/');
}

function printHumanResult(result) {
  if (result.valid) {
    console.log('OK live-transcoder media proof passed');
    console.log(`Generated ConfigMaps: ${result.summary.generatedConfigMaps.join(', ')}`);
    console.log(
      `Manifest consumer wired: ${result.summary.liveTranscoderConsumesGeneratedConfigMap}`,
    );
    console.log(`Source path template: ${result.summary.pathTemplates.source}`);
    console.log(`Target path template: ${result.summary.pathTemplates.target}`);
    console.log(`Service placeholder: ${result.summary.liveTranscoderServicePlaceholder}`);
    return;
  }

  console.error('FAIL live-transcoder media proof');
  for (const validationIssue of result.issues) {
    console.error(
      `- ${validationIssue.code} ${validationIssue.location}: ${validationIssue.message}`,
    );
  }
}

async function main() {
  const args = process.argv.slice(2);
  const jsonOutput = args.includes('--json');
  const manifestPaths = args.filter((arg) => arg !== '--json');
  const result = await validateLiveTranscoderProof({
    paths: manifestPaths.length ? manifestPaths : DEFAULT_PATHS,
  });

  if (jsonOutput) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    printHumanResult(result);
  }

  if (!result.valid) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
