import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const DEFAULTS = {
  runId: null,
  outputDir: 'artifacts/redis-publisher',
  kgfTenantId: 'kgf-studio',
  pukalakkattTenantId: 'pukalakkatt-builders',
  kgfRedisUrlEnv: 'VEYVIZ_REDIS_PUBLISHER_KGF_URL',
  pukalakkattRedisUrlEnv: 'VEYVIZ_REDIS_PUBLISHER_PUKALAKKATT_URL',
  tenantMatrixFile: '',
  internalRedisUrlEnv: 'VEYVIZ_REDIS_PUBLISHER_INTERNAL_REDIS_URL',
  deadLetterRedisUrlEnv: 'VEYVIZ_REDIS_PUBLISHER_DEAD_LETTER_REDIS_URL',
  caCertFileEnv: 'VEYVIZ_REDIS_PUBLISHER_CA_CERT_FILE',
  pollTimeoutMs: 10000,
  pollIntervalMs: 500,
};

const AUTO_CANARY_IDS = [
  'kgf-valid-lnpr-write',
  'pukalakkatt-valid-occupancy-write',
  'wrong-tenant-redis-acl-denial',
  'raw-stream-redis-acl-denial',
  'bridge-payload-tenant-rejection',
];

function defaultRunId(now = new Date()) {
  return now
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/u, 'Z');
}

function addCheck(checks, ok, name, detail, evidenceId = null) {
  checks.push({ ok, name, detail, evidenceId });
}

function parseArgs(argv) {
  const options = {
    json: false,
    runLive: false,
    dashboardEvidenceRef: '',
    externalLoadProofEvidenceRef: '',
    ...DEFAULTS,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--json') options.json = true;
    if (arg === '--run-live') options.runLive = true;
    if (arg === '--run-id') options.runId = argv[++index];
    if (arg === '--out-dir') options.outputDir = argv[++index];
    if (arg === '--kgf-redis-url-env') options.kgfRedisUrlEnv = argv[++index];
    if (arg === '--pukalakkatt-redis-url-env') options.pukalakkattRedisUrlEnv = argv[++index];
    if (arg === '--tenant-matrix-file') options.tenantMatrixFile = argv[++index];
    if (arg === '--internal-redis-url-env') options.internalRedisUrlEnv = argv[++index];
    if (arg === '--dead-letter-redis-url-env') options.deadLetterRedisUrlEnv = argv[++index];
    if (arg === '--ca-cert-file-env') options.caCertFileEnv = argv[++index];
    if (arg === '--dashboard-evidence-ref') options.dashboardEvidenceRef = argv[++index];
    if (arg === '--external-load-proof-evidence-ref') {
      options.externalLoadProofEvidenceRef = argv[++index];
    }
    if (arg === '--poll-timeout-ms') options.pollTimeoutMs = Number(argv[++index]);
    if (arg === '--poll-interval-ms') options.pollIntervalMs = Number(argv[++index]);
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
  return {
    lazyConnect: true,
    tls: {
      ca: readFileSync(caFile, 'utf8'),
    },
  };
}

function buildFields(publisherUsername, payload) {
  return ['publisher_username', publisherUsername, 'meta', JSON.stringify(payload)];
}

function defaultTenantMatrix(options) {
  return [
    {
      key: 'kgf',
      label: 'KGF',
      tenantId: options.kgfTenantId,
      redisUrlEnv: options.kgfRedisUrlEnv,
      gatewayClientKey: 'kgfGateway',
      stream: 'analytics:lnpr',
      validCanaryId: 'kgf-valid-lnpr-write',
      payload: {
        kind: 'lnpr_data',
        agent_id: 'redis-publisher-canary',
        camera_id: 'redis-publisher-canary-lnpr',
        canary: true,
        data: [{ plate_text: 'CANARY01', confidence: 0.99 }],
      },
    },
    {
      key: 'pukalakkatt',
      label: 'Pukalakkatt',
      tenantId: options.pukalakkattTenantId,
      redisUrlEnv: options.pukalakkattRedisUrlEnv,
      gatewayClientKey: 'pukalakkattGateway',
      stream: 'img:stream',
      validCanaryId: 'pukalakkatt-valid-occupancy-write',
      payload: {
        kind: 'occupancy_data',
        agent_id: 'redis-publisher-canary',
        camera_id: 'redis-publisher-canary-occupancy',
        canary: true,
        data: [{ name: 'canary-zone', occupancy: 1 }],
      },
    },
  ];
}

function readTenantMatrixFile(filePath) {
  const normalizedPath = String(filePath || '').trim();
  if (!normalizedPath) return null;
  const parsed = JSON.parse(readFileSync(normalizedPath, 'utf8'));
  return Array.isArray(parsed) ? parsed : parsed?.tenants;
}

function normalizeTenantMatrix(options) {
  const sourceMatrix =
    options.tenantMatrix ||
    readTenantMatrixFile(options.tenantMatrixFile) ||
    defaultTenantMatrix(options);
  if (!Array.isArray(sourceMatrix) || sourceMatrix.length < 2) {
    throw new Error(
      'tenant matrix must contain at least two tenants for cross-tenant denial proof',
    );
  }
  return sourceMatrix.map((tenant, index) => {
    const key = String(tenant.key || `tenant${index + 1}`).trim();
    const stream = String(tenant.stream || '').trim();
    const tenantId = String(tenant.tenantId || '').trim();
    const redisUrlEnv = String(tenant.redisUrlEnv || '').trim();
    const validCanaryId = String(tenant.validCanaryId || `${key}-valid-write`).trim();
    const gatewayClientKey = String(tenant.gatewayClientKey || `${key}Gateway`).trim();
    const label = String(tenant.label || key).trim();
    const payload = tenant.payload && typeof tenant.payload === 'object' ? tenant.payload : {};
    // From each publisher's handoff. A v2 publisher's ACL only grants
    // `tenant:<t>:publisher:<username>:<stream>`, so a v1 key is denied with NOPERM and the
    // canary cannot write at all. ABSENT means v1, matching publishers created before WI-1.
    // Present-but-blank is not absent: it is an operator who meant to supply a schema, so it
    // fails the run below like any other unrecognised value rather than silently proving v1.
    const keySchema =
      tenant.keySchema === undefined || tenant.keySchema === null
        ? 'v1'
        : String(tenant.keySchema).trim();
    if (!key || !stream || !tenantId || !redisUrlEnv || !validCanaryId || !gatewayClientKey) {
      throw new Error(
        `tenant matrix entry ${index + 1} must include key, tenantId, redisUrlEnv, gatewayClientKey, stream, and validCanaryId`,
      );
    }
    if (keySchema !== 'v1' && keySchema !== 'v2') {
      throw new Error(
        `tenant matrix entry ${index + 1} keySchema must be v1 or v2, received ${keySchema || '<blank>'}`,
      );
    }
    return {
      key,
      label,
      tenantId,
      redisUrlEnv,
      gatewayClientKey,
      stream,
      keySchema,
      internalStream: String(tenant.internalStream || stream).trim(),
      validCanaryId,
      username: String(tenant.username || '').trim(),
      dashboardTokenKey: String(tenant.dashboardTokenKey || key).trim(),
      payload,
    };
  });
}

/** Mirrors the lifecycle ACL builder and the bridge stream parser. */
function tenantStreamKey(keySchema, tenantId, username, stream) {
  return keySchema === 'v2'
    ? `tenant:${tenantId}:publisher:${username}:${stream}`
    : `tenant:${tenantId}:${stream}`;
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

function hasSourceMessage(entries, sourceMessageId) {
  return streamEntries(entries).some((entry) => entry.fields.source_message_id === sourceMessageId);
}

function hasDeadLetter(entries, sourceMessageId, reason) {
  return streamEntries(entries).some(
    (entry) => entry.fields.source_message_id === sourceMessageId && entry.fields.reason === reason,
  );
}

function isAclDeniedError(error) {
  const message = String(error?.message || error || '');
  return /NOPERM|permission|ACL|not authorized|unauthorized/iu.test(message);
}

async function sleep(ms) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForMatch({ redis, stream, matcher, timeoutMs, intervalMs }) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    const entries = await redis.xrevrange(stream, '+', '-', 'COUNT', 50);
    if (matcher(entries)) return true;
    await sleep(intervalMs);
  }
  return false;
}

async function connectClient(ClientCtor, redisUrl, options) {
  const client = new ClientCtor(redisUrl, options);
  if (typeof client.connect === 'function') {
    await client.connect();
  }
  return client;
}

async function buildLiveClients(options, env) {
  const [{ default: Redis }] = await Promise.all([import('ioredis')]);
  const redisOptions = buildRedisOptions(env, options.caCertFileEnv);
  const clients = {
    internalRedis: await connectClient(Redis, envValue(env, options.internalRedisUrlEnv), {
      lazyConnect: true,
    }),
    deadLetterRedis: await connectClient(Redis, envValue(env, options.deadLetterRedisUrlEnv), {
      lazyConnect: true,
    }),
  };
  for (const tenant of options.tenantMatrix) {
    clients[tenant.gatewayClientKey] = await connectClient(
      Redis,
      envValue(env, tenant.redisUrlEnv),
      redisOptions,
    );
  }
  return clients;
}

async function closeClients(clients) {
  for (const client of Object.values(clients || {})) {
    if (client && typeof client.quit === 'function') {
      await client.quit();
    } else if (client && typeof client.disconnect === 'function') {
      client.disconnect();
    }
  }
}

function validateInputs({ checks, options, env, clients }) {
  if (!options.runLive && !clients) {
    addCheck(
      checks,
      false,
      'live mutation explicitly enabled',
      'Pass --run-live after setting Redis URLs in the operator environment.',
    );
  }
  for (const envName of [
    ...(options.tenantMatrix || []).map((tenant) => tenant.redisUrlEnv),
    options.internalRedisUrlEnv,
    options.deadLetterRedisUrlEnv,
  ]) {
    addCheck(
      checks,
      Boolean(clients || envValue(env, envName)),
      `${envName} configured`,
      `${envName} must be set in the operator environment.`,
    );
  }
  addCheck(
    checks,
    Number.isFinite(options.pollTimeoutMs) && options.pollTimeoutMs > 0,
    'poll timeout valid',
    'poll timeout must be a positive number of milliseconds.',
  );
}

function evidenceRef(runId, canaryId) {
  return `evidence://ops/redis/${runId}/${canaryId}`;
}

function buildEvidenceFile(result) {
  const tenantIsolationCanaries = {};
  for (const canaryId of [...AUTO_CANARY_IDS, 'dashboard-api-tenant-visibility-proof']) {
    tenantIsolationCanaries[canaryId] = {
      status: result.evidenceRefs[canaryId] ? 'passed' : 'pending',
      evidenceRef: result.evidenceRefs[canaryId] || '',
    };
  }
  const additionalTenantCanaries = {};
  for (const [canaryId, ref] of Object.entries(result.evidenceRefs || {})) {
    if (
      ref &&
      !tenantIsolationCanaries[canaryId] &&
      canaryId !== 'externalLoadProof' &&
      canaryId !== 'dashboard-api-tenant-visibility-proof'
    ) {
      additionalTenantCanaries[canaryId] = {
        status: 'passed',
        evidenceRef: ref,
      };
    }
  }

  return {
    runId: result.runId,
    tenantIsolationCanaries,
    additionalTenantCanaries,
    dashboardProofTokens: result.dashboardProofTokens || {},
    externalLoadProof: {
      status: result.evidenceRefs.externalLoadProof ? 'passed' : 'pending',
      evidenceRef: result.evidenceRefs.externalLoadProof || '',
    },
  };
}

async function runAutoCanaries({
  checks,
  evidenceRefs,
  dashboardProofTokens,
  options,
  usernames,
  clients,
}) {
  const [sourceTenant, targetTenant] = options.tenantMatrix;

  for (const tenant of options.tenantMatrix) {
    const gateway = clients[tenant.gatewayClientKey];
    const tenantStream = tenantStreamKey(
      tenant.keySchema,
      tenant.tenantId,
      usernames[tenant.key],
      tenant.stream,
    );
    const messageId = await gateway.xadd(
      tenantStream,
      'MAXLEN',
      '~',
      20000,
      '*',
      ...buildFields(usernames[tenant.key], {
        ...tenant.payload,
        tenant_id: tenant.tenantId,
        ts: Date.now(),
        canary: tenant.payload.canary ?? true,
      }),
    );
    const visible = await waitForMatch({
      redis: clients.internalRedis,
      stream: tenant.internalStream,
      matcher: (entries) => hasSourceMessage(entries, messageId),
      timeoutMs: options.pollTimeoutMs,
      intervalMs: options.pollIntervalMs,
    });
    addCheck(
      checks,
      visible,
      `${tenant.label} valid ${tenant.stream} write forwarded internally`,
      visible
        ? `source_message_id=${messageId} visible on internal ${tenant.internalStream}`
        : `${tenant.label} valid ${tenant.stream} write did not become visible on the internal stream before timeout.`,
      tenant.validCanaryId,
    );
    if (visible) {
      evidenceRefs[tenant.validCanaryId] = evidenceRef(options.runId, tenant.validCanaryId);
      dashboardProofTokens[tenant.dashboardTokenKey] = {
        tenantId: tenant.tenantId,
        stream: tenant.internalStream,
        canaryId: tenant.validCanaryId,
        sourceMessageId: messageId,
        canaryToken: messageId,
      };
    }
  }

  try {
    await clients[sourceTenant.gatewayClientKey].xadd(
      tenantStreamKey(
        sourceTenant.keySchema,
        targetTenant.tenantId,
        usernames[sourceTenant.key],
        sourceTenant.stream,
      ),
      '*',
      ...buildFields(usernames[sourceTenant.key], {
        tenant_id: targetTenant.tenantId,
        canary: true,
      }),
    );
    addCheck(
      checks,
      false,
      'wrong-tenant Redis ACL denial',
      `${sourceTenant.label} credentials unexpectedly wrote a ${targetTenant.label} tenant-prefixed stream.`,
      'wrong-tenant-redis-acl-denial',
    );
  } catch (error) {
    const denied = isAclDeniedError(error);
    addCheck(
      checks,
      denied,
      'wrong-tenant Redis ACL denial',
      denied
        ? `${sourceTenant.label} credentials were denied for a ${targetTenant.label} tenant-prefixed stream.`
        : 'Wrong-tenant write failed for a non-ACL reason.',
      'wrong-tenant-redis-acl-denial',
    );
    if (denied) {
      evidenceRefs['wrong-tenant-redis-acl-denial'] = evidenceRef(
        options.runId,
        'wrong-tenant-redis-acl-denial',
      );
    }
  }

  try {
    await clients[sourceTenant.gatewayClientKey].xadd(
      sourceTenant.stream,
      '*',
      ...buildFields(usernames[sourceTenant.key], {
        tenant_id: sourceTenant.tenantId,
        canary: true,
      }),
    );
    addCheck(
      checks,
      false,
      'raw stream Redis ACL denial',
      `${sourceTenant.label} credentials unexpectedly wrote raw ${sourceTenant.stream}.`,
      'raw-stream-redis-acl-denial',
    );
  } catch (error) {
    const denied = isAclDeniedError(error);
    addCheck(
      checks,
      denied,
      'raw stream Redis ACL denial',
      denied
        ? `${sourceTenant.label} credentials were denied for raw ${sourceTenant.stream}.`
        : 'Raw stream write failed for a non-ACL reason.',
      'raw-stream-redis-acl-denial',
    );
    if (denied) {
      evidenceRefs['raw-stream-redis-acl-denial'] = evidenceRef(
        options.runId,
        'raw-stream-redis-acl-denial',
      );
    }
  }

  const mismatchMessageId = await clients[sourceTenant.gatewayClientKey].xadd(
    tenantStreamKey(
      sourceTenant.keySchema,
      sourceTenant.tenantId,
      usernames[sourceTenant.key],
      sourceTenant.stream,
    ),
    'MAXLEN',
    '~',
    20000,
    '*',
    ...buildFields(usernames[sourceTenant.key], {
      ...sourceTenant.payload,
      tenant_id: targetTenant.tenantId,
      agent_id: 'redis-publisher-canary',
      camera_id: 'redis-publisher-canary-mismatch',
      ts: Date.now(),
      canary: true,
      data: [{ plate_text: 'CANARY02', confidence: 0.99 }],
    }),
  );
  const mismatchRejected = await waitForMatch({
    redis: clients.deadLetterRedis,
    stream: `tenant:${sourceTenant.tenantId}:redis-publisher:dead-letter`,
    matcher: (entries) => hasDeadLetter(entries, mismatchMessageId, 'payload_tenant_mismatch'),
    timeoutMs: options.pollTimeoutMs,
    intervalMs: options.pollIntervalMs,
  });
  addCheck(
    checks,
    mismatchRejected,
    'bridge rejects payload tenant mismatch',
    mismatchRejected
      ? `source_message_id=${mismatchMessageId} dead-lettered with payload_tenant_mismatch`
      : 'Payload tenant mismatch was not observed in the tenant dead-letter stream before timeout.',
    'bridge-payload-tenant-rejection',
  );
  if (mismatchRejected) {
    evidenceRefs['bridge-payload-tenant-rejection'] = evidenceRef(
      options.runId,
      'bridge-payload-tenant-rejection',
    );
  }
}

export async function runRedisPublisherLiveCanary(rawOptions = {}) {
  const options = { ...DEFAULTS, ...rawOptions };
  options.runId = String(options.runId || defaultRunId(rawOptions.now || new Date())).trim();
  const env = rawOptions.env || process.env;
  const checks = [];
  const evidenceRefs = {};
  const dashboardProofTokens = {};
  try {
    options.tenantMatrix = normalizeTenantMatrix(options);
  } catch (error) {
    options.tenantMatrix = [];
    addCheck(checks, false, 'tenant matrix valid', error.message);
  }
  validateInputs({ checks, options, env, clients: rawOptions.clients });
  if (checks.some((check) => !check.ok)) {
    return {
      suite: 'redis-publisher-live-canary',
      ok: false,
      runId: options.runId,
      checks,
      failed: checks.filter((check) => !check.ok),
      evidenceRefs,
      dashboardProofTokens,
    };
  }

  const usernames = {};
  for (const tenant of options.tenantMatrix) {
    usernames[tenant.key] =
      rawOptions[`${tenant.key}Username`] ||
      rawOptions.usernames?.[tenant.key] ||
      tenant.username ||
      usernameFromRedisUrl(envValue(env, tenant.redisUrlEnv));
    addCheck(
      checks,
      Boolean(usernames[tenant.key]),
      `${tenant.label} publisher username resolved`,
      `${tenant.redisUrlEnv} must include a username or a tenant matrix username must be supplied by the caller.`,
    );
  }
  if (checks.some((check) => !check.ok)) {
    return {
      suite: 'redis-publisher-live-canary',
      ok: false,
      runId: options.runId,
      checks,
      failed: checks.filter((check) => !check.ok),
      evidenceRefs,
      dashboardProofTokens,
    };
  }

  const clients = rawOptions.clients || (await buildLiveClients(options, env));
  try {
    await runAutoCanaries({
      checks,
      evidenceRefs,
      dashboardProofTokens,
      options,
      usernames,
      clients,
    });
  } finally {
    if (!rawOptions.clients) {
      await closeClients(clients);
    }
  }

  if (options.dashboardEvidenceRef) {
    evidenceRefs['dashboard-api-tenant-visibility-proof'] = String(
      options.dashboardEvidenceRef,
    ).trim();
    addCheck(
      checks,
      true,
      'dashboard/API tenant visibility proof supplied',
      'Operator supplied a non-secret dashboard/API visibility evidence reference.',
      'dashboard-api-tenant-visibility-proof',
    );
  } else {
    addCheck(
      checks,
      false,
      'dashboard/API tenant visibility proof supplied',
      'Pass --dashboard-evidence-ref after proving each tenant sees only its own Redis-origin data.',
      'dashboard-api-tenant-visibility-proof',
    );
  }

  if (options.externalLoadProofEvidenceRef) {
    evidenceRefs.externalLoadProof = String(options.externalLoadProofEvidenceRef).trim();
    addCheck(
      checks,
      true,
      'external publisher load proof supplied',
      'Operator supplied a non-secret load-proof evidence reference.',
    );
  } else {
    addCheck(
      checks,
      false,
      'external publisher load proof supplied',
      'Pass --external-load-proof-evidence-ref after the high-rate external path load proof is recorded.',
    );
  }

  const result = {
    suite: 'redis-publisher-live-canary',
    ok: checks.every((check) => check.ok),
    runId: options.runId,
    checks,
    failed: checks.filter((check) => !check.ok),
    evidenceRefs,
    dashboardProofTokens,
  };
  result.evidenceFile = buildEvidenceFile(result);
  return result;
}

function writeArtifacts(result, outputDir) {
  const runDir = path.join(outputDir, result.runId);
  mkdirSync(runDir, { recursive: true });
  const resultPath = path.join(runDir, 'redis-publisher-live-canary-result.json');
  const evidencePath = path.join(runDir, 'redis-publisher-evidence.json');
  writeFileSync(resultPath, `${JSON.stringify(result, null, 2)}\n`);
  writeFileSync(evidencePath, `${JSON.stringify(result.evidenceFile, null, 2)}\n`);
  return { resultPath, evidencePath };
}

function printResult(result, options, artifacts) {
  if (options.json) {
    console.log(JSON.stringify({ ...result, artifacts }, null, 2));
    return;
  }
  for (const check of result.checks) {
    console.log(`${check.ok ? 'PASS' : 'FAIL'} ${check.name} - ${check.detail}`);
  }
  if (artifacts) {
    console.log(`RESULT ${artifacts.resultPath}`);
    console.log(`EVIDENCE_FILE ${artifacts.evidencePath}`);
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const result = await runRedisPublisherLiveCanary(options);
  const artifacts = options.runLive ? writeArtifacts(result, options.outputDir) : null;
  printResult(result, options, artifacts);
  if (!result.ok) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`redis-publisher-live-canary FAILED: ${error.message}`);
    process.exit(1);
  });
}
