'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { isAbsolute } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const transientCodes = ['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'EHOSTUNREACH', 'EAI_AGAIN'];

function transient(error) {
  return transientCodes.includes(error.code) || transientCodes.includes(error.cause?.code) ||
    error.message === 'REQUEST_TIMEOUT' || /_HTTP_50[234]$/.test(error.message);
}

async function discoverTopologyRoute(send, registryId) {
  const { managedTopologyTopic } = await import('./ai-sync-mqtt-relay.mjs');
  const { data: grant } = await send('MQTT_DISCOVERY', 'service-clients/ai-delivery/mqtt');
  const matches = grant.routes.filter(route => route.family === 'topology' && route.scopeRef === registryId &&
    route.tenantId === grant.peer.tenantId && route.serviceClientId === grant.peer.serviceClientId);
  assert(matches.length === 1 && /^[A-Za-z0-9][A-Za-z0-9._-]{0,179}$/.test(grant.mqttClientId), 'EXACT_MQTT_GRANT_REQUIRED');
  const [route] = matches;
  const topic = managedTopologyTopic(route);
  const expiresAt = Date.parse(grant.expiresAt);
  assert(expiresAt > Date.now(), 'MQTT_GRANT_EXPIRED');
  const broker = new URL(grant.endpoint);
  assert(broker.protocol === 'mqtts:' && broker.hostname && !broker.username && !broker.password &&
    !broker.search && !broker.hash && ['', '/'].includes(broker.pathname), 'INVALID_MQTT_ENDPOINT');
  return { route, topic, expiresAt, broker, clientId: grant.mqttClientId };
}

async function watchTopology({ registryId, durationSeconds, apply }, send, credentials, env, report) {
  const { managedTopologyTopic, validateManagedTopologyNotice } = await import('./ai-sync-mqtt-relay.mjs');
  assert(isAbsolute(env.VEYVIZ_MOCK_AI_MQTT_ENTRY ?? ''), 'EXISTING_MQTT_MODULE_REQUIRED');
  const { connect } = require(env.VEYVIZ_MOCK_AI_MQTT_ENTRY);
  const tls = { ...credentials, rejectUnauthorized: true,
    ...(env.VEYVIZ_MOCK_AI_MQTT_CA && { ca: readFileSync(env.VEYVIZ_MOCK_AI_MQTT_CA) }) };
  const deadline = durationSeconds === undefined ? Infinity : Date.now() + durationSeconds * 1000;
  const stop = new AbortController();
  const abort = () => stop.abort();
  process.once('SIGINT', abort);
  process.once('SIGTERM', abort);
  const seen = new Map();
  let connected = false;
  let applied;
  const pause = () => stop.signal.aborted || Date.now() >= deadline
    ? Promise.resolve()
    : delay(Math.min(2000, deadline - Date.now()));

  try {
    while (!stop.signal.aborted && Date.now() < deadline) {
      let grant;
      try { grant = await discoverTopologyRoute(send, registryId); }
      catch (error) {
        if (!transient(error)) throw error;
        await pause();
        continue;
      }
      const { route, topic, expiresAt, broker, clientId } = grant;
      for (const [key, item] of seen) if (item.expiresAt <= Date.now()) seen.delete(key);
      const refresh = async (notice, source) => {
        const path = `topology/ai-sync/cameras/${encodeURIComponent(registryId)}/current-projection`;
        const { data: projection, route: currentRoute } = await send('CURRENT_PROJECTION', path);
        assert(projection?.registryId === registryId && projection.tenantId === route.tenantId &&
          managedTopologyTopic(currentRoute) === topic, 'MQTT_ROUTE_CHANGED');
        if (apply) {
          const { calibrationVersion, projectionSeq } = projection;
          const key = `${topic}:${calibrationVersion}:${projectionSeq}`;
          if (applied !== key) {
            const reply = await send('APPLICATION_ACKNOWLEDGEMENT', `${path}/applied`, {
              registryId, calibrationVersion, projectionSeq, routeVersion: route.routeVersion,
            });
            assert.equal((reply.data ?? reply).accepted, true, 'APPLICATION_ACKNOWLEDGEMENT_REQUIRED');
            applied = key;
          }
          if (notice) await send('MQTT_RECEIPT', 'service-clients/ai-delivery/mqtt-receipts', notice);
        }
        report({ registryId, projectionSeq: projection.projectionSeq, calibrationVersion: projection.calibrationVersion,
          routeVersion: route.routeVersion, source, ...(notice && { noticeId: notice.noticeId }), applied: apply });
      };
      const client = connect(broker.href, { ...tls, clientId, protocolVersion: 4, clean: true,
        reconnectPeriod: 0, connectTimeout: 15_000 });
      let queue = Promise.resolve();
      const until = Math.min(expiresAt, deadline, Date.now() + 60_000);
      const subscription = new Promise((resolve, reject) => {
        let ended = false;
        let pending = 0;
        function finish(error) {
          if (ended) return;
          ended = true;
          clearTimeout(timer);
          stop.signal.removeEventListener('abort', onAbort);
          client.end(true);
          if (error) reject(error);
          else resolve();
        }
        const onAbort = () => finish();
        const timer = setTimeout(onAbort, Math.max(0, until - Date.now()));
        stop.signal.addEventListener('abort', onAbort, { once: true });
        if (stop.signal.aborted) onAbort();
        client.on('close', onAbort);
        client.on('error', error => {
          const code = String(error.code ?? '');
          finish(new Error(/^[A-Z0-9_]{1,60}$/.test(code) ? `MQTT_CONNECTION_FAILED_${code}` : 'MQTT_CONNECTION_FAILED', { cause: error }));
        });
        client.once('connect', () => {
          queue = new Promise((resolve, reject) => client.subscribe(topic, { qos: 1 }, (error, grants) => {
            if (error || grants?.length !== 1 || grants[0].topic !== topic || grants[0].qos !== 1) {
              return reject(new Error('EXACT_MQTT_SUBSCRIPTION_REQUIRED'));
            }
            resolve();
          })).then(async () => {
            if (ended) return;
            await refresh(undefined, connected ? 'reconnect' : 'connect');
            connected = true;
          }).catch(finish);
        });
        client.on('message', (actualTopic, payload, packet) => {
          if (ended) return;
          let notice;
          try { notice = validateManagedTopologyNotice(actualTopic, payload, packet, route, expiresAt); }
          catch { return; }
          if (pending >= 32) return finish(new Error('MQTT_NOTICE_BACKLOG'));
          pending++;
          queue = queue.then(async () => {
            pending--;
            if (ended || Date.parse(notice.expiresAt) <= Date.now()) return;
            const key = `${topic}:${notice.noticeId}`;
            if (seen.has(key)) return;
            if (seen.size >= 4096) return finish(new Error('MQTT_NOTICE_BOUND_EXCEEDED'));
            await refresh(notice, 'notice');
            seen.set(key, { expiresAt: Date.parse(notice.expiresAt) });
          }).catch(finish);
        });
      });
      await subscription.catch(error => {
        if (error.message === 'MQTT_NOTICE_BACKLOG') report({ registryId, source: 'notice-backlog', recovery: 'refetch-current-projection' });
        else if (error.message !== 'MQTT_ROUTE_CHANGED' && !transient(error)) throw error;
      });
      await queue;
      await pause();
    }
    assert(connected || stop.signal.aborted, 'MQTT_SUBSCRIPTION_NOT_VERIFIED');
  } finally {
    process.removeListener('SIGINT', abort);
    process.removeListener('SIGTERM', abort);
  }
}

module.exports = { discoverTopologyRoute, watchTopology };
