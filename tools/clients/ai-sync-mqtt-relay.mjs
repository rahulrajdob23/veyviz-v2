#!/usr/bin/env node
// Temporary N100 MQTT5 device-identity relay. stdout is only validated JSON lines.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

const route = { tenantId: 'gated-community', connectorAgentId: 'n100-edge', serviceClientId: 'n100-local-ai-gated-community' };
const topic = `tenants/${route.tenantId}/agents/${route.connectorAgentId}/ai-notices/${route.serviceClientId}`;
const fields = ['schemaVersion', 'noticeId', 'tenantId', 'connectorAgentId', 'serviceClientId', 'associationVersion', 'createdAt', 'expiresAt', 'kind', 'family'];
const routePattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,179}$/;

function strictFlatJSON(raw, expectedFields = fields) {
  // The notice schema is flat; scan every scalar member to reject duplicate keys.
  const body = JSON.parse(raw);
  assert(body && !Array.isArray(body) && typeof body === 'object');
  const member = /\s*("(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*")\s*:\s*("(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|true|false|null)\s*([,}])/y;
  let position = raw.indexOf('{') + 1;
  const keys = new Set();
  while (true) {
    member.lastIndex = position;
    const match = member.exec(raw);
    assert(match);
    const key = JSON.parse(match[1]);
    assert(!keys.has(key));
    keys.add(key);
    position = member.lastIndex;
    if (match[3] === '}') break;
  }
  assert(raw.slice(position).trim() === '');
  assert.deepEqual([...keys].sort(), [...expectedFields].sort());
  return body;
}

function instant(value) {
  assert(typeof value === 'string');
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.[0-9]+)?(?:Z|([+-])(\d{2}):(\d{2}))$/.exec(value);
  assert(match);
  const [, year, month, day, hour, minute, second, , offsetHour = '0', offsetMinute = '0'] = match;
  const y = Number(year), m = Number(month), d = Number(day);
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  assert(y >= 1 && m >= 1 && m <= 12 && d >= 1 && d <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]);
  assert(Number(hour) < 24 && Number(minute) < 60 && Number(second) < 60 && Number(offsetHour) < 24 && Number(offsetMinute) < 60);
  const result = Date.parse(value);
  assert(Number.isFinite(result));
  return result;
}

export function managedTopologyTopic(route) {
  const { tenantId, serviceClientId, family, scopeRef, routeVersion } = route;
  assert([tenantId, serviceClientId, scopeRef].every(value => typeof value === 'string' && routePattern.test(value)));
  assert(family === 'topology' && Number.isSafeInteger(routeVersion) && routeVersion > 0);
  return `tenants/${tenantId}/ai-clients/${serviceClientId}/${family}/${scopeRef}/${routeVersion}`;
}

export function validateManagedTopologyNotice(actualTopic, payload, packet, route, grantExpiresAt, now = Date.now()) {
  assert(actualTopic === managedTopologyTopic(route) && packet.qos === 1 && packet.retain === false);
  assert(Buffer.isBuffer(payload) && payload.length <= 2048);
  const fields = ['schemaVersion', 'tenantId', 'serviceClientId', 'family', 'scopeRef', 'routeVersion', 'noticeId', 'createdAt', 'expiresAt'];
  const notice = strictFlatJSON(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(payload), fields);
  assert(notice.schemaVersion === 'veyviz.ai-client-wake.v1' && typeof notice.noticeId === 'string' && routePattern.test(notice.noticeId));
  assert(managedTopologyTopic(notice) === actualTopic);
  const created = instant(notice.createdAt), expires = instant(notice.expiresAt);
  assert(created <= now && now < expires && now < grantExpiresAt);
  return notice;
}

export function validateNotice(actualTopic, payload, packet, version, now = Date.now()) {
  assert(actualTopic === topic && packet.qos === 1 && packet.retain === false);
  assert(Buffer.isBuffer(payload) && payload.length <= 2048 && Number.isFinite(now));
  const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(payload);
  const notice = strictFlatJSON(raw);
  for (const key of ['noticeId', ...Object.keys(route)]) assert(typeof notice[key] === 'string' && routePattern.test(notice[key]));
  for (const [key, value] of Object.entries(route)) assert(notice[key] === value);
  assert(notice.schemaVersion === 'veyviz.ai-wake.v1' && notice.kind === 'ai.sync.changed' && notice.family === 'topology');
  assert(Number.isSafeInteger(version) && version > 0 && Number.isSafeInteger(notice.associationVersion) && notice.associationVersion === version);
  const created = instant(notice.createdAt), expires = instant(notice.expiresAt);
  assert(created <= now && now < expires && created < expires);
  return { topic, payload: raw };
}

function selfTest() {
  const now = Date.parse('2026-10-13T12:00:00Z');
  const body = { schemaVersion: 'veyviz.ai-wake.v1', noticeId: 'wake-1', ...route, associationVersion: 1,
    createdAt: '2026-10-13T11:59:00Z', expiresAt: '2026-10-13T12:01:00Z', kind: 'ai.sync.changed', family: 'topology' };
  const encode = value => Buffer.from(JSON.stringify(value));
  const packet = { qos: 1, retain: false };
  assert.equal(validateNotice(topic, encode(body), packet, 1, now).topic, topic);
  for (const extra of [{ url: 'https://invalid' }, { noticeId: '../bad' }, { tenantId: 'other' }, { connectorAgentId: 'other' },
    { serviceClientId: 'other' }, { family: 'watchlist' }, { associationVersion: true }, { associationVersion: 2 },
    { createdAt: '2026-02-30T11:59:00Z' }, { createdAt: '2026-10-13T12:00:01Z' }, { expiresAt: '2026-10-13T12:00:00Z' }]) {
    assert.throws(() => validateNotice(topic, encode({ ...body, ...extra }), packet, 1, now));
  }
  for (const payload of [Buffer.from([255]), Buffer.alloc(2049), Buffer.from(JSON.stringify(body).replace('"noticeId":', '"noticeId":"duplicate","noticeId":'))]) {
    assert.throws(() => validateNotice(topic, payload, packet, 1, now));
  }
  for (const invalid of [{ qos: 0, retain: false }, { qos: 1, retain: true }]) assert.throws(() => validateNotice(topic, encode(body), invalid, 1, now));
  assert.throws(() => validateNotice(topic + '/extra', encode(body), packet, 1, now));
  const managedRoute = { tenantId: 'example-tenant', serviceClientId: 'service-client', scopeRef: 'camera-1',
    routeVersion: 3, family: 'topology' };
  const managedTopic = managedTopologyTopic(managedRoute);
  const managedNotice = { ...managedRoute, schemaVersion: 'veyviz.ai-client-wake.v1', noticeId: 'wake-1',
    createdAt: body.createdAt, expiresAt: body.expiresAt };
  const expires = Date.parse(body.expiresAt);
  const validateManaged = (notice, candidateTopic = managedTopic) =>
    validateManagedTopologyNotice(candidateTopic, encode(notice), packet, managedRoute, expires, now);
  assert.deepEqual(validateManaged(managedNotice), managedNotice);
  for (const fields of [{ scopeRef: 'camera-2' }, { routeVersion: 2 }, { expiresAt: body.createdAt }, { path: '/untrusted' }]) {
    assert.throws(() => validateManaged({ ...managedNotice, ...fields }));
  }
  assert.throws(() => validateManaged(managedNotice, managedTopic + '/extra'));
  console.error('MQTT relay boundary self-check passed (no connection)');
}

async function main() {
  const options = Object.fromEntries(['broker-url', 'mqtt-entry', 'device-cert', 'device-key', 'ca', 'association-version'].map(key => [key, { type: 'string' }]));
  options['self-test'] = { type: 'boolean' };
  const { values } = parseArgs({ options });
  if (values['self-test']) return selfTest();
  for (const key of Object.keys(options).filter(key => key !== 'self-test')) assert(values[key], `Required --${key}`);
  for (const key of ['mqtt-entry', 'device-cert', 'device-key', 'ca']) assert(isAbsolute(values[key]), `Absolute --${key} required`);
  const broker = new URL(values['broker-url']);
  assert(broker.protocol === 'mqtts:' && broker.hostname && !broker.username && !broker.password && !broker.search && !broker.hash && (!broker.pathname || broker.pathname === '/'));
  assert(/^[1-9][0-9]*$/.test(values['association-version']));
  const version = Number(values['association-version']);
  assert(Number.isSafeInteger(version));
  const mqtt = createRequire(import.meta.url)(values['mqtt-entry']);
  const client = mqtt.connect(broker.href, { protocolVersion: 5, clientId: `ai-sync-ref-${randomUUID()}`, clean: true,
    reconnectPeriod: 2000, connectTimeout: 15000, rejectUnauthorized: true,
    cert: readFileSync(values['device-cert']), key: readFileSync(values['device-key']), ca: readFileSync(values.ca),
    properties: { sessionExpiryInterval: 0, maximumPacketSize: 4096 } });
  let stopping = false, blocked = false;
  function stop(code = 0) {
    if (stopping) return;
    stopping = true;
    process.exitCode = code;
    const timer = setTimeout(() => process.exit(code), 2000);
    timer.unref();
    client.end(true, {}, () => clearTimeout(timer));
  }
  process.on('SIGTERM', () => stop());
  process.on('SIGINT', () => stop());
  process.stdout.on('error', () => stop(1));
  process.stdout.on('drain', () => { blocked = false; });
  client.on('connect', () => {
    client.subscribe(topic, { qos: 1, nl: true, rap: true, rh: 2 }, (error, granted) => {
      if (error || granted?.length !== 1 || granted[0].topic !== topic || granted[0].qos !== 1) {
        console.error('MQTT exact-topic subscription refused');
        stop(1);
      } else console.error('MQTT exact-topic subscription active');
    });
  });
  client.on('message', (actualTopic, payload, packet) => {
    if (stopping || blocked) return; // Polling recovers dropped hints; never grow an output queue.
    try {
      const envelope = validateNotice(actualTopic, payload, packet, version);
      blocked = !process.stdout.write(JSON.stringify(envelope) + '\n');
    } catch { console.error('MQTT notice rejected'); }
  });
  client.on('error', error => {
    console.error('MQTT connection unavailable; HTTPS polling remains independent');
    if (/CERT|TLS|SSL|UNABLE_TO_VERIFY|SELF_SIGNED/.test(error.code || '') || error.code === 4 || error.code === 5 || error.code === 134 || error.code === 135) stop(1);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().catch(() => { console.error('Relay configuration or boundary self-check failed'); process.exitCode = 1; });
}
