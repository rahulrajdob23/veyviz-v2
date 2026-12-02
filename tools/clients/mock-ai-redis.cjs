'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { isAbsolute } = require('node:path');

function assignedRedis(env, tenantId) {
  assert(env.VEYVIZ_MOCK_AI_REDIS_HANDOFF && env.VEYVIZ_MOCK_AI_REDIS_CA &&
    isAbsolute(env.VEYVIZ_MOCK_AI_REDIS_ENTRY ?? ''), 'ISSUED_REDIS_SETUP_REQUIRED');
  const issued = JSON.parse(readFileSync(env.VEYVIZ_MOCK_AI_REDIS_HANDOFF, 'utf8'));
  assert(typeof issued.host === 'string' && /^[a-zA-Z0-9.-]+$/.test(issued.host) &&
    Number.isInteger(issued.port) && issued.port > 0 && issued.port <= 65535 && issued.redisDb === 0 &&
    typeof issued.username === 'string' && /^[a-zA-Z0-9._-]+$/.test(issued.username) &&
    typeof issued.password === 'string' && issued.password &&
    issued.stream === `tenant:${tenantId}:publisher:${issued.username}:analytics:measurements:v2`, 'ASSIGNED_MEASUREMENT_STREAM_REQUIRED');
  const ca = readFileSync(env.VEYVIZ_MOCK_AI_REDIS_CA);
  const Redis = require(env.VEYVIZ_MOCK_AI_REDIS_ENTRY);
  const endpoint = `${issued.host}:${issued.port}`;
  return {
    route: { endpoint, stream: issued.stream },
    async deliver(pending) {
      assert(pending.transport === 'redis' && pending.stream === issued.stream && pending.endpoint === endpoint,
        'PENDING_REDIS_STREAM_CHANGED');
      const client = new Redis({ host: issued.host, port: issued.port, username: issued.username, password: issued.password,
        tls: { ca, servername: issued.host, rejectUnauthorized: true }, connectTimeout: 15_000, commandTimeout: 30_000,
        enableReadyCheck: false, enableOfflineQueue: false, autoResendUnfulfilledCommands: false,
        lazyConnect: true, retryStrategy: () => null, maxRetriesPerRequest: 0 });
      client.on('error', () => {});
      try {
        await client.connect();
        const streamEntryIds = [];
        for (const bytes of pending.items) {
          const entryId = await client.xadd(issued.stream, '*', 'payload', bytes);
          assert(typeof entryId === 'string' && /^\d+-\d+$/.test(entryId), 'REDIS_APPEND_UNCONFIRMED');
          streamEntryIds.push(entryId);
        }
        return { enqueued: streamEntryIds.length, streamEntryIds };
      } catch {
        // A failed client response may follow an accepted append. Retain every exact payload.
        throw new Error('REDIS_APPEND_UNCONFIRMED');
      } finally {
        client.disconnect();
      }
    },
  };
}

module.exports = { assignedRedis };
