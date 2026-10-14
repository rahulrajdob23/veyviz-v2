import assert from 'node:assert/strict';
import cp from 'node:child_process';
import test from 'node:test';
import yaml from 'js-yaml';

const name = 'live-video-mqtt-bridge-ingress-from-topology';
const expected = {
  podSelector: {matchLabels: {
    'app.kubernetes.io/name': 'mqtt-bridge',
    'app.kubernetes.io/part-of': 'veyviz-hub',
    'veyviz.io/service-pack': 'live-video',
  }},
  policyTypes: ['Ingress'],
  ingress: [{from: [{podSelector: {matchLabels: {
    'app.kubernetes.io/name': 'topology-service',
    'app.kubernetes.io/part-of': 'veyviz-hub',
    'veyviz.io/service-pack': 'platform-core',
  }}}], ports: [{port: 4000, protocol: 'TCP'}]}],
};

test('Topology MQTT route allows only the same-namespace Hub owner on TCP4000', () => {
  for (const staging of [false, true]) {
    for (const values of [
      ['topologySyncMqttEnabled=true'],
      ['topologySyncMqttEnabled=false', 'runtimePlaceholders.topology-sync-mqtt-enabled=true'],
      ['topologySyncMqttEnabled=false', 'runtimePlaceholders.topology-sync-mqtt-enabled=false'],
    ]) {
      const args = ['template', 'mqtt-route-contract', 'deploy/helm/veyviz-hub',
        '--namespace', 'veyviz-staging', '-f', 'deploy/helm/veyviz-hub/values.yaml'];
      if (staging) args.push('-f', 'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml');
      for (const value of values) args.push('--set-string', value);
      // Keep the feature switch a YAML boolean; runtime placeholders remain strings.
      args[args.indexOf('--set-string')] = '--set';
      const documents = yaml.loadAll(cp.execFileSync('helm', args, {
        encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
      })).filter(Boolean);
      const policies = documents.filter((v) => v.kind === 'NetworkPolicy' && v.metadata.name === name);
      if (values.at(-1).endsWith('=false')) assert.equal(policies.length, 0);
      else {
        assert.equal(policies.length, 1);
        assert.deepEqual(policies[0].spec, expected);
      }
    }
  }
});
