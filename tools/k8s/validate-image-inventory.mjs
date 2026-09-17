#!/usr/bin/env node
import fs from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultRepoRoot = path.resolve(__dirname, '..', '..');
const defaultInventoryPath = path.join(defaultRepoRoot, 'docs', 'k8s-image-build-inventory.md');

const WORKLOAD_KINDS = new Set(['Deployment', 'StatefulSet', 'DaemonSet', 'Job', 'CronJob']);
const PHASE_SCAFFOLD_TAG = ':phase-1-scaffold';

const workspaceByImage = new Map([
  ['alerts-service', 'services/alerts'],
  ['analytics-service', 'services/analytics'],
  ['api-gateway', 'services/api-gateway'],
  ['cloud-processor', 'services/cloud-processor'],
  ['device-identity-service', 'services/device-identity'],
  ['forensics-service', 'services/forensics'],
  ['integration-dispatcher', 'services/integration-dispatcher'],
  ['live-transcoder', 'services/live-transcoder'],
  ['mqtt-bridge', 'services/mqtt-bridge'],
  ['mobile-experience-service', 'services/mobile-experience'],
  ['operations-ledger-service', 'services/operations-ledger'],
  ['recordings-service', 'services/recordings'],
  ['reports-service', 'services/reports'],
  ['runtime-config-controller', 'services/runtime-config-controller'],
  ['signaling', 'services/signaling'],
  ['tenancy-service', 'services/tenancy'],
  ['topology-service', 'services/topology'],
  ['watchlist-service', 'services/watchlist'],
  ['web', 'apps/web'],
]);

const externalByImage = new Map([
  ['bluenviron/mediamtx', 'external: bluenviron/mediamtx'],
  ['clamav/clamav', 'external: clamav/clamav'],
  ['coturn/coturn', 'external: coturn/coturn'],
  [
    'gcr.io/cloud-sql-connectors/cloud-sql-proxy',
    'external: gcr.io/cloud-sql-connectors/cloud-sql-proxy',
  ],
  ['quay.io/keycloak/keycloak', 'external: quay.io/keycloak/keycloak'],
  ['vernemq/vernemq', 'external: vernemq/vernemq'],
]);

const localSmokeFakeWorkloads = new Set([
  workloadKey(
    'Deployment',
    'api-gateway-core',
    'deploy/k8s/base/platform-core/api-gateway-core/deployment.yaml',
  ),
  workloadKey('Deployment', 'keycloak', 'deploy/k8s/base/platform-core/keycloak/deployment.yaml'),
  workloadKey(
    'Deployment',
    'runtime-config-controller',
    'deploy/k8s/base/runtime-config-controller/deployment.yaml',
  ),
  workloadKey(
    'Deployment',
    'topology-service',
    'deploy/k8s/base/platform-core/topology-service/deployment.yaml',
  ),
  workloadKey('Deployment', 'web', 'deploy/k8s/base/platform-core/web/deployment.yaml'),
]);

export async function collectK8sImageInventory(repoRoot = defaultRepoRoot) {
  const deployRoot = path.join(repoRoot, 'deploy', 'k8s');
  const manifestPaths = await listYamlFiles(deployRoot);
  const entries = [];

  for (const manifestPath of manifestPaths) {
    const raw = (await fs.readFile(manifestPath, 'utf8')).replace(/^\uFEFF/, '');
    const relativeManifestPath = normalizePath(path.relative(repoRoot, manifestPath));

    for (const documentText of splitYamlDocuments(raw)) {
      const kind = readTopLevelField(documentText, 'kind');
      if (!WORKLOAD_KINDS.has(kind)) {
        continue;
      }

      const name = readMetadataField(documentText, 'name');
      const namespace = readMetadataField(documentText, 'namespace');
      const images = readImages(documentText);

      for (const image of images) {
        entries.push({
          kind,
          name,
          namespace,
          manifestPath: relativeManifestPath,
          image,
          ...resolveBuildMetadata(repoRoot, image),
          localSmokeFakeImage: localSmokeFakeWorkloads.has(
            workloadKey(kind, name, relativeManifestPath),
          ),
          realImageMissing: isRealImageMissing(image),
        });
      }
    }
  }

  return entries.sort((left, right) => {
    return (
      left.manifestPath.localeCompare(right.manifestPath) ||
      left.kind.localeCompare(right.kind) ||
      left.name.localeCompare(right.name) ||
      left.image.localeCompare(right.image)
    );
  });
}

export function validateInventoryDocument(markdown, inventory) {
  const issues = [];
  const rows = markdown
    .split(/\r?\n/)
    .map(parseMarkdownRow)
    .filter((cells) => cells.length > 0);

  for (const entry of inventory) {
    const rowLabel = `${entry.kind}/${entry.name}`;
    const expectedValues = [
      rowLabel,
      entry.manifestPath,
      entry.image,
      entry.localSmokeFakeImage ? 'yes' : 'no',
      entry.realImageMissing ? 'yes' : 'no',
    ];

    const matched = rows.some((cells) => expectedValues.every((value) => cells.includes(value)));
    if (!matched) {
      issues.push(`missing complete row for ${rowLabel} at ${entry.manifestPath}`);
    }
  }

  return issues;
}

async function main() {
  const args = process.argv.slice(2);
  const jsonOutput = args.includes('--json');
  const inventoryPathArg = args.find((arg) => arg !== '--json');
  const inventoryPath = inventoryPathArg
    ? path.resolve(process.cwd(), inventoryPathArg)
    : defaultInventoryPath;

  const inventory = await collectK8sImageInventory(defaultRepoRoot);

  if (jsonOutput) {
    console.log(JSON.stringify(inventory, null, 2));
    return;
  }

  let markdown;
  try {
    markdown = await fs.readFile(inventoryPath, 'utf8');
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    console.error(`FAIL image inventory validation: unable to read ${inventoryPath}: ${cause}`);
    process.exitCode = 1;
    return;
  }

  const issues = validateInventoryDocument(markdown, inventory);
  if (issues.length > 0) {
    console.error('FAIL image inventory validation');
    for (const issue of issues) {
      console.error(`- ${issue}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(`PASS image inventory validation (${inventory.length} workload image entries)`);
}

async function listYamlFiles(rootDir) {
  const results = [];

  async function walk(currentDir) {
    const entries = await fs.readdir(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const entryPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        await walk(entryPath);
        continue;
      }

      if (/\.ya?ml$/i.test(entry.name)) {
        results.push(entryPath);
      }
    }
  }

  await walk(rootDir);
  return results.sort();
}

function splitYamlDocuments(raw) {
  return raw
    .replace(/\r\n/g, '\n')
    .split(/^---\s*$/m)
    .map((documentText) => documentText.trim())
    .filter(Boolean);
}

function readTopLevelField(text, field) {
  const match = new RegExp(`^${escapeRegExp(field)}:\\s*(.+?)\\s*$`, 'm').exec(text);
  return match?.[1] ?? '';
}

function readMetadataField(text, field) {
  let inMetadata = false;
  const pattern = new RegExp(`^  ${escapeRegExp(field)}:\\s*(.+?)\\s*$`);

  for (const line of text.split('\n')) {
    if (line === 'metadata:') {
      inMetadata = true;
      continue;
    }

    if (!inMetadata) {
      continue;
    }

    if (/^\S/.test(line)) {
      break;
    }

    const match = pattern.exec(line);
    if (match) {
      return match[1];
    }
  }

  return '';
}

function readImages(text) {
  return [...text.matchAll(/^\s*image:\s*(\S+)\s*$/gm)].map((match) => match[1]);
}

function resolveBuildMetadata(repoRoot, image) {
  const imageName = imageBaseName(image);
  const workspacePath = workspaceByImage.get(imageName);
  if (workspacePath) {
    return workspaceMetadata(repoRoot, workspacePath);
  }

  const externalPackageName = externalByImage.get(imageName);
  if (externalPackageName) {
    return {
      packageName: externalPackageName,
      dockerfilePath: 'n/a',
      buildCommand: 'n/a',
    };
  }

  return {
    packageName: `missing service: ${imageName}`,
    dockerfilePath: 'missing',
    buildCommand: 'unknown',
  };
}

function workspaceMetadata(repoRoot, workspacePath) {
  const packageJsonPath = path.join(repoRoot, workspacePath, 'package.json');
  const dockerfilePath = path.join(repoRoot, workspacePath, 'Dockerfile');
  let packageName = workspacePath;
  let buildCommand = existsSync(dockerfilePath)
    ? `docker build -f ${normalizePath(path.join(workspacePath, 'Dockerfile'))} .`
    : 'unknown';

  if (existsSync(packageJsonPath)) {
    const packageJson = JSON.parse(stripBomSync(packageJsonPath));
    packageName = packageJson.name ?? workspacePath;
    if (packageJson.scripts?.build) {
      buildCommand = `pnpm --filter ${packageName} run build`;
    }
  }

  return {
    packageName,
    dockerfilePath: existsSync(dockerfilePath)
      ? normalizePath(path.relative(repoRoot, dockerfilePath))
      : 'missing',
    buildCommand,
  };
}

function stripBomSync(filePath) {
  return String(readFileSync(filePath, 'utf8')).replace(/^\uFEFF/, '');
}

function isRealImageMissing(image) {
  return image.includes(PHASE_SCAFFOLD_TAG);
}

function imageBaseName(image) {
  const withoutDigest = image.replace(/@sha256:[a-f0-9]+$/i, '');
  const lastSlash = withoutDigest.lastIndexOf('/');
  const lastColon = withoutDigest.lastIndexOf(':');
  if (lastColon > lastSlash) {
    return withoutDigest.slice(0, lastColon);
  }

  return withoutDigest;
}

function workloadKey(kind, name, manifestPath) {
  return `${kind}|${name}|${manifestPath}`;
}

function normalizePath(value) {
  return value.replaceAll(path.sep, '/');
}

function parseMarkdownRow(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) {
    return [];
  }

  return trimmed
    .slice(1, -1)
    .split('|')
    .map((cell) => cell.trim().replace(/^`|`$/g, ''));
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.stack : String(error));
    process.exitCode = 1;
  });
}
