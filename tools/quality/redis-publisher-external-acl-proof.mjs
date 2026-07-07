import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const DEFAULTS = {
  runLive: false,
  runId: '',
  outputDir: 'artifacts/redis-publisher',
  out: '',
  caCertFileEnv: 'VEYVIZ_REDIS_PUBLISHER_CA_CERT_FILE',
  caCertTextEnv: 'VEYVIZ_REDIS_PUBLISHER_CA_CERT_TEXT',
  connectTimeoutMs: 10000,
  commandTimeoutMs: 10000,
  json: false,
};

function defaultRunId(now = new Date()) {
  return now
    .toISOString()
    .replace(/[-:]/gu, '')
    .replace(/\.\d{3}Z$/u, 'Z');
}

function defaultTenantMatrix() {
  return [
    {
      key: 'kgf',
      tenantId: 'kgf-studio',
      redisUrlEnv: 'VEYVIZ_REDIS_PUBLISHER_KGF_URL',
      allowedStream: 'tenant:kgf-studio:analytics:lnpr',
      rawStream: 'analytics:lnpr',
      payload: {
        kind: 'lnpr_data',
        tenant_id: 'kgf-studio',
        agent_id: 'redis-publisher-canary',
        camera_id: 'redis-publisher-canary-lnpr',
        canary: true,
        data: [{ plate_text: 'ACLKGF1', confidence: 0.99 }],
      },
    },
    {
      key: 'pukalakkatt',
      tenantId: 'pukalakkatt-builders',
      redisUrlEnv: 'VEYVIZ_REDIS_PUBLISHER_PUKALAKKATT_URL',
      allowedStream: 'tenant:pukalakkatt-builders:img:stream',
      rawStream: 'img:stream',
      payload: {
        kind: 'occupancy',
        tenant_id: 'pukalakkatt-builders',
        agent_id: 'redis-publisher-canary',
        camera_id: 'redis-publisher-canary-occupancy',
        canary: true,
        people_count: 1,
        video_ts_ms: Date.now(),
        zones_now: 'acl-canary-zone',
      },
    },
  ];
}

function parseArgs(argv) {
  const options = { ...DEFAULTS, tenantMatrixFile: '' };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--') continue;
    else if (arg === '--run-live') options.runLive = true;
    else if (arg === '--run-id') options.runId = argv[++index];
    else if (arg === '--out-dir') options.outputDir = argv[++index];
    else if (arg === '--out') options.out = argv[++index];
    else if (arg === '--tenant-matrix-file') options.tenantMatrixFile = argv[++index];
    else if (arg === '--ca-cert-file-env') options.caCertFileEnv = argv[++index];
    else if (arg === '--ca-cert-text-env') options.caCertTextEnv = argv[++index];
    else if (arg === '--connect-timeout-ms') options.connectTimeoutMs = Number(argv[++index]);
    else if (arg === '--command-timeout-ms') options.commandTimeoutMs = Number(argv[++index]);
    else if (arg === '--json') options.json = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  options.runId = String(options.runId || defaultRunId()).trim();
  return options;
}

export function parseRedisPublisherExternalAclProofArgs(argv) {
  return parseArgs(argv);
}

function envValue(env, name) {
  return String(env?.[name] || '').trim();
}

function addCheck(checks, ok, name, detail, extra = {}) {
  checks.push({ ok, name, detail, ...extra });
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

function usernameFromRedisUrl(rawUrl) {
  try {
    return decodeURIComponent(new URL(rawUrl).username || '').trim();
  } catch {
    return '';
  }
}

function isAclDeniedError(error) {
  return /NOPERM|permission|ACL|not authorized|unauthorized/iu.test(
    String(error?.message || error || ''),
  );
}

function readTenantMatrixFile(filePath) {
  const normalizedPath = String(filePath || '').trim();
  if (!normalizedPath) return null;
  const parsed = JSON.parse(readFileSync(normalizedPath, 'utf8'));
  return Array.isArray(parsed) ? parsed : parsed?.tenants;
}

function normalizeTenantMatrix(rawMatrix) {
  if (!Array.isArray(rawMatrix)) return [];
  return rawMatrix.map((tenant, index) => {
    const key = String(tenant.key || `tenant${index + 1}`).trim();
    const tenantId = String(tenant.tenantId || '').trim();
    const redisUrlEnv = String(tenant.redisUrlEnv || '').trim();
    const allowedStream = String(tenant.allowedStream || '').trim();
    const rawStream = String(tenant.rawStream || '').trim();
    return {
      key,
      tenantId,
      redisUrlEnv,
      allowedStream,
      rawStream,
      payload: tenant.payload && typeof tenant.payload === 'object' ? tenant.payload : {},
    };
  });
}

function resolveCaText(env, options) {
  const caText = envValue(env, options.caCertTextEnv);
  if (caText) return caText;
  const caFile = envValue(env, options.caCertFileEnv);
  if (!caFile) return '';
  return readFileSync(caFile, 'utf8');
}

async function resolveClientCtor(rawOptions) {
  if (rawOptions.ClientCtor) return rawOptions.ClientCtor;
  return (await import('ioredis')).default;
}

async function createClient(ClientCtor, redisUrl, caText, options) {
  const client = new ClientCtor(redisUrl, {
    tls: {
      ca: caText,
      minVersion: 'TLSv1.2',
      servername: 'veyviz-tenants-redis-publisher.tail4507f4.ts.net',
    },
    lazyConnect: true,
    enableReadyCheck: false,
    connectTimeout: options.connectTimeoutMs,
    commandTimeout: options.commandTimeoutMs,
    maxRetriesPerRequest: 0,
    retryStrategy: null,
  });
  if (typeof client.connect === 'function') await client.connect();
  return client;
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

function buildFields(username, payload, runId) {
  return [
    'publisher_username',
    username,
    'meta',
    JSON.stringify({
      ...payload,
      canary: payload.canary ?? true,
      run_id: runId,
      ts: Date.now(),
    }),
  ];
}

async function proveAllowedWrite({ client, tenant, redisUrl, checks, options }) {
  const ping = await client.ping();
  addCheck(checks, ping === 'PONG', `${tenant.key} external TLS ping`, `ping=${ping}`, {
    tenantId: tenant.tenantId,
    username: usernameFromRedisUrl(redisUrl),
  });

  const sourceMessageId = await client.xadd(
    tenant.allowedStream,
    'MAXLEN',
    '~',
    20000,
    '*',
    ...buildFields(usernameFromRedisUrl(redisUrl), tenant.payload, options.runId),
  );
  addCheck(
    checks,
    Boolean(sourceMessageId),
    `${tenant.key} allowed tenant-scoped XADD`,
    `stream=${tenant.allowedStream} source_message_id=${sourceMessageId}`,
    { tenantId: tenant.tenantId, canaryToken: sourceMessageId },
  );
}

async function proveDeniedWrites({
  client,
  sourceTenant,
  targetTenant,
  redisUrl,
  checks,
  options,
}) {
  try {
    await client.xadd(
      targetTenant.allowedStream,
      '*',
      ...buildFields(
        usernameFromRedisUrl(redisUrl),
        {
          tenant_id: targetTenant.tenantId,
          canary: true,
        },
        options.runId,
      ),
    );
    addCheck(
      checks,
      false,
      `${sourceTenant.key} wrong-tenant ACL denial`,
      `unexpectedly wrote ${targetTenant.allowedStream}`,
      { sourceTenantId: sourceTenant.tenantId, targetTenantId: targetTenant.tenantId },
    );
  } catch (error) {
    const denied = isAclDeniedError(error);
    addCheck(
      checks,
      denied,
      `${sourceTenant.key} wrong-tenant ACL denial`,
      denied
        ? `denied writing ${targetTenant.allowedStream}`
        : `failed for non-ACL reason: ${error.message}`,
      { sourceTenantId: sourceTenant.tenantId, targetTenantId: targetTenant.tenantId },
    );
  }

  try {
    await client.xadd(
      sourceTenant.rawStream,
      '*',
      ...buildFields(
        usernameFromRedisUrl(redisUrl),
        {
          tenant_id: sourceTenant.tenantId,
          canary: true,
        },
        options.runId,
      ),
    );
    addCheck(
      checks,
      false,
      `${sourceTenant.key} raw shared stream ACL denial`,
      `unexpectedly wrote raw ${sourceTenant.rawStream}`,
      { tenantId: sourceTenant.tenantId },
    );
  } catch (error) {
    const denied = isAclDeniedError(error);
    addCheck(
      checks,
      denied,
      `${sourceTenant.key} raw shared stream ACL denial`,
      denied
        ? `denied writing raw ${sourceTenant.rawStream}`
        : `failed for non-ACL reason: ${error.message}`,
      { tenantId: sourceTenant.tenantId },
    );
  }
}

function buildTenantSummary(tenant, redisUrl) {
  return {
    key: tenant.key,
    tenantId: tenant.tenantId,
    username: usernameFromRedisUrl(redisUrl),
    redactedUrl: redactRedisUrl(redisUrl),
    allowedStream: tenant.allowedStream,
    rawStream: tenant.rawStream,
  };
}

export async function runRedisPublisherExternalAclProof(rawOptions = {}) {
  const options = { ...DEFAULTS, ...rawOptions };
  options.runId = String(options.runId || defaultRunId(rawOptions.now || new Date())).trim();
  const env = rawOptions.env || process.env;
  const checks = [];
  const tenantMatrix = normalizeTenantMatrix(
    rawOptions.tenantMatrix ||
      readTenantMatrixFile(options.tenantMatrixFile) ||
      defaultTenantMatrix(),
  );

  addCheck(
    checks,
    rawOptions.ClientCtor || options.runLive,
    'live mutation explicitly enabled',
    'Pass --run-live when using real external Redis publisher credentials.',
  );
  addCheck(
    checks,
    tenantMatrix.length >= 2,
    'tenant matrix has at least two entries',
    'At least two tenant publishers are required for cross-tenant ACL proof.',
  );
  for (const [index, tenant] of tenantMatrix.entries()) {
    addCheck(
      checks,
      Boolean(
        tenant.key &&
          tenant.tenantId &&
          tenant.redisUrlEnv &&
          tenant.allowedStream &&
          tenant.rawStream,
      ),
      `tenant matrix entry ${index + 1} complete`,
      'Each tenant needs key, tenantId, redisUrlEnv, allowedStream, and rawStream.',
    );
    addCheck(
      checks,
      Boolean(envValue(env, tenant.redisUrlEnv)),
      `${tenant.redisUrlEnv} configured`,
      `${tenant.redisUrlEnv} must contain the external Redis publisher URL.`,
    );
  }

  let caText = '';
  try {
    caText = resolveCaText(env, options);
  } catch (error) {
    addCheck(checks, false, 'Redis CA material readable', error.message);
  }
  addCheck(
    checks,
    Boolean(caText),
    'Redis CA material configured',
    `Set ${options.caCertFileEnv} or ${options.caCertTextEnv}.`,
  );

  const result = {
    suite: 'redis-external-two-tenant-acl-proof',
    ok: false,
    runId: options.runId,
    checkedAtUtc: new Date().toISOString(),
    host: 'veyviz-tenants-redis-publisher.tail4507f4.ts.net',
    port: 16379,
    tenants: tenantMatrix.map((tenant) =>
      buildTenantSummary(tenant, envValue(env, tenant.redisUrlEnv)),
    ),
    checks,
    failed: [],
  };

  if (checks.some((check) => !check.ok)) {
    result.failed = checks.filter((check) => !check.ok);
    return result;
  }

  const ClientCtor = await resolveClientCtor(rawOptions);
  const clients = new Map();
  try {
    for (const tenant of tenantMatrix) {
      const redisUrl = envValue(env, tenant.redisUrlEnv);
      const client = await createClient(ClientCtor, redisUrl, caText, options);
      clients.set(tenant.key, client);
      await proveAllowedWrite({ client, tenant, redisUrl, checks, options });
    }

    for (const sourceTenant of tenantMatrix) {
      const client = clients.get(sourceTenant.key);
      const targetTenant = tenantMatrix.find((tenant) => tenant.tenantId !== sourceTenant.tenantId);
      if (!targetTenant) continue;
      await proveDeniedWrites({
        client,
        sourceTenant,
        targetTenant,
        redisUrl: envValue(env, sourceTenant.redisUrlEnv),
        checks,
        options,
      });
    }
  } finally {
    for (const client of clients.values()) await closeClient(client);
  }

  result.ok = checks.every((check) => check.ok);
  result.failed = checks.filter((check) => !check.ok);
  return result;
}

function writeResult(result, options) {
  const outPath =
    options.out ||
    path.join(options.outputDir, result.runId, 'redis-external-two-tenant-acl-proof.json');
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
  console.log(`RESULT ${artifactPath}`);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const result = await runRedisPublisherExternalAclProof(options);
  const artifactPath = writeResult(result, options);
  printResult(result, options, artifactPath);
  if (!result.ok) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`redis-publisher-external-acl-proof FAILED: ${error.message}`);
    process.exit(1);
  });
}
