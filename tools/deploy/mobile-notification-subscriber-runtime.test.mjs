import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import yaml from 'js-yaml';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const chartPath = path.join(repoRoot, 'deploy/helm/veyviz-hub');
const productValuesPath = path.join(chartPath, 'veyviz-product-premium-shared-cost.yaml');
const defaultValuesPath = path.join(chartPath, 'values.yaml');
const tfvarsPath = path.join(
  repoRoot,
  'deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json',
);
const terraformSourcePath = path.join(repoRoot, 'deploy/terraform/modules/tenant-cell/main.tf');
const secretName = 'veyviz-product-premium-cell-mobile-notification-subscriber-token';
const secretSuffix = 'mobile-notification-subscriber-token';
const expectedReaders = ['alerts-service', 'mobile-experience-service', 'reports-service'];

function findHelm() {
  for (const candidate of process.platform === 'win32' ? ['helm.exe', 'helm'] : ['helm']) {
    const probe = childProcess.spawnSync(candidate, ['version', '--short'], {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
    });
    if (probe.status === 0) return candidate;
  }
  throw new Error('helm binary not found');
}

function render({ production, profile }) {
  const args = [
    'template',
    'veyviz-product',
    chartPath,
    '--namespace',
    'veyviz-product',
    '-f',
    defaultValuesPath,
  ];
  if (production) args.push('-f', productValuesPath);
  args.push('--set', `runtimeBundle.profile=${profile}`);
  args.push('--set', 'imagePolicy.requireDigestImages=false');
  const result = childProcess.spawnSync(findHelm(), args, {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    shell: false,
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return yaml.loadAll(result.stdout).filter(Boolean);
}

function documentByName(documents, kind, name) {
  const matches = documents.filter(
    (document) => document.kind === kind && document.metadata?.name === name,
  );
  assert.equal(matches.length, 1, `${kind}/${name} must render exactly once`);
  return matches[0];
}

function containerEnv(deployment, containerName) {
  const container = deployment.spec.template.spec.containers.find(
    (candidate) => candidate.name === containerName,
  );
  assert.ok(container, `${containerName} container must render`);
  return new Map((container.env ?? []).map((entry) => [entry.name, entry.value]));
}

test('notification subscriber credential is Terraform-generated and least-privilege bound', () => {
  const terraform = fs.readFileSync(terraformSourcePath, 'utf8');
  const tfvars = JSON.parse(fs.readFileSync(tfvarsPath, 'utf8'));

  // `setunion(toset([...` since the list gained a second source. The rule is unchanged -
  // the token must be Terraform-generated - only the expression around it moved, and this
  // file was in no script and no workflow so nothing failed when it did.
  assert.match(
    terraform,
    /random_runtime_secret_names\s*=\s*(?:setunion\()?toset\(\[[\s\S]*mobile-notification-subscriber-token/,
  );
  assert.doesNotMatch(
    terraform.match(/operator_owned_runtime_secret_names\s*=\s*toset\(\[[\s\S]*?\]\)/)?.[0] ?? '',
    /mobile-notification-subscriber-token/,
  );
  assert.equal(tfvars.secret_names.filter((name) => name === secretName).length, 1);
  assert.deepEqual(tfvars.secret_access_bindings[secretName], expectedReaders);

  const readers = Object.entries(tfvars.secret_access_bindings)
    .filter(([name]) => name.endsWith(secretSuffix))
    .flatMap(([, serviceAccounts]) => serviceAccounts)
    .sort();
  assert.deepEqual(readers, [...expectedReaders].sort());
});

test('production enables durable inbox consumers while provider delivery stays no-send', () => {
  const production = yaml.load(fs.readFileSync(productValuesPath, 'utf8'));
  const defaults = yaml.load(fs.readFileSync(defaultValuesPath, 'utf8'));

  assert.equal(defaults.mobileApi.alertFactConsumerEnabled, false);
  assert.equal(production.mobileApi.alertFactConsumerEnabled, true);
  assert.equal(production.mobileApi.pushEnabled, false);
  assert.equal(production.mobileApi.pushProviderMode, 'no-send');
});

for (const profile of ['default', 'cost-cell']) {
  test(`${profile} runtime mounts the subscriber token only when the consumer is enabled`, () => {
    const enabled = render({ production: true, profile });
    const disabled = render({ production: false, profile });

    const services = [
      ['alerts-service', 'alerts-service-secret-manager-placeholder'],
      ['reports-service', 'reports-service-secret-manager-placeholder'],
      ['mobile-experience-service', 'mobile-experience-secret-manager-placeholder'],
    ];
    for (const [service, secretProviderClass] of services) {
      const enabledDeployment = documentByName(enabled, 'Deployment', service);
      const disabledDeployment = documentByName(disabled, 'Deployment', service);
      assert.equal(
        containerEnv(enabledDeployment, service).get('MOBILE_NOTIFICATION_SUBSCRIBER_TOKEN_FILE'),
        '/run/secrets/veyviz/MOBILE_NOTIFICATION_SUBSCRIBER_TOKEN',
      );
      assert.equal(
        containerEnv(disabledDeployment, service).has('MOBILE_NOTIFICATION_SUBSCRIBER_TOKEN_FILE'),
        false,
      );

      const enabledProvider = documentByName(enabled, 'SecretProviderClass', secretProviderClass);
      const disabledProvider = documentByName(disabled, 'SecretProviderClass', secretProviderClass);
      assert.match(enabledProvider.spec.parameters.secrets, new RegExp(secretSuffix));
      assert.match(enabledProvider.spec.parameters.secrets, /MOBILE_NOTIFICATION_SUBSCRIBER_TOKEN/);
      assert.doesNotMatch(disabledProvider.spec.parameters.secrets, new RegExp(secretSuffix));
      assert.doesNotMatch(
        disabledProvider.spec.parameters.secrets,
        /MOBILE_NOTIFICATION_SUBSCRIBER_TOKEN/,
      );
    }

    const config = documentByName(enabled, 'ConfigMap', 'mobile-experience-service-config');
    assert.equal(config.data.MOBILE_ALERT_FACT_CONSUMER_ENABLED, 'true');
    assert.equal(config.data.MOBILE_PUSH_PROVIDER_MODE, 'no-send');
  });
}

test('Alerts and Reports claim surfaces require both internal and subscriber tokens', () => {
  for (const filePath of [
    'services/alerts/src/domains/alerts/alerts.service.ts',
    'services/reports/src/domains/reports/reports.service.ts',
  ]) {
    const source = fs.readFileSync(path.join(repoRoot, filePath), 'utf8');
    for (const method of [
      'claimNotificationFacts',
      'acknowledgeNotificationFact',
      'failNotificationFact',
    ]) {
      const start = source.indexOf(`async ${method}(`);
      assert.notEqual(start, -1, `${filePath} must define ${method}`);
      const next = source.indexOf('\n  async ', start + 8);
      const body = source.slice(start, next === -1 ? source.length : next);
      assert.match(body, /requireInternalServiceToken\(payload\)/, `${filePath}:${method}`);
      assert.match(body, /requireMobileNotificationSubscriber\(payload\)/, `${filePath}:${method}`);
    }
  }
});
