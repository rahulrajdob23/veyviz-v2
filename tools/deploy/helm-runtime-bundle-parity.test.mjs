import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import test from 'node:test';
import yaml from 'js-yaml';
import { filterRuntimeDocuments, renderBundle } from './render-helm-runtime-bundle.mjs';

test('Operations tenant override reloads only the three cost-cell consumers and preserves held tenant entries', async () => {
  const { createHash } = await import('node:crypto');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'veyviz-operations-override-'));
  try {
    const chart = path.join(directory, 'chart');
    fs.cpSync('deploy/helm/veyviz-hub', chart, { recursive: true });
    const owners = ['api-gateway-alerts', 'api-gateway-core', 'operations-ledger-service'];
    const configs = [
      'api-gateway-alerts-config',
      'api-gateway-core-config',
      'operations-ledger-config',
    ];
    const canonical = spawnSync('kubectl', ['kustomize', 'deploy/k8s/overlays/env/cost-cell'], {
      encoding: 'utf8',
      timeout: 30000,
      maxBuffer: 8 * 1024 * 1024,
    });
    assert.equal(canonical.status, 0, canonical.stderr);
    const documents = yaml
      .loadAll(canonical.stdout)
      .filter(
        (body) =>
          body &&
          ((body.kind === 'Deployment' && owners.includes(body.metadata.name)) ||
            (body.kind === 'ConfigMap' && configs.includes(body.metadata.name))),
      );
    assert.equal(documents.length, 6);
    for (const body of documents)
      if (body.kind === 'ConfigMap')
        Object.assign(body.data, {
          HELD: 'unchanged',
          OPERATIONS_LEDGER_TENANT_CONFIG_JSON: '<operations-ledger-tenant-config-json>',
        });
    const transformed = filterRuntimeDocuments(documents);
    const cost = renderBundle(transformed, { profile: 'cost-cell' });
    assert.equal(cost.split('checksum.veyviz.com/operations-ledger-tenant-config:').length - 1, 3);
    assert.equal(
      renderBundle(transformed).includes('checksum.veyviz.com/operations-ledger-tenant-config:'),
      false,
    );
    fs.writeFileSync(path.join(chart, 'templates/runtime-bundle-cost-cell.yaml'), cost);
    const entry = {
      enabled: true,
      enabledSiteIds: ['stg133-20261010-r01-a1', 'stg133-20261010-r01-a2'],
      identityEnabled: false,
      reportsEnabled: true,
    };
    const render = (override) => {
      const values = path.join(directory, 'override.json');
      fs.writeFileSync(
        values,
        JSON.stringify({
          runtimeBundle: { enabled: true, profile: 'cost-cell' },
          ...(override
            ? { operationsLedger: { tenantConfigOverrides: { 'gated-community': entry } } }
            : {}),
        }),
      );
      const result = spawnSync(
        process.platform === 'win32' ? 'helm.exe' : 'helm',
        [
          'template',
          'operations-override',
          chart,
          '--namespace',
          'veyviz-staging',
          '-f',
          'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml',
          '-f',
          values,
          '--show-only',
          'templates/runtime-bundle-cost-cell.yaml',
        ],
        { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout: 30000 },
      );
      assert.equal(result.status, 0, result.stderr);
      return yaml.loadAll(result.stdout).filter(Boolean);
    };
    const held = render(false),
      changed = render(true);
    for (const name of configs) {
      const before = held.find((body) => body.kind === 'ConfigMap' && body.metadata.name === name);
      const after = changed.find(
        (body) => body.kind === 'ConfigMap' && body.metadata.name === name,
      );
      const priorConfig = JSON.parse(before.data.OPERATIONS_LEDGER_TENANT_CONFIG_JSON);
      const nextConfig = JSON.parse(after.data.OPERATIONS_LEDGER_TENANT_CONFIG_JSON);
      assert.deepEqual(nextConfig['gated-community'], entry);
      delete nextConfig['gated-community'];
      assert.deepEqual(nextConfig, priorConfig);
      assert.equal(after.data.HELD, 'unchanged');
    }
    const json = changed.find((body) => body.metadata.name === configs[0]).data
      .OPERATIONS_LEDGER_TENANT_CONFIG_JSON;
    const checksum = 'sha256:' + createHash('sha256').update(json).digest('hex');
    for (const name of owners) {
      const before = held.find((body) => body.kind === 'Deployment' && body.metadata.name === name);
      const after = changed.find(
        (body) => body.kind === 'Deployment' && body.metadata.name === name,
      );
      assert.equal(
        after.spec.template.metadata.annotations[
          'checksum.veyviz.com/operations-ledger-tenant-config'
        ],
        checksum,
      );
      delete after.spec.template.metadata.annotations[
        'checksum.veyviz.com/operations-ledger-tenant-config'
      ];
      assert.deepEqual(after, before);
    }
  } finally {
    assert(
      path.dirname(directory) === fs.realpathSync(os.tmpdir()) &&
        path.basename(directory).startsWith('veyviz-operations-override-') &&
        !fs.lstatSync(directory).isSymbolicLink() &&
        fs.realpathSync(directory) === directory,
    );
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('deferred runtime features retain binding-derived checksums and complete consumer gates', () => {
  const config = {
    apiVersion: 'v1',
    kind: 'ConfigMap',
    metadata: { name: 'device-identity-config' },
    data: {
      EXISTING: 'kept',
      DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET_FILE:
        '/run/secrets/veyviz/DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET',
      FORENSICS_SERVICE_HOST: 'forensics-service',
      FORENSICS_SERVICE_PORT: '7001',
      FORENSICS_SERVICE_TLS_ENABLED: 'false',
    },
  };
  const secret = {
    apiVersion: 'secrets-store.csi.x-k8s.io/v1',
    kind: 'SecretProviderClass',
    metadata: { name: 'device-identity-service-secret-manager-owner-v2' },
    spec: {
      provider: 'gke',
      parameters: {
        secrets:
          '  - resourceName: "projects/test/secrets/prefix-existing/versions/1"\n    path: "EXISTING"\n  - resourceName: "projects/test/secrets/prefix-device-identity-forensics-validation-jwt-secret/versions/1"\n    path: "DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET"\n',
      },
    },
  };
  const workload = {
    apiVersion: 'apps/v1',
    kind: 'Deployment',
    metadata: { name: 'device-identity-service' },
    spec: {
      template: {
        metadata: {},
        spec: {
          containers: [
            {
              name: 'service',
              image: 'example@sha256:fixture',
              envFrom: [{ configMapRef: { name: config.metadata.name } }],
            },
          ],
          volumes: [
            {
              name: 'secrets',
              csi: {
                driver: 'secrets-store-gke.csi.k8s.io',
                volumeAttributes: { secretProviderClass: secret.metadata.name },
              },
            },
          ],
        },
      },
    },
  };
  const input = [config, secret, workload],
    original = structuredClone(input);
  const transformed = filterRuntimeDocuments(input);
  assert.deepEqual(input, original);
  const annotations = transformed.find((d) => d.kind === 'Deployment').spec.template.metadata
    .annotations;
  const key = 'checksum.veyviz.com/configmap-device-identity-config';
  assert.match(annotations[key], /runtimeFeatureEnabled.*deviceForensicsValidation/);
  assert.match(annotations[key], /\}\}sha256:[a-f0-9]{64}\{\{ else \}\}sha256:[a-f0-9]{64}/);
  const changed = structuredClone(input);
  changed[0].data.EXISTING = 'changed-held-binding';
  const changedAnnotation = filterRuntimeDocuments(changed).find((d) => d.kind === 'Deployment')
    .spec.template.metadata.annotations[key];
  assert.notEqual(
    annotations[key].split('{{ else }}')[1],
    changedAnnotation.split('{{ else }}')[1],
  );
  const secretKey = Object.keys(annotations).find((k) =>
    k.startsWith('checksum.veyviz.com/secretproviderclass-'),
  );
  const changedSecret = structuredClone(input);
  changedSecret[1].spec.parameters.secrets = changedSecret[1].spec.parameters.secrets.replace(
    'prefix-existing',
    'changed-held-secret',
  );
  const secretAnnotation = filterRuntimeDocuments(changedSecret).find(
    (d) => d.kind === 'Deployment',
  ).spec.template.metadata.annotations[secretKey];
  assert.notEqual(
    annotations[secretKey].split('{{ else }}')[1],
    secretAnnotation.split('{{ else }}')[1],
  );
  const rendered = renderBundle(transformed);
  assert.match(rendered, /runtimeFeatureEnabled.*deviceForensicsValidation/);
  assert.ok(rendered.includes('DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET'));
  assert.ok(rendered.includes('EXISTING: kept'));
  const missing = structuredClone(input);
  missing[1].spec.parameters.secrets =
    '  - resourceName: "projects/test/secrets/existing/versions/1"\n    path: "EXISTING"\n';
  assert.throws(() => filterRuntimeDocuments(missing), /exactly one complete source binding/);
  const duplicate = structuredClone(input);
  duplicate[1].spec.parameters.secrets += duplicate[1].spec.parameters.secrets;
  assert.throws(() => filterRuntimeDocuments(duplicate), /exactly one complete source binding/);
});

test('runtime feature conditions cover exact config, tenancy and network-policy additions', () => {
  const config = {
    apiVersion: 'v1',
    kind: 'ConfigMap',
    metadata: { name: 'forensics-service-config' },
    data: {
      EXISTING: 'kept',
      DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET_FILE: '/secret',
      FORENSICS_AI_INBOX_ENABLED: '<forensics-ai-inbox-enabled>',
    },
  };
  const tenancy = {
    apiVersion: 'apps/v1',
    kind: 'Deployment',
    metadata: { name: 'tenancy-service' },
    spec: {
      template: {
        metadata: {},
        spec: {
          containers: [
            {
              name: 'service',
              image: 'example@sha256:fixture',
              env: [
                {
                  name: 'MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED',
                  value: '<mobile-native-credential-login-enabled>',
                },
              ],
            },
          ],
        },
      },
    },
  };
  const policy = {
    apiVersion: 'networking.k8s.io/v1',
    kind: 'NetworkPolicy',
    metadata: { name: 'forensics-ingress-boundary' },
    spec: {
      ingress: [
        {
          from: [
            {
              podSelector: { matchLabels: { 'app.kubernetes.io/name': 'device-identity-service' } },
            },
          ],
          ports: [{ port: 7001, protocol: 'TCP' }],
        },
        {
          from: [
            { podSelector: { matchLabels: { 'app.kubernetes.io/name': 'api-gateway-core' } } },
          ],
          ports: [{ port: 7001, protocol: 'TCP' }],
        },
      ],
    },
  };
  const body = renderBundle([config, tenancy, policy]);
  for (const feature of [
    'deviceForensicsValidation',
    'forensicsAiInbox',
    'tenancyNativeCredential',
  ])
    assert.ok(body.includes(`"name" "${feature}"`));
  assert.ok(body.includes('app.kubernetes.io/name: api-gateway-core'));
  const duplicate = structuredClone(policy);
  duplicate.spec.ingress.push(duplicate.spec.ingress[0]);
  assert.throws(() => renderBundle([duplicate]), /must occur exactly once/);
  const missing = structuredClone(policy);
  missing.spec.ingress.shift();
  assert.throws(() => renderBundle([missing]), /must occur exactly once/);
});

test('default and held feature inputs render matching ConfigMap and CSI checksum bodies', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'veyviz-feature-bindings-'));
  try {
    fs.mkdirSync(path.join(directory, 'templates'));
    fs.writeFileSync(
      path.join(directory, 'Chart.yaml'),
      'apiVersion: v2\nname: feature-bindings\nversion: 0.1.0\n',
    );
    fs.writeFileSync(
      path.join(directory, 'values.yaml'),
      'runtimePlaceholders:\n  forensics-ai-inbox-enabled: "true"\n',
    );
    fs.copyFileSync(
      'deploy/helm/veyviz-hub/templates/_helpers.tpl',
      path.join(directory, 'templates/_helpers.tpl'),
    );
    const config = {
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: { name: 'device-identity-config' },
      data: {
        EXISTING: 'kept',
        DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET_FILE: '/secret',
        FORENSICS_SERVICE_HOST: 'forensics-service',
        FORENSICS_SERVICE_PORT: '7001',
        FORENSICS_SERVICE_TLS_ENABLED: 'false',
      },
    };
    const secret = {
      apiVersion: 'secrets-store.csi.x-k8s.io/v1',
      kind: 'SecretProviderClass',
      metadata: { name: 'device-identity-service-secret-manager-owner-v2' },
      spec: {
        provider: 'gke',
        parameters: {
          secrets:
            '  - resourceName: "projects/test/secrets/prefix-existing/versions/1"\n    path: "EXISTING"\n  - resourceName: "projects/test/secrets/prefix-device-identity-forensics-validation-jwt-secret/versions/1"\n    path: "DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET"\n',
        },
      },
    };
    const pod = {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name: 'device-identity-service' },
      spec: {
        template: {
          metadata: {},
          spec: {
            containers: [
              {
                name: 'service',
                image: 'example@sha256:fixture',
                envFrom: [{ configMapRef: { name: config.metadata.name } }],
              },
            ],
            volumes: [
              {
                name: 'secrets',
                csi: {
                  driver: 'secrets-store-gke.csi.k8s.io',
                  volumeAttributes: { secretProviderClass: secret.metadata.name },
                },
              },
            ],
          },
        },
      },
    };
    const documents = [config, secret, pod];
    fs.writeFileSync(
      path.join(directory, 'templates/bindings.yaml'),
      renderBundle(filterRuntimeDocuments(documents)),
    );
    const render = (features, runtimePlaceholders = {}) => {
      const values = path.join(directory, 'input.json');
      const defaults = yaml.load(read('deploy/helm/veyviz-hub/values.yaml'));
      fs.writeFileSync(
        values,
        JSON.stringify({
          ...defaults,
          runtimeBundle: { enabled: true },
          runtimeFeatures: features,
          runtimePlaceholders,
          tenantCatalog: {},
          tenant: { ...defaults.tenant, domains: { hub: 'fixture.test', ingest: 'fixture.test' } },
        }),
      );
      const result = spawnSync(
        process.platform === 'win32' ? 'helm.exe' : 'helm',
        ['template', 'feature-bindings', directory, '-f', values],
        { encoding: 'utf8' },
      );
      return result;
    };
    const defaultResult = render({}),
      enabledResult = render({ deviceForensicsValidation: true }),
      heldResult = render({ deviceForensicsValidation: false });
    for (const result of [defaultResult, enabledResult, heldResult])
      assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(yaml.loadAll(defaultResult.stdout), yaml.loadAll(enabledResult.stdout));
    const held = yaml.loadAll(heldResult.stdout).filter(Boolean);
    assert.deepEqual(held.find((d) => d.kind === 'ConfigMap').data, { EXISTING: 'kept' });
    assert.equal(
      held.find((d) => d.kind === 'SecretProviderClass').spec.parameters.secrets,
      '  - resourceName: "projects/test/secrets/prefix-existing/versions/1"\n    path: "EXISTING"\n',
    );
    const hashBindings = (objects) =>
      objects.find((d) => d.kind === 'Deployment').spec.template.metadata.annotations;
    const previousHashes = hashBindings(held);
    const withoutDeferredPlaceholder = render(
      { deviceForensicsValidation: false, forensicsAiInbox: false },
      { 'forensics-ai-inbox-enabled': null },
    );
    assert.equal(withoutDeferredPlaceholder.status, 0, withoutDeferredPlaceholder.stderr);
    assert.equal(
      hashBindings(yaml.loadAll(withoutDeferredPlaceholder.stdout).filter(Boolean))[
        'checksum.veyviz.com/runtime-placeholders'
      ],
      '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a',
    );
    const changed = structuredClone(documents);
    changed[0].data.EXISTING = 'changed-held-binding';
    fs.writeFileSync(
      path.join(directory, 'templates/bindings.yaml'),
      renderBundle(filterRuntimeDocuments(changed)),
    );
    const changedResult = render({ deviceForensicsValidation: false });
    assert.equal(changedResult.status, 0, changedResult.stderr);
    assert.notDeepEqual(
      hashBindings(yaml.loadAll(changedResult.stdout).filter(Boolean)),
      previousHashes,
    );
    for (const features of [{ deviceForensicsValidation: 'false' }, { unknownFeature: false }])
      assert.notEqual(render(features).status, 0);
  } finally {
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(directory).startsWith('veyviz-feature-bindings-'));
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

const read = (file) => fs.readFileSync(file, 'utf8');

test('cost-cell generator preserves reviewed Keycloak pool presence and checksum without changing default profile', () => {
  const config = {
    apiVersion: 'v1',
    kind: 'ConfigMap',
    metadata: { name: 'keycloak-config' },
    data: {
      KC_DB_POOL_INITIAL_SIZE: '1',
      KC_DB_POOL_MAX_SIZE: '10',
      KC_DB_POOL_MIN_SIZE: '1',
      UNCHANGED: 'kept',
    },
  };
  const defaultText = renderBundle([config]);
  assert.equal(
    defaultText,
    [
      '{{- if and .Values.runtimeBundle.enabled (or (not .Values.runtimeBundle.profile) (eq .Values.runtimeBundle.profile "default")) }}',
      '# Generated by tools/deploy/render-helm-runtime-bundle.mjs.',
      '# Source: deploy/k8s/overlays/env/prod. Regenerate instead of editing by hand.',
      yaml.dump(config, { lineWidth: -1, noRefs: true, sortKeys: false }).trimEnd(),
      '{{- end }}',
      '',
    ].join('\n'),
  );
  // Use the same overlay and normalized object layout as the canonical generator.
  // Base YAML preserves name-first container keys; renderer markers consume Kustomize output.
  const canonical = spawnSync('kubectl', ['kustomize', 'deploy/k8s/overlays/env/cost-cell'], {
    encoding: 'utf8',
    shell: false,
    timeout: 30000,
    maxBuffer: 8 * 1024 * 1024,
  });
  assert.equal(canonical.status, 0, canonical.stderr || canonical.error?.message);
  const deployments = yaml
    .loadAll(canonical.stdout)
    .filter(
      (document) => document?.kind === 'Deployment' && document.metadata?.name === 'keycloak',
    );
  assert.equal(deployments.length, 1, 'exact canonical cost-cell Keycloak Deployment');
  const deployment = deployments[0];
  assert.equal(
    deployment.spec.template.spec.containers.filter(
      (container) => container.name === 'cloud-sql-proxy',
    ).length,
    1,
    'canonical Cloud SQL proxy retained',
  );
  const documents = filterRuntimeDocuments([config, deployment]);
  const originalChecksum = documents.find((d) => d.kind === 'Deployment').spec.template.metadata
    .annotations['checksum.veyviz.com/configmap-keycloak-config'];
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'veyviz-reviewed-keycloak-'));
  try {
    const chart = path.join(directory, 'chart');
    fs.cpSync('deploy/helm/veyviz-hub', chart, { recursive: true });
    const template = path.join(chart, 'templates/runtime-bundle-cost-cell.yaml');
    fs.writeFileSync(
      template,
      renderBundle(documents, {
        source: 'deploy/k8s/overlays/env/cost-cell',
        profile: 'cost-cell',
      }),
    );
    const render = (reviewed) => {
      const values = path.join(directory, 'reviewed.json');
      fs.writeFileSync(
        values,
        JSON.stringify({
          runtimeBundle: { enabled: true, profile: 'cost-cell' },
          ...(reviewed === undefined ? {} : { reviewedKeycloakRuntime: reviewed }),
        }),
      );
      return spawnSync(
        process.platform === 'win32' ? 'helm.exe' : 'helm',
        [
          'template',
          'reviewed-keycloak',
          chart,
          '--namespace',
          'veyviz-staging',
          '-f',
          'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml',
          '-f',
          values,
          '--show-only',
          'templates/runtime-bundle-cost-cell.yaml',
        ],
        { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 },
      );
    };
    for (const reviewed of [
      undefined,
      { enabled: false, pool: { KC_DB_POOL_MAX_SIZE: '999' }, checksum: 'ignored' },
    ]) {
      const result = render(reviewed);
      assert.equal(result.status, 0, result.stderr || result.error?.message);
      const output = yaml.loadAll(result.stdout).filter(Boolean);
      assert.deepEqual(output.find((d) => d.kind === 'ConfigMap').data, config.data);
      assert.equal(
        output.find((d) => d.kind === 'Deployment').spec.template.metadata.annotations[
          'checksum.veyviz.com/configmap-keycloak-config'
        ],
        originalChecksum,
      );
    }
    const reviewed = {
      enabled: true,
      pool: { KC_DB_POOL_INITIAL_SIZE: '0', KC_DB_POOL_MAX_SIZE: '3', UNREVIEWED: 'ignored' },
      checksum: 'sha256:retained-live-fixture',
    };
    const result = render(reviewed);
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    const output = yaml.loadAll(result.stdout).filter(Boolean);
    assert.deepEqual(output.find((d) => d.kind === 'ConfigMap').data, {
      KC_DB_POOL_INITIAL_SIZE: '0',
      KC_DB_POOL_MAX_SIZE: '3',
      UNCHANGED: 'kept',
    });
    assert.equal(
      output.find((d) => d.kind === 'Deployment').spec.template.metadata.annotations[
        'checksum.veyviz.com/configmap-keycloak-config'
      ],
      reviewed.checksum,
    );
    const missingChecksum = render({ ...reviewed, checksum: '' });
    assert.notEqual(missingChecksum.status, 0);
    assert.match(missingChecksum.stderr, /Reviewed live Keycloak checksum is required/);
  } finally {
    assert.equal(path.dirname(directory), path.resolve(os.tmpdir()));
    assert.ok(path.basename(directory).startsWith('veyviz-reviewed-keycloak-'));
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('bundle transform retains dashboard and topology alert owner settings', () => {
  const names = [
    'api-gateway-alerts-config',
    'api-gateway-core-config',
    'topology-service-config',
    'unrelated-config',
  ];
  const documents = names.map((name) => ({
    apiVersion: 'v1',
    kind: 'ConfigMap',
    metadata: { name },
    data: { EXISTING: 'unchanged' },
  }));
  const before = structuredClone(documents);
  const transformed = filterRuntimeDocuments(documents);
  assert.deepEqual(documents, before);
  for (const document of transformed) {
    const expected = { EXISTING: 'unchanged' };
    if (document.metadata.name.startsWith('api-gateway-'))
      expected.DASHBOARD_STATS_STREAM_ENABLED = '<dashboard-stats-stream-enabled>';
    if (document.metadata.name === 'topology-service-config')
      Object.assign(expected, {
        ALERTS_SERVICE_HOST: 'alerts-service',
        ALERTS_SERVICE_PORT: '7001',
      });
    assert.deepEqual(document.data, expected);
  }
});

test('canonical boolean quoting preserves every Helm-rendered resource in both bundle profiles', () => {
  const chart = 'deploy/helm/veyviz-hub';
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'veyviz-bundle-quoting-'));
  try {
    const priorChart = path.join(directory, 'prior');
    fs.cpSync(chart, priorChart, { recursive: true });
    for (const file of ['runtime-bundle.yaml', 'runtime-bundle-cost-cell.yaml']) {
      const target = path.join(priorChart, 'templates', file);
      let text = read(target);
      for (const [name, key, placeholder] of [
        [
          'device-identity-config',
          'FORENSICS_SERVICE_TLS_ENABLED',
          'forensics-service-tls-enabled',
        ],
        ['forensics-service-config', 'FORENSICS_AI_INBOX_ENABLED', 'forensics-ai-inbox-enabled'],
      ]) {
        const canonical = `  ${key}: {{ include "veyviz-hub.runtimeValue" (dict "root" . "name" "${placeholder}") | quote }}`;
        let matched = 0;
        text = text
          .split('---\n')
          .map((document) => {
            if (
              !/^kind: ConfigMap$/m.test(document) ||
              !new RegExp(`^  name: ${name}$`, 'm').test(document)
            )
              return document;
            assert.equal(document.split(canonical).length - 1, 1);
            matched += 1;
            return document.replace(
              canonical,
              () =>
                `  ${key}: '{{ include "veyviz-hub.runtimeValue" (dict "root" . "name" "${placeholder}") }}'`,
            );
          })
          .join('---\n');
        assert.equal(matched, 1);
      }
      fs.writeFileSync(target, text);
    }
    const render = (target, profile, value) => {
      const result = spawnSync(
        process.platform === 'win32' ? 'helm.exe' : 'helm',
        [
          'template',
          'bundle-quoting',
          target,
          '--namespace',
          'veyviz-staging',
          '-f',
          `${chart}/veyviz-staging-premium-shared-cost.yaml`,
          '--set',
          // Exercise the retained Device Identity config in the optional processor branch.
          `runtimeBundle.profile=${profile},cloudProcessor.enabled=true`,
          '--show-only',
          `templates/runtime-bundle${profile === 'cost-cell' ? '-cost-cell' : ''}.yaml`,
          '--set-string',
          `runtimePlaceholders.forensics-service-tls-enabled=${value},runtimePlaceholders.forensics-ai-inbox-enabled=${value},runtimePlaceholders.dashboard-stats-stream-enabled=${value}`,
        ],
        { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
      );
      assert.equal(result.status, 0, result.stderr || result.error?.message);
      return yaml.loadAll(result.stdout).filter(Boolean);
    };
    for (const profile of ['default', 'cost-cell']) {
      for (const value of ['true', 'false']) {
        const current = render(chart, profile, value);
        assert.ok(
          isDeepStrictEqual(current, render(priorChart, profile, value)),
          `${profile}/${value}: rendered bundle resources changed`,
        );
        const config = (name) =>
          current.find(
            (document) => document.kind === 'ConfigMap' && document.metadata.name === name,
          ).data;
        assert.equal(config('device-identity-config').FORENSICS_SERVICE_TLS_ENABLED, value);
        assert.equal(config('forensics-service-config').FORENSICS_AI_INBOX_ENABLED, value);
        for (const name of ['api-gateway-alerts-config', 'api-gateway-core-config'])
          assert.equal(config(name).DASHBOARD_STATS_STREAM_ENABLED, value);
        assert.equal(config('topology-service-config').ALERTS_SERVICE_HOST, 'alerts-service');
        assert.equal(config('topology-service-config').ALERTS_SERVICE_PORT, '7001');
      }
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('canonical Kustomize owns the complete high-risk owner secret contracts', () => {
  const platform = read(
    'deploy/k8s/base/security/secret-delivery/secret-provider-class-placeholders.yaml',
  );
  const alerts = read('deploy/k8s/base/alerts/secret-provider-class-placeholders.yaml');
  const liveVideo = read('deploy/k8s/base/live-video/secret-provider-class-placeholders.yaml');
  const runtimeConfig = read(
    'deploy/k8s/base/runtime-config-controller/secret-provider-class.yaml',
  );
  const allSources = [platform, alerts, liveVideo, runtimeConfig].join('\n');

  for (const sourceName of [
    'api-gateway-alerts-secret-manager-placeholder',
    'api-gateway-core-secret-manager-placeholder',
    'device-identity-service-secret-manager-placeholder',
    'runtime-config-controller-secret-manager',
    'signaling-owner-secret-manager-placeholder',
    'topology-service-secret-manager-placeholder',
  ]) {
    assert.match(allSources, new RegExp(`name: ${sourceName}`));
  }

  for (const secretPath of [
    'IAM_INTERNAL_SERVICE_TOKEN',
    'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN',
    'LIVE_VIDEO_INTERNAL_SERVICE_TOKEN',
    'REDIS_PUBLISHER_LIFECYCLE_INTERNAL_SERVICE_TOKEN',
    'RUNTIME_CONFIG_INTERNAL_SERVICE_TOKEN',
    'SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN',
    'AI_REDIS_URL',
    'MQTT_BRIDGE_INTERNAL_TOKEN',
  ]) {
    assert.match(allSources, new RegExp(`path: "${secretPath}"`));
  }
});

test('parity inventory classifies all retained drift without weakening exact enforcement', () => {
  const audit = read('tools/deploy/audit-helm-runtime-bundle-parity.mjs');
  assert.match(audit, /classificationVersion: 1/);
  assert.match(audit, /committed bundles remain authoritative until exact parity/);
  assert.match(audit, /if \(enforce && !exactMatch\)/);
  assert.match(audit, /canonical-kustomize-workload-drift/);
  assert.match(audit, /canonical-kustomize-network-rbac-service-drift/);
  assert.match(audit, /canonical-kustomize-secret-contract-drift/);
  assert.match(audit, /canonical-kustomize-runtime-config-drift/);
  assert.match(audit, /canonical-kustomize-workload-identity-drift/);
  assert.match(audit, /unclassified.length > 0/);
});
