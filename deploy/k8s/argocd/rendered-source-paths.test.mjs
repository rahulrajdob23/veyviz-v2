import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const placeholderRepoUrl = 'https://git.example.invalid/veyviz/veyviz-hub.git';

test('environment root apps consume environment overlays and rendered environment outputs', async () => {
  for (const environment of ['dev', 'stage', 'prod']) {
    const app = await readText(`deploy/k8s/argocd/root-apps/${environment}.yaml`);
    const paths = getSourcePaths(app);

    assert.deepEqual(paths, [`deploy/k8s/overlays/env/${environment}`, `rendered/k8s/${environment}`]);
    await assertKustomizationPathsExist(paths);
    assertAllSourcesAreScaffoldSafe(app);
  }
});

test('cell ApplicationSet maps each environment cell to its rendered cell entrypoint', async () => {
  const appSet = await readText('deploy/k8s/argocd/applicationsets/cells.yaml');
  const templatePaths = getSourcePaths(appSet);

  assert.deepEqual(templatePaths, ['{{.sourcePath}}', '{{.renderedSourcePath}}']);

  const elements = getListElements(appSet);
  for (const element of elements) {
    assert.equal(element.renderedSourcePath, `rendered/k8s/${element.environment}/${element.cell}`);
    await assertKustomizationPathsExist([element.sourcePath, element.renderedSourcePath]);
  }

  assertAllSourcesAreScaffoldSafe(appSet);
});

test('tenant ApplicationSet source paths match rendered gitOps metadata', async () => {
  const appSet = await readText('deploy/k8s/argocd/applicationsets/tenants.yaml');
  const templatePaths = getSourcePaths(appSet);

  assert.deepEqual(templatePaths, ['{{.sourcePath}}', '{{.renderedSourcePath}}']);

  const elements = getListElements(appSet);
  for (const element of elements) {
    const envCell = await readJson(`${element.renderedSourcePath}/env-cell-selection.json`);
    const overlay = await readText(`${element.sourcePath}/kustomization.yaml`);

    assert.equal(envCell.spec.gitOps.renderedPath, element.renderedSourcePath);
    assert.equal(envCell.spec.gitOps.tenantOverlayPath, element.sourcePath);
    assert.equal(getYamlValue(overlay, 'veyviz.io/rendered-output'), element.renderedSourcePath);
    await assertKustomizationPathsExist([element.sourcePath, element.renderedSourcePath]);
  }

  assertAllSourcesAreScaffoldSafe(appSet);
});

function getListElements(contents) {
  const elements = [];
  let current;

  for (const line of contents.split(/\r?\n/)) {
    const firstKey = line.match(/^\s{10}- ([A-Za-z0-9]+):\s*(.+)$/);
    if (firstKey) {
      current = {};
      elements.push(current);
      current[firstKey[1]] = stripYamlValue(firstKey[2]);
      continue;
    }

    const nextKey = line.match(/^\s{12}([A-Za-z0-9]+):\s*(.+)$/);
    if (current && nextKey) {
      current[nextKey[1]] = stripYamlValue(nextKey[2]);
    }
  }

  return elements;
}

function getSourcePaths(contents) {
  return matchYamlValues(contents, 'path');
}

async function assertKustomizationPathsExist(paths) {
  for (const sourcePath of paths) {
    await fs.access(resolveRepoPath(sourcePath, 'kustomization.yaml'));
  }
}

function assertAllSourcesAreScaffoldSafe(contents) {
  const repoUrls = matchYamlValues(contents, 'repoURL');
  const targetRevisions = matchYamlValues(contents, 'targetRevision');
  const destinationServers = matchYamlValues(contents, 'server');

  assert.ok(repoUrls.length > 0, 'expected at least one repoURL');
  assert.deepEqual(repoUrls, Array.from({ length: repoUrls.length }, () => placeholderRepoUrl));
  assert.deepEqual(targetRevisions, Array.from({ length: targetRevisions.length }, () => 'HEAD'));
  assert.deepEqual(
    destinationServers,
    Array.from({ length: destinationServers.length }, () => 'https://kubernetes.default.svc'),
  );
}

async function readText(repoPath) {
  return fs.readFile(resolveRepoPath(repoPath), 'utf8');
}

async function readJson(repoPath) {
  return JSON.parse(await fs.readFile(resolveRepoPath(repoPath), 'utf8'));
}

function resolveRepoPath(...segments) {
  return path.join(repoRoot, ...segments.flatMap((segment) => segment.split('/')));
}

function matchYamlValues(contents, key) {
  const pattern = new RegExp(`^\\s+(?:-\\s+)?${escapeRegExp(key)}:\\s*(.+)$`, 'gm');
  return Array.from(contents.matchAll(pattern), (match) => stripYamlValue(match[1]));
}

function getYamlValue(contents, key) {
  const values = matchYamlValues(contents, key);
  assert.equal(values.length, 1, `expected exactly one YAML value for ${key}`);
  return values[0];
}

function stripYamlValue(value) {
  return value.trim().replace(/^"|"$/g, '');
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
