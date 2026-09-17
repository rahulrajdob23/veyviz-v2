import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const DEFAULTS = {
  runId: null,
  outputDir: 'artifacts/redis-publisher',
  tenantId: 'pukalakkatt-builders',
  stream: 'img:stream',
  // From the publisher's handoff. A v2 publisher's ACL only grants
  // `tenant:<t>:publisher:<username>:<stream>`, so a v1 key here is denied with NOPERM and no
  // load evidence can be produced. Absent means v1, matching publishers created before WI-1.
  keySchema: 'v1',
  redisUrlEnv: 'VEYVIZ_REDIS_PUBLISHER_LOAD_REDIS_URL',
  internalRedisUrlEnv: 'VEYVIZ_REDIS_PUBLISHER_INTERNAL_REDIS_URL',
  caCertFileEnv: 'VEYVIZ_REDIS_PUBLISHER_CA_CERT_FILE',
  eventCount: 100,
  batchSize: 10,
  cameraCount: 10,
  targetRatePerSecond: 100,
  pollTimeoutMs: 30000,
  pollIntervalMs: 250,
  maxP95VisibilityMs: 1000,
  maxErrorRate: 0.01,
};

function defaultRunId(now = new Date()) {
  return now
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/u, 'Z');
}

function parseArgs(argv) {
  const options = {
    json: false,
    runLive: false,
    ...DEFAULTS,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--json') options.json = true;
    if (arg === '--run-live') options.runLive = true;
    if (arg === '--run-id') options.runId = argv[++index];
    if (arg === '--out-dir') options.outputDir = argv[++index];
    if (arg === '--tenant-id') options.tenantId = argv[++index];
    if (arg === '--stream') options.stream = argv[++index];
    // `?? ''` so `--key-schema` with nothing after it is a blank value, not an absent one.
    if (arg === '--key-schema') options.keySchema = argv[++index] ?? '';
    if (arg === '--redis-url-env') options.redisUrlEnv = argv[++index];
    if (arg === '--internal-redis-url-env') options.internalRedisUrlEnv = argv[++index];
    if (arg === '--ca-cert-file-env') options.caCertFileEnv = argv[++index];
    if (arg === '--event-count') options.eventCount = Number(argv[++index]);
    if (arg === '--batch-size') options.batchSize = Number(argv[++index]);
    if (arg === '--camera-count') options.cameraCount = Number(argv[++index]);
    if (arg === '--target-rate-per-sec') options.targetRatePerSecond = Number(argv[++index]);
    if (arg === '--poll-timeout-ms') options.pollTimeoutMs = Number(argv[++index]);
    if (arg === '--poll-interval-ms') options.pollIntervalMs = Number(argv[++index]);
    if (arg === '--max-p95-visibility-ms') options.maxP95VisibilityMs = Number(argv[++index]);
    if (arg === '--max-error-rate') options.maxErrorRate = Number(argv[++index]);
  }
  options.runId = String(options.runId || defaultRunId()).trim();
  options.outputDir = String(options.outputDir || DEFAULTS.outputDir).trim();
  return options;
}

function envValue(env, name) {
  return String(env?.[name] || '').trim();
}

function usernameFromRedisUrl(redisUrl) {
  try {
    return decodeURIComponent(new URL(redisUrl).username || '').trim();
  } catch {
    return '';
  }
}

function buildRedisOptions(env, caCertFileEnv) {
  const caFile = envValue(env, caCertFileEnv);
  if (!caFile) return { lazyConnect: true };
  return { lazyConnect: true, tls: { ca: readFileSync(caFile, 'utf8') } };
}

async function connectClient(ClientCtor, redisUrl, options) {
  const client = new ClientCtor(redisUrl, options);
  if (typeof client.connect === 'function') await client.connect();
  return client;
}

async function closeClients(clients) {
  for (const client of Object.values(clients || {})) {
    if (client && typeof client.quit === 'function') await client.quit();
    else if (client && typeof client.disconnect === 'function') client.disconnect();
  }
}

function addCheck(checks, ok, name, detail) {
  checks.push({ ok, name, detail });
}

function percentile(values, p) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[index];
}

function fieldArrayToMap(fields) {
  const map = {};
  for (let index = 0; index < fields.length; index += 2) {
    map[String(fields[index])] = String(fields[index + 1] ?? '');
  }
  return map;
}

function streamEntries(entries) {
  if (!Array.isArray(entries)) return [];
  return entries
    .filter((entry) => Array.isArray(entry) && typeof entry[0] === 'string')
    .map(([id, fields]) => ({
      id,
      fields: Array.isArray(fields) ? fieldArrayToMap(fields) : {},
    }));
}

async function sleep(ms) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function eventPayload({ tenantId, cameraCount, sequence, runId }) {
  return {
    kind: 'occupancy_data',
    tenant_id: tenantId,
    agent_id: 'redis-publisher-load-proof',
    camera_id: `load-proof-camera-${sequence % cameraCount}`,
    ts: Date.now(),
    canary: true,
    load_proof_run_id: runId,
    sequence,
    data: [{ name: 'load-proof-zone', occupancy: sequence % 50 }],
  };
}

function buildFields(username, payload) {
  return ['publisher_username', username, 'meta', JSON.stringify(payload)];
}

/** Mirrors the lifecycle ACL builder and the bridge stream parser. */
function tenantStreamKey(keySchema, tenantId, username, stream) {
  return keySchema === 'v2'
    ? `tenant:${tenantId}:publisher:${username}:${stream}`
    : `tenant:${tenantId}:${stream}`;
}

async function waitForVisibility({ redis, internalStream, sent, timeoutMs, intervalMs }) {
  const remaining = new Map(sent.map((item) => [item.messageId, item]));
  const deadline = Date.now() + timeoutMs;
  while (remaining.size > 0 && Date.now() <= deadline) {
    const entries = streamEntries(await redis.xrevrange(internalStream, '+', '-', 'COUNT', 200));
    const now = Date.now();
    for (const entry of entries) {
      const sourceMessageId = entry.fields.source_message_id;
      const item = remaining.get(sourceMessageId);
      if (item) {
        item.visibleAtMs = now;
        remaining.delete(sourceMessageId);
      }
    }
    if (remaining.size > 0) await sleep(intervalMs);
  }
  return sent;
}

function validateOptions({ checks, options, env, clients }) {
  if (!options.runLive && !clients) {
    addCheck(
      checks,
      false,
      'live load proof explicitly enabled',
      'Pass --run-live after setting Redis URLs in the operator environment.',
    );
  }
  for (const envName of [options.redisUrlEnv, options.internalRedisUrlEnv]) {
    addCheck(
      checks,
      Boolean(clients || envValue(env, envName)),
      `${envName} configured`,
      `${envName} must be set in the operator environment.`,
    );
  }
  addCheck(
    checks,
    options.keySchema === 'v1' || options.keySchema === 'v2',
    'key schema is v1 or v2',
    `keySchema=${options.keySchema || '<missing>'}; pass --key-schema from the Veyviz Redis publisher handoff.`,
  );
  for (const [name, value] of [
    ['event-count', options.eventCount],
    ['batch-size', options.batchSize],
    ['camera-count', options.cameraCount],
    ['target-rate-per-sec', options.targetRatePerSecond],
    ['poll-timeout-ms', options.pollTimeoutMs],
    ['poll-interval-ms', options.pollIntervalMs],
    ['max-p95-visibility-ms', options.maxP95VisibilityMs],
  ]) {
    addCheck(
      checks,
      Number.isFinite(value) && value > 0,
      `${name} valid`,
      `${name} must be a positive number.`,
    );
  }
  addCheck(
    checks,
    Number.isFinite(options.maxErrorRate) && options.maxErrorRate >= 0 && options.maxErrorRate < 1,
    'max-error-rate valid',
    'max-error-rate must be between 0 inclusive and 1 exclusive.',
  );
}

async function buildLiveClients(options, env) {
  const { default: Redis } = await import('ioredis');
  const redisOptions = buildRedisOptions(env, options.caCertFileEnv);
  return {
    gatewayRedis: await connectClient(Redis, envValue(env, options.redisUrlEnv), redisOptions),
    internalRedis: await connectClient(Redis, envValue(env, options.internalRedisUrlEnv), {
      lazyConnect: true,
    }),
  };
}

async function publishLoad({ gatewayRedis, options, username }) {
  const streamKey = tenantStreamKey(options.keySchema, options.tenantId, username, options.stream);
  const sent = [];
  const batchPauseMs = Math.max(
    0,
    Math.round((options.batchSize / options.targetRatePerSecond) * 1000),
  );
  for (let sequence = 0; sequence < options.eventCount; sequence += options.batchSize) {
    const batch = [];
    for (
      let offset = 0;
      offset < options.batchSize && sequence + offset < options.eventCount;
      offset += 1
    ) {
      const itemSequence = sequence + offset;
      const startedAtMs = Date.now();
      batch.push(
        gatewayRedis
          .xadd(
            streamKey,
            'MAXLEN',
            '~',
            20000,
            '*',
            ...buildFields(
              username,
              eventPayload({
                tenantId: options.tenantId,
                cameraCount: options.cameraCount,
                sequence: itemSequence,
                runId: options.runId,
              }),
            ),
          )
          .then((messageId) => {
            sent.push({ sequence: itemSequence, messageId, startedAtMs, ackAtMs: Date.now() });
          }),
      );
    }
    await Promise.all(batch);
    if (batchPauseMs > 0 && sequence + options.batchSize < options.eventCount) {
      await sleep(batchPauseMs);
    }
  }
  return sent.sort((a, b) => a.sequence - b.sequence);
}

function summarize({ sent, options }) {
  const ackLatencies = sent.map((item) => item.ackAtMs - item.startedAtMs);
  const visible = sent.filter((item) => Number.isFinite(item.visibleAtMs));
  const visibilityLatencies = visible.map((item) => item.visibleAtMs - item.startedAtMs);
  const errorCount = sent.length - visible.length;
  const errorRate = sent.length > 0 ? errorCount / sent.length : 1;
  return {
    tenantId: options.tenantId,
    stream: options.stream,
    keySchema: options.keySchema,
    eventCount: options.eventCount,
    batchSize: options.batchSize,
    cameraCount: options.cameraCount,
    targetRatePerSecond: options.targetRatePerSecond,
    observedVisible: visible.length,
    errorCount,
    errorRate,
    ackLatencyMs: {
      p50: percentile(ackLatencies, 50),
      p95: percentile(ackLatencies, 95),
      max: ackLatencies.length ? Math.max(...ackLatencies) : null,
    },
    visibilityLatencyMs: {
      p50: percentile(visibilityLatencies, 50),
      p95: percentile(visibilityLatencies, 95),
      max: visibilityLatencies.length ? Math.max(...visibilityLatencies) : null,
    },
  };
}

export async function runRedisPublisherLoadProof(rawOptions = {}) {
  const options = { ...DEFAULTS, ...rawOptions };
  options.runId = String(options.runId || defaultRunId(rawOptions.now || new Date())).trim();
  // ABSENT means v1. Present-but-blank is an operator who meant to pass a schema, so it is
  // left blank and fails the check below rather than being coerced into a v1 run.
  options.keySchema =
    options.keySchema === undefined || options.keySchema === null
      ? 'v1'
      : String(options.keySchema).trim();
  const env = rawOptions.env || process.env;
  const checks = [];
  validateOptions({ checks, options, env, clients: rawOptions.clients });
  if (checks.some((check) => !check.ok)) {
    return {
      suite: 'redis-publisher-load-proof',
      ok: false,
      runId: options.runId,
      checks,
      failed: checks.filter((check) => !check.ok),
      evidenceRef: null,
    };
  }

  const redisUrl = envValue(env, options.redisUrlEnv);
  const username = rawOptions.publisherUsername || usernameFromRedisUrl(redisUrl);
  addCheck(
    checks,
    Boolean(username),
    'publisher username resolved',
    'Redis URL must include a username or publisherUsername must be supplied by the caller.',
  );
  if (checks.some((check) => !check.ok)) {
    return {
      suite: 'redis-publisher-load-proof',
      ok: false,
      runId: options.runId,
      checks,
      failed: checks.filter((check) => !check.ok),
      evidenceRef: null,
    };
  }

  const clients = rawOptions.clients || (await buildLiveClients(options, env));
  let summary;
  try {
    const sent = await publishLoad({ gatewayRedis: clients.gatewayRedis, options, username });
    await waitForVisibility({
      redis: clients.internalRedis,
      internalStream: options.stream,
      sent,
      timeoutMs: options.pollTimeoutMs,
      intervalMs: options.pollIntervalMs,
    });
    summary = summarize({ sent, options });
  } finally {
    if (!rawOptions.clients) await closeClients(clients);
  }

  const p95Ok =
    Number.isFinite(summary.visibilityLatencyMs.p95) &&
    summary.visibilityLatencyMs.p95 <= options.maxP95VisibilityMs;
  const errorRateOk = summary.errorRate <= options.maxErrorRate;
  addCheck(
    checks,
    p95Ok,
    'publish-to-visibility p95 within target',
    `p95=${summary.visibilityLatencyMs.p95 ?? 'n/a'}ms target<=${options.maxP95VisibilityMs}ms`,
  );
  addCheck(
    checks,
    errorRateOk,
    'external publisher load proof error rate within target',
    `errorRate=${summary.errorRate} target<=${options.maxErrorRate}`,
  );

  const result = {
    suite: 'redis-publisher-load-proof',
    ok: checks.every((check) => check.ok),
    runId: options.runId,
    checks,
    failed: checks.filter((check) => !check.ok),
    summary,
    evidenceRef: checks.every((check) => check.ok)
      ? `evidence://ops/redis/${options.runId}/external-load-proof`
      : null,
  };
  result.evidenceFilePatch = {
    externalLoadProof: {
      status: result.evidenceRef ? 'passed' : 'failed',
      evidenceRef: result.evidenceRef || '',
      summary,
    },
  };
  return result;
}

function writeArtifacts(result, outputDir) {
  const runDir = path.join(outputDir, result.runId);
  mkdirSync(runDir, { recursive: true });
  const resultPath = path.join(runDir, 'redis-publisher-load-proof-result.json');
  writeFileSync(resultPath, `${JSON.stringify(result, null, 2)}\n`);
  return { resultPath };
}

function printResult(result, options, artifacts) {
  if (options.json) {
    console.log(JSON.stringify({ ...result, artifacts }, null, 2));
    return;
  }
  for (const check of result.checks) {
    console.log(`${check.ok ? 'PASS' : 'FAIL'} ${check.name} - ${check.detail}`);
  }
  if (result.summary) console.log(`SUMMARY ${JSON.stringify(result.summary)}`);
  if (result.evidenceRef) console.log(`EVIDENCE ${result.evidenceRef}`);
  if (artifacts) console.log(`RESULT ${artifacts.resultPath}`);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const result = await runRedisPublisherLoadProof(options);
  const artifacts = options.runLive ? writeArtifacts(result, options.outputDir) : null;
  printResult(result, options, artifacts);
  if (!result.ok) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`redis-publisher-load-proof FAILED: ${error.message}`);
    process.exit(1);
  });
}
