import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import test from 'node:test';
import yaml from 'js-yaml';
import { filterRuntimeDocuments } from './render-helm-runtime-bundle.mjs';

const read = (file) => fs.readFileSync(file, 'utf8');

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
