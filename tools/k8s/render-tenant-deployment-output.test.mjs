import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('renders shared tenant file outputs from tenant and stage env selection', async () => {
  const outDir = await makeTempOutputDir();

  await runRenderer(outDir, 'deploy/k8s/profiles/tenants/demo-shared.yaml');

  const renderedDir = path.join(outDir, 'stage', 'shared', 'demo');
  assert.deepEqual(await listRenderedFiles(renderedDir), [
    'capability-decisions.json',
    'env-cell-selection.json',
    'kustomization.yaml',
    'menu-projection.compat.json',
    'service-pack-decisions.json',
  ]);

  const capabilities = await readRenderedJson(renderedDir, 'capability-decisions.json');
  assert.equal(capabilities.kind, 'TenantCapabilityDecisions');
  assert.equal(capabilities.metadata.name, 'demo-shared-capability-decisions');
  assert.equal(capabilities.metadata.labels['gitops.veyviz.com/environment'], 'stage');
  assert.equal(capabilities.metadata.labels['gitops.veyviz.com/cell'], 'shared');
  assert.deepEqual(capabilities.spec.enabledCapabilityIds, [
    'platform-core',
    'dashboard',
    'alerts',
    'analytics',
  ]);
  assert.deepEqual(capabilities.spec.disabledCapabilityIds, ['forensics']);

  const servicePacks = await readRenderedJson(renderedDir, 'service-pack-decisions.json');
  assert.equal(servicePacks.kind, 'TenantServicePackDecisions');
  assert.equal(findById(servicePacks.spec.servicePacks, 'dashboard').state, 'shared-reference');
  assert.equal(findById(servicePacks.spec.servicePacks, 'dashboard').placement, 'shared');
  assert.equal(findById(servicePacks.spec.servicePacks, 'forensics').state, 'omitted');

  const menuProjection = await readRenderedJson(renderedDir, 'menu-projection.compat.json');
  assert.equal(menuProjection.kind, 'TenantMenuProjectionCompatibility');
  assert.deepEqual(menuProjection.spec.compatibility.visibleMenuIds, [
    'appShell',
    'health',
    'dashboard',
    'alerts',
    'analytics',
  ]);
  assert.equal(menuProjection.spec.compatibility.legacyMenuVisibility.forensics, undefined);

  const envCell = await readRenderedJson(renderedDir, 'env-cell-selection.json');
  assert.equal(envCell.kind, 'TenantEnvCellSelection');
  assert.equal(envCell.spec.environment.name, 'stage');
  assert.equal(envCell.spec.environment.gcp.projectId, 'veyviz-stage-placeholder');
  assert.equal(envCell.spec.cell.cellRef, 'shared');
  assert.equal(envCell.spec.cell.namespace, 'veyviz-stage-shared');
  assert.equal(envCell.spec.gitOps.renderedPath, 'rendered/k8s/stage/shared/demo');
});

test('renders premium-cell tenant file outputs from tenant and prod env selection', async () => {
  const outDir = await makeTempOutputDir();

  await runRenderer(outDir, 'deploy/k8s/profiles/tenants/acme-premium-cell.yaml');

  const renderedDir = path.join(outDir, 'prod', 'premium-cell', 'acme');
  assert.deepEqual(await listRenderedFiles(renderedDir), [
    'capability-decisions.json',
    'env-cell-selection.json',
    'kustomization.yaml',
    'menu-projection.compat.json',
    'service-pack-decisions.json',
  ]);

  const capabilities = await readRenderedJson(renderedDir, 'capability-decisions.json');
  assert.equal(capabilities.metadata.labels['gitops.veyviz.com/environment'], 'prod');
  assert.equal(capabilities.metadata.labels['gitops.veyviz.com/cell'], 'premium-cell');
  assert.deepEqual(capabilities.spec.enabledCapabilityIds, [
    'platform-core',
    'live-video',
    'recordings',
    'lnpr',
    'external-ingest',
  ]);
  assert.deepEqual(capabilities.spec.disabledCapabilityIds, ['reports']);

  const servicePacks = await readRenderedJson(renderedDir, 'service-pack-decisions.json');
  assert.equal(findById(servicePacks.spec.servicePacks, 'lnpr').state, 'deployed');
  assert.equal(findById(servicePacks.spec.servicePacks, 'lnpr').placement, 'tenant-dedicated');
  assert.equal(
    findById(servicePacks.spec.servicePacks, 'external-ingest').renderMode,
    'tenant-dedicated-deployment',
  );
  assert.equal(findById(servicePacks.spec.servicePacks, 'reports').state, 'omitted');

  const menuProjection = await readRenderedJson(renderedDir, 'menu-projection.compat.json');
  assert.deepEqual(menuProjection.spec.compatibility.visibleMenuIds, [
    'appShell',
    'health',
    'live',
    'recordings',
    'lnpr',
  ]);
  assert.deepEqual(
    menuProjection.spec.compatibility.routes.map((route) => route.route),
    [
      '/login',
      '/api/healthz',
      '/live',
      '/recordings',
      '/lnpr',
      '/settings/lnpr',
      '/ingest-api',
      '/ingest-bootstrap',
    ],
  );

  const envCell = await readRenderedJson(renderedDir, 'env-cell-selection.json');
  assert.equal(envCell.spec.environment.name, 'prod');
  assert.equal(envCell.spec.environment.gcp.projectId, 'veyviz-prod-placeholder');
  assert.equal(envCell.spec.cell.cellRef, 'premium-cell');
  assert.equal(envCell.spec.cell.staticExternalIpRef, 'acme-control-plane-ip');
  assert.equal(envCell.spec.gitOps.argoApplicationName, 'veyviz-prod-acme-premium-cell');
});

test('renders deterministic bytes for repeated example runs', async () => {
  const firstOutDir = await makeTempOutputDir();
  const secondOutDir = await makeTempOutputDir();

  await runRenderer(
    firstOutDir,
    'deploy/k8s/profiles/tenants/demo-shared.yaml',
    'deploy/k8s/profiles/tenants/acme-premium-cell.yaml',
  );
  await runRenderer(
    secondOutDir,
    'deploy/k8s/profiles/tenants/demo-shared.yaml',
    'deploy/k8s/profiles/tenants/acme-premium-cell.yaml',
  );

  assert.deepEqual(await readOutputTree(firstOutDir), await readOutputTree(secondOutDir));
});

test('renders placeholder-safe sample project and host values', async () => {
  const outDir = await makeTempOutputDir();

  await runRenderer(
    outDir,
    'deploy/k8s/profiles/tenants/demo-shared.yaml',
    'deploy/k8s/profiles/tenants/acme-premium-cell.yaml',
  );

  assertRenderedTreeIsPlaceholderSafe(await readOutputTree(outDir), outDir);
  assertRenderedTreeIsPlaceholderSafe(
    await readOutputTree(path.join(repoRoot, 'rendered', 'k8s')),
    path.join(repoRoot, 'rendered', 'k8s'),
  );
});

async function runRenderer(outDir, ...tenantPaths) {
  await execFileAsync(
    process.execPath,
    [
      'tools/k8s/render-tenant-deployment-output.mjs',
      '--env-dir',
      'deploy/k8s/profiles/env',
      '--out',
      outDir,
      ...tenantPaths,
    ],
    { cwd: repoRoot },
  );
}

async function makeTempOutputDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'veyviz-k8s-render-'));
}

async function listRenderedFiles(renderedDir) {
  return (await fs.readdir(renderedDir)).sort();
}

async function readRenderedJson(renderedDir, fileName) {
  return JSON.parse(await fs.readFile(path.join(renderedDir, fileName), 'utf8'));
}

function findById(entries, id) {
  const entry = entries.find((candidate) => candidate.id === id);
  assert.ok(entry, `missing entry ${id}`);
  return entry;
}

async function readOutputTree(rootDir) {
  const files = {};
  await collectFiles(rootDir, rootDir, files);
  return files;
}

async function collectFiles(rootDir, currentDir, files) {
  for (const entry of await fs.readdir(currentDir, { withFileTypes: true })) {
    const entryPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      await collectFiles(rootDir, entryPath, files);
      continue;
    }

    files[path.relative(rootDir, entryPath).replaceAll(path.sep, '/')] = await fs.readFile(
      entryPath,
      'utf8',
    );
  }
}

function assertRenderedTreeIsPlaceholderSafe(files, rootLabel) {
  for (const [fileName, contents] of Object.entries(files)) {
    assert.doesNotMatch(
      contents,
      /veyviz-phase-3/,
      `${rootLabel}/${fileName} must not contain a real GCP project ID`,
    );

    if (!fileName.endsWith('.json')) {
      continue;
    }

    assertJsonValuesArePlaceholderSafe(JSON.parse(contents), `${rootLabel}/${fileName}`);
  }
}

function assertJsonValuesArePlaceholderSafe(value, pathLabel) {
  if (typeof value === 'string') {
    assert.doesNotMatch(
      value,
      /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.veyviz\.com\b/i,
      `${pathLabel} must not use real product host values`,
    );
    return;
  }

  if (Array.isArray(value)) {
    value.forEach((entry, index) => {
      assertJsonValuesArePlaceholderSafe(entry, `${pathLabel}[${index}]`);
    });
    return;
  }

  if (!value || typeof value !== 'object') {
    return;
  }

  for (const [key, entry] of Object.entries(value)) {
    const nextPath = `${pathLabel}.${key}`;

    if (key === 'projectId' && typeof entry === 'string') {
      assert.match(entry, /(?:placeholder|<project-id>)/, `${nextPath} must be placeholder-safe`);
    }

    if (key === 'hosts') {
      const hosts = Array.isArray(entry) ? entry : [entry];
      for (const host of hosts) {
        assert.equal(typeof host, 'string', `${nextPath} must contain string hosts`);
        assert.doesNotMatch(host, /\.veyviz\.com$/i, `${nextPath} must not use real product hosts`);
        assert.match(host, /\.example$/i, `${nextPath} must use example domains`);
      }
    }

    assertJsonValuesArePlaceholderSafe(entry, nextPath);
  }
}
