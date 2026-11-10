import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import yaml from 'js-yaml';
import { validateMeasurementOwnerBindings, validateOrderedProducerTimeTransport } from './validate-helm-runtime-chart.mjs';

for (const profile of ['default', 'cost-cell']) {
  test(`ordered producer time ${profile} keeps scoped TLS and network owner boundary`, () => {
    const docs = yaml.loadAll(execFileSync('helm', ['template', 'ordered-producer-time', 'deploy/helm/veyviz-hub', '--namespace', 'veyviz-staging', '-f', 'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml', '--set', `runtimeBundle.profile=${profile}`], {encoding:'utf8',maxBuffer:16*1024*1024})).filter(Boolean);
    const find = (kind,name) => docs.find(d => d.kind === kind && d.metadata?.name === name);
    const config = find('ConfigMap','alerts-service-config').data;
    assert.equal(config.I3_GENERIC_ORDERED_PATH_QUALIFIED,'false');
    assert.deepEqual(validateMeasurementOwnerBindings(docs), []);
    config.I3_GENERIC_ORDERED_PATH_QUALIFIED='true';
    assert.deepEqual(validateOrderedProducerTimeTransport(docs), []);
    const ingress = find('NetworkPolicy','device-identity-ingress-from-alerts-producer-time');
    const ports = ingress.spec.ingress[0].ports; ingress.spec.ingress[0].ports = [{port:7013,protocol:'TCP'}];
    assert.ok(validateOrderedProducerTimeTransport(docs).includes('ORDERED_PRODUCER_TIME_INGRESS_REQUIRED'));
    ingress.spec.ingress[0].ports = ports;
    const pod = find('Deployment','alerts-service').spec.template.spec;
    const ca = pod.containers.find(c=>c.name==='alerts-service').volumeMounts.find(v=>v.name==='internal-http-pki');
    ca.readOnly=false;
    assert.ok(validateOrderedProducerTimeTransport(docs).includes('ORDERED_PRODUCER_TIME_CA_REQUIRED')); ca.readOnly=true;
    const token=pod.containers.find(c=>c.name==='alerts-service').env.find(v=>v.name==='DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE');
    token.value='/wrong'; assert.ok(validateOrderedProducerTimeTransport(docs).includes('ORDERED_PRODUCER_TIME_OWNER_TRANSPORT_REQUIRED'));
    token.value='/run/secrets/veyviz/DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN';
    const isolated={kind:'NetworkPolicy',metadata:{name:'fixture-isolated'},spec:{podSelector:{matchLabels:{'app.kubernetes.io/name':'alerts-service'}},policyTypes:['Egress'],egress:[]}};
    docs.push(isolated); assert.ok(validateOrderedProducerTimeTransport(docs).includes('ORDERED_PRODUCER_TIME_EGRESS_REQUIRED'));
    isolated.spec.egress=[{to:[{podSelector:{matchLabels:{'app.kubernetes.io/name':'device-identity-service'}}}],ports:[{port:7012,protocol:'TCP'}]}];
    assert.deepEqual(validateOrderedProducerTimeTransport(docs), []);
    isolated.spec.egress[0].to[0].namespaceSelector={matchLabels:{name:'foreign'}};
    assert.ok(validateOrderedProducerTimeTransport(docs).includes('ORDERED_PRODUCER_TIME_EGRESS_REQUIRED'));
  });
}
