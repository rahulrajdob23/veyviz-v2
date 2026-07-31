import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
  buildMqttMachineIngressDeviceBootstrapPlan,
  resolveOpenSslBinary,
  runMqttMachineIngressDeviceBootstrapProof,
} from './mqtt-machine-ingress-device-bootstrap-live-proof.mjs';

const TENANT = {
  tenantId: 'kgf-studio',
  username: 'kgf-studio-admin@veyviz.com',
  password: 'admin-secret',
};

test('device bootstrap proof plan requires tenant admin matrix and redacts passwords', () => {
  const plan = buildMqttMachineIngressDeviceBootstrapPlan({
    matrixJson: JSON.stringify([TENANT]),
    outputDir: 'artifacts/live-war-room/test-mqtt-device',
  });

  assert.equal(plan.suite, 'mqtt-machine-ingress-device-bootstrap-live-proof');
  assert.equal(plan.tenants.length, 1);
  assert.equal(plan.tenants[0].tenantId, 'kgf-studio');
  assert.equal(plan.apiRequestTimeoutMs >= 120_000, true);
  assert.equal(JSON.stringify(plan).includes('admin-secret'), false);
  assert.equal(plan.privateTenants[0].password, 'admin-secret');
});

test('device bootstrap proof plan fails closed without tenant matrix', () => {
  assert.throws(
    () => buildMqttMachineIngressDeviceBootstrapPlan({ matrixJson: '' }),
    /Set VEYVIZ_MQTT_DEVICE_BOOTSTRAP_MATRIX_JSON/u,
  );
});

test('device CSR generation resolves OpenSSL from env or common Windows installs', () => {
  assert.equal(
    resolveOpenSslBinary(
      { VEYVIZ_MQTT_DEVICE_BOOTSTRAP_OPENSSL_BIN: 'C:\\custom\\openssl.exe' },
      'win32',
      () => false,
    ),
    'C:\\custom\\openssl.exe',
  );

  assert.equal(
    resolveOpenSslBinary(
      {},
      'win32',
      (candidate) => candidate === 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
    ),
    'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
  );

  assert.equal(
    resolveOpenSslBinary({}, 'linux', () => false),
    'openssl',
  );
});

test('device bootstrap proof runs product bootstrap, external MQTT proof, and readback without leaking secrets', async () => {
  const outputDir = mkdtempSync(path.join(os.tmpdir(), 'mqtt-device-bootstrap-proof-'));
  const calls = [];
  const result = await runMqttMachineIngressDeviceBootstrapProof(
    buildMqttMachineIngressDeviceBootstrapPlan({
      matrixJson: JSON.stringify([TENANT]),
      outputDir,
      deviceIdPrefix: 'codex-proof',
      targetCameraId: 'cam-03',
      apiRequestTimeoutMs: 123_456,
    }),
    {
      async createBrowserContext(tenant) {
        calls.push(['login', tenant.tenantId]);
        return {
          async close() {},
          request: {
            async fetch(url, init = {}) {
              const parsed = new URL(url);
              const bodyText = init.body ?? init.data;
              const body = bodyText ? JSON.parse(bodyText) : null;
              calls.push([
                init.method || 'GET',
                parsed.pathname,
                body?.deviceId || body?.agentIds?.[0] || '',
              ]);
              assert.equal(init.timeout, 123_456);
              if (parsed.pathname === '/web-api/legal/me') {
                return fakeResponse(200, { productAccessAllowed: true });
              }
              if (parsed.pathname === '/web-api/cameras/registry') {
                return fakeResponse(200, {
                  data: [
                    {
                      id: 'full-screen-cinemas-ground-cam-03',
                      tenantId: 'kgf-studio',
                      agentId: 'full-screen-cinemas-ground',
                      cameraId: 'cam-03',
                      siteId: 'full-screen-cinemas',
                    },
                  ],
                });
              }
              if (parsed.pathname === '/web-api/device/enroll') {
                return fakeResponse(201, { data: { deviceId: body.deviceId } });
              }
              if (parsed.pathname.endsWith('/mappings/agents')) {
                return fakeResponse(201, { data: { ok: true } });
              }
              if (parsed.pathname === '/web-api/device/bootstrap-token') {
                return fakeResponse(201, {
                  data: {
                    bootstrapToken: 'bootstrap-secret',
                    bootstrapEndpoint:
                      'https://hubingest.veyviz.com/connector-bootstrap/api/device/bootstrap-cert',
                    mqttUri: 'mqtts://veyviz-tenants-machine-ingress.tail4507f4.ts.net:8883',
                    mqttServerCaCertificatePem:
                      '-----BEGIN CERTIFICATE-----\nMQTT-CA\n-----END CERTIFICATE-----\n',
                  },
                });
              }
              if (parsed.pathname === '/web-api/live/cameras') {
                return fakeResponse(200, {
                  data: [
                    {
                      tenantId: 'kgf-studio',
                      agentId: 'full-screen-cinemas-ground',
                      cameraId: 'cam-03',
                      status: 'online',
                    },
                  ],
                });
              }
              throw new Error(`unexpected product request ${parsed.pathname}`);
            },
          },
        };
      },
      async exchangeBootstrapCertificate({ bootstrapEndpoint, body }) {
        calls.push(['POST', new URL(bootstrapEndpoint).pathname, body.deviceId]);
        return {
          status: 201,
          json: {
            data: {
              certificatePem:
                '-----BEGIN CERTIFICATE-----\nDEVICE-CERT\n-----END CERTIFICATE-----\n',
              certificateChainPem: [
                '-----BEGIN CERTIFICATE-----\nCHAIN\n-----END CERTIFICATE-----\n',
              ],
              mqttServerCaCertificatePem:
                '-----BEGIN CERTIFICATE-----\nMQTT-CA\n-----END CERTIFICATE-----\n',
            },
          },
        };
      },
      async generateDeviceCsr({ keyPath, csrPath }) {
        return {
          keyPath,
          csrPath,
          csr: '-----BEGIN CERTIFICATE REQUEST-----\nCSR\n-----END CERTIFICATE REQUEST-----\n',
          keyPem: '-----BEGIN PRIVATE KEY-----\nDEVICE-KEY\n-----END PRIVATE KEY-----\n',
        };
      },
      async runExternalMqttProof({ env }) {
        calls.push([
          'mqtt-proof',
          env.VEYVIZ_MQTT_PROOF_TENANT_ID,
          env.VEYVIZ_MQTT_PROOF_DEVICE_ID,
        ]);
        return {
          suite: 'mqtt-machine-ingress-live-proof',
          ok: true,
          target: {
            allowedStateTopic: `tenants/${env.VEYVIZ_MQTT_PROOF_TENANT_ID}/agents/${env.VEYVIZ_MQTT_PROOF_AGENT_ID}/cameras/${env.VEYVIZ_MQTT_PROOF_CAMERA_ID}/state`,
          },
          checks: [{ name: 'external MQTT allowed tenant state publish', ok: true }],
          failed: [],
        };
      },
    },
  );

  assert.equal(result.ok, true);
  assert.equal(result.tenantResults[0].ok, true);
  assert.deepEqual(
    calls.map((call) => call[0]),
    ['login', 'GET', 'GET', 'POST', 'POST', 'POST', 'POST', 'mqtt-proof', 'GET'],
  );
  const artifact = readFileSync(
    path.join(outputDir, 'mqtt-machine-ingress-device-bootstrap-proof.json'),
    'utf8',
  );
  assert.equal(artifact.includes('admin-secret'), false);
  assert.equal(artifact.includes('bootstrap-secret'), false);
  assert.equal(artifact.includes('DEVICE-KEY'), false);
  assert.equal(artifact.includes('BEGIN PRIVATE KEY'), false);
  rmSync(outputDir, { recursive: true, force: true });
});

test('device bootstrap proof records sanitized product request failure artifacts', async () => {
  const outputDir = mkdtempSync(path.join(os.tmpdir(), 'mqtt-device-bootstrap-proof-failure-'));
  const result = await runMqttMachineIngressDeviceBootstrapProof(
    buildMqttMachineIngressDeviceBootstrapPlan({
      matrixJson: JSON.stringify([TENANT]),
      outputDir,
    }),
    {
      async createBrowserContext() {
        return {
          async close() {},
          request: {
            async fetch() {
              throw new Error(
                'apiRequestContext.fetch failed\nCookie: sid=super-cookie; other=value\npassword=admin-secret\ntoken=bootstrap-secret',
              );
            },
          },
        };
      },
    },
  );

  assert.equal(result.ok, false);
  assert.equal(result.tenantResults[0].ok, false);
  assert.equal(result.tenantResults[0].error.message.includes('super-cookie'), false);
  assert.equal(result.tenantResults[0].error.message.includes('admin-secret'), false);
  assert.equal(result.tenantResults[0].error.message.includes('bootstrap-secret'), false);
  const artifact = readFileSync(
    path.join(outputDir, 'mqtt-machine-ingress-device-bootstrap-proof.json'),
    'utf8',
  );
  assert.equal(artifact.includes('super-cookie'), false);
  assert.equal(artifact.includes('admin-secret'), false);
  assert.equal(artifact.includes('bootstrap-secret'), false);
  rmSync(outputDir, { recursive: true, force: true });
});

function fakeResponse(status, json) {
  return {
    status: () => status,
    async text() {
      return JSON.stringify(json);
    },
    async json() {
      return json;
    },
  };
}
