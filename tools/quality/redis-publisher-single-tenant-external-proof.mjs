import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const DEFAULT_STREAMS = [
  {
    stream: 'img:stream',
    payload: {
      kind: 'occupancy_data',
      camera_id: 'redis-publisher-proof-img',
      data: [{ name: 'proof-zone', occupancy: 1 }],
    },
  },
  {
    stream: 'analytics:footfall',
    payload: {
      kind: 'footfall_data',
      camera_id: 'redis-publisher-proof-footfall',
      data: [{ line: 'proof-line', in: 1, out: 0 }],
    },
  },
  {
    stream: 'analytics:stream',
    payload: {
      kind: 'analytics_data',
      camera_id: 'redis-publisher-proof-analytics',
      data: [{ event: 'proof-event' }],
    },
  },
  {
    stream: 'analytics:perimeter',
    payload: {
      kind: 'perimeter_data',
      camera_id: 'redis-publisher-proof-perimeter',
      data: [{ zone: 'proof-zone', state: 'clear' }],
    },
  },
  {
    stream: 'analytics:lnpr',
    payload: {
      kind: 'lnpr_data',
      camera_id: 'redis-publisher-proof-lnpr',
      data: [{ plate_text: 'PROOF27', confidence: 0.99 }],
    },
  },
];

const DEFAULTS = {
  runLive: false,
  runId: '',
  tenantId: '',
  wrongTenantId: '',
  publisherId: '',
  expectedHost: '',
  expectedPort: '',
  expectedUsername: '',
  // From the publisher's handoff. A v2 publisher's ACL grants only
  // `tenant:<t>:publisher:<username>:<stream>`, so a v1 key here is denied with NOPERM and
  // the drill cannot run at all. Absent means v1, matching every publisher created before WI-1.
  keySchema: 'v1',
  redisUrlEnv: 'VEYVIZ_REDIS_PUBLISHER_EXTERNAL_URL',
  caCertFileEnv: 'VEYVIZ_REDIS_PUBLISHER_CA_CERT_FILE',
  internalRedisUrlEnv: 'VEYVIZ_REDIS_PUBLISHER_INTERNAL_REDIS_URL',
  deadLetterRedisUrlEnv: 'VEYVIZ_REDIS_PUBLISHER_DEAD_LETTER_REDIS_URL',
  tlsServernameEnv: 'VEYVIZ_REDIS_PUBLISHER_TLS_SERVERNAME',
  defaultTlsServername: '',
  pollTimeoutMs: 10000,
  pollIntervalMs: 500,
  out: '',
  json: false,
};

function defaultRunId(now = new Date()) {
  return now
    .toISOString()
    .replace(/[-:]/gu, '')
    .replace(/\.\d{3}Z$/u, 'Z');
}

function parseArgs(argv) {
  const options = { ...DEFAULTS };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--run-live') options.runLive = true;
    else if (arg === '--run-id') options.runId = argv[++index];
    else if (arg === '--tenant-id') options.tenantId = argv[++index];
    else if (arg === '--wrong-tenant-id') options.wrongTenantId = argv[++index];
    else if (arg === '--publisher-id') options.publisherId = argv[++index];
    else if (arg === '--expected-host') options.expectedHost = argv[++index];
    else if (arg === '--expected-port') options.expectedPort = argv[++index];
    else if (arg === '--expected-username') options.expectedUsername = argv[++index];
    // `?? ''` so `--key-schema` with nothing after it is a blank value, not an absent one.
    else if (arg === '--key-schema') options.keySchema = argv[++index] ?? '';
    else if (arg === '--redis-url-env') options.redisUrlEnv = argv[++index];
    else if (arg === '--ca-cert-file-env') options.caCertFileEnv = argv[++index];
    else if (arg === '--internal-redis-url-env') options.internalRedisUrlEnv = argv[++index];
    else if (arg === '--dead-letter-redis-url-env') options.deadLetterRedisUrlEnv = argv[++index];
    else if (arg === '--tls-servername-env') options.tlsServernameEnv = argv[++index];
    else if (arg === '--tls-servername') options.defaultTlsServername = argv[++index];
    else if (arg === '--poll-timeout-ms') options.pollTimeoutMs = Number(argv[++index]);
    else if (arg === '--poll-interval-ms') options.pollIntervalMs = Number(argv[++index]);
    else if (arg === '--out') options.out = argv[++index];
    else if (arg === '--json') options.json = true;
  }
  options.runId = String(options.runId || defaultRunId()).trim();
  return options;
}

function envValue(env, name) {
  return String(env?.[name] || '').trim();
}

/** Mirrors the lifecycle ACL builder and the bridge stream parser. */
function tenantStreamKey(keySchema, tenantId, username, stream) {
  return keySchema === 'v2'
    ? `tenant:${tenantId}:publisher:${username}:${stream}`
    : `tenant:${tenantId}:${stream}`;
}

function addCheck(checks, ok, name, detail) {
  checks.push({ ok, name, detail });
}

function redactRedisUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.password) parsed.password = '<redacted>';
    return parsed.toString();
  } catch {
    return '<invalid-url>';
  }
}

function parseRedisUrl(rawUrl) {
  try {
    return { parsed: new URL(rawUrl), error: null };
  } catch (error) {
    return { parsed: null, error: error.message };
  }
}

function redisUrlMetadata(parsed) {
  if (!parsed) return { scheme: '', host: '', port: '', username: '', db: '' };
  return {
    scheme: parsed.protocol.replace(/:$/u, ''),
    host: parsed.hostname,
    port: parsed.port || (parsed.protocol === 'rediss:' ? '6379' : ''),
    username: decodeURIComponent(parsed.username || ''),
    db: parsed.pathname.replace(/^\//u, '') || '0',
  };
}

function fieldArrayToMap(fields) {
  const map = {};
  for (let index = 0; index < fields.length; index += 2) {
    map[String(fields[index])] = String(fields[index + 1] ?? '');
  }
  return map;
}

function isAclDeniedError(error) {
  return /NOPERM|permission|ACL|not authorized|unauthorized/iu.test(
    String(error?.message || error || ''),
  );
}

async function sleep(ms) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function buildRedisClient(ClientCtor, redisUrl, tlsOptions = {}, rawOptions = {}) {
  const client = new ClientCtor(redisUrl, {
    ...rawOptions,
    ...(Object.keys(tlsOptions).length > 0 ? { tls: tlsOptions } : {}),
    lazyConnect: true,
    enableReadyCheck: false,
    maxRetriesPerRequest: 0,
    retryStrategy: null,
  });
  if (typeof client.connect === 'function') await client.connect();
  return client;
}

function buildFields(username, tenantId, runId, payload) {
  return [
    'publisher_username',
    username,
    'meta',
    JSON.stringify({
      ...payload,
      tenant_id: tenantId,
      canary: payload.canary ?? true,
      run_id: runId,
      ts: Date.now(),
    }),
  ];
}

async function closeClient(client) {
  if (!client) return;
  if (typeof client.quit === 'function') {
    try {
      await client.quit();
      return;
    } catch {
      // Fall through to disconnect.
    }
  }
  if (typeof client.disconnect === 'function') client.disconnect();
}

async function waitForInternalForward(
  redis,
  stream,
  sourceMessageId,
  publisherId,
  sourceStream,
  options,
) {
  const deadline = Date.now() + options.pollTimeoutMs;
  while (Date.now() <= deadline) {
    const entries = await redis.xrevrange(stream, '+', '-', 'COUNT', 100);
    const match = entries
      .map(([id, fields]) => ({ id, fields: fieldArrayToMap(fields) }))
      .find(
        (entry) =>
          entry.fields.source_message_id === sourceMessageId &&
          (!publisherId || entry.fields.publisher_id === publisherId) &&
          entry.fields.source_stream === sourceStream,
      );
    if (match) return match;
    await sleep(options.pollIntervalMs);
  }
  return null;
}

async function waitForDeadLetter(redis, stream, sourceMessageId, reason, publisherId, options) {
  const deadline = Date.now() + options.pollTimeoutMs;
  while (Date.now() <= deadline) {
    const entries = await redis.xrevrange(stream, '+', '-', 'COUNT', 100);
    const match = entries
      .map(([id, fields]) => ({ id, fields: fieldArrayToMap(fields) }))
      .find(
        (entry) =>
          entry.fields.source_message_id === sourceMessageId &&
          entry.fields.reason === reason &&
          (!publisherId || entry.fields.publisher_id === publisherId),
      );
    if (match) return match;
    await sleep(options.pollIntervalMs);
  }
  return null;
}

export async function runRedisPublisherSingleTenantExternalProof(rawOptions = {}) {
  const options = { ...DEFAULTS, ...rawOptions };
  options.runId = String(options.runId || defaultRunId(rawOptions.now || new Date())).trim();
  const env = rawOptions.env || process.env;
  const checks = [];
  const redisUrl = envValue(env, options.redisUrlEnv);
  const caFile = envValue(env, options.caCertFileEnv);
  const internalRedisUrl = envValue(env, options.internalRedisUrlEnv);
  const deadLetterRedisUrl = envValue(env, options.deadLetterRedisUrlEnv);
  const { parsed, error } = parseRedisUrl(redisUrl);
  const metadata = redisUrlMetadata(parsed);
  const expectedHost = String(options.expectedHost || '').trim();
  const expectedPort = String(options.expectedPort || '').trim();
  const expectedUsername = String(options.expectedUsername || '').trim();
  // ABSENT means v1. Present-but-blank is an operator who meant to pass a schema, so it is
  // left blank and fails the check below rather than being coerced into a v1 run.
  const keySchema =
    options.keySchema === undefined || options.keySchema === null
      ? 'v1'
      : String(options.keySchema).trim();
  const configuredTlsServername =
    envValue(env, options.tlsServernameEnv) || String(options.defaultTlsServername || '').trim();
  const tlsServername = configuredTlsServername || metadata.host;

  addCheck(
    checks,
    options.runLive,
    'live mutation explicitly enabled',
    'Pass --run-live to write canary events.',
  );
  addCheck(checks, Boolean(options.tenantId), 'tenant id supplied', 'Pass --tenant-id.');
  addCheck(
    checks,
    Boolean(options.wrongTenantId),
    'wrong tenant id supplied',
    'Pass --wrong-tenant-id to prove Redis ACL and bridge tenant rejection.',
  );
  addCheck(
    checks,
    Boolean(redisUrl),
    `${options.redisUrlEnv} configured`,
    redisUrl ? `url=${redactRedisUrl(redisUrl)}` : 'Set external Redis URL in environment.',
  );
  addCheck(
    checks,
    !error,
    'external Redis URL parses',
    error ? `Redis URL is invalid: ${error}` : `url=${redactRedisUrl(redisUrl)}`,
  );
  addCheck(
    checks,
    metadata.scheme === 'rediss',
    'external Redis URL uses rediss',
    `scheme=${metadata.scheme || '<missing>'}`,
  );
  addCheck(
    checks,
    Boolean(metadata.username),
    'external Redis URL includes username',
    metadata.username ? `username=${metadata.username}` : 'URL username is required.',
  );
  addCheck(
    checks,
    Boolean(parsed?.password),
    'external Redis URL includes password',
    parsed?.password ? 'password=<redacted>' : 'URL password is required.',
  );
  addCheck(
    checks,
    Boolean(caFile),
    `${options.caCertFileEnv} configured`,
    caFile ? `caFile=${caFile}` : 'Set Redis CA certificate file path.',
  );
  addCheck(
    checks,
    Boolean(expectedHost),
    'expected Redis handoff host supplied',
    expectedHost || 'Pass --expected-host from the Veyviz Redis publisher handoff.',
  );
  addCheck(
    checks,
    Boolean(expectedPort),
    'expected Redis handoff port supplied',
    expectedPort || 'Pass --expected-port from the Veyviz Redis publisher handoff.',
  );
  addCheck(
    checks,
    Boolean(expectedUsername),
    'expected Redis handoff username supplied',
    expectedUsername || 'Pass --expected-username from the Veyviz Redis publisher handoff.',
  );
  addCheck(
    checks,
    keySchema === 'v1' || keySchema === 'v2',
    'key schema is v1 or v2',
    `keySchema=${keySchema || '<missing>'}; pass --key-schema from the Veyviz Redis publisher handoff.`,
  );

  if (expectedHost) {
    addCheck(
      checks,
      metadata.host === expectedHost,
      'external Redis URL host matches handoff',
      `expected=${expectedHost} actual=${metadata.host || '<missing>'}`,
    );
  }
  if (expectedPort) {
    addCheck(
      checks,
      metadata.port === expectedPort,
      'external Redis URL port matches handoff',
      `expected=${expectedPort} actual=${metadata.port || '<missing>'}`,
    );
  }
  if (expectedUsername) {
    addCheck(
      checks,
      metadata.username === expectedUsername,
      'external Redis URL username matches handoff',
      `expected=${expectedUsername} actual=${metadata.username || '<missing>'}`,
    );
  }

  const writes = [];
  const denials = [];
  let mismatch = null;
  const internalForwarding = [];
  let deadLetter = null;

  if (checks.some((check) => !check.ok)) {
    return {
      suite: 'redis-publisher-single-tenant-external-proof',
      ok: false,
      runId: options.runId,
      tlsServername,
      target: { redactedUrl: redisUrl ? redactRedisUrl(redisUrl) : null, ...metadata },
      checks,
      failed: checks.filter((check) => !check.ok),
      writes,
      denials,
      internalForwarding,
      deadLetter,
    };
  }

  const [{ default: ImportedRedis }] = await Promise.all([
    rawOptions.ClientCtor ? Promise.resolve({ default: rawOptions.ClientCtor }) : import('ioredis'),
  ]);
  const RedisCtor = rawOptions.ClientCtor || ImportedRedis;
  const ca = readFileSync(caFile, 'utf8');
  const externalTls = { ca, minVersion: 'TLSv1.2' };
  if (tlsServername) externalTls.servername = tlsServername;

  let external = null;
  let internal = null;
  let deadLetterClient = null;
  try {
    external = await buildRedisClient(RedisCtor, redisUrl, externalTls, {
      connectTimeout: rawOptions.connectTimeoutMs || 10000,
      commandTimeout: rawOptions.commandTimeoutMs || 10000,
    });
    const ping = await external.ping();
    addCheck(checks, ping === 'PONG', 'external Redis PING through Tailnet', `ping=${ping}`);

    for (const item of DEFAULT_STREAMS) {
      const externalStream = tenantStreamKey(
        keySchema,
        options.tenantId,
        metadata.username,
        item.stream,
      );
      const sourceMessageId = await external.xadd(
        externalStream,
        'MAXLEN',
        '~',
        20000,
        '*',
        ...buildFields(metadata.username, options.tenantId, options.runId, item.payload),
      );
      writes.push({
        externalStream,
        internalStream: item.stream,
        sourceMessageId,
      });
    }
    addCheck(
      checks,
      writes.length === DEFAULT_STREAMS.length,
      'allowed tenant streams accepted',
      `writes=${writes.length}`,
    );

    for (const attempt of [
      {
        name: 'wrong-tenant',
        stream: tenantStreamKey(keySchema, options.wrongTenantId, metadata.username, 'img:stream'),
        payloadTenantId: options.wrongTenantId,
      },
      {
        name: 'raw-stream',
        stream: 'img:stream',
        payloadTenantId: options.tenantId,
      },
    ]) {
      try {
        await external.xadd(
          attempt.stream,
          '*',
          ...buildFields(metadata.username, attempt.payloadTenantId, options.runId, {
            kind: 'occupancy_data',
            camera_id: 'redis-publisher-proof-denial',
            data: [{ name: 'denied-zone', occupancy: 1 }],
          }),
        );
        denials.push({ name: attempt.name, stream: attempt.stream, denied: false });
      } catch (denialError) {
        denials.push({
          name: attempt.name,
          stream: attempt.stream,
          denied: isAclDeniedError(denialError),
          error: String(denialError.message || denialError),
        });
      }
    }
    addCheck(
      checks,
      denials.every((item) => item.denied),
      'Redis ACL denies wrong-tenant and raw streams',
      `denials=${denials.map((item) => `${item.name}:${item.denied}`).join(',')}`,
    );

    const mismatchStream = tenantStreamKey(
      keySchema,
      options.tenantId,
      metadata.username,
      'analytics:lnpr',
    );
    const mismatchSourceMessageId = await external.xadd(
      mismatchStream,
      'MAXLEN',
      '~',
      20000,
      '*',
      ...buildFields(metadata.username, options.wrongTenantId, options.runId, {
        kind: 'lnpr_data',
        agent_id: 'redis-publisher-proof',
        camera_id: 'redis-publisher-proof-mismatch',
        data: [{ plate_text: 'BADTEN', confidence: 0.99 }],
      }),
    );
    mismatch = {
      sourceMessageId: mismatchSourceMessageId,
      sourceStream: mismatchStream,
      deadLetterStream: `tenant:${options.tenantId}:redis-publisher:dead-letter`,
      reason: 'payload_tenant_mismatch',
    };
    addCheck(
      checks,
      Boolean(mismatch.sourceMessageId),
      'payload tenant mismatch write accepted for bridge rejection',
      `sourceMessageId=${mismatch.sourceMessageId}`,
    );

    if (internalRedisUrl) {
      internal = await buildRedisClient(RedisCtor, internalRedisUrl);
      for (const write of writes) {
        const match = await waitForInternalForward(
          internal,
          write.internalStream,
          write.sourceMessageId,
          options.publisherId,
          write.externalStream,
          options,
        );
        internalForwarding.push({
          ...write,
          forwarded: Boolean(match),
          internalMessageId: match?.id || null,
        });
      }
      addCheck(
        checks,
        internalForwarding.every((item) => item.forwarded),
        'internal Redis streams contain forwarded source messages',
        `forwarded=${internalForwarding.filter((item) => item.forwarded).length}/${writes.length}`,
      );
    }

    if (deadLetterRedisUrl) {
      deadLetterClient = await buildRedisClient(RedisCtor, deadLetterRedisUrl);
      const match = await waitForDeadLetter(
        deadLetterClient,
        mismatch.deadLetterStream,
        mismatch.sourceMessageId,
        mismatch.reason,
        options.publisherId,
        options,
      );
      deadLetter = match
        ? {
            stream: mismatch.deadLetterStream,
            messageId: match.id,
            sourceMessageId: mismatch.sourceMessageId,
            reason: mismatch.reason,
          }
        : null;
      addCheck(
        checks,
        Boolean(deadLetter),
        'tenant dead-letter contains payload tenant mismatch',
        deadLetter
          ? `deadLetterMessageId=${deadLetter.messageId}`
          : `sourceMessageId=${mismatch.sourceMessageId} not observed`,
      );
    }
  } catch (proofError) {
    addCheck(
      checks,
      false,
      'single-tenant external proof completed',
      `${proofError.code || proofError.name || 'Error'}:${proofError.message}`,
    );
  } finally {
    await closeClient(external);
    await closeClient(internal);
    await closeClient(deadLetterClient);
  }

  return {
    suite: 'redis-publisher-single-tenant-external-proof',
    ok: checks.every((check) => check.ok),
    runId: options.runId,
    tlsServername,
    target: {
      redactedUrl: redactRedisUrl(redisUrl),
      host: metadata.host,
      port: metadata.port,
      username: metadata.username,
      db: metadata.db,
      tenantId: options.tenantId,
      wrongTenantId: options.wrongTenantId,
      publisherId: options.publisherId || null,
      keySchema,
    },
    checks,
    failed: checks.filter((check) => !check.ok),
    writes,
    denials,
    mismatch,
    internalForwarding,
    deadLetter,
  };
}

function writeResult(result, outPath) {
  if (!outPath) return null;
  const resolved = path.resolve(outPath);
  mkdirSync(path.dirname(resolved), { recursive: true });
  writeFileSync(resolved, `${JSON.stringify(result, null, 2)}\n`);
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
  const result = await runRedisPublisherSingleTenantExternalProof(options);
  const artifactPath = writeResult(result, options.out);
  printResult(result, options, artifactPath);
  if (!result.ok) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`redis-publisher-single-tenant-external-proof FAILED: ${error.message}`);
    process.exit(1);
  });
}
