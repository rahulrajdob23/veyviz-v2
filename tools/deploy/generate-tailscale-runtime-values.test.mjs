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
  operator_hostname: 'veyviz-tailscale-operator',
  operator_tags: ['tag:veyviz-k8s-operator'],
  proxy_tag: 'tag:veyviz-k8s-prod-proxy',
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

test('carries the per-environment tailnet identity into the overlay', () => {
  const result = buildTailscaleRuntimeValues(runtime);
  const operator = result.values['tailscale-operator'];
  assert.equal(operator.operatorConfig.hostname, 'veyviz-tailscale-operator');
  assert.deepEqual(operator.operatorConfig.defaultTags, ['tag:veyviz-k8s-operator']);
  assert.equal(operator.proxyConfig.defaultTags, 'tag:veyviz-k8s-prod-proxy');

  const staging = buildTailscaleRuntimeValues({
    ...runtime,
    operator_hostname: 'veyviz-staging-tailscale-operator',
    operator_tags: ['tag:veyviz-k8s-staging-operator'],
    proxy_tag: 'tag:veyviz-k8s-staging-proxy',
  });
  assert.equal(staging.valid, true, staging.issues.join('\n'));
  const stagingOperator = staging.values['tailscale-operator'];
  assert.equal(stagingOperator.operatorConfig.hostname, 'veyviz-staging-tailscale-operator');
  assert.deepEqual(stagingOperator.operatorConfig.defaultTags, ['tag:veyviz-k8s-staging-operator']);
  assert.equal(stagingOperator.proxyConfig.defaultTags, 'tag:veyviz-k8s-staging-proxy');
  // The whole point: staging must not carry production's identity anywhere.
  assert.equal(JSON.stringify(staging.values).includes('tag:veyviz-k8s-prod-proxy'), false);
  assert.equal(JSON.stringify(staging.values).includes('"tag:veyviz-k8s-operator"'), false);
});

test('rejects a missing or malformed tailnet identity', () => {
  for (const bad of [
    { operator_hostname: undefined },
    { operator_hostname: 'Veyviz_Operator' },
    { operator_tags: [] },
    { operator_tags: ['veyviz-k8s-operator'] },
    { proxy_tag: 'tag:Veyviz-Prod' },
    { proxy_tag: undefined },
  ]) {
    const result = buildTailscaleRuntimeValues({ ...runtime, ...bad });
    assert.equal(result.valid, false, `expected rejection for ${JSON.stringify(bad)}`);
    assert.equal(result.values, null);
  }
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

  // The overlay is passed after values.yaml, so a non-production target must be able
  // to displace production's tailnet identity rather than register as production.
  const stagingOverlay = path.join(dir, 'staging.yaml');
  fs.writeFileSync(
    stagingOverlay,
    yaml.dump(
      buildTailscaleRuntimeValues({
        ...runtime,
        operator_hostname: 'veyviz-staging-tailscale-operator',
        operator_tags: ['tag:veyviz-k8s-staging-operator'],
        proxy_tag: 'tag:veyviz-k8s-staging-proxy',
      }).values,
    ),
  );
  const stagingRender = spawnSync(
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
      stagingOverlay,
    ],
    { cwd: path.resolve('.'), encoding: 'utf8' },
  );
  assert.equal(stagingRender.status, 0, stagingRender.stderr);
  const stagingEnv = stagingRender.stdout.slice(stagingRender.stdout.indexOf('kind: Deployment'));
  assert.match(stagingEnv, /OPERATOR_INITIAL_TAGS\n\s+value: tag:veyviz-k8s-staging-operator/);
  assert.match(stagingEnv, /OPERATOR_HOSTNAME\n\s+value: veyviz-staging-tailscale-operator/);
  assert.match(stagingEnv, /PROXY_TAGS\n\s+value: tag:veyviz-k8s-staging-proxy/);
  assert.doesNotMatch(stagingEnv, /tag:veyviz-k8s-prod-proxy/);
  assert.doesNotMatch(stagingEnv, /value: tag:veyviz-k8s-operator/);
});
