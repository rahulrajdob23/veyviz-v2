import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);

const DEFAULT_PORT = 587;

function addCheck(checks, ok, name, detail) {
  checks.push({ ok, name, detail });
}

function trimString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function parseBoolean(value, fallback = false) {
  const normalized = trimString(value).toLowerCase();
  if (!normalized) return fallback;
  return ['1', 'true', 'yes', 'y'].includes(normalized);
}

function parsePort(value) {
  const parsed = Number(trimString(value));
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 65535) {
    return DEFAULT_PORT;
  }
  return parsed;
}

function resolveSecret({ env, readTextFile, fileKeys, valueKeys }) {
  for (const key of fileKeys) {
    const filePath = trimString(env[key]);
    if (!filePath) continue;
    const value = trimString(readTextFile(filePath, 'utf8'));
    if (value) {
      return { value, source: key };
    }
  }

  for (const key of valueKeys) {
    const value = trimString(env[key]);
    if (value) {
      return { value, source: key };
    }
  }

  return { value: undefined, source: undefined };
}

function classifyVerifyError(error) {
  const message = error instanceof Error ? error.message : String(error);
  const code = typeof error?.code === 'string' ? error.code : undefined;
  if (code === 'EAUTH' || /\b535\b|authentication failed|invalid login/i.test(message)) {
    return {
      failureKind: 'smtp_auth_failed',
      detail: 'SMTP provider rejected the username/password during non-sending auth verification.',
    };
  }
  return {
    failureKind: 'smtp_verify_failed',
    detail: `SMTP provider verification failed: ${message.replace(/[\r\n]+/g, ' ').slice(0, 180)}`,
  };
}

function loadNodemailer() {
  const resolved = require.resolve('nodemailer', {
    paths: [process.cwd(), `${process.cwd()}/services/reports`, `${process.cwd()}/services/alerts`],
  });
  return require(resolved);
}

export async function runSmtpAuthCheck(options = {}) {
  const env = options.env ?? process.env;
  const readTextFile = options.readTextFile ?? readFileSync;
  const checks = [];
  const host =
    trimString(options.host) ||
    trimString(env.SMTP_HOST) ||
    trimString(env.VEYVIZ_REPORTS_SMTP_HOST);
  const port = parsePort(options.port ?? env.SMTP_PORT ?? env.VEYVIZ_REPORTS_SMTP_PORT);
  const secure = parseBoolean(options.secure ?? env.SMTP_SECURE ?? env.VEYVIZ_REPORTS_SMTP_SECURE);
  let user;
  let pass;
  let userSource;
  let passSource;

  try {
    const resolvedUser = resolveSecret({
      env,
      readTextFile,
      fileKeys: ['SMTP_USER_FILE'],
      valueKeys: ['VEYVIZ_REPORTS_SMTP_USER', 'SMTP_USER'],
    });
    const resolvedPass = resolveSecret({
      env,
      readTextFile,
      fileKeys: ['SMTP_PASS_FILE'],
      valueKeys: [
        'VEYVIZ_REPORTS_SMTP_PASS',
        'VEYVIZ_REPORTS_SMTP_PASSWORD',
        'SMTP_PASS',
        'SMTP_PASSWORD',
      ],
    });
    user = resolvedUser.value;
    pass = resolvedPass.value;
    userSource = resolvedUser.source;
    passSource = resolvedPass.source;
  } catch (error) {
    addCheck(
      checks,
      false,
      'smtp secret files readable',
      `SMTP secret file source is configured but could not be read: ${
        error instanceof Error
          ? error.message.replace(/[\r\n]+/g, ' ').slice(0, 160)
          : String(error)
      }`,
    );
  }

  addCheck(checks, Boolean(host), 'smtp host configured', 'SMTP host is configured.');
  addCheck(checks, Boolean(user), 'smtp user configured', 'SMTP username source is configured.');
  addCheck(
    checks,
    Boolean(pass),
    'smtp password configured',
    'SMTP password source is configured.',
  );

  const credentialSources = {
    user: userSource ?? null,
    pass: passSource ?? null,
  };

  const incomplete = checks.some((check) => !check.ok);
  if (incomplete) {
    const failed = checks.filter((check) => !check.ok);
    return {
      suite: 'vendor-provider-smtp-auth-check',
      ok: false,
      failureKind: 'smtp_config_incomplete',
      host: host || null,
      port,
      secure,
      credentialSources,
      checks,
      failed,
    };
  }

  const createTransport =
    options.createTransport ??
    ((config) => {
      const nodemailer = loadNodemailer();
      return nodemailer.createTransport(config);
    });

  try {
    const transporter = createTransport({
      host,
      port,
      secure,
      auth: { user, pass },
    });
    await transporter.verify();
    addCheck(
      checks,
      true,
      'smtp auth verify',
      'SMTP provider accepted non-sending auth verification.',
    );
  } catch (error) {
    const classification = classifyVerifyError(error);
    addCheck(checks, false, 'smtp auth verify', classification.detail);
    const failed = checks.filter((check) => !check.ok);
    return {
      suite: 'vendor-provider-smtp-auth-check',
      ok: false,
      failureKind: classification.failureKind,
      host,
      port,
      secure,
      credentialSources,
      checks,
      failed,
    };
  }

  return {
    suite: 'vendor-provider-smtp-auth-check',
    ok: true,
    failureKind: null,
    host,
    port,
    secure,
    credentialSources,
    checks,
    failed: [],
  };
}

function parseArgs(argv) {
  const options = { json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--json') options.json = true;
    if (arg === '--summary-out') options.summaryOut = argv[++index];
    if (arg === '--host') options.host = argv[++index];
    if (arg === '--port') options.port = argv[++index];
    if (arg === '--secure') options.secure = argv[++index];
  }
  return options;
}

function printResult(result, options) {
  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log(
    `${result.ok ? 'PASS' : 'FAIL'} ${result.suite} host=${result.host ?? '<missing>'} port=${
      result.port
    } secure=${result.secure}`,
  );
  for (const check of result.checks) {
    console.log(`${check.ok ? 'PASS' : 'FAIL'} ${check.name} - ${check.detail}`);
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const result = await runSmtpAuthCheck(options);
  if (options.summaryOut) {
    writeFileSync(options.summaryOut, `${JSON.stringify(result, null, 2)}\n`);
  }
  printResult(result, options);
  if (!result.ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
