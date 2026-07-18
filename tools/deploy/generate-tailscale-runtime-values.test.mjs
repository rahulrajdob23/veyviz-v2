import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

import yaml from 'js-yaml';

import { buildTailscaleRuntimeValues } from './generate-tailscale-runtime-values.mjs';

const runtime = {
  project_id: 'veyviz-product',
  service_account_email: 'veyviz-tailscale-operat-abcdef@veyviz-product.iam.gserviceaccount.com',
  oauth_client_id_secret: 'veyviz-product-premium-cell-tailscale-oauth-client-id',
  oauth_client_secret_secret: 'veyviz-product-premium-cell-tailscale-oauth-client-secret',
  secret_provider_class_name: 'tailscale-oauth',
};

test('generates secret-free Tailscale Workload Identity and CSI values', () => {
  const result = buildTailscaleRuntimeValues(runtime);
  assert.equal(result.valid, true, result.issues.join('\n'));
  assert.equal(result.values.oauthSecretManager.enabled, true);
  assert.equal(
    result.values['tailscale-operator'].oauthSecretVolume.csi.driver,
    'secrets-store-gke.csi.k8s.io',
  );
  assert.equal(
    result.values['tailscale-operator'].operatorConfig.serviceAccountAnnotations[
      'iam.gke.io/gcp-service-account'
    ],
    runtime.service_account_email,
  );
  assert.equal(JSON.stringify(result.values).includes('clientSecret'), true);
  assert.equal(JSON.stringify(result.values).includes('OAuthValue'), false);
});

test('rejects a cross-project identity or unexpected secret reference', () => {
  const wrongProject = buildTailscaleRuntimeValues({ ...runtime, project_id: 'other-project' });
  assert.equal(wrongProject.valid, false);
  const wrongSecret = buildTailscaleRuntimeValues({
    ...runtime,
    oauth_client_id_secret: 'unapproved-secret',
  });
  assert.equal(wrongSecret.valid, false);
});

test('CLI writes a renderable values file without OAuth payloads', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tailscale-runtime-values-'));
  const input = path.join(dir, 'input.json');
  const output = path.join(dir, 'output.yaml');
  fs.writeFileSync(
    input,
    JSON.stringify({ tailscale_operator_runtime: { sensitive: false, value: runtime } }),
  );
  const command = spawnSync(
    process.execPath,
    ['tools/deploy/generate-tailscale-runtime-values.mjs', '--input', input, '--out', output],
    { cwd: path.resolve('.'), encoding: 'utf8' },
  );
  assert.equal(command.status, 0, command.stderr);
  const values = yaml.load(fs.readFileSync(output, 'utf8'));
  assert.equal(values.gcpProjectId, 'veyviz-product');
  assert.equal(fs.readFileSync(output, 'utf8').includes('OAuthValue'), false);

  const imageValues = path.join(dir, 'images.yaml');
  fs.writeFileSync(
    imageValues,
    yaml.dump({
      'tailscale-operator': {
        operatorConfig: {
          image: {
            repository: 'asia-south1-docker.pkg.dev/veyviz-product/veyviz/tailscale-operator',
            digest: `sha256:${'a'.repeat(64)}`,
          },
        },
        proxyConfig: {
          image: {
            repository: 'asia-south1-docker.pkg.dev/veyviz-product/veyviz/tailscale-proxy',
            digest: `sha256:${'b'.repeat(64)}`,
          },
        },
      },
    }),
  );
  const render = spawnSync(
    'helm',
    [
      'template',
      'tailscale-operator',
      'deploy/helm/tailscale-operator',
      '--namespace',
      'tailscale',
      '--values',
      'deploy/helm/tailscale-operator/values.yaml',
      '--values',
      imageValues,
      '--values',
      output,
    ],
    { cwd: path.resolve('.'), encoding: 'utf8' },
  );
  assert.equal(render.status, 0, render.stderr);
  assert.match(render.stdout, /kind: SecretProviderClass/);
  assert.match(render.stdout, /provider: gke/);
  assert.match(render.stdout, /path: "client_id"/);
  assert.match(render.stdout, /path: "client_secret"/);
  assert.match(render.stdout, /iam\.gke\.io\/gcp-service-account/);
  assert.doesNotMatch(render.stdout, /OAuthValue/);
  assert.match(render.stdout, /tailscale-operator@sha256:a{64}/);
  assert.match(render.stdout, /tailscale-proxy@sha256:b{64}/);
});
