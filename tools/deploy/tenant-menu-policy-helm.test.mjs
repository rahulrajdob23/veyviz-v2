import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import yaml from 'js-yaml';

// Run in Cloud Build with Helm; this renders the real chart without contacting staging.
function render(profile, overrides = [], chart = 'deploy/helm/veyviz-hub') {
  return spawnSync('helm', [
    'template', 'tenant-menu-policy', chart,
    '--namespace', 'veyviz-staging',
    '-f', 'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml',
    '--set', `runtimeBundle.profile=${profile}`,
    ...overrides,
  ], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function documents(result) {
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  return yaml.loadAll(result.stdout).filter(Boolean);
}

const policy = { topLevel: { forensics: true }, forensicsFeatures: { search: true } };
const consumers = [
  'api-gateway-alerts-config', 'api-gateway-core-config', 'forensics-service-config', 'web-config',
];
const catalogChecksumConsumers = [
  ...[
    'alerts-service', 'analytics-service', 'api-gateway-alerts', 'api-gateway-core',
    'cloud-processor', 'device-identity-service', 'forensics-service', 'integration-dispatcher',
    'integration-hub-service', 'keycloak', 'live-transcoder', 'mediamtx',
    'mobile-experience-service', 'mqtt-bridge', 'operations-ledger-service', 'recordings-service',
    'reports-service', 'signaling', 'tenancy-service', 'topology-service', 'turn',
    'watchlist-service', 'web',
  ].map(name => `Deployment/${name}`),
  'StatefulSet/vernemq', 'Job/forensics-migrate',
].sort();

function catalogChecksum(catalog) {
  function sorted(value) {
    if (Array.isArray(value)) return value.map(sorted);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted(value[key])]));
    }
    return value;
  }
  return createHash('sha256').update(JSON.stringify(sorted(catalog))).digest('hex');
}

test('additional tenant menu policy changes only four menu values and declared catalog checksums', () => {
  const defaults = yaml.load(fs.readFileSync('deploy/helm/veyviz-hub/values.yaml', 'utf8'));
  const staging = yaml.load(fs.readFileSync('deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml', 'utf8'));
  assert.deepEqual(defaults.tenantCatalog.additionalMenuConfigs, {});
  assert.deepEqual(staging.tenantCatalog.additionalMenuConfigs, { 'gated-community': policy });
  const existingRealms = staging.tenantCatalog.tenants.map(tenant => tenant.realm).sort();
  assert.equal(existingRealms.length, 4);
  assert.ok(!existingRealms.includes('gated-community'));
  const catalog = { ...defaults.tenantCatalog, ...staging.tenantCatalog };
  const beforeChecksum = catalogChecksum({ ...catalog, additionalMenuConfigs: {} });
  const afterChecksum = catalogChecksum(catalog);
  assert.notEqual(beforeChecksum, afterChecksum);

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'veyviz-menu-policy-'));
  try {
    const chart = path.join(directory, 'chart');
    fs.cpSync('deploy/helm/veyviz-hub', chart, { recursive: true });
    // Match the existing parity fixture; generated test certificates do not prove TLS identity.
    const pkiPath = path.join(chart, 'templates/internal-http-pki.yaml');
    let fixture = fs.readFileSync(pkiPath, 'utf8');
    for (const [original, deterministic] of [
      ['genCA (printf "%s-internal-http-ca" .Release.Name) $days', '(dict "Cert" "SOURCE-DIFF-CA-CERT" "Key" "SOURCE-DIFF-CA-KEY")'],
      ['genSignedCert $service nil $dns $days $ca', '(dict "Cert" "SOURCE-DIFF-SERVICE-CERT" "Key" "SOURCE-DIFF-SERVICE-KEY")'],
    ]) {
      assert.equal(fixture.split(original).length - 1, 1);
      fixture = fixture.replace(original, deterministic);
      assert.ok(!fixture.includes(original));
    }
    fs.writeFileSync(pkiPath, fixture);
    for (const profile of ['default', 'cost-cell']) {
      const baseline = documents(render(profile, ['--set-json', 'tenantCatalog.additionalMenuConfigs={}'], chart));
      const candidate = documents(render(profile, [], chart));
      const changed = [];
      const checksumConsumers = [];
      assert.equal(candidate.length, baseline.length, 'no resources added');
      for (let i = 0; i < candidate.length; i++) {
        const before = baseline[i], after = candidate[i];
        assert.deepEqual(after.metadata, before.metadata);
        const checksumKey = 'checksum.veyviz.com/tenant-catalog';
        const beforeAnnotations = before.spec?.template?.metadata?.annotations;
        const afterAnnotations = after.spec?.template?.metadata?.annotations;
        if (Object.hasOwn(beforeAnnotations ?? {}, checksumKey)) {
          assert.equal(beforeAnnotations[checksumKey], beforeChecksum);
          assert.equal(afterAnnotations[checksumKey], afterChecksum);
          afterAnnotations[checksumKey] = beforeAnnotations[checksumKey];
          checksumConsumers.push(`${after.kind}/${after.metadata.name}`);
        }
        if (after.kind === 'ConfigMap' && Object.hasOwn(after.data ?? {}, 'VV_TENANT_MENU_CONFIG_JSON')) {
          const beforeMenu = JSON.parse(before.data.VV_TENANT_MENU_CONFIG_JSON);
          const afterMenu = JSON.parse(after.data.VV_TENANT_MENU_CONFIG_JSON);
          assert.deepEqual(Object.keys(beforeMenu).sort(), existingRealms);
          assert.deepEqual(afterMenu['gated-community'], policy);
          delete afterMenu['gated-community'];
          assert.deepEqual(afterMenu, beforeMenu, 'existing tenant policies unchanged');
          after.data.VV_TENANT_MENU_CONFIG_JSON = before.data.VV_TENANT_MENU_CONFIG_JSON;
          changed.push(after.metadata.name);
        }
        // Includes discovery/catalog JSON, realm bootstrap Jobs, secret access and network policies.
        assert.deepEqual(after, before, `${profile}/${after.kind}/${after.metadata.name}`);
      }
      assert.deepEqual(changed.sort(), [...consumers].sort());
      const renderedIds = new Set(baseline.map(document => `${document.kind}/${document.metadata.name}`));
      assert.deepEqual(checksumConsumers.sort(), catalogChecksumConsumers.filter(id => renderedIds.has(id)));
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('additional menu policy rejects default and every existing catalog realm', () => {
  const staging = yaml.load(fs.readFileSync('deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml', 'utf8'));
  for (const realm of ['default', ...staging.tenantCatalog.tenants.map(tenant => tenant.realm)]) {
    const result = render('cost-cell', [
      '--set-json', `tenantCatalog.additionalMenuConfigs=${JSON.stringify({ [realm]: policy })}`,
    ]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /additionalMenuConfigs must not replace default or catalog tenant/);
  }
});
