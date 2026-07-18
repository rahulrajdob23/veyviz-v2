#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const defaultRepoRoot = path.resolve(scriptDir, '..', '..', '..');
const expectedPathTemplate = 'tenants/{tenantId}/agents/{agentId}/{cameraId}/{variant}';
const expectedWhepPathTemplate = 'tenants/{tenantId}/agents/{agentId}/{cameraId}/{variant}/whep';
const expectedVariants = ['sd', 'hd_hevc', 'hd_ai'];
const resourceExposureKinds = new Set(['Ingress', 'Gateway', 'HTTPRoute', 'TCPRoute', 'UDPRoute']);

export async function runMediaMtxReadinessChecks(options = {}) {
  const repoRoot = path.resolve(options.repoRoot ?? defaultRepoRoot);
  const baseDir = path.resolve(
    repoRoot,
    options.baseDir ?? path.join('deploy', 'k8s', 'base', 'live-video'),
  );
  const renderedDir = path.resolve(repoRoot, options.renderedDir ?? path.join('rendered', 'k8s'));
  const yaml = await loadYamlParser();
  const checks = [];
  const context = await loadContext({ repoRoot, baseDir, renderedDir, yaml });

  checks.push(checkMediaMtxServicePresence(context));
  checks.push(checkMediaMtxServiceAccountPresence(context));
  checks.push(checkExpectedPathNaming(context));
  checks.push(await checkRenderedManifestReferences(context));
  checks.push(await checkWhepPlaceholder(context));
  checks.push(checkNoPublicRawRtsp(context));

  return {
    generatedAtUtc: new Date().toISOString(),
    scope: 'k8s-media-proof-mediamtx-readiness',
    repoRoot,
    baseDir,
    renderedDir,
    checks,
    summary: summarizeChecks(checks),
  };
}

async function loadContext({ repoRoot, baseDir, renderedDir, yaml }) {
  const mediamtxDir = path.join(baseDir, 'mediamtx');
  const files = {
    rootKustomization: path.join(baseDir, 'kustomization.yaml'),
    mediamtxKustomization: path.join(mediamtxDir, 'kustomization.yaml'),
    mediamtxWorkload: path.join(mediamtxDir, 'workload.yaml'),
    serviceAccounts: path.join(baseDir, 'service-accounts.yaml'),
    servicePack: path.join(baseDir, 'service-pack.yaml'),
    privateMediaIngress: path.join(baseDir, 'private-media-ingress-placeholders.yaml'),
    networkPolicy: path.join(baseDir, 'network-policy.yaml'),
  };
  const docsByFile = {};

  for (const [key, filePath] of Object.entries(files)) {
    docsByFile[key] = await loadYamlFile(filePath, yaml);
  }

  const liveVideoFiles = (await pathExists(baseDir))
    ? (await collectFiles(baseDir)).filter((filePath) => yamlLike(filePath))
    : [];
  const liveVideoDocs = [];
  for (const filePath of liveVideoFiles) {
    const docs = await loadYamlFile(filePath, yaml);
    for (const doc of docs) {
      liveVideoDocs.push({ filePath, doc });
    }
  }

  return {
    repoRoot,
    baseDir,
    renderedDir,
    files,
    docsByFile,
    liveVideoDocs,
    resources: {
      mediamtxConfig: findResource(docsByFile.mediamtxWorkload, 'ConfigMap', 'mediamtx-config'),
      mediamtxDeployment: findResource(docsByFile.mediamtxWorkload, 'Deployment', 'mediamtx'),
      mediamtxService: findResource(docsByFile.mediamtxWorkload, 'Service', 'mediamtx'),
      mediamtxServiceAccount: findResource(
        docsByFile.serviceAccounts,
        'ServiceAccount',
        'mediamtx',
      ),
      servicePack: findResource(docsByFile.servicePack, 'ServicePack', 'live-video'),
      privateMediaIngress: findResource(
        docsByFile.privateMediaIngress,
        'PrivateMediaIngressBindingProfile',
        'live-video-private-media-ingress-placeholders',
      ),
    },
  };
}

function checkMediaMtxServicePresence(context) {
  const failures = [];
  const rootResources = firstDoc(context.docsByFile.rootKustomization)?.resources ?? [];
  const mediamtxResources = firstDoc(context.docsByFile.mediamtxKustomization)?.resources ?? [];
  const deployment = context.resources.mediamtxDeployment;
  const service = context.resources.mediamtxService;
  const configMap = context.resources.mediamtxConfig;

  if (!rootResources.includes('mediamtx')) {
    failures.push('root live-video kustomization omits mediamtx');
  }
  if (!mediamtxResources.includes('workload.yaml')) {
    failures.push('mediamtx kustomization omits workload.yaml');
  }
  if (!configMap) {
    failures.push('mediamtx-config ConfigMap missing');
  }
  if (!deployment) {
    failures.push('mediamtx Deployment missing');
  }
  if (!service) {
    failures.push('mediamtx Service missing');
  }

  if (service) {
    if ((service.spec?.type ?? 'ClusterIP') !== 'ClusterIP') {
      failures.push(`mediamtx Service type must be ClusterIP, got ${service.spec?.type}`);
    }
    for (const expectedPort of [
      ['rtsp', 8554],
      ['whep', 8889],
      ['control-api', 9997],
    ]) {
      if (!hasNamedPort(service.spec?.ports, expectedPort[0], expectedPort[1])) {
        failures.push(`mediamtx Service missing ${expectedPort[0]}:${expectedPort[1]}`);
      }
    }
  }

  if (deployment) {
    const container = firstContainer(deployment, 'mediamtx');
    if (!container) {
      failures.push('mediamtx Deployment missing mediamtx container');
    } else {
      for (const expectedPort of [
        ['rtsp', 8554],
        ['whep', 8889],
        ['control-api', 9997],
      ]) {
        if (!hasNamedPort(container.ports, expectedPort[0], expectedPort[1], 'containerPort')) {
          failures.push(`mediamtx container missing ${expectedPort[0]}:${expectedPort[1]}`);
        }
      }
    }
  }

  return failures.length === 0
    ? checked(
        'mediamtx.service.present',
        'MediaMTX ConfigMap, Deployment, Service, and kustomize refs are present.',
      )
    : blocked('mediamtx.service.present', failures.join('; '));
}

function checkMediaMtxServiceAccountPresence(context) {
  const failures = [];
  const deploymentServiceAccount =
    context.resources.mediamtxDeployment?.spec?.template?.spec?.serviceAccountName;
  const servicePackAccounts =
    context.resources.servicePack?.spec?.deployBindingRefs?.serviceAccounts ?? [];

  if (deploymentServiceAccount !== 'mediamtx') {
    failures.push(
      `mediamtx Deployment serviceAccountName is ${deploymentServiceAccount ?? '<missing>'}`,
    );
  }
  if (!context.resources.mediamtxServiceAccount) {
    failures.push('mediamtx ServiceAccount missing from live-video service-accounts.yaml');
  }
  if (!servicePackAccounts.includes('mediamtx')) {
    failures.push('live-video ServicePack deployBindingRefs.serviceAccounts omits mediamtx');
  }

  return failures.length === 0
    ? checked('mediamtx.service-account.present', 'MediaMTX ServiceAccount binding is present.')
    : blocked('mediamtx.service-account.present', failures.join('; '));
}

function checkExpectedPathNaming(context) {
  const config = context.resources.mediamtxConfig;
  if (!config) {
    return blocked('mediamtx.path-naming.expected', 'mediamtx-config ConfigMap missing.');
  }

  const annotations = config.metadata?.annotations ?? {};
  const variants = String(annotations['playback.veyviz.com/allowed-variants'] ?? '')
    .split(',')
    .map((variant) => variant.trim())
    .filter(Boolean);
  const mediaMtxConfig = String(config.data?.['mediamtx.yml'] ?? '');
  const failures = [];

  if (annotations['playback.veyviz.com/path-template'] !== expectedPathTemplate) {
    failures.push(`path template must be ${expectedPathTemplate}`);
  }
  if (
    annotations['playback.veyviz.com/whep-path-template'] &&
    annotations['playback.veyviz.com/whep-path-template'] !== expectedWhepPathTemplate
  ) {
    failures.push(`WHEP path template must be ${expectedWhepPathTemplate}`);
  }
  for (const variant of expectedVariants) {
    if (!variants.includes(variant)) {
      failures.push(`allowed variants omit ${variant}`);
    }
  }
  if (!/paths:\s*\n\s+all_others:\s*\n\s+source:\s*publisher\b/m.test(mediaMtxConfig)) {
    failures.push(
      'mediamtx.yml must keep paths.all_others.source: publisher for generated path names',
    );
  }

  return failures.length === 0
    ? checked(
        'mediamtx.path-naming.expected',
        [
          `MediaMTX path template is ${expectedPathTemplate};`,
          `variants ${expectedVariants.join(',')}.`,
        ].join(' '),
      )
    : blocked('mediamtx.path-naming.expected', failures.join('; '));
}

async function checkRenderedManifestReferences(context) {
  if (!(await pathExists(context.renderedDir))) {
    return skipped(
      'mediamtx.rendered-manifests.reference-mediamtx',
      `Rendered manifest directory missing: ${context.renderedDir}`,
    );
  }

  const files = (await collectFiles(context.renderedDir)).filter(
    (filePath) => path.basename(filePath) === 'service-pack-decisions.json',
  );
  if (files.length === 0) {
    return skipped(
      'mediamtx.rendered-manifests.reference-mediamtx',
      `No rendered service-pack-decisions.json files found under ${context.renderedDir}`,
    );
  }

  const failures = [];
  let checkedCount = 0;

  for (const filePath of files) {
    const doc = JSON.parse(await fs.readFile(filePath, 'utf8'));
    const servicePacks = doc?.spec?.servicePacks;
    if (!Array.isArray(servicePacks)) {
      failures.push(`${relative(context.repoRoot, filePath)} has no spec.servicePacks array`);
      continue;
    }

    const liveVideo = servicePacks.find((servicePack) => servicePack.id === 'live-video');
    const recordings = servicePacks.find((servicePack) => servicePack.id === 'recordings');
    if (isActivePack(liveVideo)) {
      checkedCount += 1;
      if (!serviceList(liveVideo).includes('mediamtx')) {
        failures.push(`${relative(context.repoRoot, filePath)} live-video omits mediamtx`);
      }
    }
    if (isActivePack(recordings)) {
      checkedCount += 1;
      if (!serviceList(recordings).includes('mediamtx')) {
        failures.push(`${relative(context.repoRoot, filePath)} recordings omits mediamtx`);
      }
      if (!isActivePack(liveVideo)) {
        failures.push(
          [
            `${relative(context.repoRoot, filePath)} recordings references playback`,
            'without active live-video',
          ].join(' '),
        );
      }
    }
  }

  if (failures.length > 0) {
    return blocked('mediamtx.rendered-manifests.reference-mediamtx', failures.join('; '));
  }
  if (checkedCount === 0) {
    return skipped(
      'mediamtx.rendered-manifests.reference-mediamtx',
      `No rendered tenant enables live-video or recordings under ${context.renderedDir}`,
    );
  }

  return checked(
    'mediamtx.rendered-manifests.reference-mediamtx',
    [
      'Rendered service-pack decisions reference MediaMTX for',
      `${checkedCount} active service pack entries.`,
    ].join(' '),
  );
}

async function checkWhepPlaceholder(context) {
  const service = context.resources.mediamtxService;
  const servicePackMediaMtx = findServicePackService(context.resources.servicePack, 'mediamtx');
  const routePaths = [
    path.join(
      context.repoRoot,
      'apps',
      'web',
      'app',
      'web-api',
      'live',
      'whep',
      '[...path]',
      'route.ts',
    ),
    path.join(
      context.repoRoot,
      'apps',
      'web',
      'app',
      'web-api',
      'live',
      'client',
      'whep',
      '[...path]',
      'route.ts',
    ),
  ];
  const routeExists = await firstExistingPath(routePaths);
  const serviceHasWhep = hasNamedPort(service?.spec?.ports, 'whep', 8889);
  const servicePackHasWhep = hasNamedPort(servicePackMediaMtx?.ports, 'whep', 8889);
  const routeSurfaceHasWhep = arrayIncludes(
    servicePackMediaMtx?.routeSurfaces?.publicHttps,
    'browser.whep.proxied',
  );
  const scaffoldSignals = [
    serviceHasWhep,
    servicePackHasWhep,
    routeSurfaceHasWhep,
    Boolean(routeExists),
  ].filter(Boolean).length;

  if (scaffoldSignals === 0) {
    return skipped(
      'mediamtx.whep.placeholder.available',
      'WHEP endpoint placeholder is not scaffolded in this checkout.',
    );
  }

  const failures = [];
  if (!serviceHasWhep) {
    failures.push('mediamtx Service missing whep:8889');
  }
  if (!servicePackHasWhep) {
    failures.push('live-video ServicePack mediamtx entry missing whep:8889');
  }
  if (!routeSurfaceHasWhep) {
    failures.push(
      'live-video ServicePack mediamtx routeSurfaces.publicHttps omits browser.whep.proxied',
    );
  }
  if (!routeExists) {
    failures.push('web WHEP proxy route placeholder missing');
  }

  return failures.length === 0
    ? checked(
        'mediamtx.whep.placeholder.available',
        [
          `WHEP placeholder available through ${relative(context.repoRoot, routeExists)}`,
          'and mediamtx:8889.',
        ].join(' '),
      )
    : blocked('mediamtx.whep.placeholder.available', failures.join('; '));
}

function checkNoPublicRawRtsp(context) {
  const service = context.resources.mediamtxService;
  const privateMediaIngress = context.resources.privateMediaIngress;
  const servicePack = context.resources.servicePack;
  const failures = [];

  if (service && (service.spec?.type ?? 'ClusterIP') !== 'ClusterIP') {
    failures.push(`public raw RTSP exposure risk: mediamtx Service type is ${service.spec?.type}`);
  }

  for (const { filePath, doc } of context.liveVideoDocs) {
    if (!doc || typeof doc !== 'object') {
      continue;
    }

    const annotations = collectAnnotations(doc);
    for (const [key, value] of Object.entries(annotations)) {
      if (/raw-rtsp/i.test(key) && !isFalseLike(value)) {
        failures.push(
          `${relative(context.repoRoot, filePath)} ${resourceName(doc)} has ${key}=${value}`,
        );
      }
    }

    if (resourceExposureKinds.has(doc.kind) && /8554|rtsp/i.test(JSON.stringify(doc))) {
      failures.push(
        [
          `${relative(context.repoRoot, filePath)} exposes RTSP through`,
          `public routing kind ${doc.kind}`,
        ].join(' '),
      );
    }
  }

  const routeIntents = privateMediaIngress?.spec?.routeIntents ?? [];
  for (const intent of routeIntents.filter((candidate) => candidate?.serviceRef === 'mediamtx')) {
    if (intent.publicByDefault !== false) {
      failures.push(
        `private media route ${intent.name ?? '<unnamed>'} is not publicByDefault: false`,
      );
    }
  }
  if (privateMediaIngress?.spec?.deniedPublicExposure?.rawRtspPublish !== true) {
    failures.push(
      'PrivateMediaIngressBindingProfile deniedPublicExposure.rawRtspPublish must be true',
    );
  }
  if (servicePack?.spec?.guardrails?.rawRtspPublicExposureAllowedByDefault !== false) {
    failures.push(
      'live-video ServicePack guardrails.rawRtspPublicExposureAllowedByDefault must be false',
    );
  }

  return failures.length === 0
    ? checked(
        'mediamtx.raw-rtsp.not-public',
        'Raw RTSP remains private-only; no public exposure found.',
      )
    : blocked('mediamtx.raw-rtsp.not-public', failures.join('; '));
}

function checked(id, message, evidence = undefined) {
  return compact({ id, status: 'checked', message, evidence });
}

function skipped(id, message, evidence = undefined) {
  return compact({ id, status: 'skipped', message, evidence });
}

function blocked(id, message, evidence = undefined) {
  return compact({ id, status: 'blocked', message, evidence });
}

function summarizeChecks(checks) {
  return {
    checked: checks.filter((check) => check.status === 'checked').length,
    skipped: checks.filter((check) => check.status === 'skipped').length,
    blocked: checks.filter((check) => check.status === 'blocked').length,
    total: checks.length,
  };
}

async function loadYamlParser() {
  try {
    return await import('js-yaml');
  } catch (error) {
    return createFallbackYamlParser();
  }
}

function createFallbackYamlParser() {
  return {
    loadAll(contents) {
      return contents
        .split(/^---\s*$/m)
        .map((document) => parseYamlDocumentFallback(document))
        .filter(Boolean);
    },
  };
}

function parseYamlDocumentFallback(document) {
  const parser = {
    lines: document.replace(/\r\n/g, '\n').split('\n'),
    index: 0,
  };
  return parseYamlBlock(parser, -1) ?? null;
}

function parseYamlBlock(parser, parentIndent) {
  skipYamlTrivia(parser);
  if (parser.index >= parser.lines.length) {
    return null;
  }

  const line = parser.lines[parser.index];
  const indent = yamlIndent(line);
  if (indent <= parentIndent) {
    return null;
  }

  return yamlContent(line).startsWith('- ')
    ? parseYamlSequence(parser, indent)
    : parseYamlMapping(parser, indent);
}

function parseYamlMapping(parser, mappingIndent) {
  const object = {};

  while (parser.index < parser.lines.length) {
    skipYamlTrivia(parser);
    if (parser.index >= parser.lines.length) {
      break;
    }

    const line = parser.lines[parser.index];
    const indent = yamlIndent(line);
    const content = yamlContent(line);
    if (indent < mappingIndent || content.startsWith('- ')) {
      break;
    }
    if (indent > mappingIndent) {
      break;
    }

    const entry = parseYamlKeyValue(content);
    if (!entry) {
      parser.index += 1;
      continue;
    }

    parser.index += 1;
    object[entry.key] = parseYamlValue(parser, entry.value, indent);
  }

  return object;
}

function parseYamlSequence(parser, sequenceIndent) {
  const items = [];

  while (parser.index < parser.lines.length) {
    skipYamlTrivia(parser);
    if (parser.index >= parser.lines.length) {
      break;
    }

    const line = parser.lines[parser.index];
    const indent = yamlIndent(line);
    const content = yamlContent(line);
    if (indent < sequenceIndent || !content.startsWith('- ')) {
      break;
    }
    if (indent > sequenceIndent) {
      break;
    }

    const itemContent = content.slice(2).trim();
    parser.index += 1;

    if (!itemContent) {
      items.push(parseYamlBlock(parser, sequenceIndent) ?? null);
      continue;
    }

    const keyValue = parseYamlKeyValue(itemContent);
    if (!keyValue) {
      items.push(parseYamlScalar(itemContent));
      continue;
    }

    const item = {
      [keyValue.key]: parseYamlValue(parser, keyValue.value, indent),
    };
    const nested = parseYamlBlock(parser, sequenceIndent);
    if (nested && !Array.isArray(nested) && typeof nested === 'object') {
      Object.assign(item, nested);
    }
    items.push(item);
  }

  return items;
}

function parseYamlValue(parser, rawValue, indent) {
  if (!rawValue) {
    return parseYamlBlock(parser, indent) ?? {};
  }
  if (/^[|>][-+]?/.test(rawValue)) {
    return parseYamlBlockScalar(parser, indent);
  }
  return parseYamlScalar(rawValue);
}

function parseYamlBlockScalar(parser, parentIndent) {
  const blockLines = [];
  let blockIndent = null;

  while (parser.index < parser.lines.length) {
    const line = parser.lines[parser.index];
    if (!line.trim()) {
      blockLines.push('');
      parser.index += 1;
      continue;
    }

    const indent = yamlIndent(line);
    if (indent <= parentIndent) {
      break;
    }
    blockIndent ??= indent;
    blockLines.push(line.slice(Math.min(blockIndent, line.length)));
    parser.index += 1;
  }

  return blockLines.join('\n');
}

function parseYamlKeyValue(content) {
  const index = content.indexOf(':');
  if (index <= 0) {
    return null;
  }

  return {
    key: content
      .slice(0, index)
      .trim()
      .replace(/^['"]|['"]$/g, ''),
    value: content.slice(index + 1).trim(),
  };
}

function parseYamlScalar(value) {
  const trimmed = stripYamlInlineComment(value.trim());
  if (!trimmed) {
    return '';
  }
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    return trimmed.slice(1, -1);
  }
  if (trimmed === '[]') {
    return [];
  }
  if (/^(true|false)$/i.test(trimmed)) {
    return trimmed.toLowerCase() === 'true';
  }
  if (/^(yes|no)$/i.test(trimmed)) {
    return trimmed.toLowerCase() === 'yes';
  }
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    return Number(trimmed);
  }
  return trimmed;
}

function stripYamlInlineComment(value) {
  let quote = null;
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if ((char === '"' || char === "'") && (index === 0 || value[index - 1] !== '\\')) {
      quote = quote === char ? null : (quote ?? char);
    }
    if (!quote && char === '#' && /\s/.test(value[index - 1] ?? '')) {
      return value.slice(0, index).trimEnd();
    }
  }
  return value;
}

function skipYamlTrivia(parser) {
  while (parser.index < parser.lines.length) {
    const content = parser.lines[parser.index].trim();
    if (content && !content.startsWith('#')) {
      break;
    }
    parser.index += 1;
  }
}

function yamlIndent(line) {
  return line.match(/^ */)?.[0].length ?? 0;
}

function yamlContent(line) {
  return line.trim();
}

async function loadYamlFile(filePath, yaml) {
  if (!(await pathExists(filePath))) {
    return [];
  }
  const contents = (await fs.readFile(filePath, 'utf8')).replace(/^\uFEFF/, '');
  return yaml.loadAll(contents).filter(Boolean);
}

async function pathExists(filePath) {
  try {
    await fs.stat(filePath);
    return true;
  } catch {
    return false;
  }
}

async function firstExistingPath(paths) {
  for (const filePath of paths) {
    if (await pathExists(filePath)) {
      return filePath;
    }
  }
  return null;
}

async function collectFiles(rootDir) {
  const files = [];
  await collectFilesInto(rootDir, files);
  return files;
}

async function collectFilesInto(currentDir, files) {
  for (const entry of await fs.readdir(currentDir, { withFileTypes: true })) {
    const entryPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      await collectFilesInto(entryPath, files);
      continue;
    }
    files.push(entryPath);
  }
}

function yamlLike(filePath) {
  return ['.yaml', '.yml'].includes(path.extname(filePath).toLowerCase());
}

function findResource(docs, kind, name) {
  return docs.find((doc) => doc?.kind === kind && doc?.metadata?.name === name) ?? null;
}

function firstDoc(docs) {
  return docs[0] ?? null;
}

function firstContainer(deployment, name) {
  return (
    deployment?.spec?.template?.spec?.containers?.find((container) => container?.name === name) ??
    null
  );
}

function hasNamedPort(ports, name, port, portKey = 'port') {
  return Array.isArray(ports)
    ? ports.some((candidate) => candidate?.name === name && Number(candidate?.[portKey]) === port)
    : false;
}

function findServicePackService(servicePack, name) {
  return servicePack?.spec?.services?.find((candidate) => candidate?.name === name) ?? null;
}

function arrayIncludes(value, expected) {
  return Array.isArray(value) && value.includes(expected);
}

function isActivePack(servicePack) {
  return Boolean(servicePack) && !['omitted', 'disabled'].includes(servicePack.state);
}

function serviceList(servicePack) {
  return Array.isArray(servicePack?.services) ? servicePack.services : [];
}

function collectAnnotations(resource) {
  return {
    ...(resource?.metadata?.annotations ?? {}),
    ...(resource?.spec?.template?.metadata?.annotations ?? {}),
  };
}

function isFalseLike(value) {
  if (value === false) {
    return true;
  }
  return typeof value === 'string' && value.toLowerCase() === 'false';
}

function resourceName(resource) {
  return `${resource.kind ?? '<unknown>'}/${resource.metadata?.name ?? '<unnamed>'}`;
}

function relative(rootDir, filePath) {
  return path.relative(rootDir, filePath).split(path.sep).join('/');
}

function compact(value) {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined));
}

function parseArgs(rawArgs) {
  const args = {
    repoRoot: defaultRepoRoot,
    json: false,
  };

  for (let index = 0; index < rawArgs.length; index += 1) {
    const arg = rawArgs[index];
    if (arg === '--json') {
      args.json = true;
      continue;
    }
    if (arg === '--repo-root') {
      args.repoRoot = path.resolve(readArgValue(rawArgs, index, arg));
      index += 1;
      continue;
    }
    if (arg === '--base-dir') {
      args.baseDir = readArgValue(rawArgs, index, arg);
      index += 1;
      continue;
    }
    if (arg === '--rendered-dir') {
      args.renderedDir = readArgValue(rawArgs, index, arg);
      index += 1;
      continue;
    }
    if (arg === '--help' || arg === '-h') {
      args.help = true;
      continue;
    }
    throw new Error(`Unknown option: ${arg}`);
  }

  return args;
}

function readArgValue(rawArgs, index, flag) {
  const value = rawArgs[index + 1];
  if (!value || value.startsWith('--')) {
    throw new Error(`${flag} requires a value.`);
  }
  return value;
}

function printUsage() {
  console.error(
    [
      'Usage: node tools/k8s/media-proof/check-mediamtx-readiness.mjs [options]',
      '',
      'Options:',
      '  --json                 Print JSON report.',
      '  --repo-root <dir>      Repo root. Defaults to current script repo root.',
      '  --base-dir <dir>       Live-video base dir relative to repo root.',
      '  --rendered-dir <dir>   Rendered manifests dir relative to repo root.',
    ].join('\n'),
  );
}

function printHumanReport(report) {
  console.log('MediaMTX readiness');
  for (const status of ['checked', 'skipped', 'blocked']) {
    for (const check of report.checks.filter((candidate) => candidate.status === status)) {
      console.log(`${status.toUpperCase()} ${check.id} - ${check.message}`);
    }
  }
  console.log(
    [
      `Summary: checked=${report.summary.checked}`,
      `skipped=${report.summary.skipped}`,
      `blocked=${report.summary.blocked}`,
      `total=${report.summary.total}`,
    ].join(' '),
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (args.help) {
      printUsage();
      process.exit(0);
    }

    const report = await runMediaMtxReadinessChecks(args);
    if (args.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      printHumanReport(report);
    }
    if (report.summary.blocked > 0) {
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
