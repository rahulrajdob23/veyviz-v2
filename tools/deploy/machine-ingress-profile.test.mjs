import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

import { renderEnvironmentProfile } from './render-greenfield-target-profile.mjs';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const stagingInput = {
  environment: 'staging',
  gcpProjectId: 'veyviz-staging',
  region: 'asia-south1',
  zone: 'asia-south1-a',
  hubDomain: 'staging.veyviz.com',
  ingestDomain: 'ingest-staging.veyviz.com',
  displayName: 'Veyviz Staging',
  tailnetDomain: 'tail4507f4.ts.net',
};

const tfvarsPath = 'deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json';
const helmPath = 'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml';

test('publicMachineIngress renders an mTLS public ingress and moves the connector publish URL', async () => {
  const { files } = await renderEnvironmentProfile({
    ...stagingInput,
    publicMachineIngress: true,
    turnTcpProxy: true,
  });
  const helm = yaml.load(files[helmPath]);
  const tfvars = JSON.parse(files[tfvarsPath]);

  assert.equal(helm.machineIngress.mode, 'public-lb');
  assert.equal(helm.machineIngress.rtsps.enabled, true);
  assert.equal(
    helm.machineIngress.turnTcpProxy.enabled,
    true,
    'the public machine-ingress TCP door must carry TURN TCP so staging stays within its forwarding-rule quota',
  );
  assert.equal(
    helm.machineIngress.tailscale.rtspPublicBase,
    'rtsps://ingest-staging.veyviz.com:8555',
  );
  assert.equal(
    helm.machineIngress.tailscale.mqttPublicUrl,
    'mqtts://ingest-staging.veyviz.com:8883',
  );

  // Connectors validate one certificate on both machine-ingress ports. Without
  // the public hostname in its SAN list every connector rejects the hub, and
  // the failure looks like a TLS error rather than a missing DNS record.
  assert.ok(
    tfvars.mqtt_server_additional_dns_names.includes('ingest-staging.veyviz.com'),
    'the public ingest hostname must be a SAN on the MQTT/RTSPS server certificate',
  );
});

test('TURN TCP consolidation is an explicit public-ingress opt-in', async () => {
  const { files } = await renderEnvironmentProfile({
    ...stagingInput,
    publicMachineIngress: true,
  });
  const helm = yaml.load(files[helmPath]);
  assert.equal(helm.machineIngress.turnTcpProxy, undefined);

  await assert.rejects(
    renderEnvironmentProfile({ ...stagingInput, turnTcpProxy: true }),
    /turnTcpProxy=true requires publicMachineIngress=true/u,
  );
});

test('every public name the hub hands a connector is on the machine-ingress certificate', async () => {
  // The defect this pins is not "a name is missing from a list". It is that the
  // hub and the certificate were derived from DIFFERENT inputs, so a connector
  // could reach exactly the door it was told to and still be rejected on a TLS
  // hostname mismatch. Read both sides out of one render and compare them, so
  // the two can never disagree again -- restating the expected names here would
  // only agree with whichever side was written second.
  const { files } = await renderEnvironmentProfile({
    ...stagingInput,
    publicMachineIngress: true,
    streamIngestDomain: 'stream-ingest-staging.veyviz.com',
    mqttIngestDomain: 'mqtt-ingest-staging.veyviz.com',
  });
  const helm = yaml.load(files[helmPath]);
  const tfvars = JSON.parse(files[tfvarsPath]);

  const handedOut = [
    helm.machineIngress.tailscale.rtspPublicBase,
    helm.machineIngress.tailscale.mqttPublicUrl,
  ].map((url) => new URL(url).hostname);

  assert.deepEqual(
    handedOut,
    ['stream-ingest-staging.veyviz.com', 'mqtt-ingest-staging.veyviz.com'],
    'the two doors must be distinct names, or this test cannot tell a shared certificate from a correct one',
  );

  for (const hostname of handedOut) {
    assert.ok(
      tfvars.mqtt_server_additional_dns_names.includes(hostname),
      `the hub hands connectors ${hostname} but that name is not a SAN on the certificate they validate`,
    );
  }
});

test('an environment that says nothing about machine ingress keeps the tailnet shape', async () => {
  const { files } = await renderEnvironmentProfile(stagingInput);
  const helm = yaml.load(files[helmPath]);
  const tfvars = JSON.parse(files[tfvarsPath]);

  assert.equal(helm.machineIngress.mode, undefined);
  assert.equal(helm.machineIngress.rtsps, undefined);
  assert.equal(helm.machineIngress.turnTcpProxy, undefined);
  assert.match(helm.machineIngress.tailscale.rtspPublicBase, /^rtsp:\/\/\S+\.ts\.net:8554$/);
  assert.deepEqual(tfvars.mqtt_server_additional_dns_names, [
    'veyviz-staging-machine-ingress.tail4507f4.ts.net',
  ]);
});

test('production stays on the private tailnet with plain RTSP', async () => {
  // The base profile is never rendered by this tool, so this is the only place
  // a change of ingress mode for production could show up.
  const helm = yaml.load(
    await readFile(
      resolve(repositoryRoot, 'deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml'),
      'utf8',
    ),
  );
  assert.equal(helm.machineIngress.mode, undefined);
  assert.equal(helm.machineIngress.rtsps, undefined);
  assert.equal(helm.machineIngress.turnTcpProxy, undefined);
  assert.match(helm.machineIngress.tailscale.rtspPublicBase, /^rtsp:\/\//);
});
