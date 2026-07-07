#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import tls from 'node:tls';
import { pathToFileURL } from 'node:url';

const DEFAULTS = {
  mqttUrlEnv: 'VEYVIZ_MQTT_MACHINE_INGRESS_URL',
  tenantIdEnv: 'VEYVIZ_MQTT_PROOF_TENANT_ID',
  deviceIdEnv: 'VEYVIZ_MQTT_PROOF_DEVICE_ID',
  agentIdEnv: 'VEYVIZ_MQTT_PROOF_AGENT_ID',
  cameraIdEnv: 'VEYVIZ_MQTT_PROOF_CAMERA_ID',
  wrongTenantIdEnv: 'VEYVIZ_MQTT_PROOF_WRONG_TENANT_ID',
  caCertFileEnv: 'VEYVIZ_MQTT_PROOF_CA_CERT_FILE',
  clientCertFileEnv: 'VEYVIZ_MQTT_PROOF_CLIENT_CERT_FILE',
  clientKeyFileEnv: 'VEYVIZ_MQTT_PROOF_CLIENT_KEY_FILE',
  connectTimeoutMs: 10000,
  commandTimeoutMs: 10000,
  expectedHost: '',
  expectedPort: '',
  wrongTenantId: '',
  out: '',
  json: false,
};

function parseArgs(argv) {
  const options = { ...DEFAULTS };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--mqtt-url-env') options.mqttUrlEnv = argv[++index];
    else if (arg === '--tenant-id-env') options.tenantIdEnv = argv[++index];
    else if (arg === '--device-id-env') options.deviceIdEnv = argv[++index];
    else if (arg === '--agent-id-env') options.agentIdEnv = argv[++index];
    else if (arg === '--camera-id-env') options.cameraIdEnv = argv[++index];
    else if (arg === '--wrong-tenant-id-env') options.wrongTenantIdEnv = argv[++index];
    else if (arg === '--ca-cert-file-env') options.caCertFileEnv = argv[++index];
    else if (arg === '--client-cert-file-env') options.clientCertFileEnv = argv[++index];
    else if (arg === '--client-key-file-env') options.clientKeyFileEnv = argv[++index];
    else if (arg === '--expected-host') options.expectedHost = argv[++index];
    else if (arg === '--expected-port') options.expectedPort = argv[++index];
    else if (arg === '--wrong-tenant-id') options.wrongTenantId = argv[++index];
    else if (arg === '--connect-timeout-ms') options.connectTimeoutMs = Number(argv[++index]);
    else if (arg === '--command-timeout-ms') options.commandTimeoutMs = Number(argv[++index]);
    else if (arg === '--out') options.out = argv[++index];
    else if (arg === '--json') options.json = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

function envValue(env, name) {
  return String(env?.[name] || '').trim();
}

function addCheck(checks, ok, name, detail, extra = {}) {
  checks.push({ ok, name, detail, ...extra });
}

function parseMqttUrl(rawUrl) {
  try {
    return { parsed: new URL(rawUrl), error: null };
  } catch (error) {
    return { parsed: null, error: error.message };
  }
}

function mqttUrlMetadata(parsed) {
  if (!parsed) {
    return {
      scheme: '',
      host: '',
      port: '',
    };
  }
  return {
    scheme: parsed.protocol.replace(/:$/u, ''),
    host: parsed.hostname,
    port: parsed.port || (parsed.protocol === 'mqtts:' ? '8883' : ''),
  };
}

function fileFingerprint(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function fileBasename(file) {
  return file ? path.basename(file) : '';
}

function defaultWrongTenantId(tenantId) {
  return tenantId ? `not-${tenantId}` : 'not-configured-tenant';
}

function stateTopic(tenantId, agentId, cameraId) {
  return `tenants/${tenantId}/agents/${agentId}/cameras/${cameraId}/state`;
}

function tenantlessStateTopic(agentId, cameraId) {
  return `agents/${agentId}/cameras/${cameraId}/state`;
}

function publishPayload({ tenantId, deviceId, agentId, cameraId, proofId }) {
  return JSON.stringify({
    tenantId,
    deviceId,
    agentId,
    cameraId,
    status: 'online',
    online: true,
    fps: 1,
    proofId,
    ts: Date.now(),
  });
}

function userPropertiesFor({ tenantId, deviceId }) {
  return {
    tenantId,
    deviceId,
    producerPrincipal: deviceId,
  };
}

export function buildMqttMachineIngressProofPlan(rawOptions = {}) {
  const options = { ...DEFAULTS, ...rawOptions };
  const env = rawOptions.env || process.env;
  const checks = [];
  const mqttUrl = envValue(env, options.mqttUrlEnv);
  const { parsed, error } = parseMqttUrl(mqttUrl);
  const metadata = mqttUrlMetadata(parsed);
  const tenantId = envValue(env, options.tenantIdEnv);
  const deviceId = envValue(env, options.deviceIdEnv);
  const agentId = envValue(env, options.agentIdEnv);
  const cameraId = envValue(env, options.cameraIdEnv);
  const caCertFile = envValue(env, options.caCertFileEnv);
  const clientCertFile = envValue(env, options.clientCertFileEnv);
  const clientKeyFile = envValue(env, options.clientKeyFileEnv);
  const wrongTenantId =
    envValue(env, options.wrongTenantIdEnv) ||
    String(options.wrongTenantId || '').trim() ||
    defaultWrongTenantId(tenantId);
  const expectedHost = String(options.expectedHost || '').trim();
  const expectedPort = String(options.expectedPort || '').trim();

  addCheck(
    checks,
    Boolean(mqttUrl),
    `${options.mqttUrlEnv} configured`,
    mqttUrl ? `url=${metadata.scheme}://${metadata.host}:${metadata.port}` : 'Set the external machine-ingress MQTT URL.',
  );
  addCheck(
    checks,
    !error,
    'machine ingress URL parses',
    error ? `MQTT URL is invalid: ${error}` : `host=${metadata.host} port=${metadata.port}`,
  );
  addCheck(
    checks,
    metadata.scheme === 'mqtts',
    'machine ingress URL uses mqtts',
    `scheme=${metadata.scheme || '<missing>'}`,
  );
  addCheck(
    checks,
    Boolean(tenantId),
    `${options.tenantIdEnv} configured`,
    tenantId || 'Tenant id is required for tenant-scoped machine telemetry.',
  );
  addCheck(
    checks,
    Boolean(deviceId),
    `${options.deviceIdEnv} configured`,
    deviceId || 'Device id must match the enrolled connector/device certificate identity.',
  );
  addCheck(
    checks,
    Boolean(agentId),
    `${options.agentIdEnv} configured`,
    agentId || 'Agent id is required to build the tenant-scoped topic.',
  );
  addCheck(
    checks,
    Boolean(cameraId),
    `${options.cameraIdEnv} configured`,
    cameraId || 'Camera id is required to build the tenant-scoped topic.',
  );
  addCheck(
    checks,
    Boolean(caCertFile),
    `${options.caCertFileEnv} configured`,
    caCertFile ? `file=${fileBasename(caCertFile)}` : 'MQTT server CA file is required.',
  );
  addCheck(
    checks,
    Boolean(clientCertFile),
    `${options.clientCertFileEnv} configured`,
    clientCertFile ? `file=${fileBasename(clientCertFile)}` : 'Device client certificate file is required.',
  );
  addCheck(
    checks,
    Boolean(clientKeyFile),
    `${options.clientKeyFileEnv} configured`,
    clientKeyFile ? 'file=<redacted>' : 'Device client private key file is required.',
  );

  if (expectedHost) {
    addCheck(
      checks,
      metadata.host === expectedHost,
      'machine ingress URL host matches expected host',
      `expected=${expectedHost} actual=${metadata.host || '<missing>'}`,
    );
  }
  if (expectedPort) {
    addCheck(
      checks,
      metadata.port === expectedPort,
      'machine ingress URL port matches expected port',
      `expected=${expectedPort} actual=${metadata.port || '<missing>'}`,
    );
  }

  let clientCertificateFingerprint = null;
  if (caCertFile) {
    addCheck(
      checks,
      existsSync(caCertFile),
      'MQTT server CA file exists',
      existsSync(caCertFile) ? `file=${fileBasename(caCertFile)}` : 'Configured CA file does not exist.',
    );
  }
  if (clientCertFile) {
    const exists = existsSync(clientCertFile);
    addCheck(
      checks,
      exists,
      'MQTT client certificate file exists',
      exists ? `file=${fileBasename(clientCertFile)}` : 'Configured client certificate file does not exist.',
    );
    if (exists) clientCertificateFingerprint = fileFingerprint(clientCertFile);
  }
  if (clientKeyFile) {
    addCheck(
      checks,
      existsSync(clientKeyFile),
      'MQTT client private key file exists',
      existsSync(clientKeyFile) ? 'file=<redacted>' : 'Configured client private key file does not exist.',
    );
  }

  const allowedStateTopic = stateTopic(tenantId, agentId, cameraId);
  const wrongTenantStateTopic = stateTopic(wrongTenantId, agentId, cameraId);
  const rawTenantlessStateTopic = tenantlessStateTopic(agentId, cameraId);
  if (tenantId && agentId && cameraId) {
    addCheck(
      checks,
      allowedStateTopic.startsWith(`tenants/${tenantId}/agents/`),
      'allowed MQTT proof topic is tenant scoped',
      allowedStateTopic,
    );
    addCheck(
      checks,
      wrongTenantId !== tenantId,
      'wrong tenant negative check uses a different tenant id',
      `tenant=${tenantId} wrongTenant=${wrongTenantId}`,
    );
  }

  const proofId = `mqtt-machine-ingress-proof-${Date.now()}`;
  return {
    suite: 'mqtt-machine-ingress-live-proof',
    ok: checks.every((check) => check.ok),
    checkedAtUtc: new Date().toISOString(),
    mqttUrlEnv: options.mqttUrlEnv,
    tenantIdEnv: options.tenantIdEnv,
    deviceIdEnv: options.deviceIdEnv,
    agentIdEnv: options.agentIdEnv,
    cameraIdEnv: options.cameraIdEnv,
    files: {
      caCertFile: fileBasename(caCertFile) || null,
      clientCertFile: fileBasename(clientCertFile) || null,
      clientKeyFile: clientKeyFile ? '<redacted>' : null,
    },
    clientCertificateFingerprint,
    target: {
      scheme: metadata.scheme || null,
      host: metadata.host || null,
      port: metadata.port || null,
      tenantId: tenantId || null,
      deviceId: deviceId || null,
      agentId: agentId || null,
      cameraId: cameraId || null,
      wrongTenantId: wrongTenantId || null,
      allowedStateTopic,
      wrongTenantStateTopic,
      rawTenantlessStateTopic,
    },
    privateConfig: {
      mqttUrl,
      caCertFile,
      clientCertFile,
      clientKeyFile,
      tenantId,
      deviceId,
      agentId,
      cameraId,
      wrongTenantId,
      proofId,
      connectTimeoutMs: options.connectTimeoutMs,
      commandTimeoutMs: options.commandTimeoutMs,
    },
    checks,
    failed: checks.filter((check) => !check.ok),
  };
}

function encodeString(value) {
  const buffer = Buffer.from(String(value), 'utf8');
  if (buffer.length > 0xffff) {
    throw new Error('MQTT string is too long');
  }
  const length = Buffer.alloc(2);
  length.writeUInt16BE(buffer.length, 0);
  return Buffer.concat([length, buffer]);
}

function encodeVarInt(value) {
  let remaining = Number(value);
  if (!Number.isInteger(remaining) || remaining < 0 || remaining > 268435455) {
    throw new Error('invalid MQTT remaining length');
  }
  const bytes = [];
  do {
    let encoded = remaining % 128;
    remaining = Math.floor(remaining / 128);
    if (remaining > 0) encoded |= 128;
    bytes.push(encoded);
  } while (remaining > 0);
  return Buffer.from(bytes);
}

function encodeUserProperties(userProperties = {}) {
  const buffers = [];
  for (const [key, rawValue] of Object.entries(userProperties)) {
    const values = Array.isArray(rawValue) ? rawValue : [rawValue];
    for (const value of values) {
      if (value === undefined || value === null) continue;
      buffers.push(Buffer.from([0x26]), encodeString(key), encodeString(String(value)));
    }
  }
  return Buffer.concat(buffers);
}

function fixedPacket(packetType, body) {
  return Buffer.concat([Buffer.from([packetType]), encodeVarInt(body.length), body]);
}

export function buildMqtt5ConnectPacket({
  clientId,
  username = '',
  keepAliveSeconds = 30,
} = {}) {
  const flags = 0x02 | (username ? 0x80 : 0);
  const keepAlive = Buffer.alloc(2);
  keepAlive.writeUInt16BE(Math.max(0, Number(keepAliveSeconds) || 0), 0);
  const variableHeader = Buffer.concat([
    encodeString('MQTT'),
    Buffer.from([0x05, flags]),
    keepAlive,
    encodeVarInt(0),
  ]);
  const payloadParts = [encodeString(clientId || `veyviz-mqtt-proof-${Date.now()}`)];
  if (username) payloadParts.push(encodeString(username));
  return fixedPacket(0x10, Buffer.concat([variableHeader, ...payloadParts]));
}

export function buildMqtt5PublishPacket({
  topic,
  packetId,
  payload,
  userProperties = {},
}) {
  const packetIdBuffer = Buffer.alloc(2);
  packetIdBuffer.writeUInt16BE(packetId, 0);
  const properties = encodeUserProperties(userProperties);
  const body = Buffer.concat([
    encodeString(topic),
    packetIdBuffer,
    encodeVarInt(properties.length),
    properties,
    Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload ?? ''), 'utf8'),
  ]);
  return fixedPacket(0x32, body);
}

function decodeVarInt(buffer, offset = 0) {
  let multiplier = 1;
  let value = 0;
  let index = offset;
  let encoded = 0;
  do {
    if (index >= buffer.length) return null;
    encoded = buffer[index++];
    value += (encoded & 127) * multiplier;
    multiplier *= 128;
    if (multiplier > 128 * 128 * 128 * 128) throw new Error('malformed MQTT varint');
  } while ((encoded & 128) !== 0);
  return { value, bytes: index - offset };
}

function readPacket(socket, timeoutMs) {
  return new Promise((resolve, reject) => {
    let buffer = Buffer.alloc(0);
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('mqtt_read_timeout'));
    }, timeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      socket.off('data', onData);
      socket.off('error', onError);
      socket.off('close', onClose);
    };
    const onError = (error) => {
      cleanup();
      reject(error);
    };
    const onClose = () => {
      cleanup();
      reject(new Error('mqtt_socket_closed'));
    };
    const onData = (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length < 2) return;
      const decoded = decodeVarInt(buffer, 1);
      if (!decoded) return;
      const total = 1 + decoded.bytes + decoded.value;
      if (buffer.length < total) return;
      const packet = buffer.subarray(0, total);
      cleanup();
      resolve(packet);
    };
    socket.on('data', onData);
    socket.on('error', onError);
    socket.on('close', onClose);
  });
}

function writePacket(socket, packet) {
  return new Promise((resolve, reject) => {
    socket.write(packet, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

function parseConnack(packet) {
  if (!packet || packet[0] !== 0x20) {
    return { ok: false, reasonCode: null, detail: 'expected CONNACK' };
  }
  const decoded = decodeVarInt(packet, 1);
  const start = 1 + decoded.bytes;
  const reasonCode = packet[start + 1] ?? 0xff;
  return {
    ok: reasonCode === 0,
    reasonCode,
    detail: `connack reasonCode=${reasonCode}`,
  };
}

function parsePuback(packet) {
  if (!packet || packet[0] !== 0x40) {
    return { ok: false, reasonCode: null, detail: 'expected PUBACK' };
  }
  const decoded = decodeVarInt(packet, 1);
  const start = 1 + decoded.bytes;
  const reasonCode = decoded.value > 2 ? packet[start + 2] : 0;
  return {
    ok: reasonCode < 0x80,
    reasonCode,
    detail: `puback reasonCode=${reasonCode}`,
  };
}

function openTlsSocket(config, withClientCertificate) {
  const url = new URL(config.mqttUrl);
  return new Promise((resolve, reject) => {
    const socket = tls.connect({
      host: url.hostname,
      port: Number(url.port || 8883),
      servername: url.hostname,
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
      ca: readFileSync(config.caCertFile, 'utf8'),
      ...(withClientCertificate
        ? {
            cert: readFileSync(config.clientCertFile, 'utf8'),
            key: readFileSync(config.clientKeyFile, 'utf8'),
          }
        : {}),
    });
    const timer = setTimeout(() => {
      socket.destroy(new Error('mqtt_tls_connect_timeout'));
    }, config.connectTimeoutMs);
    socket.once('secureConnect', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

async function mqttConnect(socket, config, clientIdSuffix = '') {
  const packet = buildMqtt5ConnectPacket({
    clientId: `veyviz-mqtt-proof-${config.deviceId}${clientIdSuffix}`,
    username: config.deviceId,
  });
  await writePacket(socket, packet);
  return parseConnack(await readPacket(socket, config.commandTimeoutMs));
}

async function publishViaMqtt5(config, { topic, payload, userProperties }) {
  let socket = null;
  try {
    socket = await openTlsSocket(config, true);
    const connack = await mqttConnect(socket, config);
    if (!connack.ok) return connack;
    await writePacket(
      socket,
      buildMqtt5PublishPacket({
        topic,
        packetId: 1,
        payload,
        userProperties,
      }),
    );
    return parsePuback(await readPacket(socket, config.commandTimeoutMs));
  } catch (error) {
    return {
      ok: false,
      reasonCode: null,
      error: error.code || error.name || 'Error',
      detail: error.message,
    };
  } finally {
    socket?.destroy();
  }
}

async function connectWithoutCertificateViaMqtt5(config) {
  let socket = null;
  try {
    socket = await openTlsSocket(config, false);
    return await mqttConnect(socket, config, '-no-cert');
  } catch (error) {
    return {
      ok: false,
      reasonCode: null,
      error: error.code || error.name || 'Error',
      detail: error.message,
    };
  } finally {
    socket?.destroy();
  }
}

async function loadMqttModule(rawModule) {
  if (rawModule) return rawModule;
  return await import('mqtt');
}

function resolveMqttConnect(mqttModule) {
  const connect = mqttModule?.connect ?? mqttModule?.default?.connect;
  if (typeof connect !== 'function') {
    throw new Error('mqtt module does not expose connect()');
  }
  return connect;
}

function mqttReasonFromError(error) {
  const reasonCode = Number(error?.reasonCode ?? error?.code);
  if (Number.isInteger(reasonCode)) return reasonCode;
  if (/not authorized|not_authorized|unauthorized/i.test(String(error?.message ?? ''))) return 0x87;
  return null;
}

function finishMqttClient(client) {
  try {
    client?.end?.(true);
  } catch {
    // Best-effort cleanup only; the proof result should reflect the publish/connect outcome.
  }
}

function connectMqttClient(connect, config, withClientCertificate) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const client = connect(config.mqttUrl, {
      protocolVersion: 5,
      clientId: `veyviz-mqtt-proof-${config.deviceId}-${Date.now()}`,
      username: config.deviceId,
      connectTimeout: config.connectTimeoutMs,
      rejectUnauthorized: true,
      ca: readFileSync(config.caCertFile),
      ...(withClientCertificate
        ? {
            cert: readFileSync(config.clientCertFile),
            key: readFileSync(config.clientKeyFile),
          }
        : {}),
    });
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      finishMqttClient(client);
      reject(new Error('mqtt_connect_timeout'));
    }, config.connectTimeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      client.off?.('connect', onConnect);
      client.off?.('error', onError);
      client.off?.('close', onClose);
    };
    const onConnect = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(client);
    };
    const onError = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      finishMqttClient(client);
      reject(error);
    };
    const onClose = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('mqtt_socket_closed'));
    };
    client.once?.('connect', onConnect);
    client.once?.('error', onError);
    client.once?.('close', onClose);
  });
}

function publishWithMqttClient(client, config, { topic, payload, userProperties }) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      finishMqttClient(client);
      resolve({
        ok: false,
        reasonCode: null,
        error: 'mqtt_publish_timeout',
        detail: 'mqtt_publish_timeout',
      });
    }, config.commandTimeoutMs);
    client.publish(
      topic,
      payload,
      {
        qos: 1,
        properties: { userProperties },
      },
      (error) => {
        clearTimeout(timer);
        finishMqttClient(client);
        if (error) {
          const reasonCode = mqttReasonFromError(error);
          resolve({
            ok: false,
            reasonCode,
            error: error.code || error.name || 'Error',
            detail: error.message || `publish failed reasonCode=${reasonCode ?? '<none>'}`,
          });
          return;
        }
        resolve({ ok: true, reasonCode: 0, detail: 'publish acknowledged' });
      },
    );
  });
}

async function createMqttLibraryClient(config, mqttModule) {
  const connect = resolveMqttConnect(await loadMqttModule(mqttModule));
  return {
    async publish({ topic, payload, userProperties }) {
      let client = null;
      try {
        client = await connectMqttClient(connect, config, true);
        return await publishWithMqttClient(client, config, { topic, payload, userProperties });
      } catch (error) {
        finishMqttClient(client);
        return {
          ok: false,
          reasonCode: mqttReasonFromError(error),
          error: error.code || error.name || 'Error',
          detail: error.message,
        };
      }
    },
    async connectWithoutCertificate() {
      let client = null;
      try {
        client = await connectMqttClient(connect, config, false);
        finishMqttClient(client);
        return { ok: true, reasonCode: 0, detail: 'connected without client certificate' };
      } catch (error) {
        finishMqttClient(client);
        return {
          ok: false,
          reasonCode: mqttReasonFromError(error),
          error: error.code || error.name || 'Error',
          detail: error.message,
        };
      }
    },
  };
}

function publicPlan(plan) {
  const { privateConfig: _privateConfig, ...rest } = plan;
  return rest;
}

export async function runMqttMachineIngressLiveProof(rawOptions = {}) {
  const plan = buildMqttMachineIngressProofPlan(rawOptions);
  const result = {
    ...publicPlan(plan),
    runtime: {
      externalConnectAttempted: false,
      allowedPublish: null,
      wrongTenantPublish: null,
      rawTenantlessPublish: null,
      noClientCertificateConnect: null,
    },
  };
  if (!plan.ok) return result;

  const config = plan.privateConfig;
  const mqttClient =
    rawOptions.mqttClient || (await createMqttLibraryClient(config, rawOptions.mqttModule));
  const payload = publishPayload(config);
  const userProperties = userPropertiesFor(config);
  result.runtime.externalConnectAttempted = true;

  const allowed = await mqttClient.publish({
    topic: plan.target.allowedStateTopic,
    payload,
    userProperties,
    requireSuccess: true,
  });
  result.runtime.allowedPublish = allowed;
  addCheck(
    result.checks,
    allowed.ok === true,
    'external MQTT allowed tenant state publish',
    allowed.detail || `reasonCode=${allowed.reasonCode ?? '<none>'}`,
    { evidenceId: 'mqtt-valid-state-write' },
  );

  const wrongTenant = await mqttClient.publish({
    topic: plan.target.wrongTenantStateTopic,
    payload,
    userProperties: userPropertiesFor({ ...config, tenantId: config.wrongTenantId }),
    requireSuccess: false,
  });
  result.runtime.wrongTenantPublish = wrongTenant;
  addCheck(
    result.checks,
    wrongTenant.ok !== true,
    'external MQTT wrong tenant publish denied',
    wrongTenant.detail || `reasonCode=${wrongTenant.reasonCode ?? '<none>'}`,
    { evidenceId: 'mqtt-wrong-tenant-denied' },
  );

  const rawTenantless = await mqttClient.publish({
    topic: plan.target.rawTenantlessStateTopic,
    payload,
    userProperties,
    requireSuccess: false,
  });
  result.runtime.rawTenantlessPublish = rawTenantless;
  addCheck(
    result.checks,
    rawTenantless.ok !== true,
    'external MQTT raw tenantless publish denied',
    rawTenantless.detail || `reasonCode=${rawTenantless.reasonCode ?? '<none>'}`,
    { evidenceId: 'mqtt-tenantless-topic-denied' },
  );

  const noCert = await mqttClient.connectWithoutCertificate();
  result.runtime.noClientCertificateConnect = noCert;
  addCheck(
    result.checks,
    noCert.ok !== true,
    'external MQTT no-client-cert connection denied',
    noCert.detail || `reasonCode=${noCert.reasonCode ?? '<none>'}`,
    { evidenceId: 'mqtt-no-client-cert-denied' },
  );

  result.ok = result.checks.every((check) => check.ok);
  result.failed = result.checks.filter((check) => !check.ok);
  return result;
}

function writeResult(result, outPath) {
  if (!outPath) return null;
  const resolved = path.resolve(outPath);
  mkdirSync(path.dirname(resolved), { recursive: true });
  writeFileSync(resolved, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
  return resolved;
}

function printResult(result, options, artifactPath) {
  if (options.json) {
    console.log(JSON.stringify({ ...result, artifactPath }, null, 2));
    return;
  }
  for (const check of result.checks) {
    console.log(`${check.ok ? 'PASS' : 'FAIL'} ${check.name} - ${check.detail}`);
  }
  if (artifactPath) console.log(`RESULT ${artifactPath}`);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const result = await runMqttMachineIngressLiveProof(options);
  const artifactPath = writeResult(result, options.out);
  printResult(result, options, artifactPath);
  if (!result.ok) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`mqtt-machine-ingress-live-proof FAILED: ${error.message}`);
    process.exit(1);
  });
}
