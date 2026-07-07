#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultRepoRoot = path.resolve(__dirname, '..', '..');

export const VM_HELPER_CLASSIFICATIONS = [
  {
    name: 'web-tls',
    classification: 'eliminated/replaced by platform primitive',
    gkeDecision: 'Use Kubernetes Service plus ingress or gateway TLS.',
  },
  {
    name: 'api-gateway-core-tls',
    classification: 'eliminated/replaced by platform primitive',
    gkeDecision: 'Use Kubernetes Service plus ingress or gateway TLS.',
  },
  {
    name: 'api-gateway-alerts-tls',
    classification: 'eliminated/replaced by platform primitive',
    gkeDecision: 'Use Kubernetes Service plus ingress or gateway TLS.',
  },
  {
    name: 'mqtt-bridge-tls',
    classification: 'eliminated/replaced by platform primitive',
    gkeDecision: 'Use service mesh, gateway, cert-manager, or Secret Manager delivered TLS.',
  },
  {
    name: 'runtime-config-refresher',
    classification: 'eliminated/replaced by platform primitive',
    gkeDecision: 'Replace with runtime-config-controller and Kubernetes API reconciliation.',
  },
  {
    name: 'internal-http-pki-init',
    classification: 'eliminated/replaced by platform primitive',
    gkeDecision: 'Use cert-manager, Secret Manager, external-secrets, or controlled certificate bootstrap.',
  },
  {
    name: 'mqtt-pki-init',
    classification: 'eliminated/replaced by platform primitive',
    gkeDecision: 'Use approved device/service-client CA provisioning and secret delivery.',
  },
  {
    name: 'webrtc-pki-init',
    classification: 'eliminated/replaced by platform primitive',
    gkeDecision: 'Use certificate lifecycle management and Kubernetes secret delivery.',
  },
  {
    name: 'demo-access-bootstrap',
    classification: 'dev/test-only overlay',
    gkeDecision: 'Allow only dev/demo bootstrap jobs, never base or production manifests.',
  },
  {
    name: 'keycloak-demo-user-bootstrap',
    classification: 'dev/test-only overlay',
    gkeDecision: 'Allow only dev/demo bootstrap jobs, never base or production manifests.',
  },
  {
    name: 'forensics-mock-processor',
    classification: 'dev/test-only overlay',
    gkeDecision: 'Allow only test/stage proof environments, never base or production manifests.',
  },
];

export const SPECIAL_WORKLOAD_CLASSIFICATIONS = [
  {
    name: 'forensics-migrate',
    classification: 'Kubernetes Job or CI/CD migration step',
    gkeDecision: 'Run as a controlled migration job or release pipeline step, not as a Deployment.',
  },
  {
    name: 'integration-dispatcher',
    classification: 'real GKE workload',
    gkeDecision: 'Keep as an optional worker with ServicePack or shared-worker ownership.',
  },
];

const DEFAULT_SCAN_ROOTS = ['deploy/k8s', 'rendered/k8s'];
const MANIFEST_EXTENSIONS = new Set(['.yaml', '.yml', '.json']);

export async function validateVmHelperElimination(options = {}) {
  const repoRoot = options.repoRoot ?? defaultRepoRoot;
  const files = options.files ?? (await collectManifestFiles(repoRoot, options.roots ?? DEFAULT_SCAN_ROOTS));
  const docText =
    options.docText ??
    (await readOptionalFile(path.join(repoRoot, 'docs', 'gke-vm-helper-container-elimination.md')));

  const checked = [];
  const skipped = [];
  const blocked = [];
  const failed = [];

  const enforcedFiles = files.filter((file) => isEnforcedPath(file.path));
  const nonEnforcedFiles = files.filter((file) => !isEnforcedPath(file.path));

  checked.push({
    name: 'manifest scan scope',
    detail: `${files.length} files scanned under deploy/k8s and rendered/k8s`,
  });
  checked.push({
    name: 'base and production enforcement scope',
    detail: `${enforcedFiles.length} files checked as base or production manifests`,
  });

  if (nonEnforcedFiles.length > 0) {
    skipped.push({
      name: 'dev/test/non-production manifests',
      detail: `${nonEnforcedFiles.length} files scanned but not enforced as base or production`,
    });
  }

  for (const rule of VM_HELPER_CLASSIFICATIONS) {
    const forbiddenFindings = findTokenInFiles(enforcedFiles, rule.name);
    if (forbiddenFindings.length > 0) {
      for (const finding of forbiddenFindings) {
        failed.push({
          name: rule.name,
          reason: `${finding.path}:${finding.line} contains forbidden VM helper ${rule.name}; ${rule.gkeDecision}`,
        });
      }
      continue;
    }

    checked.push({
      name: rule.name,
      detail: `${rule.classification}; absent from base/production manifests`,
    });

    const nonProductionFindings = findTokenInFiles(nonEnforcedFiles, rule.name);
    if (nonProductionFindings.length > 0) {
      skipped.push({
        name: rule.name,
        detail: `${nonProductionFindings.length} non-production reference(s) allowed only outside base/prod`,
      });
    }
  }

  const resources = files.flatMap((file) => collectK8sResources(file));
  const forensicsMigrateDeployments = resources.filter(
    (resource) => resource.name === 'forensics-migrate' && resource.kind === 'Deployment',
  );
  const forensicsMigrateJobs = resources.filter(
    (resource) =>
      resource.name === 'forensics-migrate' &&
      ['Job', 'CronJob'].includes(resource.kind),
  );

  if (forensicsMigrateDeployments.length > 0) {
    for (const resource of forensicsMigrateDeployments) {
      failed.push({
        name: 'forensics-migrate',
        reason: `${resource.path}:${resource.line} renders forensics-migrate as Deployment; use Job or CI/CD migration step`,
      });
    }
  } else if (forensicsMigrateJobs.length > 0) {
    checked.push({
      name: 'forensics-migrate',
      detail: `${forensicsMigrateJobs.length} Kubernetes Job/CronJob resource(s) found; no Deployment found`,
    });
  } else if (/forensics-migrate/i.test(docText) && /CI\/CD migration step|pipeline step/i.test(docText)) {
    checked.push({
      name: 'forensics-migrate',
      detail: 'documented as CI/CD migration step or future Kubernetes Job; no Deployment found',
    });
  } else {
    blocked.push({
      name: 'forensics-migrate',
      reason: 'no Kubernetes Job found and CI/CD migration-step handling is not documented',
    });
  }

  const integrationDispatcherServicePackRefs = findServicePackReferences(files, 'integration-dispatcher');
  if (integrationDispatcherServicePackRefs.length > 0) {
    checked.push({
      name: 'integration-dispatcher',
      detail: `real worker with ServicePack ownership in ${integrationDispatcherServicePackRefs.join(', ')}`,
    });
  } else if (/integration-dispatcher/i.test(docText) && /ServicePack|shared-worker/i.test(docText)) {
    blocked.push({
      name: 'integration-dispatcher',
      reason: 'real worker documented, but ServicePack/shared-worker manifest ownership still needs a follow-up lane',
    });
  } else {
    blocked.push({
      name: 'integration-dispatcher',
      reason: 'real worker lacks ServicePack or shared-worker ownership decision',
    });
  }

  const status = failed.length > 0 ? 'FAIL' : blocked.length > 0 ? 'BLOCKED' : 'PASS';
  return {
    status,
    checked,
    skipped,
    blocked,
    failed,
    classifications: [...VM_HELPER_CLASSIFICATIONS, ...SPECIAL_WORKLOAD_CLASSIFICATIONS],
  };
}

export async function collectManifestFiles(repoRoot, roots = DEFAULT_SCAN_ROOTS) {
  const files = [];

  for (const root of roots) {
    const rootPath = path.join(repoRoot, root);
    if (!(await pathExists(rootPath))) {
      continue;
    }

    await walkManifestFiles(rootPath, async (filePath) => {
      const relativePath = toRepoPath(repoRoot, filePath);
      files.push({
        path: relativePath,
        text: await fs.readFile(filePath, 'utf8'),
      });
    });
  }

  return files.sort((left, right) => left.path.localeCompare(right.path));
}

export function isEnforcedPath(filePath) {
  const normalized = toPosix(filePath);
  return (
    normalized.startsWith('deploy/k8s/base/') ||
    normalized.startsWith('rendered/k8s/prod/') ||
    /\/prod(?:\/|\.ya?ml$)/.test(normalized)
  );
}

export function collectK8sResources(file) {
  if (!/\.(ya?ml)$/i.test(file.path)) {
    return [];
  }

  const resources = [];
  const lines = file.text.split(/\r?\n/);
  let documentStart = 0;

  for (let index = 0; index <= lines.length; index += 1) {
    if (index !== lines.length && !/^---\s*$/.test(lines[index])) {
      continue;
    }

    const documentLines = lines.slice(documentStart, index);
    const resource = parseResourceDocument(documentLines, documentStart + 1, file.path);
    if (resource) {
      resources.push(resource);
    }
    documentStart = index + 1;
  }

  return resources;
}

function parseResourceDocument(lines, firstLine, filePath) {
  const kindIndex = lines.findIndex((line) => /^kind:\s*["']?([^"'\s#]+)["']?\s*(?:#.*)?$/.test(line));
  if (kindIndex === -1) {
    return null;
  }

  const kind = /^kind:\s*["']?([^"'\s#]+)["']?\s*(?:#.*)?$/.exec(lines[kindIndex])?.[1];
  const metadataIndex = lines.findIndex((line) => /^metadata:\s*(?:#.*)?$/.test(line));
  if (!kind || metadataIndex === -1) {
    return null;
  }

  for (let index = metadataIndex + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^\S/.test(line) && line.trim() !== '') {
      break;
    }

    const name = /^\s{2}name:\s*["']?([^"'\s#]+)["']?\s*(?:#.*)?$/.exec(line)?.[1];
    if (name) {
      return {
        kind,
        name,
        path: filePath,
        line: firstLine + index,
      };
    }
  }

  return null;
}

function findTokenInFiles(files, token) {
  const findings = [];
  const tokenPattern = tokenRegex(token);

  for (const file of files) {
    const lines = file.text.split(/\r?\n/);
    for (const [index, line] of lines.entries()) {
      if (tokenPattern.test(line)) {
        findings.push({
          path: file.path,
          line: index + 1,
          text: line,
        });
      }
    }
  }

  return findings;
}

function findServicePackReferences(files, serviceName) {
  const references = [];
  const servicePackFiles = files.filter((file) => /(?:^|\/)service-pack\.ya?ml$/i.test(toPosix(file.path)));
  const tokenPattern = tokenRegex(serviceName);

  for (const file of servicePackFiles) {
    if (tokenPattern.test(file.text)) {
      references.push(file.path);
    }
  }

  return references.sort();
}

async function walkManifestFiles(dir, onFile) {
  const entries = await fs.readdir(dir, { withFileTypes: true });

  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walkManifestFiles(entryPath, onFile);
      continue;
    }

    if (entry.isFile() && MANIFEST_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      await onFile(entryPath);
    }
  }
}

function tokenRegex(token) {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Za-z0-9_-])${escaped}([^A-Za-z0-9_-]|$)`, 'i');
}

async function pathExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function readOptionalFile(filePath) {
  try {
    return await fs.readFile(filePath, 'utf8');
  } catch {
    return '';
  }
}

function toRepoPath(repoRoot, filePath) {
  return toPosix(path.relative(repoRoot, filePath));
}

function toPosix(value) {
  return value.split(path.sep).join('/');
}

async function main() {
  const result = await validateVmHelperElimination();
  const summary = `${result.status} VM helper elimination gate`;
  const counts = `checked: ${result.checked.length}; skipped: ${result.skipped.length}; blocked: ${result.blocked.length}; failed: ${result.failed.length}`;

  const lines = [summary, counts, '', '## Classification'];
  for (const item of result.classifications) {
    lines.push(`- ${item.name}: ${item.classification}; ${item.gkeDecision}`);
  }

  lines.push('', '## Checked');
  for (const item of result.checked) {
    lines.push(`- PASS: ${item.name} -- ${item.detail}`);
  }

  if (result.skipped.length > 0) {
    lines.push('', '## Skipped');
    for (const item of result.skipped) {
      lines.push(`- SKIPPED: ${item.name} -- ${item.detail}`);
    }
  }

  if (result.blocked.length > 0) {
    lines.push('', '## Blocked');
    for (const item of result.blocked) {
      lines.push(`- BLOCKED: ${item.name} -- ${item.reason}`);
    }
  }

  if (result.failed.length > 0) {
    lines.push('', '## Failed');
    for (const item of result.failed) {
      lines.push(`- FAIL: ${item.name} -- ${item.reason}`);
    }
  }

  console.log(lines.join('\n'));
  if (result.status === 'FAIL') {
    process.exitCode = 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
