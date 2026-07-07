#!/usr/bin/env node
import Redis from 'ioredis';

const DEFAULT_STREAMS = [
  'img:stream',
  'analytics:perimeter',
  'analytics:footfall',
  'analytics:lnpr',
  'analytics:stream',
];
const OPTIONAL_SPACE_PRESENCE_STREAM = 'space_presence:zone_membership';
const ALLOWED_EXACT_STREAMS = new Set([...DEFAULT_STREAMS, OPTIONAL_SPACE_PRESENCE_STREAM]);
const DEFAULT_PATTERNS = ['detections:*'];
const PROTECTED_PREFIXES = ['auth:session:v1:', 'ws:ticket:', 'watchlist:', 'ai:'];

function parseArgs(argv) {
  const args = {
    once: false,
    dryRun: !/^false$/i.test(process.env.REDIS_TRIM_DRY_RUN || 'true'),
    includeSpacePresence: /^true$/i.test(process.env.REDIS_TRIM_INCLUDE_SPACE_PRESENCE || ''),
    maxlen: Number(process.env.REDIS_TRIM_MAXLEN || process.env.REDIS_STREAM_MAXLEN || '20000'),
    intervalMs: Number(process.env.REDIS_TRIM_INTERVAL_MS || '60000'),
    scanCount: Number(process.env.REDIS_TRIM_SCAN_COUNT || '200'),
    streams: parseList(process.env.REDIS_TRIM_STREAMS || '').length
      ? parseList(process.env.REDIS_TRIM_STREAMS || '')
      : DEFAULT_STREAMS,
    patterns: parseList(process.env.REDIS_TRIM_PATTERNS || '').length
      ? parseList(process.env.REDIS_TRIM_PATTERNS || '')
      : DEFAULT_PATTERNS,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--once') args.once = true;
    if (arg === '--dry-run') args.dryRun = true;
    if (arg === '--execute') args.dryRun = false;
    if (arg === '--include-space-presence') args.includeSpacePresence = true;
    if (arg === '--maxlen') args.maxlen = Number(argv[++index] || args.maxlen);
    if (arg.startsWith('--maxlen=')) args.maxlen = Number(arg.split('=')[1] || args.maxlen);
    if (arg === '--interval-ms') args.intervalMs = Number(argv[++index] || args.intervalMs);
    if (arg.startsWith('--interval-ms=')) {
      args.intervalMs = Number(arg.split('=')[1] || args.intervalMs);
    }
  }

  if (args.includeSpacePresence && !args.streams.includes(OPTIONAL_SPACE_PRESENCE_STREAM)) {
    args.streams.push(OPTIONAL_SPACE_PRESENCE_STREAM);
  }

  args.streams = args.streams.filter(
    (stream) =>
      ALLOWED_EXACT_STREAMS.has(stream) &&
      (args.includeSpacePresence || stream !== OPTIONAL_SPACE_PRESENCE_STREAM),
  );
  args.patterns = args.patterns.filter((pattern) => pattern === 'detections:*');

  if (!Number.isSafeInteger(args.maxlen) || args.maxlen <= 0) {
    throw new Error('REDIS_TRIM_MAXLEN must be a positive integer');
  }
  if (!Number.isSafeInteger(args.intervalMs) || args.intervalMs < 1000) {
    throw new Error('REDIS_TRIM_INTERVAL_MS must be at least 1000');
  }

  return args;
}

function parseList(value) {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function isProtected(key) {
  return PROTECTED_PREFIXES.some((prefix) => key.startsWith(prefix));
}

function isAllowedKey(key, args) {
  if (args.streams.includes(key)) return true;
  return args.patterns.some((pattern) => {
    if (pattern !== 'detections:*') return false;
    return key.startsWith('detections:');
  });
}

function log(record) {
  process.stdout.write(`${JSON.stringify({ at: new Date().toISOString(), ...record })}\n`);
}

async function scanKeys(client, pattern, scanCount) {
  let cursor = '0';
  const keys = [];
  do {
    const [nextCursor, batch] = await client.scan(
      cursor,
      'MATCH',
      pattern,
      'COUNT',
      String(scanCount),
    );
    cursor = nextCursor;
    keys.push(...batch);
  } while (cursor !== '0');
  return keys;
}

async function trimKey(client, key, args) {
  if (isProtected(key) || !isAllowedKey(key, args)) {
    log({ level: 'warn', action: 'skip', key, reason: 'not_allowed_or_protected' });
    return;
  }

  const type = await client.type(key);
  if (type !== 'stream') {
    log({ level: 'info', action: 'skip', key, type, reason: 'not_stream' });
    return;
  }

  const before = await client.xlen(key);
  if (!args.dryRun && before > args.maxlen) {
    await client.xtrim(key, 'MAXLEN', '~', args.maxlen);
  }
  const after = args.dryRun ? before : await client.xlen(key);
  log({
    level: 'info',
    action: args.dryRun ? 'dry_run' : 'trim',
    key,
    before_xlen: before,
    after_xlen: after,
    maxlen: args.maxlen,
  });
}

async function runOnce(client, args) {
  const keys = new Set(args.streams);
  for (const pattern of args.patterns) {
    for (const key of await scanKeys(client, pattern, args.scanCount)) {
      keys.add(key);
    }
  }

  for (const key of keys) {
    await trimKey(client, key, args);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const redisUrl = process.env.REDIS_TELEMETRY_URL || process.env.REDIS_URL;
  if (!redisUrl) {
    throw new Error('Set REDIS_TELEMETRY_URL or REDIS_URL for telemetry stream trimming');
  }

  const client = new Redis(redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
  });

  await client.connect();
  try {
    do {
      await runOnce(client, args);
      if (args.once) break;
      await new Promise((resolve) => setTimeout(resolve, args.intervalMs));
    } while (true);
  } finally {
    client.disconnect();
  }
}

main().catch((error) => {
  const message = error instanceof Error ? error.stack || error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exit(1);
});
