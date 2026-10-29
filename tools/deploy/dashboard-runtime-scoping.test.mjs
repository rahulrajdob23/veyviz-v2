import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import vm from 'node:vm';
import yaml from 'js-yaml';
import {materializeDashboardRuntime} from './render-helm-runtime-bundle.mjs';

const chart = 'deploy/helm/veyviz-hub';
const cache = new Map();
function render(settings = []) {
  const key = JSON.stringify(settings);
  if (cache.has(key)) return cache.get(key);
  const args = ['template', 'veyviz-staging', chart, '--namespace', 'veyviz-staging', '--is-upgrade',
    '-f', `${chart}/values.yaml`, '-f', `${chart}/veyviz-staging-premium-shared-cost.yaml`];
  for (const setting of settings) args.push(setting.startsWith('mongodb.lightweightProbesEnabled=') ? '--set' : '--set-string', setting);
  const result = yaml.loadAll(execFileSync('helm', args, {encoding: 'utf8', maxBuffer: 64 * 1024 * 1024})).filter(Boolean);
  cache.set(key, result);
  return result;
}
const find = (rows, kind, name) => {
  const matches = rows.filter(row => row.kind === kind && row.metadata?.name === name);
  assert.equal(matches.length, 1, `${kind}/${name} must be unique`);
  return matches[0];
};
const ownerSettings = ['dashboardRuntime.streamEnabled=1', 'dashboardRuntime.trialScope=gated-community:aluva-ekm'];
const owners = ['analytics-service', 'api-gateway-alerts', 'api-gateway-core'];
function changedPods(before, after) {
  return before.filter(row => ['Deployment', 'StatefulSet'].includes(row.kind)).filter(row => {
    const next = find(after, row.kind, row.metadata.name);
    return JSON.stringify(row.spec.template) !== JSON.stringify(next.spec.template);
  }).map(row => `${row.kind}/${row.metadata.name}`).sort();
}

test('generator adds a scoped checksum only to actual Dashboard consumers', () => {
  const held = "        checksum.veyviz.com/runtime-placeholders: 'held'\n        checksum.veyviz.com/tenant-catalog: 'held'";
  for (const owner of owners) {
    const output = materializeDashboardRuntime(held, {kind: 'Deployment', metadata: {name: owner}});
    assert.ok(output.startsWith(held.split('\n')[0] + '\n{{- if .Values.dashboardRuntime }}\n'));
    assert.ok(output.includes(`(dict "root" . "owner" "${owner}")`));
  }
  assert.equal(materializeDashboardRuntime(held, {kind: 'Deployment', metadata: {name: 'recordings-service'}}), held);
  assert.equal(materializeDashboardRuntime(held, {kind: 'StatefulSet', metadata: {name: 'mongodb'}}), held);
});

test('first scoped Dashboard activation changes only its three consumers, with no global checksum or Mongo change', () => {
  const before = render(), after = render(ownerSettings);
  assert.deepEqual(changedPods(before, after), owners.map(name => `Deployment/${name}`).sort());
  for (const owner of owners) {
    const old = find(before, 'Deployment', owner).spec.template.metadata.annotations;
    const next = find(after, 'Deployment', owner).spec.template.metadata.annotations;
    assert.equal(old['checksum.veyviz.com/dashboard-runtime'], undefined);
    assert.equal(next['checksum.veyviz.com/runtime-placeholders'], old['checksum.veyviz.com/runtime-placeholders']);
    assert.match(next['checksum.veyviz.com/dashboard-runtime'], /^[a-f0-9]{64}$/);
    assert.equal(find(after, 'ConfigMap', `${owner}-config`).data.DASHBOARD_STATS_STREAM_ENABLED, '1');
  }
  assert.deepEqual(after.filter(row => row.metadata?.annotations?.['helm.sh/hook']),
    before.filter(row => row.metadata?.annotations?.['helm.sh/hook']), 'stream activation must not change migration hooks');
});

test('trial scope changes roll only Gateway owners; exact config changes roll only Analytics', () => {
  const before = render(ownerSettings);
  const nextScope = render(['dashboardRuntime.streamEnabled=1', 'dashboardRuntime.trialScope=gated-community:other-site']);
  assert.deepEqual(changedPods(before, nextScope), ['Deployment/api-gateway-alerts', 'Deployment/api-gateway-core']);
  const configSettings = [...ownerSettings, 'analyticsExactCrossing.config.contractVersion=2'];
  const config = render(configSettings);
  assert.deepEqual(changedPods(before, config), ['Deployment/analytics-service']);
  assert.notEqual(find(config, 'Deployment', 'analytics-service').spec.template.metadata.annotations['checksum.veyviz.com/dashboard-runtime'],
    find(before, 'Deployment', 'analytics-service').spec.template.metadata.annotations['checksum.veyviz.com/dashboard-runtime']);
});

test('scoped values reject unreviewed fields and invalid process values', () => {
  for (const setting of ['dashboardRuntime.other=1', 'dashboardRuntime.streamEnabled=true',
    'dashboardRuntime.exactCrossingEnabled=1', 'dashboardRuntime.trialScope=wrong scope']) {
    assert.throws(() => render([setting]), /dashboardRuntime/);
  }
});

test('Mongo lightweight probes are separately opt-in and preserve RAM, cache and disk', () => {
  const before = render(), after = render(['mongodb.lightweightProbesEnabled=true']);
  assert.deepEqual(changedPods(before, after), ['StatefulSet/mongodb']);
  const previous = find(before, 'StatefulSet', 'mongodb');
  const next = find(after, 'StatefulSet', 'mongodb');
  const container = next.spec.template.spec.containers.find(row => row.name === 'mongodb');
  const oldContainer = previous.spec.template.spec.containers.find(row => row.name === 'mongodb');
  assert.deepEqual(container.resources, oldContainer.resources);
  assert.equal(container.resources.limits.memory, '2Gi');
  assert.ok(container.args.includes('--wiredTigerCacheSizeGB=0.5'));
  assert.deepEqual(next.spec.volumeClaimTemplates, previous.spec.volumeClaimTemplates);
  assert.deepEqual(container.livenessProbe.tcpSocket, {port: 'mongodb'});
  assert.equal(container.livenessProbe.exec, undefined);
  assert.deepEqual(container.startupProbe.tcpSocket, {port: 'mongodb'});
  assert.equal(container.startupProbe.periodSeconds * container.startupProbe.failureThreshold, 300);
  assert.equal(container.readinessProbe.periodSeconds, 30);
  const command = container.readinessProbe.exec.command.at(-1);
  assert.match(command, /ADMIN_URI/);
  const expression = command.match(/--eval "([^"]+)"/)[1];
  for (const [ok, expected] of [[1, 0], [0, 1], [undefined, 1]]) {
    let exit;
    vm.runInNewContext(expression, {db: {adminCommand: () => ({ok})}, quit: code => {exit = code;}});
    assert.equal(exit, expected, 'failed database ping must fail readiness');
  }
  assert.throws(() => vm.runInNewContext(expression, {db: {adminCommand: () => {throw new Error('authentication failed');}}, quit() {}}), /authentication failed/);
});
