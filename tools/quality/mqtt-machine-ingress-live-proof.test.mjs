import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
  buildMqtt5ConnectPacket,
  buildMqtt5PublishPacket,
  buildMqttMachineIngressProofPlan,
  runMqttMachineIngressLiveProof,
} from './mqtt-machine-ingress-live-proof.mjs';

function tempPemFiles() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'mqtt-machine-ingress-'));
  const caFile = path.join(dir, 'mqtt-ca.pem');
  const certFile = path.join(dir, 'device-cert.pem');
  const keyFile = path.join(dir, 'device-key.pem');
  writeFileSync(caFile, '-----BEGIN CERTIFICATE-----\nCA\n-----END CERTIFICATE-----\n');
  writeFileSync(certFile, '-----BEGIN CERTIFICATE-----\nCERT\n-----END CERTIFICATE-----\n');
  writeFileSync(keyFile, '-----BEGIN PRIVATE KEY-----\nKEY\n-----END PRIVATE KEY-----\n');
  return { dir, caFile, certFile, keyFile };
}

test('machine ingress proof plan requires external MQTT mTLS material and tenant scoped camera identity', () => {
  const result = buildMqttMachineIngressProofPlan({
    env: {},
  });

  assert.equal(result.ok, false);
  assert.deepEqual(
    result.failed.map((check) => check.name),
    [
      'VEYVIZ_MQTT_MACHINE_INGRESS_URL configured',
      'machine ingress URL parses',
      'machine ingress URL uses mqtts',
      'VEYVIZ_MQTT_PROOF_TENANT_ID configured',
      'VEYVIZ_MQTT_PROOF_DEVICE_ID configured',
      'VEYVIZ_MQTT_PROOF_AGENT_ID configured',
      'VEYVIZ_MQTT_PROOF_CAMERA_ID configured',
      'VEYVIZ_MQTT_PROOF_CA_CERT_FILE configured',
      'VEYVIZ_MQTT_PROOF_CLIENT_CERT_FILE configured',
      'VEYVIZ_MQTT_PROOF_CLIENT_KEY_FILE configured',
    ],
  );
});

test('machine ingress proof plan redacts mTLS material and builds tenant scoped positive and negative topics', () => {
  const { dir, caFile, certFile, keyFile } = tempPemFiles();
  try {
    const result = buildMqttMachineIngressProofPlan({
      env: {
        VEYVIZ_MQTT_MACHINE_INGRESS_URL:
          'mqtts://veyviz-tenants-machine-ingress.tail4507f4.ts.net:8883',
        VEYVIZ_MQTT_PROOF_TENANT_ID: 'kgf-studio',
        VEYVIZ_MQTT_PROOF_DEVICE_ID: 'kgf-proof-device',
        VEYVIZ_MQTT_PROOF_AGENT_ID: 'full-screen-cinemas-ground',
        VEYVIZ_MQTT_PROOF_CAMERA_ID: 'cam-03',
        VEYVIZ_MQTT_PROOF_CA_CERT_FILE: caFile,
        VEYVIZ_MQTT_PROOF_CLIENT_CERT_FILE: certFile,
        VEYVIZ_MQTT_PROOF_CLIENT_KEY_FILE: keyFile,
      },
      expectedHost: 'veyviz-tenants-machine-ingress.tail4507f4.ts.net',
      expectedPort: '8883',
      wrongTenantId: 'pukalakkatt-builders',
    });

    assert.equal(result.ok, true);
    assert.equal(result.suite, 'mqtt-machine-ingress-live-proof');
    assert.equal(
      result.target.allowedStateTopic,
      'tenants/kgf-studio/agents/full-screen-cinemas-ground/cameras/cam-03/state',
    );
    assert.equal(
      result.target.wrongTenantStateTopic,
      'tenants/pukalakkatt-builders/agents/full-screen-cinemas-ground/cameras/cam-03/state',
    );
    assert.equal(
      result.target.rawTenantlessStateTopic,
      'agents/full-screen-cinemas-ground/cameras/cam-03/state',
    );
    assert.equal(JSON.stringify(result).includes('BEGIN PRIVATE KEY'), false);
    assert.equal(JSON.stringify(result).includes(keyFile), false);
    assert.match(result.clientCertificateFingerprint, /^[a-f0-9]{64}$/u);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('machine ingress proof uses MQTT v5 user properties for tenant and device context', () => {
  const publish = buildMqtt5PublishPacket({
    packetId: 7,
    topic: 'tenants/kgf-studio/agents/full-screen-cinemas-ground/cameras/cam-03/state',
    payload: Buffer.from('{"status":"online"}'),
    userProperties: {
      tenantId: 'kgf-studio',
      deviceId: 'kgf-proof-device',
      producerPrincipal: 'kgf-proof-device',
    },
  });

  assert.equal(publish[0], 0x32);
  assert.equal(publish.includes(Buffer.from('tenantId')), true);
  assert.equal(publish.includes(Buffer.from('kgf-studio')), true);
  assert.equal(publish.includes(Buffer.from('deviceId')), true);
  assert.equal(publish.includes(Buffer.from('producerPrincipal')), true);
});

test('machine ingress proof connect packet is MQTT 5 and never carries a password', () => {
  const packet = buildMqtt5ConnectPacket({
    clientId: 'veyviz-proof-client',
    username: 'kgf-proof-device',
    keepAliveSeconds: 15,
  });

  assert.equal(packet[0], 0x10);
  assert.equal(packet.includes(Buffer.from('MQTT')), true);
  assert.equal(packet.includes(Buffer.from('veyviz-proof-client')), true);
  assert.equal(packet.includes(Buffer.from('kgf-proof-device')), true);
  assert.equal(packet.includes(Buffer.from('password')), false);
});

test('machine ingress live proof records passed positive and denied negative checks without leaking secrets', async () => {
  const { dir, caFile, certFile, keyFile } = tempPemFiles();
  const calls = [];
  try {
    const result = await runMqttMachineIngressLiveProof({
      env: {
        VEYVIZ_MQTT_MACHINE_INGRESS_URL:
          'mqtts://veyviz-tenants-machine-ingress.tail4507f4.ts.net:8883',
        VEYVIZ_MQTT_PROOF_TENANT_ID: 'kgf-studio',
        VEYVIZ_MQTT_PROOF_DEVICE_ID: 'kgf-proof-device',
        VEYVIZ_MQTT_PROOF_AGENT_ID: 'full-screen-cinemas-ground',
        VEYVIZ_MQTT_PROOF_CAMERA_ID: 'cam-03',
        VEYVIZ_MQTT_PROOF_CA_CERT_FILE: caFile,
        VEYVIZ_MQTT_PROOF_CLIENT_CERT_FILE: certFile,
        VEYVIZ_MQTT_PROOF_CLIENT_KEY_FILE: keyFile,
      },
      mqttClient: {
        async publish({ topic, userProperties, requireSuccess }) {
          calls.push({ topic, userProperties, requireSuccess });
          if (requireSuccess) return { ok: true, reasonCode: 0 };
          return { ok: false, reasonCode: 0x87 };
        },
        async connectWithoutCertificate() {
          return { ok: false, error: 'tls client certificate required' };
        },
      },
    });

    assert.equal(result.ok, true);
    assert.deepEqual(
      result.checks.filter((check) => check.name.startsWith('external MQTT')).map((check) => [
        check.name,
        check.ok,
      ]),
      [
        ['external MQTT allowed tenant state publish', true],
        ['external MQTT wrong tenant publish denied', true],
        ['external MQTT raw tenantless publish denied', true],
        ['external MQTT no-client-cert connection denied', true],
      ],
    );
    assert.equal(calls.length, 3);
    assert.equal(calls[0].userProperties.tenantId, 'kgf-studio');
    assert.equal(calls[0].userProperties.deviceId, 'kgf-proof-device');
    assert.equal(JSON.stringify(result).includes('BEGIN PRIVATE KEY'), false);
    assert.equal(JSON.stringify(result).includes(keyFile), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('machine ingress live proof default client uses an MQTT library adapter', async () => {
  const { dir, caFile, certFile, keyFile } = tempPemFiles();
  const publishCalls = [];
  const connectCalls = [];
  try {
    const fakeMqttModule = {
      connect(url, options) {
        connectCalls.push({
          url,
          protocolVersion: options.protocolVersion,
          username: options.username,
          cert: String(options.cert),
          key: String(options.key),
          ca: String(options.ca),
        });
        const client = new EventEmitter();
        client.publish = (topic, payload, publishOptions, callback) => {
          publishCalls.push({ topic, payload: String(payload), publishOptions });
          if (publishCalls.length === 1) callback?.(null);
          else callback?.(new Error('Not authorized'));
        };
        client.end = () => undefined;
        setImmediate(() => {
          if (!options.cert) client.emit('error', new Error('tls client certificate required'));
          else client.emit('connect');
        });
        return client;
      },
    };

    const result = await runMqttMachineIngressLiveProof({
      env: {
        VEYVIZ_MQTT_MACHINE_INGRESS_URL:
          'mqtts://veyviz-tenants-machine-ingress.tail4507f4.ts.net:8883',
        VEYVIZ_MQTT_PROOF_TENANT_ID: 'kgf-studio',
        VEYVIZ_MQTT_PROOF_DEVICE_ID: 'kgf-proof-device',
        VEYVIZ_MQTT_PROOF_AGENT_ID: 'full-screen-cinemas-ground',
        VEYVIZ_MQTT_PROOF_CAMERA_ID: 'cam-03',
        VEYVIZ_MQTT_PROOF_CA_CERT_FILE: caFile,
        VEYVIZ_MQTT_PROOF_CLIENT_CERT_FILE: certFile,
        VEYVIZ_MQTT_PROOF_CLIENT_KEY_FILE: keyFile,
      },
      mqttModule: fakeMqttModule,
    });

    assert.equal(result.ok, true);
    assert.equal(connectCalls.length, 4);
    assert.equal(connectCalls[0].protocolVersion, 5);
    assert.equal(connectCalls[0].username, 'kgf-proof-device');
    assert.match(connectCalls[0].cert, /BEGIN CERTIFICATE/u);
    assert.match(connectCalls[0].key, /BEGIN PRIVATE KEY/u);
    assert.match(connectCalls[0].ca, /BEGIN CERTIFICATE/u);
    assert.equal(publishCalls.length, 3);
    assert.equal(
      publishCalls[0].topic,
      'tenants/kgf-studio/agents/full-screen-cinemas-ground/cameras/cam-03/state',
    );
    assert.deepEqual(publishCalls[0].publishOptions.properties.userProperties, {
      tenantId: 'kgf-studio',
      deviceId: 'kgf-proof-device',
      producerPrincipal: 'kgf-proof-device',
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
