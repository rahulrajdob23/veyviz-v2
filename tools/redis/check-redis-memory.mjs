#!/usr/bin/env node
import Redis from 'ioredis';

const WARN_RATIO = Number(process.env.REDIS_MEMORY_WARN_RATIO || '0.6');
const FAIL_RATIO = Number(process.env.REDIS_MEMORY_FAIL_RATIO || '0.7');

function parseInfo(text) {
  const values = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const separator = line.indexOf(':');
    if (separator <= 0) continue;
    values.set(line.slice(0, separator), line.slice(separator + 1).trim());
  }
  return values;
}

function parseMaxmemory(configResult, info) {
  if (Array.isArray(configResult)) {
    for (let index = 0; index < configResult.length - 1; index += 2) {
      if (String(configResult[index]).toLowerCase() === 'maxmemory') {
        return Number(configResult[index + 1] || 0);
      }
    }
  }
  return Number(info.get('maxmemory') || 0);
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return 'unknown';
  if (bytes < 1024) return `${bytes}B`;
  const units = ['KiB', 'MiB', 'GiB'];
  let value = bytes;
  let unit = 'B';
  for (const candidate of units) {
    value /= 1024;
    unit = candidate;
    if (value < 1024) break;
  }
  return `${value.toFixed(value >= 10 ? 1 : 2)}${unit}`;
}

function collectTargets() {
  const targets = [];
  const telemetryUrl = process.env.REDIS_TELEMETRY_URL || process.env.REDIS_URL;
  const authUrl = process.env.AUTH_REDIS_URL || process.env.REDIS_AUTH_URL;
  if (telemetryUrl) targets.push({ name: 'telemetry', url: telemetryUrl });
  if (authUrl) targets.push({ name: 'auth', url: authUrl });
  return targets;
}

async function checkTarget(target) {
  const client = new Redis(target.url, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
    enableOfflineQueue: false,
  });

  try {
    await client.connect();
    const [memoryText, maxmemoryConfig, policyConfig] = await Promise.all([
      client.info('memory'),
      client.config('GET', 'maxmemory'),
      client.config('GET', 'maxmemory-policy'),
    ]);
    const info = parseInfo(memoryText);
    const usedMemory = Number(info.get('used_memory') || 0);
    const maxmemory = parseMaxmemory(maxmemoryConfig, info);
    const policy = Array.isArray(policyConfig) ? policyConfig[1] || 'unknown' : 'unknown';

    if (!maxmemory) {
      return {
        name: target.name,
        status: 'WARN',
        detail: `maxmemory=0, used=${formatBytes(usedMemory)}, policy=${policy}`,
      };
    }

    const ratio = usedMemory / maxmemory;
    const status = ratio >= FAIL_RATIO ? 'FAIL' : ratio >= WARN_RATIO ? 'WARN' : 'OK';
    return {
      name: target.name,
      status,
      detail: `used=${formatBytes(usedMemory)} max=${formatBytes(maxmemory)} ratio=${(
        ratio * 100
      ).toFixed(1)}% policy=${policy}`,
    };
  } finally {
    client.disconnect();
  }
}

async function main() {
  const targets = collectTargets();
  if (!targets.length) {
    process.stderr.write(
      'No Redis URL configured. Set REDIS_URL, REDIS_TELEMETRY_URL, or AUTH_REDIS_URL.\n',
    );
    process.exit(2);
  }

  const seenUrls = new Set();
  const uniqueTargets = targets.filter((target) => {
    if (seenUrls.has(target.url)) return false;
    seenUrls.add(target.url);
    return true;
  });

  const results = [];
  for (const target of uniqueTargets) {
    try {
      results.push(await checkTarget(target));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      results.push({ name: target.name, status: 'FAIL', detail: message });
    }
  }

  for (const result of results) {
    const writer = result.status === 'FAIL' ? process.stderr : process.stdout;
    writer.write(`[${result.status}] redis.${result.name}.memory ${result.detail}\n`);
  }

  process.exit(results.some((result) => result.status === 'FAIL') ? 1 : 0);
}

main().catch((error) => {
  const message = error instanceof Error ? error.stack || error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exit(1);
});
