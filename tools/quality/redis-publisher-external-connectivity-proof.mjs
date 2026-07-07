import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const DEFAULTS = {
  redisUrlEnv: 'VEYVIZ_REDIS_PUBLISHER_EXTERNAL_URL',
  caCertFileEnv: 'VEYVIZ_REDIS_PUBLISHER_CA_CERT_FILE',
  tlsServernameEnv: 'VEYVIZ_REDIS_PUBLISHER_TLS_SERVERNAME',
  defaultTlsServername: '',
  expectedHost: '',
  expectedPort: '',
  expectedUsername: '',
  connectTimeoutMs: 10000,
  commandTimeoutMs: 10000,
  out: '',
  json: false,
};

function parseArgs(argv) {
  const options = { ...DEFAULTS };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--redis-url-env') options.redisUrlEnv = argv[++index];
    else if (arg === '--ca-cert-file-env') options.caCertFileEnv = argv[++index];
    else if (arg === '--tls-servername-env') options.tlsServernameEnv = argv[++index];
    else if (arg === '--tls-servername') options.defaultTlsServername = argv[++index];
    else if (arg === '--expected-host') options.expectedHost = argv[++index];
    else if (arg === '--expected-port') options.expectedPort = argv[++index];
    else if (arg === '--expected-username') options.expectedUsername = argv[++index];
    else if (arg === '--connect-timeout-ms') options.connectTimeoutMs = Number(argv[++index]);
    else if (arg === '--command-timeout-ms') options.commandTimeoutMs = Number(argv[++index]);
    else if (arg === '--out') options.out = argv[++index];
    else if (arg === '--json') options.json = true;
  }
  return options;
}

function envValue(env, name) {
  return String(env?.[name] || '').trim();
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
  if (!parsed) {
    return {
      scheme: '',
      host: '',
      port: '',
      username: '',
      db: '',
    };
  }
  return {
    scheme: parsed.protocol.replace(/:$/u, ''),
    host: parsed.hostname,
    port: parsed.port || (parsed.protocol === 'rediss:' ? '6379' : ''),
    username: decodeURIComponent(parsed.username || ''),
    db: parsed.pathname.replace(/^\//u, '') || '0',
  };
}

async function buildRedisClient(ClientCtor, redisUrl, caFile, tlsServername, options) {
  const tls = {
    ca: readFileSync(caFile, 'utf8'),
    minVersion: 'TLSv1.2',
  };
  if (tlsServername) tls.servername = tlsServername;
  return new ClientCtor(redisUrl, {
    tls,
    lazyConnect: true,
    enableReadyCheck: false,
    connectTimeout: options.connectTimeoutMs,
    commandTimeout: options.commandTimeoutMs,
    maxRetriesPerRequest: 0,
    retryStrategy: null,
  });
}

export async function runRedisPublisherExternalConnectivityProof(rawOptions = {}) {
  const options = { ...DEFAULTS, ...rawOptions };
  const env = rawOptions.env || process.env;
  const checks = [];
  const redisUrl = envValue(env, options.redisUrlEnv);
  const caFile = envValue(env, options.caCertFileEnv);
  const { parsed, error } = parseRedisUrl(redisUrl);
  const metadata = redisUrlMetadata(parsed);
  const expectedHost = String(options.expectedHost || '').trim();
  const expectedPort = String(options.expectedPort || '').trim();
  const expectedUsername = String(options.expectedUsername || '').trim();
  const configuredTlsServername =
    envValue(env, options.tlsServernameEnv) || String(options.defaultTlsServername || '').trim();
  const tlsServername = configuredTlsServername || metadata.host;

  addCheck(
    checks,
    Boolean(redisUrl),
    `${options.redisUrlEnv} configured`,
    redisUrl ? `url=${redactRedisUrl(redisUrl)}` : 'Set the external Redis handoff URL in the operator environment.',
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
    parsed?.password ? 'password=<redacted>' : 'URL password is required for the connectivity proof.',
  );
  addCheck(
    checks,
    Boolean(caFile),
    `${options.caCertFileEnv} configured`,
    caFile ? `caFile=${caFile}` : 'Set the Redis CA certificate file path in the operator environment.',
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

  let ping = null;
  if (checks.every((check) => check.ok)) {
    let client = null;
    try {
      const ClientCtor =
        rawOptions.ClientCtor || (await import('ioredis')).default;
      client = await buildRedisClient(ClientCtor, redisUrl, caFile, tlsServername, options);
      if (typeof client.connect === 'function') await client.connect();
      ping = await client.ping();
      addCheck(
        checks,
        ping === 'PONG',
        'external Redis PING through Tailnet',
        `host=${metadata.host} port=${metadata.port} username=${metadata.username} ping=${ping}`,
      );
    } catch (error_) {
      addCheck(
        checks,
        false,
        'external Redis PING through Tailnet',
        `host=${metadata.host} port=${metadata.port} username=${metadata.username} error=${error_.code || error_.name || 'Error'}:${error_.message}`,
      );
    } finally {
      if (client && typeof client.quit === 'function') {
        try {
          await client.quit();
        } catch {
          if (typeof client.disconnect === 'function') client.disconnect();
        }
      } else if (client && typeof client.disconnect === 'function') {
        client.disconnect();
      }
    }
  }

  return {
    suite: 'redis-publisher-external-connectivity-proof',
    ok: checks.every((check) => check.ok),
    checkedAtUtc: new Date().toISOString(),
    redisUrlEnv: options.redisUrlEnv,
    caCertFileEnv: options.caCertFileEnv,
    tlsServername,
    target: {
      redactedUrl: redisUrl ? redactRedisUrl(redisUrl) : null,
      host: metadata.host || null,
      port: metadata.port || null,
      username: metadata.username || null,
      db: metadata.db || null,
    },
    checks,
    failed: checks.filter((check) => !check.ok),
    ping,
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
  const result = await runRedisPublisherExternalConnectivityProof(options);
  const artifactPath = writeResult(result, options.out);
  printResult(result, options, artifactPath);
  if (!result.ok) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`redis-publisher-external-connectivity-proof FAILED: ${error.message}`);
    process.exit(1);
  });
}
