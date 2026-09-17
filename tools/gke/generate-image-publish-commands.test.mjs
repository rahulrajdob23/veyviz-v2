import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const generatorPath = path.join(repoRoot, 'tools', 'gke', 'generate-image-publish-commands.mjs');
const placeholderInputPath = path.join(repoRoot, 'examples', 'gke', 'operator-inputs.placeholder.yaml');

test('plan mode emits placeholder command templates for all buildable internal images', () => {
  const result = runGenerator(placeholderInputPath, '--mode', 'plan');

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /PASS image publish command generation/);
  assert.match(result.stdout, /buildable internal images: 19/);
  assert.match(result.stdout, /artifacts\/image-release\/<timestamp>/);
  assert.match(result.stdout, /docker build/);
  assert.match(result.stdout, /docker tag/);
  assert.match(result.stdout, /docker push/);
  assert.match(result.stdout, /SBOM/);
  assert.match(result.stdout, /cosign sign/);
  assert.match(result.stdout, /digest capture/);
  assert.match(result.stdout, /<ARTIFACT_REGISTRY_HOST>\/<ARTIFACT_REPOSITORY>\/web:<GIT_SHA>/);
  assert.doesNotMatch(result.stdout, /external-ingest-api/);
  assert.doesNotMatch(result.stdout, /external-ingest-bootstrap/);
});

test('execute mode is refused in this lane', () => {
  const result = runGenerator(placeholderInputPath, '--mode', 'execute');

  assert.equal(result.status, 1);
  assert.match(result.stderr, /refuses --mode execute/);
});

test('explicit operator input YAML path is required', () => {
  const result = runGenerator('--mode', 'plan');

  assert.equal(result.status, 1);
  assert.match(result.stderr, /explicit operator input YAML path is required/);
});

test('plan output includes external image mirror placeholders only as plan text', () => {
  const result = runGenerator(placeholderInputPath, '--mode', 'plan');

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /External image mirror placeholders/);
  assert.match(result.stdout, /bluenviron\/mediamtx:1\.15\.5 -> <ARTIFACT_REGISTRY_HOST>\/<ARTIFACT_REPOSITORY>\/mediamtx@sha256:<DIGEST>/);
  assert.match(result.stdout, /quay\.io\/keycloak\/keycloak:24\.0\.4 -> <ARTIFACT_REGISTRY_HOST>\/<ARTIFACT_REPOSITORY>\/keycloak@sha256:<DIGEST>/);
});

function runGenerator(...args) {
  return spawnSync(process.execPath, [generatorPath, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
}
