import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import test from 'node:test';
import yaml from 'js-yaml';
import { assertI5AlertsTlsSources, filterRuntimeDocuments, renderBundle, materializeMeasurementV2Runtime } from './render-helm-runtime-bundle.mjs';
import { createHash } from 'node:crypto';

test('Measurement V2 scoped current render changes only the two owner maps and checksums without Git', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'veyviz-measurement-scope-'));
  try {
    const chart = path.join(directory, 'chart');
    fs.cpSync('deploy/helm/veyviz-hub', chart, { recursive: true });
    // Reuse the existing source-diff certificate fixture; this is not TLS qualification.
    const pkiPath = path.join(chart, 'templates/internal-http-pki.yaml');
    let fixture = fs.readFileSync(pkiPath, 'utf8');
    for (const [original, deterministic] of [
      ['genCA (printf "%s-internal-http-ca" .Release.Name) $days', '(dict "Cert" "SOURCE-DIFF-CA-CERT" "Key" "SOURCE-DIFF-CA-KEY")'],
      ['genSignedCert $service nil $dns $days $ca', '(dict "Cert" "SOURCE-DIFF-SERVICE-CERT" "Key" "SOURCE-DIFF-SERVICE-KEY")'],
    ]) {
      assert.equal(fixture.split(original).length - 1, 1);
      fixture = fixture.replace(original, deterministic);
    }
    fs.writeFileSync(pkiPath, fixture);
    const enabledFlags = { ingestEnabled: true, ruleEngineMode: 'active', tenantAllowlist: ['gated-community'], countOnlyEnabled: false, redisIngestEnabled: false, redisStartId: '' };
    const checksum = value => createHash('sha256').update(JSON.stringify(Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))))).digest('hex');
    function render(profile, enabled, redis = {}) {
      const override = path.join(directory, 'flags.json');
      fs.writeFileSync(override, JSON.stringify({ runtimeBundle: { enabled: true, profile }, measurementV2: enabled ? { ...enabledFlags, ...redis } : { ingestEnabled: false, ruleEngineMode: 'off', tenantAllowlist: [] } }));
      const result = spawnSync('helm', ['template', 'measurement-scope', chart, '--namespace', 'veyviz-staging', '-f', 'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml', '-f', override], { encoding: 'utf8', timeout: 30000, maxBuffer: 16 * 1024 * 1024 });
      assert.equal(result.status, 0, result.stderr);
      return yaml.loadAll(result.stdout).filter(Boolean);
    }
    for (const profile of ['default', 'cost-cell']) {
      const held = render(profile, false), actual = render(profile, true);
      const expected = structuredClone(held);
      const touched = [];
      for (const body of expected) {
        const name = body.metadata.name;
        if (body.kind === 'ConfigMap' && ['analytics-service-config', 'topology-service-config'].includes(name)) {
          Object.assign(body.data, { MEASUREMENT_V2_INGEST_ENABLED: 'true', MEASUREMENT_V2_RULE_ENGINE_MODE: 'active', MEASUREMENT_V2_TENANT_ALLOWLIST: 'gated-community' });
          if (name === 'topology-service-config') {
            for (const key of ['ANALYTICS_SERVICE_HOST', 'ANALYTICS_SERVICE_PORT', 'ANALYTICS_SERVICE_TLS_ENABLED'])
              assert.equal(Object.hasOwn(body.data, key), false, `${profile}: disabled Topology must not override ${key}`);
            Object.assign(body.data, { ANALYTICS_SERVICE_HOST: 'analytics-service', ANALYTICS_SERVICE_PORT: '7001', ANALYTICS_SERVICE_TLS_ENABLED: 'false' });
          }
          touched.push(body.kind + '/' + name);
        }
        if (body.kind === 'Deployment' && ['analytics-service', 'topology-service'].includes(name)) {
          body.spec.template.metadata.annotations['checksum.veyviz.com/measurement-v2'] = checksum(name === 'topology-service' ? { ...enabledFlags, analyticsServiceHost: 'analytics-service', analyticsServicePort: '7001', analyticsServiceTlsEnabled: 'false' } : enabledFlags);
          touched.push(body.kind + '/' + name);
        }
      }
      assert.deepEqual(touched.sort(), ['ConfigMap/analytics-service-config', 'ConfigMap/topology-service-config', 'Deployment/analytics-service', 'Deployment/topology-service']);
      assert.deepEqual(actual, expected, profile + ': complete resource copies changed outside the owner flags/checksums');
      const bridgeChecksum = docs => docs.find(d => d.kind === 'Deployment' && d.metadata.name === 'redis-publisher-bridge')
        .spec.template.metadata.annotations['checksum.veyviz.com/redis-publisher-bridge-config'];
      const cursor = render(profile, true, { redisStartId: '1-0', redisSourceStartId: '2-0' });
      const redis = render(profile, true, { redisIngestEnabled: true, redisStartId: '1-0', redisSourceStartId: '2-0' });
      const internalOnly = render(profile, true, { redisStartId: '3-0', redisSourceStartId: '2-0' });
      const bridgeConfig = docs => docs.find(d => d.kind === 'ConfigMap' && d.metadata.name === 'redis-publisher-bridge-config').data;
      const analyticsConfig = docs => docs.find(d => d.kind === 'ConfigMap' && d.metadata.name === 'analytics-service-config').data;
      assert.equal(bridgeConfig(cursor).MEASUREMENT_V2_REDIS_START_ID, '1-0');
      assert.equal(bridgeConfig(cursor).MEASUREMENT_V2_REDIS_SOURCE_START_ID, '2-0');
      assert.equal(bridgeConfig(internalOnly).MEASUREMENT_V2_REDIS_START_ID, analyticsConfig(internalOnly).MEASUREMENT_V2_REDIS_START_ID);
      assert.equal(bridgeConfig(internalOnly).MEASUREMENT_V2_REDIS_START_ID, '3-0');
      assert.equal(bridgeConfig(internalOnly).MEASUREMENT_V2_REDIS_SOURCE_START_ID, '2-0');
      assert.notEqual(bridgeChecksum(cursor), bridgeChecksum(internalOnly), 'changing only the internal cut must roll bridge');
      assert.notEqual(bridgeChecksum(actual), bridgeChecksum(cursor), 'consumed Redis source cursor must roll bridge');
      assert.notEqual(bridgeChecksum(cursor), bridgeChecksum(redis), 'consumed Redis admission must roll bridge');
      const topologyConfig = actual.find(body => body.kind === 'ConfigMap' && body.metadata.name === 'topology-service-config').data;
      const serviceLinks = { ANALYTICS_SERVICE_HOST: '10.0.0.1', ANALYTICS_SERVICE_PORT: 'tcp://10.0.0.1:7001' };
      assert.equal(Number.isNaN(Number(serviceLinks.ANALYTICS_SERVICE_PORT)), true, 'fixture reproduces the Kubernetes service-link port poison');
      const effective = { ...serviceLinks, ...topologyConfig };
      assert.equal(effective.ANALYTICS_SERVICE_HOST, 'analytics-service');
      assert.equal(effective.ANALYTICS_SERVICE_PORT, '7001', 'ConfigMap must supply a string port, not a service-link URL');
      assert.equal(Number(effective.ANALYTICS_SERVICE_PORT), 7001);
      const topologyAnnotations = actual.find(body => body.kind === 'Deployment' && body.metadata.name === 'topology-service').spec.template.metadata.annotations;
      assert.notEqual(topologyAnnotations['checksum.veyviz.com/measurement-v2'], checksum({ ...enabledFlags, analyticsServiceTlsEnabled: 'false' }), 'explicit endpoint must roll Topology beyond the prior TLS-only checksum');
      const heldTopologyAnnotations = held.find(body => body.kind === 'Deployment' && body.metadata.name === 'topology-service').spec.template.metadata.annotations;
      assert.equal(Object.hasOwn(heldTopologyAnnotations, 'checksum.veyviz.com/measurement-v2'), false);
    }
  } finally {
    assert(path.dirname(directory) === fs.realpathSync(os.tmpdir()) && path.basename(directory).startsWith('veyviz-measurement-scope-') && !fs.lstatSync(directory).isSymbolicLink());
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('generic I3 gates render only Alerts config and rollout checksum in both canonical profiles', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'veyviz-generic-i3-scope-'));
  try {
    const chart = path.join(directory, 'chart');
    fs.cpSync('deploy/helm/veyviz-hub', chart, { recursive: true });
    // Keep certificate randomness out of resource diffs; this does not qualify TLS.
    const pkiPath = path.join(chart, 'templates/internal-http-pki.yaml');
    let fixture = fs.readFileSync(pkiPath, 'utf8');
    for (const [original, deterministic] of [
      ['genCA (printf "%s-internal-http-ca" .Release.Name) $days', '(dict "Cert" "SOURCE-DIFF-CA-CERT" "Key" "SOURCE-DIFF-CA-KEY")'],
      ['genSignedCert $service nil $dns $days $ca', '(dict "Cert" "SOURCE-DIFF-SERVICE-CERT" "Key" "SOURCE-DIFF-SERVICE-KEY")'],
    ]) {
      assert.equal(fixture.split(original).length - 1, 1);
      fixture = fixture.replace(original, deterministic);
    }
    fs.writeFileSync(pkiPath, fixture);
    const gates = {
      'i3-generic-point-path-qualified': 'I3_GENERIC_POINT_PATH_QUALIFIED',
      'i3-generic-ordered-path-qualified': 'I3_GENERIC_ORDERED_PATH_QUALIFIED',
      'i3-generic-initial-effect-path-qualified': 'I3_GENERIC_INITIAL_EFFECT_PATH_QUALIFIED',
    };
    const override = path.join(directory, 'flags.json');
    function render(profile, values = {}) {
      fs.writeFileSync(override, JSON.stringify({ runtimeBundle: { enabled: true, profile }, ...values }));
      return spawnSync('helm', ['template', 'generic-i3-scope', chart, '--namespace', 'veyviz-staging', '-f', 'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml', '-f', override], { encoding: 'utf8', timeout: 30000, maxBuffer: 16 * 1024 * 1024 });
    }
    function documents(profile, values) {
      const result = render(profile, values);
      assert.equal(result.status, 0, result.stderr);
      return yaml.loadAll(result.stdout).filter(Boolean);
    }
    for (const [profile, source, file] of [
      ['default', 'deploy/k8s/overlays/env/prod', 'runtime-bundle.yaml'],
      ['cost-cell', 'deploy/k8s/overlays/env/cost-cell', 'runtime-bundle-cost-cell.yaml'],
    ]) {
      const canonical = spawnSync('kubectl', ['kustomize', source], { encoding: 'utf8', timeout: 30000, maxBuffer: 16 * 1024 * 1024 });
      assert.equal(canonical.status, 0, canonical.stderr);
      fs.writeFileSync(path.join(chart, 'templates', file), renderBundle(filterRuntimeDocuments(yaml.loadAll(canonical.stdout).filter(Boolean)), { source, profile, strictI5: true }));
      const held = documents(profile);
      const alertsConfig = held.find(d => d.kind === 'ConfigMap' && d.metadata.name === 'alerts-service-config');
      assert.ok(alertsConfig);
      for (const key of Object.values(gates)) assert.equal(alertsConfig.data[key], 'false');
      assert.deepEqual(documents(profile, { connectedRelease: Object.fromEntries(Object.keys(gates).map(key => [key, 'false'])) }), held);
      for (const enabled of [...Object.keys(gates).map(key => [key]), Object.keys(gates)]) {
        const actual = documents(profile, { connectedRelease: Object.fromEntries(enabled.map(key => [key, 'true'])) });
        const expected = structuredClone(held);
        const touched = [];
        for (const body of expected) {
          if (body.kind === 'ConfigMap' && body.metadata.name === 'alerts-service-config') {
            for (const key of enabled) body.data[gates[key]] = 'true';
            touched.push('ConfigMap/alerts-service-config');
          }
          if (body.kind === 'Deployment' && body.metadata.name === 'alerts-service') {
            const checksumKey = 'checksum.veyviz.com/connected-release';
            const checksum = actual.find(d => d.kind === 'Deployment' && d.metadata.name === 'alerts-service').spec.template.metadata.annotations[checksumKey];
            assert.match(checksum, /^[a-f0-9]{64}$/);
            assert.notEqual(checksum, body.spec.template.metadata.annotations[checksumKey], profile + ': each consumed gate must roll Alerts');
            body.spec.template.metadata.annotations[checksumKey] = checksum;
            touched.push('Deployment/alerts-service');
          }
        }
        assert.deepEqual(touched.sort(), ['ConfigMap/alerts-service-config', 'Deployment/alerts-service']);
        assert.deepEqual(actual, expected, profile + ': generic I3 gates changed unrelated resources');
      }
      for (const gate of Object.keys(gates)) {
        for (const value of [true, false, 1, 'TRUE', '']) {
          const rejected = render(profile, { connectedRelease: { [gate]: value } });
          assert.notEqual(rejected.status, 0, profile + ': reject ' + gate + '=' + JSON.stringify(value));
          assert.match(rejected.stderr, /connectedRelease accepts only reviewed string fields|Visit qualification gates must be true\/false strings/);
        }
        const rejected = render(profile, { runtimePlaceholders: { [gate]: 'true' } });
        assert.notEqual(rejected.status, 0, profile + ': reject placeholder gate ' + gate);
        assert.match(rejected.stderr, /connectedRelease fields must not be supplied through runtimePlaceholders/);
      }
    }
  } finally {
    assert(path.dirname(directory) === fs.realpathSync(os.tmpdir()) && path.basename(directory).startsWith('veyviz-generic-i3-scope-') && !fs.lstatSync(directory).isSymbolicLink());
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('full generator requires I5 markers while partial fixtures may omit them', () => {
  assert.doesNotThrow(() => renderBundle([]));
  assert.throws(() => renderBundle([], { strictI5: true }), /I5 Alerts TLS source inventory changed/);
  const ledger = { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'operations-ledger-config' }, data: { EXISTING: 'kept' } };
  assert.throws(() => renderBundle([ledger], { strictI5: true }), /I5 ConfigMap\/operations-ledger-config marker missing or ambiguous/);
});

test('I5 Alerts TLS inventory rejects balanced receiver changes and duplicate bindings', () => {
  const sources = [
    ...['alerts-service', 'analytics-service', 'api-gateway-alerts', 'api-gateway-core',
      'device-identity', 'mobile-experience-service', 'operations-ledger', 'recordings-service', 'reports-service',
      'topology-service', 'watchlist-service'].map(name => `ConfigMap/${name}-config/ALERTS_SERVICE_TLS_ENABLED`),
    'Deployment/topology-service/checksum.veyviz.com/alerts-service-tls-enabled',
    'Deployment/watchlist-service/checksum.veyviz.com/watchlist-alerts-transport',
  ];
  assert.doesNotThrow(() => assertI5AlertsTlsSources(sources.toReversed()));
  for (const changed of [
    sources.slice(1),
    [...sources, sources[0]],
    [sources[1], ...sources.slice(1)],
    sources.map(source => source.replace('ConfigMap/device-identity-config/', 'ConfigMap/unexpected-service-config/')),
    sources.map(source => source.replace('/ALERTS_SERVICE_TLS_ENABLED', '/UNRELATED_TLS_ENABLED')),
  ]) assert.throws(() => assertI5AlertsTlsSources(changed), /I5 Alerts TLS source inventory changed/);
});

test('owner config insertion anchors data without matching metadata', () => {
  const source = { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'operations-ledger-config', annotations: { 'operator.example/keep': 'preserved' } }, data: { EXISTING: 'kept' } };
  const original = structuredClone(source);
  const generated = renderBundle([source]);
  assert.equal(generated.split('\ndata:\n').length, 2);
  assert.ok(generated.includes('  EXISTING: kept\n'));
  assert.ok(generated.includes('    operator.example/keep: preserved\n'));
  assert.equal(generated.split('  OPERATIONS_MANUAL_VISITS_ENABLED:').length, 2);
  assert.deepEqual(source, original);
  assert.throws(() => renderBundle([{ ...source, metadata: { ...source.metadata, name: 'signaling-config' }, data: {} }]), /signaling-config owner binding missing or duplicate/);
});

test('Recordings generator preserves all reviewed owner bindings in both maintained profiles', () => {
  const source = yaml.load(fs.readFileSync('deploy/k8s/base/recordings/recordings-service/configmap.yaml', 'utf8'));
  const original = structuredClone(source);
  const generated = renderBundle([source]);
  for (const file of ['runtime-bundle.yaml', 'runtime-bundle-cost-cell.yaml']) {
    const maintained = fs.readFileSync('deploy/helm/veyviz-hub/templates/' + file, 'utf8')
      .split('---\n').find(document => /^kind: ConfigMap$/m.test(document) && /^  name: recordings-service-config$/m.test(document));
    const bindings = maintained.split('\n').filter(line => {
      const key = line.match(/^  ([A-Z][A-Z0-9_]*):/)?.[1];
      return key && !Object.hasOwn(source.data, key);
    });
    assert.equal(bindings.length, 22, file + ': complete reviewed native binding inventory');
    for (const binding of bindings) assert.equal(generated.split(binding + '\n').length, 2, file + ': ' + binding);
  }
  assert.deepEqual(source, original, 'rendering must not mutate source ConfigMaps');
  delete source.data.INTERNAL_SERVICE_CERT_DIR;
  assert.throws(() => renderBundle([source]), /recordings-service-config owner binding missing or duplicate/);
});

test('current canonical profiles retain reviewed owner gates credentials and rollout controls', () => {
  const contracts = {
    'ConfigMap/alerts-service-config': ['ALERTS_STORAGE_BINDINGS_JSON', 'ALERT_MEDIA_UPLOAD_BINDING_ID', 'ALERT_MEDIA_UPLOAD_BINDING_REVISION', 'TENANCY_SERVICE_HOST', 'TENANCY_SERVICE_PORT', 'TENANCY_SERVICE_TLS_ENABLED', 'TOPOLOGY_SERVICE_TLS_ENABLED', 'I4_SOURCE_CUTOVER_PERMIT', 'D4_COUNT_READER_COHORT', 'D4_COUNT_READER_PERMIT', 'D4_COUNT_READER_CAPABILITY_SCOPE', 'I3_VISIT_PATH_QUALIFIED', 'I4_CONFIGURED_PATH_QUALIFIED', 'I3_HEALTH_PATH_QUALIFIED', 'I3_LEDGER_PATH_QUALIFIED', 'D4_COUNT_PATH_QUALIFIED', 'I3_PREDICATE_PATH_QUALIFIED', 'RESPONSE_POLICY_STAFF_DISPATCH_ENABLED'],
    'ConfigMap/analytics-service-config': ['I3_HEALTH_PATH_QUALIFIED', 'REDIS_PUBLISHER_LIFECYCLE_SERVICE_HOST', 'REDIS_PUBLISHER_LIFECYCLE_SERVICE_PORT'],
    'ConfigMap/api-gateway-alerts-config': ['ALERTS_STORAGE_BINDINGS_JSON'],
    'ConfigMap/api-gateway-core-config': ['RECORDINGS_STORAGE_BINDINGS_JSON', 'ALERTS_STORAGE_BINDINGS_JSON', 'FORENSICS_STORAGE_BINDINGS_JSON', 'RTSP_PUBLISH_JWT_ISSUER'],
    'ConfigMap/operations-ledger-config': ['OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED', 'OPERATIONS_VISIT_CAMERA_BINDING_QUALIFIED', 'OPERATIONS_VISIT_POLICY_LINK_QUALIFIED', 'OPERATIONS_MANUAL_VISITS_ENABLED'],
    'ConfigMap/signaling-config': ['API_GATEWAY_BASE', 'RTSP_PUBLISH_JWT_ISSUER', 'NODE_EXTRA_CA_CERTS'],
    'Deployment/alerts-service': ['provider-storage', 'connected-release', 'd4-reader-continuity'],
    'Deployment/analytics-service': ['connected-health'],
    'Deployment/api-gateway-alerts': ['provider-storage'],
    'Deployment/api-gateway-core': ['stream-ticket-issuer', 'provider-storage'],
    'Deployment/operations-ledger-service': ['visit-policy-gates'],
    'Deployment/recordings-service': ['recording-actions', 'provider-storage'],
    'Deployment/signaling': ['historical-authority'],
    'Deployment/tenancy-service': ['operator-realm'],
  };
  function resource(text, identity) {
    const [kind, name] = identity.split('/');
    const matches = text.split('---\n').filter(document => new RegExp(`^kind: ${kind}$`, 'm').test(document) && new RegExp(`^  name: ${name}$`, 'm').test(document));
    assert.equal(matches.length, 1, identity);
    return matches[0];
  }
  for (const [profile, source, file] of [
    ['default', 'deploy/k8s/overlays/env/prod', 'runtime-bundle.yaml'],
    ['cost-cell', 'deploy/k8s/overlays/env/cost-cell', 'runtime-bundle-cost-cell.yaml'],
  ]) {
    const canonical = spawnSync('kubectl', ['kustomize', source], { encoding: 'utf8', timeout: 30000, maxBuffer: 16 * 1024 * 1024 });
    assert.equal(canonical.status, 0, canonical.stderr);
    const generated = renderBundle(filterRuntimeDocuments(yaml.loadAll(canonical.stdout).filter(Boolean)), { profile, strictI5: true });
    const maintained = fs.readFileSync('deploy/helm/veyviz-hub/templates/' + file, 'utf8');
    for (const [identity, keys] of Object.entries(contracts)) {
      const expected = resource(maintained, identity), actual = resource(generated, identity);
      for (const key of keys) {
        const prefix = identity.startsWith('ConfigMap/') ? `  ${key}:` : `        checksum.veyviz.com/${key}:`;
        const lines = expected.split('\n').filter(line => line.startsWith(prefix));
        assert.equal(lines.length, 1, profile + ': reviewed ' + identity + '/' + key);
        assert.equal(actual.split(lines[0] + '\n').length, 2, profile + ': retained ' + identity + '/' + key);
      }
    }
    for (const [identity, markers] of [
      ['Deployment/recordings-service', ['IAM_INTERNAL_SERVICE_TOKEN_FILE', 'ALERTS_INTERNAL_SERVICE_TOKEN_FILE', 'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE', 'RTSP_PUBLISH_JWT_PUBLIC_KEY_PEM']],
      ['Deployment/analytics-service', ['REDIS_PUBLISHER_LIFECYCLE_INTERNAL_SERVICE_TOKEN_FILE']],
      ['Deployment/tenancy-service', ['PLATFORM_OPERATOR_REALM']],
      ['SecretProviderClass/recordings-service-secret-manager-placeholder', ['IAM_INTERNAL_SERVICE_TOKEN', 'ALERTS_INTERNAL_SERVICE_TOKEN', 'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN']],
      ['SecretProviderClass/analytics-service-secret-manager-placeholder', ['REDIS_PUBLISHER_LIFECYCLE_INTERNAL_SERVICE_TOKEN']],
    ]) {
      const actual = resource(generated, identity);
      for (const marker of markers) assert.ok(actual.includes(marker), profile + ': ' + identity + '/' + marker);
    }
    const signaling = resource(generated, 'Deployment/signaling');
    assert.ok(signaling.includes('mountPath: /run/gateway-authority-ca'));
    assert.ok(signaling.includes("secretName: '{{ .Values.internalHttpPki.secretName }}'"));
  }
});

test('Measurement V2 generator and both maintained profile preambles stay byte equal', () => {
  for (const profile of ['default', 'cost-cell']) {
    const name = profile === 'cost-cell' ? 'runtime-bundle-cost-cell.yaml' : 'runtime-bundle.yaml';
    const maintained = fs.readFileSync('deploy/helm/veyviz-hub/templates/' + name, 'utf8');
    assert.equal(
      renderBundle([], { profile }).split('# Generated by')[0],
      maintained.split('# Generated by')[0],
    );
  }
});

test('cost-cell regeneration preserves the exact reviewed controller Service metadata cleanup and document order', () => {
  const service = {
    apiVersion: 'v1', kind: 'Service',
    metadata: {
      annotations: { 'veyviz.io/gitops-entrypoint': 'env-cost-cell', 'veyviz.io/scaffold': 'true', 'veyviz.io/source-doc': 'docs/gke-e2-standard-2-cost-cell.md' },
      labels: { 'app.kubernetes.io/component': 'runtime-config', 'app.kubernetes.io/name': 'runtime-config-controller', 'app.kubernetes.io/part-of': 'veyviz-hub', 'gitops.veyviz.com/environment': 'prod', 'gitops.veyviz.com/scope': 'environment', 'runtime.veyviz.com/phase': 'phase-1', 'veyviz.io/cost-cell': 'e2-standard-2' },
      name: 'runtime-config-controller',
    },
    spec: { ports: [{ name: 'http', port: 4012, targetPort: 'health' }], selector: { 'app.kubernetes.io/component': 'runtime-config', 'app.kubernetes.io/name': 'runtime-config-controller' }, type: 'ClusterIP' },
  };
  const expectedService = structuredClone(service);
  delete expectedService.metadata.annotations;
  expectedService.metadata.labels = { 'app.kubernetes.io/component': 'runtime-config', 'app.kubernetes.io/name': 'runtime-config-controller', 'app.kubernetes.io/part-of': 'veyviz-hub' };
  const canonical = fs.readFileSync('deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml', 'utf8').split('---\n').filter(document => /^kind: Service$/m.test(document) && /^  name: runtime-config-controller$/m.test(document));
  assert.equal(canonical.length, 1);
  assert.deepEqual(yaml.load(canonical[0]), expectedService, 'fixture must remain the exact reviewed complete Service body');
  const other = structuredClone(service);
  other.metadata.name = 'unrelated-service';
  for (const keepAnnotation of [false, true]) {
    const input = [other, structuredClone(service), other];
    const expected = [other, structuredClone(expectedService), other];
    if (keepAnnotation) {
      input[1].metadata.annotations['operator.example/keep'] = 'retained';
      expected[1].metadata = { annotations: { 'operator.example/keep': 'retained' }, ...expected[1].metadata };
      input[1].metadata.labels['operator.example/keep'] = 'retained';
      expected[1].metadata.labels['operator.example/keep'] = 'retained';
    }
    const original = structuredClone(input);
    for (const profile of ['default', 'cost-cell']) {
      const text = renderBundle(input, { source: 'fixture', profile });
      const bodies = profile === 'cost-cell' ? expected : original;
      const expectedText = ['# Generated by tools/deploy/render-helm-runtime-bundle.mjs.', '# Source: fixture. Regenerate instead of editing by hand.', bodies.map(body => yaml.dump(body, { lineWidth: -1, noRefs: true, sortKeys: false })).join('---\n').trimEnd(), '{{- end }}', ''].join('\n');
      assert.equal(text.slice(text.indexOf('# Generated by')), expectedText, `${profile}: complete copies/count/order/duplicate multiplicity must be retained`);
      assert.deepEqual(input, original, 'rendering must not mutate caller objects');
    }
  }
});

test('Measurement V2 generator emits the exact maintained Topology endpoint block and checksum in both profiles', () => {
  const config = { kind: 'ConfigMap', metadata: { name: 'topology-service-config' } };
  const deployment = { kind: 'Deployment', metadata: { name: 'topology-service' } };
  const generatedConfig = materializeMeasurementV2Runtime("  MEASUREMENT_V2_INGEST_ENABLED: 'false'\n  MEASUREMENT_V2_TENANT_ALLOWLIST: ''", config);
  const generatedDeployment = materializeMeasurementV2Runtime('        checksum.veyviz.com/configmap-topology-service-config: held', deployment);
  const envBlock = generatedConfig.match(/{{- if \$measurementV2Enabled }}\n[\s\S]*?{{- end }}/)[0];
  assert.ok(envBlock.includes("  ANALYTICS_SERVICE_HOST: analytics-service\n  ANALYTICS_SERVICE_PORT: '7001'\n"));
  const checksumLine = generatedDeployment.split('\n').find(line => line.includes('checksum.veyviz.com/measurement-v2:'));
  for (const file of ['runtime-bundle.yaml', 'runtime-bundle-cost-cell.yaml']) {
    const source = fs.readFileSync('deploy/helm/veyviz-hub/templates/' + file, 'utf8');
    const documents = source.split('---\n');
    const maintainedConfig = documents.filter(document => /^kind: ConfigMap$/m.test(document) && /^  name: topology-service-config$/m.test(document));
    const maintainedDeployment = documents.filter(document => /^kind: Deployment$/m.test(document) && /^  name: topology-service$/m.test(document));
    assert.equal(maintainedConfig.length, 1);
    assert.equal(maintainedDeployment.length, 1);
    assert.equal(maintainedConfig[0].split(envBlock).length - 1, 1, file + ': exact generated conditional endpoint block');
    assert.equal(maintainedDeployment[0].split(checksumLine).length - 1, 1, file + ': exact generated endpoint checksum');
  }
});

test('Measurement V2 default bytes are held in both profiles and enabled output changes only four owner resources', async () => {
  const {
    OWNER_FLAGS,
    OWNER_BASE,
    OWNER_KEYS,
    ownerControlFiles,
    ANALYTICS_SOURCE,
    assertOwnerResourceCopies,
  } = await import('./topology-analytics-component-reuse.mjs');
  const { resources } = await import('./assert-reviewed-runtime-custody.mjs');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'veyviz-measurement-parity-'));
  try {
    const featureRevision = 'a53576113445cd2f28f4dce972b7a5aa2319fd09';
    const transportBase = 'c56837ce2e5dd00817f1571d9cb3a0bbc41b17b4';
    const transportRevision = 'b22df0c84c046ed02ca1ce9b7501e9b1157bf186';
    function gitRead(args) {
      const prior = spawnSync('git', args, { maxBuffer: 8 * 1024 * 1024 });
      assert.equal(prior.status, 0, [prior.error?.message, prior.stderr?.toString()].filter(Boolean).join('\n'));
      return prior.stdout;
    }
    function historicalChart(revision, name) {
      const chart = path.join(directory, name);
      const prefix = 'deploy/helm/veyviz-hub/';
      const files = gitRead(['ls-tree', '-r', '--name-only', revision, '--', prefix]).toString().trim().split('\n');
      assert.equal(files.length, 78, 'Complete historical Measurement chart inventory changed');
      for (const file of files) {
        assert(file.startsWith(prefix) && !file.split('/').includes('..'), 'Historical chart path escaped');
        const target = path.join(chart, file.slice(prefix.length));
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, gitRead(['show', revision + ':' + file]));
      }
      return chart;
    }
    const oldChart = historicalChart(OWNER_BASE, 'held-chart');
    const currentChart = historicalChart(featureRevision, 'measurement-feature-chart');
    const historicalValues = path.join(oldChart, 'veyviz-staging-premium-shared-cost.yaml');
    // Only the documented later Measurement transport hunks join the original feature chart.
    const oldTransportEnv = '  MEASUREMENT_V2_RULE_ENGINE_MODE: {{ $measurementV2Mode | squote }}\n{{- end }}';
    const newTransportEnv = '  MEASUREMENT_V2_RULE_ENGINE_MODE: {{ $measurementV2Mode | squote }}\n  ANALYTICS_SERVICE_TLS_ENABLED: {{ include "veyviz-hub.runtimeValue" (dict "root" . "name" "analytics-service-tls-enabled") | quote }}\n{{- end }}';
    const oldTransportChecksum = '        checksum.veyviz.com/measurement-v2: \'{{ toJson (dict "ingestEnabled" $measurementV2Enabled "ruleEngineMode" $measurementV2Mode "tenantAllowlist" $measurementV2Tenants) | sha256sum }}\'';
    const newTransportChecksum = '        checksum.veyviz.com/measurement-v2: \'{{ toJson (dict "ingestEnabled" $measurementV2Enabled "ruleEngineMode" $measurementV2Mode "tenantAllowlist" $measurementV2Tenants "analyticsServiceTlsEnabled" (include "veyviz-hub.runtimeValue" (dict "root" . "name" "analytics-service-tls-enabled"))) | sha256sum }}\'';
    for (const [file, beforeHash, afterHash] of [
      ['runtime-bundle.yaml', 'e4e7d656dc9e86e3d74d3e9e527a21b3b1dac9dd6ab329bb3ccf562dd9cd2cca', 'c99508f1a9092e23402ba79ac36e029a00c466726c417a1c92f974263d909db5'],
      ['runtime-bundle-cost-cell.yaml', '69fe9c52b1e2be7a8a0597869a8f26d1d780875e16ed0fea7c77be00924f5df8', 'e98bce6c9027c1a6ca65ab3a6bc3874f6e1053e9a0b5c193e5d66b6b24a21608'],
    ]) {
      const filePath = 'deploy/helm/veyviz-hub/templates/' + file;
      const before = gitRead(['show', transportBase + ':' + filePath]);
      const after = gitRead(['show', transportRevision + ':' + filePath]);
      assert.equal(createHash('sha256').update(before).digest('hex'), beforeHash, 'Historical transport base changed');
      assert.equal(createHash('sha256').update(after).digest('hex'), afterHash, 'Historical transport feature changed');
      function addMeasurementTransport(text) {
        assert.equal(text.split(oldTransportEnv).length - 1, 1, 'Original Measurement transport env occurrence changed');
        text = text.replace(oldTransportEnv, newTransportEnv);
        let matched = 0;
        const result = text.split('---\n').map((document) => {
          if (!/^kind: Deployment$/m.test(document) || !/^  name: topology-service$/m.test(document)) return document;
          assert.equal(document.split(oldTransportChecksum).length - 1, 1, 'Original topology Measurement checksum occurrence changed');
          matched++;
          return document.replace(oldTransportChecksum, newTransportChecksum);
        }).join('---\n');
        assert.equal(matched, 1, 'Exactly one historical topology Deployment required');
        return result;
      }
      assert.equal(addMeasurementTransport(before.toString()), after.toString(), 'Only the original Measurement TLS hunks are admitted');
      const target = path.join(currentChart, 'templates', file);
      fs.writeFileSync(target, addMeasurementTransport(fs.readFileSync(target, 'utf8')));
    }
    // Only the temporary source-diff fixtures replace random generation. This
    // preserves complete Secret keys/metadata; it does not qualify TLS material.
    for (const chart of [oldChart, currentChart]) {
      const pkiPath = path.join(chart, 'templates/internal-http-pki.yaml');
      let fixture = fs.readFileSync(pkiPath, 'utf8');
      for (const [original, deterministic] of [
        ['genCA (printf "%s-internal-http-ca" .Release.Name) $days', '(dict "Cert" "SOURCE-DIFF-CA-CERT" "Key" "SOURCE-DIFF-CA-KEY")'],
        ['genSignedCert $service nil $dns $days $ca', '(dict "Cert" "SOURCE-DIFF-SERVICE-CERT" "Key" "SOURCE-DIFF-SERVICE-KEY")'],
      ]) {
        assert.equal(fixture.split(original).length - 1, 1, 'Exact PKI generator fixture changed');
        fixture = fixture.replace(original, deterministic);
      }
      fs.writeFileSync(pkiPath, fixture);
    }
    const override = path.join(directory, 'flags.json');
    const heldImages = Object.fromEntries(
      OWNER_KEYS.map((key) => [
        key,
        {
          repository: 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + key,
          digest: 'sha256:' + 'a'.repeat(64),
        },
      ]),
    );
    const selectedImagesValues = Object.fromEntries(
      OWNER_KEYS.map((key) => [key, { ...heldImages[key], digest: 'sha256:' + 'b'.repeat(64) }]),
    );
    function render(chart, profile, enabled = false) {
      fs.writeFileSync(
        override,
        JSON.stringify({
          runtimeBundle: { enabled: true, profile },
          images: enabled ? selectedImagesValues : heldImages,
          measurementV2: enabled ? OWNER_FLAGS : { ingestEnabled: false, ruleEngineMode: 'off', tenantAllowlist: [] },
        }),
      );
      const result = spawnSync(
        process.platform === 'win32' ? 'helm.exe' : 'helm',
        [
          'template',
          'measurement-parity',
          chart,
          '--namespace',
          'veyviz-staging',
          '-f',
          historicalValues,
          '-f',
          override,
        ],
        { encoding: 'utf8', timeout: 30000, maxBuffer: 16 * 1024 * 1024 },
      );
      assert.equal(result.status, 0, result.stderr);
      return result.stdout;
    }
    for (const profile of ['default', 'cost-cell']) {
      const old = render(oldChart, profile),
        held = render(currentChart, profile);
      assert.equal(held, old, (() => {
        let offset = 0;
        while (offset < Math.min(held.length, old.length) && held[offset] === old[offset]) offset++;
        return 'Default rendered bytes changed in ' + profile + '; firstOffset=' + offset +
          '; heldContext=' + JSON.stringify(held.slice(Math.max(0, offset - 100), offset + 180)) +
          '; originalContext=' + JSON.stringify(old.slice(Math.max(0, offset - 100), offset + 180));
      })());
      const enabled = render(currentChart, profile, true);
      const enabledResources = resources(enabled);
      const topologyConfig = enabledResources.find(([, body]) => body.kind === 'ConfigMap' && body.metadata.name === 'topology-service-config')[1];
      assert.equal(topologyConfig.data.ANALYTICS_SERVICE_TLS_ENABLED, 'false');
      const heldTopologyConfig = resources(held).find(([, body]) => body.kind === 'ConfigMap' && body.metadata.name === 'topology-service-config')[1];
      assert.equal(Object.hasOwn(heldTopologyConfig.data, 'ANALYTICS_SERVICE_TLS_ENABLED'), false);
      const control = {
        executorCommit: 'a'.repeat(40),
        imageSourceCommit: ANALYTICS_SOURCE,
        allowedFiles: ownerControlFiles,
      };
      const stage = { kind: 'native-pre-effect-and-retained-tail-health-v1', rootReviewed: true };
      const selectedImages = {
        kind: 'topology-analytics-measurement-v2-runtime-follow-up',
        rootReviewed: true,
        unsignedIteration: { path: 'synthetic' },
        selectedKeys: OWNER_KEYS,
        sourceControl: control,
        runtimeStageAdmission: stage,
        topologyAnalyticsComponentReuse: {
          kind: 'topology-analytics-owner-component-reuse-v1',
          rootReviewed: true,
          expiresAt: new Date(Date.now() + 60000).toISOString(),
          baseSourceCommit: OWNER_BASE,
          executorCommit: control.executorCommit,
          sourceControl: control,
          runtimeStageAdmission: stage,
          measurementV2: OWNER_FLAGS,
        },
      };
      const refs = resources(enabled).flatMap(([, body]) => {
        const spec = body.spec?.template?.spec ?? body.spec?.jobTemplate?.spec?.template?.spec;
        return [...(spec?.containers ?? []), ...(spec?.initContainers ?? [])].map(
          (row) => row.image,
        );
      });
      assertOwnerResourceCopies({
        packet: { selectedImages },
        beforeText: held,
        afterText: enabled,
        values: { images: selectedImagesValues },
        qualifiedImages: refs,
        resources,
      });
    }
  } finally {
    assert(
      path.dirname(directory) === fs.realpathSync(os.tmpdir()) &&
        path.basename(directory).startsWith('veyviz-measurement-parity-') &&
        !fs.lstatSync(directory).isSymbolicLink(),
    );
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('Operations tenant override reloads only the three cost-cell consumers and preserves held tenant entries', async () => {
  const { createHash } = await import('node:crypto');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'veyviz-operations-override-'));
  try {
    const chart = path.join(directory, 'chart');
    fs.cpSync('deploy/helm/veyviz-hub', chart, { recursive: true });
    const owners = ['analytics-service', 'api-gateway-core', 'operations-ledger-service'];
    const configs = [
      'analytics-service-config',
      'api-gateway-core-config',
      'operations-ledger-config',
    ];
    const canonical = spawnSync('kubectl', ['kustomize', 'deploy/k8s/overlays/env/cost-cell'], {
      encoding: 'utf8',
      timeout: 30000,
      maxBuffer: 8 * 1024 * 1024,
    });
    assert.equal(canonical.status, 0, canonical.stderr);
    const documents = yaml.loadAll(canonical.stdout).filter(Boolean);
    const bindings = documents.filter(
      (body) =>
        body.kind === 'ConfigMap' &&
        Object.hasOwn(body.data ?? {}, 'OPERATIONS_LEDGER_TENANT_CONFIG_JSON'),
    );
    assert.deepEqual(bindings.map((body) => body.metadata.name).sort(), [...configs].sort());
    assert.deepEqual(
      documents
        .filter(
          (body) =>
            body.kind === 'Deployment' &&
            body.spec.template.spec.containers.some((container) =>
              container.envFrom?.some((binding) => configs.includes(binding.configMapRef?.name)),
            ),
        )
        .map((body) => body.metadata.name)
        .sort(),
      [...owners].sort(),
    );
    const alertsConfig = documents.find(
      (body) => body.kind === 'ConfigMap' && body.metadata.name === 'api-gateway-alerts-config',
    );
    assert.equal(Object.hasOwn(alertsConfig.data, 'OPERATIONS_LEDGER_TENANT_CONFIG_JSON'), false);
    const transformed = filterRuntimeDocuments(documents);
    const cost = renderBundle(transformed, { profile: 'cost-cell' });
    assert.equal(cost.split('checksum.veyviz.com/operations-ledger-tenant-config:').length - 1, 3);
    for (const text of [
      cost,
      fs.readFileSync('deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml', 'utf8'),
    ]) {
      for (const [index, owner] of owners.entries()) {
        const body = text
          .split(/^---\s*$/m)
          .find(
            (document) =>
              /^kind: Deployment$/m.test(document) &&
              new RegExp(`^  name: ${owner}$`, 'm').test(document),
          );
        assert(body, owner);
        const runtime = body.indexOf('checksum.veyviz.com/runtime-placeholders:');
        const config = body.indexOf(`checksum.veyviz.com/configmap-${configs[index]}:`);
        const operations = body.indexOf('checksum.veyviz.com/operations-ledger-tenant-config:');
        assert(
          runtime >= 0 && runtime < config && config < operations,
          `${owner}: checksum annotation order drifted`,
        );
      }
      const alerts = text
        .split(/^---\s*$/m)
        .find(
          (document) =>
            /^kind: Deployment$/m.test(document) && /^  name: api-gateway-alerts$/m.test(document),
        );
      assert(alerts);
      assert.equal(alerts.includes('checksum.veyviz.com/operations-ledger-tenant-config:'), false);
    }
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
    const inactive = cost.replace(
      /\{\{- if \.Values\.operationsLedger\.tenantConfigOverrides \}\}\n[^\n]*checksum\.veyviz\.com\/operations-ledger-tenant-config:[^\n]*\n\{\{- end \}\}\n/g,
      '',
    );
    assert.notEqual(inactive, cost);
    fs.writeFileSync(path.join(chart, 'templates/runtime-bundle-cost-cell.yaml'), inactive);
    assert.deepEqual(render(false), held, 'absent override preserves complete rendered resources');
    fs.writeFileSync(path.join(chart, 'templates/runtime-bundle-cost-cell.yaml'), cost);
    const identity = (body) => `${body.kind}/${body.metadata.name}`;
    assert.deepEqual(changed.map(identity), held.map(identity));
    const effects = changed
      .filter((body, index) => !isDeepStrictEqual(body, held[index]))
      .map(identity)
      .sort();
    assert.deepEqual(
      effects,
      [
        ...configs.map((name) => 'ConfigMap/' + name),
        ...owners.map((name) => 'Deployment/' + name),
      ].sort(),
    );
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
      const restored = structuredClone(after);
      restored.data.OPERATIONS_LEDGER_TENANT_CONFIG_JSON =
        before.data.OPERATIONS_LEDGER_TENANT_CONFIG_JSON;
      assert.deepEqual(restored, before);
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
        metadata: { annotations: { 'checksum.veyviz.com/runtime-placeholders': '{{ toJson .Values.runtimePlaceholders | sha256sum }}' } },
        spec: {
          containers: [
            {
              name: 'service',
              image: 'example@sha256:fixture',
              env: [
                { name: 'TENANCY_MONGO_URI_FILE', value: '/run/secrets/veyviz/MONGO_URI' },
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

test('cost-cell dispatcher canonical ingress preserves the complete policy body and default profile', () => {
  const policy = yaml.load(fs.readFileSync('deploy/k8s/base/integrations/network-policy.yaml', 'utf8'));
  const original = structuredClone(policy);
  const comment = '  # Explicit Ingress denies inbound traffic; omit API-omitted empty rules.\n';
  const policyBody = (text) => {
    const start = text.indexOf('apiVersion: networking.k8s.io/v1\n');
    assert.ok(start >= 0, 'actual policy document must be present');
    return text.slice(start);
  };
  const defaultBody = policyBody(renderBundle([policy], { profile: 'default' }));
  const costBody = policyBody(renderBundle([policy], { profile: 'cost-cell' }));
  assert.equal(defaultBody.split('  ingress: []\n').length - 1, 1);
  assert.equal(costBody.split(comment).length - 1, 1);
  assert.equal(costBody, defaultBody.replace('  ingress: []\n', comment));
  assert.deepEqual(policy, original, 'renderer must not mutate canonical Kustomize input');

  for (const ingress of [[{}], [{ from: [{ podSelector: {} }] }], undefined]) {
    const changed = structuredClone(policy);
    changed.spec.ingress = ingress;
    assert.throws(() => renderBundle([changed], { profile: 'cost-cell' }), /canonical ingress requires explicit Ingress/);
  }
  const missingDirection = structuredClone(policy);
  missingDirection.spec.policyTypes = ['Egress'];
  assert.throws(() => renderBundle([missingDirection], { profile: 'cost-cell' }), /canonical ingress requires explicit Ingress/);

  const otherPolicy = structuredClone(policy);
  otherPolicy.metadata.name = 'unrelated-boundary';
  assert.equal(
    policyBody(renderBundle([otherPolicy], { profile: 'cost-cell' })),
    policyBody(renderBundle([otherPolicy], { profile: 'default' })),
    'the canonical correction must not alter another policy',
  );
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
    defaultText.slice(defaultText.indexOf('# Generated by')),
    [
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
    if (document.metadata.name.startsWith('api-gateway-')) {
      expected.DASHBOARD_STATS_STREAM_ENABLED = '<dashboard-stats-stream-enabled>';
      expected.AI_SERVICE_DEPLOYMENT_MODE = '<ai-service-deployment-mode>';
    }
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
