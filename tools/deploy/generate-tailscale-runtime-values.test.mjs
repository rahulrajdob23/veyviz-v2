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

// A genuine second environment: EVERY identity field differs, not just the tailnet tags.
// Spelling this out rather than spreading `runtime` is the whole point - a staging case
// built from production's project, service account and secret names proves nothing.
const stagingRuntime = {
  project_id: 'veyviz-staging',
  service_account_email: 'veyviz-tailscale-operat-abcdef@veyviz-staging.iam.gserviceaccount.com',
  oauth_client_id_secret: 'veyviz-staging-premium-cell-tailscale-oauth-client-id',
  oauth_client_secret_secret: 'veyviz-staging-premium-cell-tailscale-oauth-client-secret',
  secret_provider_class_name: 'tailscale-oauth',
  operator_hostname: 'veyviz-staging-tailscale-operator',
  operator_tags: ['tag:veyviz-k8s-staging-operator'],
  proxy_tag: 'tag:veyviz-k8s-staging-proxy',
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

  const staging = buildTailscaleRuntimeValues(stagingRuntime, {
    project: 'veyviz-staging',
    secretPrefix: 'veyviz-staging-premium-cell',
  });
  assert.equal(staging.valid, true, staging.issues.join('\n'));
  const stagingOperator = staging.values['tailscale-operator'];
  assert.equal(stagingOperator.operatorConfig.hostname, 'veyviz-staging-tailscale-operator');
  assert.deepEqual(stagingOperator.operatorConfig.defaultTags, ['tag:veyviz-k8s-staging-operator']);
  assert.equal(stagingOperator.proxyConfig.defaultTags, 'tag:veyviz-k8s-staging-proxy');
  assert.equal(staging.values.gcpProjectId, 'veyviz-staging');
  assert.equal(
    staging.values.oauthSecretManager.clientIdSecretName,
    'veyviz-staging-premium-cell-tailscale-oauth-client-id',
  );
  // The whole point: staging must not carry production's identity anywhere.
  assert.equal(JSON.stringify(staging.values).includes('veyviz-product'), false);
  assert.equal(JSON.stringify(staging.values).includes('tag:veyviz-k8s-prod-proxy'), false);
  assert.equal(JSON.stringify(staging.values).includes('"tag:veyviz-k8s-operator"'), false);
});

test('shape is checked per environment, identity is not hard-coded to production', () => {
  // The regression this file exists to stop: real staging Terraform output was rejected
  // four times over because the generator compared against production's literals.
  const staging = buildTailscaleRuntimeValues(stagingRuntime);
  assert.equal(staging.valid, true, staging.issues.join('\n'));

  // Internal consistency still holds without any caller-supplied expectation.
  const crossProjectAccount = buildTailscaleRuntimeValues({
    ...stagingRuntime,
    service_account_email: 'veyviz-tailscale-operat-abcdef@veyviz-product.iam.gserviceaccount.com',
  });
  assert.equal(crossProjectAccount.valid, false);
  assert.equal(crossProjectAccount.values, null);

  const wrongWorkload = buildTailscaleRuntimeValues({
    ...stagingRuntime,
    service_account_email: 'veyviz-api-gateway-abcdef@veyviz-staging.iam.gserviceaccount.com',
  });
  assert.equal(wrongWorkload.valid, false);

  for (const bad of [
    { service_account_email: 'not-an-email' },
    { project_id: 'Veyviz Staging' },
    { oauth_client_id_secret: 'veyviz-staging-premium-cell-tailscale-oauth' },
    { oauth_client_secret_secret: 'veyviz-product-premium-cell-tailscale-oauth-client-secret' },
    { secret_provider_class_name: 'something-else' },
  ]) {
    const result = buildTailscaleRuntimeValues({ ...stagingRuntime, ...bad });
    assert.equal(result.valid, false, `expected rejection for ${JSON.stringify(bad)}`);
    assert.equal(result.values, null);
  }
});

test('the declared deploy target overrides a mismatched Terraform state', () => {
  // Guards the backend-not-pinned hazard: production Terraform output read during a
  // staging run must not be written into staging's Helm overlay.
  const mismatch = buildTailscaleRuntimeValues(runtime, {
    project: 'veyviz-staging',
    secretPrefix: 'veyviz-staging-premium-cell',
  });
  assert.equal(mismatch.valid, false);
  assert.equal(mismatch.values, null);
  assert.ok(
    mismatch.issues.some((issue) => issue.includes('is not the deploy target veyviz-staging')),
    mismatch.issues.join('\n'),
  );
  assert.ok(
    mismatch.issues.some((issue) => issue.includes('this run targets veyviz-staging-premium-cell')),
    mismatch.issues.join('\n'),
  );

  // And the matching target still passes.
  assert.equal(
    buildTailscaleRuntimeValues(runtime, {
      project: 'veyviz-product',
      secretPrefix: 'veyviz-product-premium-cell',
    }).valid,
    true,
  );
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
  fs.writeFileSync(stagingOverlay, yaml.dump(buildTailscaleRuntimeValues(stagingRuntime).values));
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

test('CLI writes a staging overlay and refuses output from the wrong target', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tailscale-runtime-values-staging-'));
  const input = path.join(dir, 'input.json');
  const output = path.join(dir, 'output.yaml');
  fs.writeFileSync(
    input,
    JSON.stringify({ tailscale_operator_runtime: { sensitive: false, value: stagingRuntime } }),
  );
  const run = (args) =>
    spawnSync(
      process.execPath,
      [
        'tools/deploy/generate-tailscale-runtime-values.mjs',
        '--input',
        input,
        '--out',
        output,
        ...args,
      ],
      { cwd: path.resolve('.'), encoding: 'utf8' },
    );

  const accepted = run([
    '--project',
    'veyviz-staging',
    '--secret-prefix',
    'veyviz-staging-premium-cell',
  ]);
  assert.equal(accepted.status, 0, accepted.stderr);
  const values = yaml.load(fs.readFileSync(output, 'utf8'));
  assert.equal(values.gcpProjectId, 'veyviz-staging');
  assert.equal(fs.readFileSync(output, 'utf8').includes('veyviz-product'), false);

  fs.rmSync(output);
  const refused = run([
    '--project',
    'veyviz-product',
    '--secret-prefix',
    'veyviz-product-premium-cell',
  ]);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /is not the deploy target veyviz-product/);
  // Nothing is written when the check fails, so no wrong-target overlay can reach Helm.
  assert.equal(fs.existsSync(output), false);
});
