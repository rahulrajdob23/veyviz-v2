#!/usr/bin/env node
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const requiredPackFiles = [
  'kustomization.yaml',
  'capability-pack.yaml',
  'service-pack.yaml',
  'README.md',
];

export async function validateServicePackCatalog(options = {}) {
  const root = options.repoRoot ?? repoRoot;
  const baseDir = options.baseDir ?? path.join(root, 'deploy', 'k8s', 'base');
  const profilesDir =
    options.profilesDir ?? path.join(root, 'deploy', 'k8s', 'profiles', 'tenants');
  const renderedDir = options.renderedDir ?? path.join(root, 'rendered', 'k8s');
  const yaml = options.yaml ?? (await loadYamlParser());
  const catalogs =
    options.capabilityCatalog && options.serviceCatalog
      ? {
          capabilityCatalog: options.capabilityCatalog,
          serviceCatalog: options.serviceCatalog,
        }
      : await loadDefaultCatalogs(root);
  const capabilityCatalog = catalogs.capabilityCatalog;
  const serviceCatalog = catalogs.serviceCatalog;
  const capabilityById = new Map(capabilityCatalog.map((entry) => [entry.id, entry]));
  const serviceById = new Map(serviceCatalog.map((entry) => [entry.id, entry]));
  const serviceIds = new Set(serviceById.keys());
  const capabilityIds = new Set(capabilityById.keys());
  const issues = [];

  await validateCatalogCrossRefs(capabilityCatalog, serviceIds, issues);
  const baseKustomizationResources = await readBaseKustomizationResources(baseDir, yaml, issues);
  const basePackDirs = await collectBasePackDirs(baseDir);
  const presentBasePackIds = new Set();

  for (const servicePack of serviceCatalog) {
    const packDir = path.join(baseDir, servicePack.id);
    const exists = await isDirectory(packDir);

    if (!exists) {
      addIssue(
        issues,
        'missing-service-pack-directory',
        toRepoPath(root, packDir),
        `ServicePack "${servicePack.id}" is in the TenantDeploymentProfile model but has no deploy/k8s/base pack directory.`,
      );
      continue;
    }

    presentBasePackIds.add(servicePack.id);

    if (!baseKustomizationResources.has(servicePack.id)) {
      addIssue(
        issues,
        'missing-base-kustomization-resource',
        toRepoPath(root, path.join(baseDir, 'kustomization.yaml')),
        `Base kustomization does not include ServicePack "${servicePack.id}".`,
      );
    }

    await validateBasePack({
      root,
      packDir,
      packId: servicePack.id,
      yaml,
      capabilityIds,
      serviceIds,
      capabilityById,
      issues,
    });
  }

  for (const basePackDir of basePackDirs) {
    if (serviceIds.has(basePackDir.name)) {
      continue;
    }

    addIssue(
      issues,
      'unknown-base-pack-directory',
      toRepoPath(root, basePackDir.path),
      `Base pack directory "${basePackDir.name}" is not a known TenantDeploymentProfile ServicePack id.`,
    );
  }

  const profileStatesByPath = await readTenantCapabilityStates(root, profilesDir, yaml, issues);
  await validateRenderedDecisions({
    root,
    renderedDir,
    presentBasePackIds,
    serviceIds,
    capabilityIds,
    capabilityById,
    profileStatesByPath,
    issues,
  });

  return {
    valid: issues.length === 0,
    issues,
  };
}

async function validateCatalogCrossRefs(capabilityCatalog, serviceIds, issues) {
  for (const capabilityPack of capabilityCatalog) {
    for (const servicePackId of toStringArray(capabilityPack.servicePackRefs)) {
      if (!serviceIds.has(servicePackId)) {
        addIssue(
          issues,
          'catalog-service-pack-ref-missing',
          `libs/shared/src/domain/capability-pack-catalog.ts:${capabilityPack.id}.servicePackRefs`,
          `CapabilityPack "${capabilityPack.id}" references missing ServicePack "${servicePackId}".`,
        );
      }
    }
  }
}

async function validateBasePack({
  root,
  packDir,
  packId,
  yaml,
  capabilityIds,
  serviceIds,
  capabilityById,
  issues,
}) {
  for (const fileName of requiredPackFiles) {
    const filePath = path.join(packDir, fileName);
    if (!(await fileExists(filePath))) {
      addIssue(
        issues,
        'missing-pack-file',
        toRepoPath(root, filePath),
        `ServicePack "${packId}" is missing required ${fileName}.`,
      );
    }
  }

  const packKustomization = await readStructuredFile(
    path.join(packDir, 'kustomization.yaml'),
    yaml,
    {
      optional: true,
      issues,
      root,
    },
  );
  const packResources = new Set(toStringArray(packKustomization?.resources));
  for (const fileName of ['capability-pack.yaml', 'service-pack.yaml']) {
    if (packKustomization && !packResources.has(fileName)) {
      addIssue(
        issues,
        'pack-kustomization-missing-resource',
        toRepoPath(root, path.join(packDir, 'kustomization.yaml')),
        `ServicePack "${packId}" kustomization does not include ${fileName}.`,
      );
    }
  }

  const capabilityPack = await readStructuredFile(
    path.join(packDir, 'capability-pack.yaml'),
    yaml,
    {
      optional: true,
      issues,
      root,
    },
  );
  const servicePack = await readStructuredFile(path.join(packDir, 'service-pack.yaml'), yaml, {
    optional: true,
    issues,
    root,
  });

  validateNamedPack({
    root,
    packDir,
    fileName: 'capability-pack.yaml',
    document: capabilityPack,
    expectedKind: 'CapabilityPack',
    expectedId: packId,
    knownIds: capabilityIds,
    issues,
  });
  validateNamedPack({
    root,
    packDir,
    fileName: 'service-pack.yaml',
    document: servicePack,
    expectedKind: 'ServicePack',
    expectedId: packId,
    knownIds: serviceIds,
    issues,
  });

  const capabilityPackId = readString(capabilityPack?.spec?.id);
  const servicePackId = readString(servicePack?.spec?.id);

  if (capabilityPackId && servicePackId && capabilityPackId !== servicePackId) {
    addIssue(
      issues,
      'capability-service-pack-id-mismatch',
      toRepoPath(root, packDir),
      `CapabilityPack "${capabilityPackId}" and ServicePack "${servicePackId}" should match for one-to-one pack directory "${packId}".`,
    );
  }

  for (const servicePackRef of toStringArray(capabilityPack?.spec?.servicePackRefs)) {
    if (!serviceIds.has(servicePackRef)) {
      addIssue(
        issues,
        'unknown-service-pack-ref',
        toRepoPath(root, path.join(packDir, 'capability-pack.yaml')),
        `CapabilityPack "${capabilityPackId ?? packId}" references unknown ServicePack "${servicePackRef}".`,
      );
    }
  }

  if (capabilityPack && !toStringArray(capabilityPack.spec?.servicePackRefs).includes(packId)) {
    addIssue(
      issues,
      'capability-service-pack-ref-mismatch',
      toRepoPath(root, path.join(packDir, 'capability-pack.yaml')),
      `CapabilityPack "${capabilityPackId ?? packId}" does not reference ServicePack "${packId}".`,
    );
  }

  for (const capabilityPackRef of toStringArray(servicePack?.spec?.capabilityPackRefs)) {
    if (!capabilityIds.has(capabilityPackRef)) {
      addIssue(
        issues,
        'unknown-capability-pack-ref',
        toRepoPath(root, path.join(packDir, 'service-pack.yaml')),
        `ServicePack "${servicePackId ?? packId}" references unknown CapabilityPack "${capabilityPackRef}".`,
      );
      continue;
    }

    const catalogCapability = capabilityById.get(capabilityPackRef);
    if (
      catalogCapability &&
      toStringArray(catalogCapability.servicePackRefs).length > 0 &&
      !toStringArray(catalogCapability.servicePackRefs).includes(packId)
    ) {
      addIssue(
        issues,
        'service-capability-pack-ref-mismatch',
        toRepoPath(root, path.join(packDir, 'service-pack.yaml')),
        `ServicePack "${packId}" references CapabilityPack "${capabilityPackRef}", but that capability does not list this ServicePack.`,
      );
    }
  }

  if (servicePack && !toStringArray(servicePack.spec?.capabilityPackRefs).includes(packId)) {
    addIssue(
      issues,
      'service-capability-pack-ref-mismatch',
      toRepoPath(root, path.join(packDir, 'service-pack.yaml')),
      `ServicePack "${servicePackId ?? packId}" does not reference CapabilityPack "${packId}".`,
    );
  }
}

function validateNamedPack({
  root,
  packDir,
  fileName,
  document,
  expectedKind,
  expectedId,
  knownIds,
  issues,
}) {
  if (!document) {
    return;
  }

  const filePath = path.join(packDir, fileName);
  if (document.kind !== expectedKind) {
    addIssue(
      issues,
      'pack-kind-mismatch',
      toRepoPath(root, filePath),
      `${fileName} must be kind ${expectedKind}.`,
    );
  }

  const metadataName = readString(document.metadata?.name);
  const specId = readString(document.spec?.id);

  if (metadataName && metadataName !== expectedId) {
    addIssue(
      issues,
      'pack-name-mismatch',
      toRepoPath(root, filePath),
      `${fileName} metadata.name "${metadataName}" must match pack directory "${expectedId}".`,
    );
  }

  if (specId !== expectedId) {
    addIssue(
      issues,
      'pack-name-mismatch',
      toRepoPath(root, filePath),
      `${fileName} spec.id "${specId ?? '(missing)'}" must match pack directory "${expectedId}".`,
    );
  }

  if (specId && !knownIds.has(specId)) {
    addIssue(
      issues,
      'pack-name-not-in-model',
      toRepoPath(root, filePath),
      `${fileName} spec.id "${specId}" is not present in the TenantDeploymentProfile model catalog.`,
    );
  }
}

async function readTenantCapabilityStates(root, profilesDir, yaml, issues) {
  const profiles = new Map();
  const profilePaths = await findFiles(profilesDir, (filePath) =>
    ['.yaml', '.yml', '.json'].includes(path.extname(filePath).toLowerCase()),
  );

  for (const profilePath of profilePaths) {
    const profile = await readStructuredFile(profilePath, yaml, { issues, root });
    if (!profile) {
      continue;
    }

    const capabilityStates = new Map();
    for (const capabilityPack of toArray(profile.spec?.capabilityPacks)) {
      const id = readString(capabilityPack?.id);
      const state = readString(capabilityPack?.state);
      if (id && state) {
        capabilityStates.set(id, state);
      }
    }

    profiles.set(toRepoPath(root, profilePath), capabilityStates);
  }

  return profiles;
}

async function validateRenderedDecisions({
  root,
  renderedDir,
  presentBasePackIds,
  serviceIds,
  capabilityIds,
  capabilityById,
  profileStatesByPath,
  issues,
}) {
  const decisionPaths = await findFiles(
    renderedDir,
    (filePath) => path.basename(filePath) === 'service-pack-decisions.json',
  );

  for (const decisionPath of decisionPaths) {
    const decision = await readJsonFile(decisionPath, { issues, root });
    if (!decision) {
      continue;
    }

    const decisionRepoPath = toRepoPath(root, decisionPath);
    const sourceProfile = readString(decision.metadata?.annotations?.['veyviz.io/source-profile']);
    const sourceProfilePath = sourceProfile ? normalizeRepoPath(sourceProfile) : undefined;
    const capabilityStates =
      (sourceProfilePath && profileStatesByPath.get(sourceProfilePath)) ?? new Map();

    if (sourceProfilePath && !profileStatesByPath.has(sourceProfilePath)) {
      addIssue(
        issues,
        'rendered-source-profile-missing',
        decisionRepoPath,
        `Rendered decisions source profile "${sourceProfilePath}" was not found.`,
      );
    }

    for (const servicePack of toArray(decision.spec?.servicePacks)) {
      const servicePackId = readString(servicePack?.id);
      const state = readString(servicePack?.state);
      const capabilityPackRefs = toStringArray(servicePack?.capabilityPackRefs);
      const servicePackPath = `${decisionRepoPath}:spec.servicePacks[id=${servicePackId ?? '(missing id)'}]`;

      if (!servicePackId) {
        addIssue(
          issues,
          'rendered-missing-service-pack-id',
          servicePackPath,
          'Rendered service pack decision is missing id.',
        );
        continue;
      }

      if (!serviceIds.has(servicePackId)) {
        addIssue(
          issues,
          'rendered-unknown-service-pack',
          servicePackPath,
          `Rendered decisions reference unknown ServicePack "${servicePackId}".`,
        );
        continue;
      }

      if (!presentBasePackIds.has(servicePackId)) {
        addIssue(
          issues,
          'rendered-missing-service-pack',
          servicePackPath,
          `Rendered decisions reference ServicePack "${servicePackId}" without a deploy/k8s/base pack directory.`,
        );
      }

      for (const capabilityPackRef of capabilityPackRefs) {
        if (!capabilityIds.has(capabilityPackRef)) {
          addIssue(
            issues,
            'rendered-unknown-capability-pack',
            `${servicePackPath}.capabilityPackRefs`,
            `Rendered ServicePack "${servicePackId}" references unknown CapabilityPack "${capabilityPackRef}".`,
          );
          continue;
        }

        const catalogCapability = capabilityById.get(capabilityPackRef);
        if (
          catalogCapability &&
          toStringArray(catalogCapability.servicePackRefs).length > 0 &&
          !toStringArray(catalogCapability.servicePackRefs).includes(servicePackId)
        ) {
          addIssue(
            issues,
            'rendered-capability-service-pack-mismatch',
            `${servicePackPath}.capabilityPackRefs`,
            `Rendered ServicePack "${servicePackId}" references CapabilityPack "${capabilityPackRef}", but that capability does not list this ServicePack.`,
          );
        }
      }

      if (state === 'deployed' || state === 'shared-reference') {
        if (capabilityPackRefs.length === 0) {
          addIssue(
            issues,
            'active-service-pack-without-capability',
            `${servicePackPath}.capabilityPackRefs`,
            `Rendered ServicePack "${servicePackId}" is ${state} without capabilityPackRefs.`,
          );
        }

        for (const capabilityPackRef of capabilityPackRefs) {
          const profileState = capabilityStates.get(capabilityPackRef);
          if (sourceProfilePath && !profileState) {
            addIssue(
              issues,
              'rendered-capability-not-in-profile',
              `${servicePackPath}.capabilityPackRefs`,
              `Rendered ServicePack "${servicePackId}" references CapabilityPack "${capabilityPackRef}" absent from ${sourceProfilePath}.`,
            );
          }

          if (profileState === 'disabled') {
            addIssue(
              issues,
              'disabled-capability-rendered',
              `${servicePackPath}.capabilityPackRefs`,
              `Rendered ServicePack "${servicePackId}" is ${state} while CapabilityPack "${capabilityPackRef}" is disabled in ${sourceProfilePath ?? 'the source profile'}.`,
            );
          }
        }
      }
    }
  }
}

async function readBaseKustomizationResources(baseDir, yaml, issues) {
  const kustomizationPath = path.join(baseDir, 'kustomization.yaml');
  const kustomization = await readStructuredFile(kustomizationPath, yaml, {
    optional: true,
    issues,
    root: path.resolve(baseDir, '..', '..', '..'),
  });

  if (!kustomization) {
    addIssue(
      issues,
      'missing-base-kustomization',
      kustomizationPath,
      'deploy/k8s/base/kustomization.yaml is required.',
    );
    return new Set();
  }

  return new Set(toStringArray(kustomization.resources));
}

async function collectBasePackDirs(baseDir) {
  if (!(await isDirectory(baseDir))) {
    return [];
  }

  const entries = await fs.readdir(baseDir, { withFileTypes: true });
  const packDirs = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }

    const dirPath = path.join(baseDir, entry.name);
    if (
      (await fileExists(path.join(dirPath, 'capability-pack.yaml'))) ||
      (await fileExists(path.join(dirPath, 'service-pack.yaml')))
    ) {
      packDirs.push({ name: entry.name, path: dirPath });
    }
  }

  return packDirs;
}

async function loadDefaultCatalogs(root) {
  const capabilityModule = await loadSharedDomainModule(root, 'capability-pack-catalog');
  const serviceModule = await loadSharedDomainModule(root, 'service-pack-catalog');
  return {
    capabilityCatalog: capabilityModule.CAPABILITY_PACK_CATALOG,
    serviceCatalog: serviceModule.SERVICE_PACK_CATALOG,
  };
}

async function loadSharedDomainModule(root, moduleName) {
  const distPath = path.join(root, 'libs', 'shared', 'dist', 'domain', `${moduleName}.js`);
  try {
    return require(distPath);
  } catch {
    return loadTranspiledSharedModule(root, moduleName);
  }
}

async function loadTranspiledSharedModule(root, moduleName) {
  const srcPath = path.join(root, 'libs', 'shared', 'src', 'domain', `${moduleName}.ts`);
  let ts;
  try {
    ts = require('typescript');
  } catch (error) {
    return loadStaticCatalogFromSource(srcPath, moduleName);
  }

  const source = await fs.readFile(srcPath, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: srcPath,
  });
  const module = { exports: {} };
  const context = {
    exports: module.exports,
    module,
    require,
    __filename: srcPath,
    __dirname: path.dirname(srcPath),
  };
  vm.runInNewContext(compiled.outputText, context, { filename: srcPath });
  return module.exports;
}

async function loadStaticCatalogFromSource(srcPath, moduleName) {
  const exportName = catalogExportName(moduleName);
  const source = await fs.readFile(srcPath, 'utf8');
  const arrayLiteral = extractExportedArrayLiteral(source, exportName);
  const value = vm.runInNewContext(`(${arrayLiteral})`, {}, { filename: srcPath });
  return { [exportName]: value };
}

function catalogExportName(moduleName) {
  if (moduleName === 'capability-pack-catalog') {
    return 'CAPABILITY_PACK_CATALOG';
  }

  if (moduleName === 'service-pack-catalog') {
    return 'SERVICE_PACK_CATALOG';
  }

  throw new Error(`Unsupported static catalog module "${moduleName}".`);
}

function extractExportedArrayLiteral(source, exportName) {
  const marker = `export const ${exportName}`;
  const markerIndex = source.indexOf(marker);
  if (markerIndex === -1) {
    throw new Error(`Unable to find ${exportName} in catalog source.`);
  }

  const arrayStart = source.indexOf('[', markerIndex);
  if (arrayStart === -1) {
    throw new Error(`Unable to find array literal for ${exportName}.`);
  }

  let depth = 0;
  let quote;
  let escaped = false;
  for (let index = arrayStart; index < source.length; index += 1) {
    const char = source[index];

    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === quote) {
        quote = undefined;
      }
      continue;
    }

    if (char === "'" || char === '"' || char === '`') {
      quote = char;
      continue;
    }

    if (char === '[') {
      depth += 1;
      continue;
    }

    if (char === ']') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(arrayStart, index + 1);
      }
    }
  }

  throw new Error(`Unable to extract array literal for ${exportName}.`);
}

async function readStructuredFile(
  filePath,
  yaml,
  { optional = false, issues = [], root = repoRoot } = {},
) {
  if (!(await fileExists(filePath))) {
    if (!optional) {
      addIssue(issues, 'missing-file', toRepoPath(root, filePath), `${filePath} does not exist.`);
    }
    return undefined;
  }

  const contents = (await fs.readFile(filePath, 'utf8')).replace(/^\uFEFF/, '');
  const extension = path.extname(filePath).toLowerCase();

  try {
    if (extension === '.json') {
      return JSON.parse(contents);
    }

    if (extension === '.yaml' || extension === '.yml') {
      return yaml.load(contents);
    }

    addIssue(
      issues,
      'unsupported-file-extension',
      toRepoPath(root, filePath),
      `Unsupported structured file extension "${extension}".`,
    );
    return undefined;
  } catch (error) {
    addIssue(
      issues,
      'invalid-structured-file',
      toRepoPath(root, filePath),
      error instanceof Error ? error.message : String(error),
    );
    return undefined;
  }
}

async function readJsonFile(filePath, { issues, root }) {
  try {
    return JSON.parse((await fs.readFile(filePath, 'utf8')).replace(/^\uFEFF/, ''));
  } catch (error) {
    addIssue(
      issues,
      'invalid-json',
      toRepoPath(root, filePath),
      error instanceof Error ? error.message : String(error),
    );
    return undefined;
  }
}

async function findFiles(rootDir, predicate) {
  if (!(await isDirectory(rootDir))) {
    return [];
  }

  const files = [];
  await collectFiles(rootDir, files, predicate);
  return files;
}

async function collectFiles(currentDir, files, predicate) {
  for (const entry of await fs.readdir(currentDir, { withFileTypes: true })) {
    const entryPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      await collectFiles(entryPath, files, predicate);
      continue;
    }

    if (predicate(entryPath)) {
      files.push(entryPath);
    }
  }
}

async function loadYamlParser() {
  try {
    return await import('js-yaml');
  } catch (error) {
    return { load: parseYamlSubset };
  }
}

function parseYamlSubset(contents) {
  const lines = contents
    .split(/\r?\n/)
    .map((raw) => ({
      indent: raw.match(/^ */)?.[0].length ?? 0,
      text: raw.trim(),
    }))
    .filter((line) => line.text && !line.text.startsWith('#'));

  if (lines.length === 0) {
    return undefined;
  }

  const [value] = parseYamlBlock(lines, 0, lines[0].indent);
  return value;
}

function parseYamlBlock(lines, startIndex, indent) {
  const isSequence =
    lines[startIndex]?.indent === indent && lines[startIndex].text.startsWith('- ');
  const container = isSequence ? [] : {};
  let index = startIndex;

  while (index < lines.length) {
    const line = lines[index];
    if (line.indent < indent) {
      break;
    }

    if (line.indent > indent) {
      break;
    }

    if (isSequence) {
      if (!line.text.startsWith('- ')) {
        break;
      }

      const itemText = line.text.slice(2).trim();
      if (!itemText) {
        const nextIndent = lines[index + 1]?.indent;
        if (nextIndent > indent) {
          const [nested, nextIndex] = parseYamlBlock(lines, index + 1, nextIndent);
          container.push(nested);
          index = nextIndex;
        } else {
          container.push(null);
          index += 1;
        }
        continue;
      }

      const keyValue = parseYamlKeyValue(itemText);
      if (keyValue) {
        const item = {};
        assignYamlValue(item, keyValue.key, keyValue.rawValue);
        const nextIndent = lines[index + 1]?.indent;
        if (nextIndent > indent) {
          const [nested, nextIndex] = parseYamlBlock(lines, index + 1, nextIndent);
          if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
            Object.assign(item, nested);
          }
          container.push(item);
          index = nextIndex;
        } else {
          container.push(item);
          index += 1;
        }
        continue;
      }

      container.push(parseYamlScalar(itemText));
      index += 1;
      continue;
    }

    const keyValue = parseYamlKeyValue(line.text);
    if (!keyValue) {
      index += 1;
      continue;
    }

    if (keyValue.rawValue === '') {
      const nextIndent = lines[index + 1]?.indent;
      if (nextIndent > indent) {
        const [nested, nextIndex] = parseYamlBlock(lines, index + 1, nextIndent);
        container[keyValue.key] = nested;
        index = nextIndex;
      } else {
        container[keyValue.key] = null;
        index += 1;
      }
      continue;
    }

    assignYamlValue(container, keyValue.key, keyValue.rawValue);
    index += 1;
  }

  return [container, index];
}

function parseYamlKeyValue(text) {
  const match = /^([^:]+):(.*)$/.exec(text);
  if (!match) {
    return undefined;
  }

  return {
    key: match[1].trim(),
    rawValue: match[2].trim(),
  };
}

function assignYamlValue(target, key, rawValue) {
  target[key] = parseYamlScalar(rawValue);
}

function parseYamlScalar(rawValue) {
  if (rawValue === '[]') {
    return [];
  }

  if (rawValue.startsWith('[') && rawValue.endsWith(']')) {
    const inner = rawValue.slice(1, -1).trim();
    if (!inner) {
      return [];
    }

    return inner.split(',').map((part) => parseYamlScalar(part.trim()));
  }

  if (
    (rawValue.startsWith("'") && rawValue.endsWith("'")) ||
    (rawValue.startsWith('"') && rawValue.endsWith('"'))
  ) {
    return rawValue.slice(1, -1);
  }

  if (rawValue === 'true') {
    return true;
  }

  if (rawValue === 'false') {
    return false;
  }

  if (/^-?\d+(?:\.\d+)?$/.test(rawValue)) {
    return Number(rawValue);
  }

  return rawValue;
}

function parseArgs(rawArgs) {
  const args = {
    json: false,
    repoRoot,
    baseDir: undefined,
    profilesDir: undefined,
    renderedDir: undefined,
  };

  for (let index = 0; index < rawArgs.length; index += 1) {
    const arg = rawArgs[index];

    if (arg === '--json') {
      args.json = true;
      continue;
    }

    if (arg === '--base-dir') {
      args.baseDir = path.resolve(process.cwd(), readRequiredArg(rawArgs, index, arg));
      index += 1;
      continue;
    }

    if (arg === '--profiles-dir') {
      args.profilesDir = path.resolve(process.cwd(), readRequiredArg(rawArgs, index, arg));
      index += 1;
      continue;
    }

    if (arg === '--rendered-dir') {
      args.renderedDir = path.resolve(process.cwd(), readRequiredArg(rawArgs, index, arg));
      index += 1;
      continue;
    }

    if (arg === '--repo-root') {
      args.repoRoot = path.resolve(process.cwd(), readRequiredArg(rawArgs, index, arg));
      index += 1;
      continue;
    }

    if (arg === '--help' || arg === '-h') {
      printUsage();
      process.exit(0);
    }

    throw new Error(`Unknown option: ${arg}`);
  }

  return args;
}

function readRequiredArg(rawArgs, index, flag) {
  const value = rawArgs[index + 1];
  if (!value || value.startsWith('--')) {
    throw new Error(`${flag} requires a value.`);
  }

  return value;
}

function printUsage() {
  console.error(
    [
      'Usage: node tools/k8s/validate-service-pack-catalog.mjs [--json] [options]',
      '',
      'Options:',
      '  --base-dir <dir>       Defaults to deploy/k8s/base.',
      '  --profiles-dir <dir>   Defaults to deploy/k8s/profiles/tenants.',
      '  --rendered-dir <dir>   Defaults to rendered/k8s.',
      '  --repo-root <dir>      Defaults to repository root.',
    ].join('\n'),
  );
}

function printHumanResult(result) {
  if (result.valid) {
    console.log('OK service-pack catalog');
    return;
  }

  console.error('FAIL service-pack catalog');
  for (const issue of result.issues) {
    console.error(`- ${issue.code} ${issue.path}: ${issue.message}`);
  }
}

function addIssue(issues, code, pathLabel, message) {
  issues.push({ code, path: normalizeRepoPath(pathLabel), message });
}

function toArray(value) {
  return Array.isArray(value) ? value : [];
}

function toStringArray(value) {
  return toArray(value).filter((entry) => typeof entry === 'string');
}

function readString(value) {
  return typeof value === 'string' ? value : undefined;
}

async function fileExists(filePath) {
  try {
    const stats = await fs.stat(filePath);
    return stats.isFile();
  } catch {
    return false;
  }
}

async function isDirectory(dirPath) {
  try {
    const stats = await fs.stat(dirPath);
    return stats.isDirectory();
  } catch {
    return false;
  }
}

function toRepoPath(root, value) {
  const absolute = path.resolve(value);
  const relative = path.relative(root, absolute);
  if (!relative.startsWith('..') && relative !== '') {
    return normalizeRepoPath(relative);
  }

  return normalizeRepoPath(absolute);
}

function normalizeRepoPath(value) {
  return String(value).split(path.sep).join('/');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const result = await validateServicePackCatalog({
      repoRoot: args.repoRoot,
      baseDir: args.baseDir,
      profilesDir: args.profilesDir,
      renderedDir: args.renderedDir,
    });

    if (args.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      printHumanResult(result);
    }

    if (!result.valid) {
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
}
