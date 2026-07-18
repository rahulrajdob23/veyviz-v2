#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const DEFAULT_PATHS = [
  path.join(repoRoot, 'deploy/k8s/base/runtime-config-controller'),
  path.join(repoRoot, 'deploy/k8s/base/runtime-config'),
];

const CONTROLLER_NAME = 'runtime-config-controller';
const REQUEST_CONFIG_MAP = 'runtime-config-request';
const STATUS_CONFIG_MAP = 'runtime-config-status';
const GENERATED_CONFIG_MAPS = [
  'runtime-config-mqtt-acl',
  'runtime-config-processor-cameras',
  'runtime-config-live-transcoder-cameras',
];
const READABLE_CONFIG_MAPS = [REQUEST_CONFIG_MAP, STATUS_CONFIG_MAP, ...GENERATED_CONFIG_MAPS];
const WRITABLE_CONFIG_MAPS = [STATUS_CONFIG_MAP, ...GENERATED_CONFIG_MAPS];
const DEPLOYMENTS = ['cloud-processor', 'live-transcoder'];
const STATEFULSETS = ['vernemq'];
const CLUSTER_SCOPED_RBAC_KINDS = ['ClusterRole', 'ClusterRoleBinding'];
const CLOUD_SPECIFIC_SERVICE_ACCOUNT_ANNOTATION_PREFIXES = ['iam.gke.io/'];

export async function validateRuntimeConfigControllerRbac(input = {}) {
  const manifestPaths = input.paths?.length ? input.paths : DEFAULT_PATHS;
  const files = await collectYamlFiles(manifestPaths);
  const documents = [];

  for (const filePath of files) {
    const contents = await fs.readFile(filePath, 'utf8');
    for (const document of parseYamlDocuments(contents)) {
      if (isKubernetesObject(document)) {
        documents.push({ ...document, __source: path.relative(repoRoot, filePath) });
      }
    }
  }

  return validateRuntimeConfigControllerRbacDocuments(documents);
}

export function validateRuntimeConfigControllerRbacDocuments(documents) {
  const issues = [];
  const summary = {
    clusterScopedKinds: [],
    configMapNames: [],
  };

  const objects = documents.filter(isKubernetesObject);
  const clusterScopedObjects = objects.filter((object) =>
    CLUSTER_SCOPED_RBAC_KINDS.includes(object.kind),
  );
  summary.clusterScopedKinds = clusterScopedObjects.map((object) => object.kind);

  for (const object of clusterScopedObjects) {
    issues.push(
      issue(
        objectPath(object),
        'cluster-scoped-rbac',
        `${object.kind}/${object.metadata?.name ?? '<unnamed>'} is not allowed; use namespaced Role and RoleBinding only`,
      ),
    );
  }

  const configMapNames = objects
    .filter((object) => object.kind === 'ConfigMap')
    .map((object) => object.metadata?.name)
    .filter(Boolean);
  summary.configMapNames = [...new Set(configMapNames)].sort();

  for (const expectedName of READABLE_CONFIG_MAPS) {
    if (!summary.configMapNames.includes(expectedName)) {
      issues.push(
        issue(
          'ConfigMap',
          'missing-configmap',
          `Expected ConfigMap/${expectedName} is missing from runtime-config manifests`,
        ),
      );
    }
  }

  validateServiceAccount(objects, issues);
  validateRole(objects, issues);
  validateRoleBinding(objects, issues);

  return {
    valid: issues.length === 0,
    issues,
    summary,
  };
}

async function collectYamlFiles(manifestPaths) {
  const files = [];

  for (const manifestPath of manifestPaths) {
    const resolvedPath = path.resolve(process.cwd(), manifestPath);
    const stat = await fs.stat(resolvedPath);
    if (stat.isDirectory()) {
      files.push(...(await collectYamlFilesFromDirectory(resolvedPath)));
      continue;
    }
    if (isYamlFile(resolvedPath)) {
      files.push(resolvedPath);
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

function isKubernetesObject(value) {
  return Boolean(
    value &&
      typeof value === 'object' &&
      typeof value.kind === 'string' &&
      value.metadata &&
      typeof value.metadata === 'object',
  );
}

function validateServiceAccount(objects, issues) {
  const serviceAccount = objects.find(
    (object) => object.kind === 'ServiceAccount' && object.metadata?.name === CONTROLLER_NAME,
  );
  if (!serviceAccount) {
    issues.push(
      issue(
        'ServiceAccount/runtime-config-controller',
        'missing-service-account',
        'ServiceAccount/runtime-config-controller is required',
      ),
    );
    return;
  }

  const annotations = serviceAccount.metadata?.annotations ?? {};
  for (const annotationName of Object.keys(annotations)) {
    if (
      CLOUD_SPECIFIC_SERVICE_ACCOUNT_ANNOTATION_PREFIXES.some((prefix) =>
        annotationName.startsWith(prefix),
      )
    ) {
      issues.push(
        issue(
          objectPath(serviceAccount),
          'cloud-specific-service-account-annotation',
          `ServiceAccount annotation ${annotationName} belongs in a cloud-specific overlay, not the base RBAC lane`,
        ),
      );
    }
  }
}

function validateRole(objects, issues) {
  const roles = objects.filter(
    (object) => object.kind === 'Role' && object.metadata?.name === CONTROLLER_NAME,
  );
  if (roles.length !== 1) {
    issues.push(
      issue(
        'Role/runtime-config-controller',
        'role-count',
        `Expected exactly one Role/runtime-config-controller, found ${roles.length}`,
      ),
    );
    return;
  }

  const role = roles[0];
  const coverage = {
    configMapGet: new Set(),
    configMapUpdate: new Set(),
    configMapPatch: new Set(),
    deploymentGet: new Set(),
    deploymentPatch: new Set(),
    statefulSetGet: new Set(),
    statefulSetPatch: new Set(),
  };

  const rules = Array.isArray(role.rules) ? role.rules : [];
  for (const [index, rule] of rules.entries()) {
    validateRoleRule(rule, issues, `${objectPath(role)} rules[${index}]`, coverage);
  }

  requireCoverage(coverage.configMapGet, READABLE_CONFIG_MAPS, issues, 'get named ConfigMaps');
  requireCoverage(
    coverage.configMapUpdate,
    WRITABLE_CONFIG_MAPS,
    issues,
    'update writable ConfigMaps',
  );
  requireCoverage(
    coverage.configMapPatch,
    WRITABLE_CONFIG_MAPS,
    issues,
    'patch writable ConfigMaps',
  );
  requireCoverage(coverage.deploymentGet, DEPLOYMENTS, issues, 'get named Deployments');
  requireCoverage(coverage.deploymentPatch, DEPLOYMENTS, issues, 'patch named Deployments');
  requireCoverage(coverage.statefulSetGet, STATEFULSETS, issues, 'get named StatefulSets');
  requireCoverage(coverage.statefulSetPatch, STATEFULSETS, issues, 'patch named StatefulSets');
}

function validateRoleBinding(objects, issues) {
  const roleBindings = objects.filter(
    (object) => object.kind === 'RoleBinding' && object.metadata?.name === CONTROLLER_NAME,
  );
  if (roleBindings.length !== 1) {
    issues.push(
      issue(
        'RoleBinding/runtime-config-controller',
        'rolebinding-count',
        `Expected exactly one RoleBinding/runtime-config-controller, found ${roleBindings.length}`,
      ),
    );
    return;
  }

  const roleBinding = roleBindings[0];
  if (roleBinding.roleRef?.kind !== 'Role' || roleBinding.roleRef?.name !== CONTROLLER_NAME) {
    issues.push(
      issue(
        objectPath(roleBinding),
        'rolebinding-role-ref',
        'RoleBinding must reference Role/runtime-config-controller',
      ),
    );
  }

  const subjects = Array.isArray(roleBinding.subjects) ? roleBinding.subjects : [];
  if (
    subjects.length !== 1 ||
    subjects[0]?.kind !== 'ServiceAccount' ||
    subjects[0]?.name !== CONTROLLER_NAME
  ) {
    issues.push(
      issue(
        objectPath(roleBinding),
        'rolebinding-subject',
        'RoleBinding must bind only ServiceAccount/runtime-config-controller',
      ),
    );
  }
}

function validateRoleRule(rule, issues, rulePath, coverage) {
  const apiGroups = arrayOfStrings(rule.apiGroups);
  const resources = arrayOfStrings(rule.resources);
  const resourceNames = arrayOfStrings(rule.resourceNames);
  const verbs = arrayOfStrings(rule.verbs);

  if (resources.length !== 1) {
    issues.push(
      issue(
        rulePath,
        'split-rbac-rules',
        `Rule must name exactly one resource kind for auditability, found: ${resources.join(', ')}`,
      ),
    );
    return;
  }

  const [resource] = resources;
  if (resource === 'configmaps') {
    validateConfigMapRule(apiGroups, resourceNames, verbs, issues, rulePath, coverage);
    return;
  }

  if (resource === 'deployments') {
    validateNamedWorkloadRule(
      apiGroups,
      resourceNames,
      verbs,
      DEPLOYMENTS,
      issues,
      rulePath,
      coverage.deploymentGet,
      coverage.deploymentPatch,
      'Deployment',
    );
    return;
  }

  if (resource === 'statefulsets') {
    validateNamedWorkloadRule(
      apiGroups,
      resourceNames,
      verbs,
      STATEFULSETS,
      issues,
      rulePath,
      coverage.statefulSetGet,
      coverage.statefulSetPatch,
      'StatefulSet',
    );
    return;
  }

  if (resource === 'events') {
    validateEventsRule(apiGroups, resourceNames, verbs, issues, rulePath);
    return;
  }

  issues.push(
    issue(
      rulePath,
      'unexpected-resource',
      `Resource ${resource} is outside the runtime-config-controller RBAC lane`,
    ),
  );
}

function validateConfigMapRule(apiGroups, resourceNames, verbs, issues, rulePath, coverage) {
  requireOnlyValues(apiGroups, [''], issues, rulePath, 'apiGroups');

  if (verbs.includes('create')) {
    if (verbs.length !== 1) {
      issues.push(
        issue(
          rulePath,
          'mixed-configmap-create-verbs',
          'ConfigMap create must be isolated in a create-only rule',
        ),
      );
    }
    if (resourceNames.length > 0) {
      issues.push(
        issue(
          rulePath,
          'named-configmap-create',
          'Kubernetes does not authorize ConfigMap create by resourceNames; keep create broad and create-only',
        ),
      );
    }
    return;
  }
  requireNonEmptyResourceNames(resourceNames, issues, rulePath, 'ConfigMap');

  for (const name of resourceNames) {
    if (!READABLE_CONFIG_MAPS.includes(name)) {
      issues.push(
        issue(
          rulePath,
          'unexpected-configmap-name',
          `ConfigMap/${name} is outside request/status/generated runtime config surfaces`,
        ),
      );
    }
  }

  for (const verb of verbs) {
    if (!['get', 'update', 'patch'].includes(verb)) {
      issues.push(
        issue(rulePath, 'unexpected-configmap-verb', `ConfigMap verb ${verb} is not allowed`),
      );
      continue;
    }

    if (verb === 'get') {
      addAllowedNames(coverage.configMapGet, resourceNames, READABLE_CONFIG_MAPS);
      continue;
    }

    for (const name of resourceNames) {
      if (!WRITABLE_CONFIG_MAPS.includes(name)) {
        issues.push(
          issue(
            rulePath,
            'non-writable-configmap',
            `ConfigMap/${name} must not be writable by runtime-config-controller`,
          ),
        );
      }
    }

    if (verb === 'update') {
      addAllowedNames(coverage.configMapUpdate, resourceNames, WRITABLE_CONFIG_MAPS);
    }
    if (verb === 'patch') {
      addAllowedNames(coverage.configMapPatch, resourceNames, WRITABLE_CONFIG_MAPS);
    }
  }
}

function validateNamedWorkloadRule(
  apiGroups,
  resourceNames,
  verbs,
  allowedNames,
  issues,
  rulePath,
  getCoverage,
  patchCoverage,
  kindLabel,
) {
  requireOnlyValues(apiGroups, ['apps'], issues, rulePath, 'apiGroups');
  requireNonEmptyResourceNames(resourceNames, issues, rulePath, kindLabel);

  for (const name of resourceNames) {
    if (!allowedNames.includes(name)) {
      issues.push(
        issue(
          rulePath,
          'unexpected-workload-name',
          `${kindLabel}/${name} is outside the runtime-config-controller owned workload set`,
        ),
      );
    }
  }

  for (const verb of verbs) {
    if (!['get', 'patch'].includes(verb)) {
      issues.push(
        issue(rulePath, 'unexpected-workload-verb', `${kindLabel} verb ${verb} is not allowed`),
      );
      continue;
    }
    if (verb === 'get') addAllowedNames(getCoverage, resourceNames, allowedNames);
    if (verb === 'patch') addAllowedNames(patchCoverage, resourceNames, allowedNames);
  }
}

function validateEventsRule(apiGroups, resourceNames, verbs, issues, rulePath) {
  requireOnlyValues(apiGroups, ['', 'events.k8s.io'], issues, rulePath, 'apiGroups');
  if (resourceNames.length > 0) {
    issues.push(
      issue(
        rulePath,
        'events-resource-names',
        'Events are write-only telemetry and must not name individual resources',
      ),
    );
  }
  for (const verb of verbs) {
    if (!['create', 'patch'].includes(verb)) {
      issues.push(issue(rulePath, 'unexpected-events-verb', `Events verb ${verb} is not allowed`));
    }
  }
}

function requireCoverage(observed, expected, issues, label) {
  for (const expectedName of expected) {
    if (!observed.has(expectedName)) {
      issues.push(
        issue(
          'Role/runtime-config-controller',
          'missing-rbac-coverage',
          `Role must allow ${label}: ${expectedName}`,
        ),
      );
    }
  }
}

function requireOnlyValues(values, allowed, issues, rulePath, field) {
  for (const value of values) {
    if (!allowed.includes(value)) {
      issues.push(
        issue(
          rulePath,
          'unexpected-rbac-field-value',
          `${field} value ${value} is not allowed; expected only ${allowed.join(', ')}`,
        ),
      );
    }
  }
}

function requireNonEmptyResourceNames(resourceNames, issues, rulePath, kindLabel) {
  if (resourceNames.length === 0) {
    issues.push(
      issue(
        rulePath,
        'missing-resource-names',
        `${kindLabel} rules must use resourceNames to stay limited to named runtime-config objects`,
      ),
    );
  }
}

function addAllowedNames(target, names, allowedNames) {
  for (const name of names) {
    if (allowedNames.includes(name)) {
      target.add(name);
    }
  }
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

function printHumanResult(result) {
  if (result.valid) {
    console.log('OK runtime-config-controller RBAC is namespaced and limited');
    console.log(`ConfigMaps: ${result.summary.configMapNames.join(', ')}`);
    return;
  }

  console.error('FAIL runtime-config-controller RBAC validation');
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
  const result = await validateRuntimeConfigControllerRbac({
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
