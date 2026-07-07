#!/usr/bin/env node
import { dirname, join } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { isSafeCanaryEvidenceRef } from './redis-publisher-activation-preflight.mjs';

function addCheck(checks, ok, name, details = '') {
  checks.push({ ok: Boolean(ok), name, details });
}

function responseTextFromFile(filePath, label, checks) {
  const normalizedPath = String(filePath || '').trim();
  addCheck(checks, Boolean(normalizedPath), `${label} response file configured`);
  if (!normalizedPath) return '';
  try {
    const raw = readFileSync(normalizedPath, 'utf8');
    addCheck(checks, raw.trim().length > 0, `${label} response file non-empty`);
    return raw;
  } catch (error) {
    addCheck(checks, false, `${label} response file readable`, error.message);
    return '';
  }
}

function includesToken(responseText, token) {
  const normalizedToken = String(token || '').trim();
  if (!normalizedToken) return false;
  return responseText.includes(normalizedToken);
}

function liveCanaryTokensFromFile(filePath, checks) {
  const normalizedPath = String(filePath || '').trim();
  if (!normalizedPath) return { runId: '', tokensByKey: {}, kgfToken: '', pukalakkattToken: '' };
  try {
    const result = JSON.parse(readFileSync(normalizedPath, 'utf8'));
    const tokens = result?.dashboardProofTokens && typeof result.dashboardProofTokens === 'object'
      ? result.dashboardProofTokens
      : {};
    const tokensByKey = {};
    for (const [key, value] of Object.entries(tokens)) {
      const token = String(value?.canaryToken || value?.sourceMessageId || '').trim();
      if (token) {
        tokensByKey[key] = {
          key,
          label: String(value?.label || key).trim(),
          tenantId: String(value?.tenantId || '').trim(),
          token,
        };
      }
    }
    const kgfToken = String(
      tokens.kgf?.canaryToken || tokens.kgf?.sourceMessageId || '',
    ).trim();
    const pukalakkattToken = String(
      tokens.pukalakkatt?.canaryToken || tokens.pukalakkatt?.sourceMessageId || '',
    ).trim();
    return {
      runId: String(result?.runId || '').trim(),
      tokensByKey,
      kgfToken,
      pukalakkattToken,
    };
  } catch (error) {
    addCheck(
      checks,
      false,
      'live canary dashboard proof tokens loaded',
      `Could not read live canary result: ${error.message}`,
    );
    return { runId: '', tokensByKey: {}, kgfToken: '', pukalakkattToken: '' };
  }
}

function safeEvidenceRef(rawEvidenceRef, checks) {
  const evidenceRef = String(rawEvidenceRef || '').trim();
  const safe = isSafeCanaryEvidenceRef(evidenceRef);
  addCheck(
    checks,
    safe,
    'safe evidence reference supplied',
    safe ? 'Evidence reference accepted.' : 'Evidence reference missing or unsafe.',
  );
  return safe ? evidenceRef : null;
}

function defaultOutPath(liveCanaryRunId) {
  const runId = String(liveCanaryRunId || new Date().toISOString().replace(/[:.]/g, '-')).trim();
  return join('artifacts', 'redis-publisher', runId, 'redis-publisher-dashboard-proof-result.json');
}

function normalizeTenantResponses(rawTenantResponses) {
  return (rawTenantResponses || []).map((entry, index) => {
    const key = String(entry.key || '').trim();
    const responsePath = String(entry.responsePath || entry.path || '').trim();
    const label = String(entry.label || key || `Tenant ${index + 1}`).trim();
    if (!key || !responsePath) {
      throw new Error('tenantResponses entries must include key and responsePath');
    }
    return { key, label, responsePath };
  });
}

function runTenantResponseMatrix({ checks, liveCanary, tenantResponses }) {
  addCheck(
    checks,
    Object.keys(liveCanary.tokensByKey || {}).length >= tenantResponses.length,
    'live canary dashboard proof tokens loaded',
    'Derived dashboard proof tokens for the configured tenant response matrix.',
  );

  const responses = tenantResponses.map((tenant) => ({
    ...tenant,
    text: responseTextFromFile(tenant.responsePath, `${tenant.label} dashboard/API`, checks),
    token: String(liveCanary.tokensByKey?.[tenant.key]?.token || '').trim(),
  }));

  for (const response of responses) {
    addCheck(checks, Boolean(response.token), `${response.label} Redis-origin canary token supplied`);
  }

  for (const response of responses) {
    for (const tokenOwner of responses) {
      if (response.key === tokenOwner.key) {
        addCheck(
          checks,
          includesToken(response.text, tokenOwner.token),
          `${response.label} dashboard/API sees ${tokenOwner.label} Redis-origin canary only`,
        );
      } else {
        addCheck(
          checks,
          !includesToken(response.text, tokenOwner.token),
          `${response.label} dashboard/API does not expose ${tokenOwner.label} Redis-origin canary`,
        );
      }
    }
  }
}

export function runRedisPublisherDashboardVisibilityProof(rawOptions = {}) {
  const checks = [];
  const liveCanary = liveCanaryTokensFromFile(rawOptions.liveCanaryResultPath, checks);
  let tenantResponses = [];
  try {
    tenantResponses = normalizeTenantResponses(rawOptions.tenantResponses);
  } catch (error) {
    addCheck(checks, false, 'tenant response matrix valid', error.message);
  }
  const liveCanaryRunId = String(rawOptions.liveCanaryRunId || liveCanary.runId || '').trim();

  if (tenantResponses.length > 0) {
    runTenantResponseMatrix({ checks, liveCanary, tenantResponses });
  } else {
    const kgfText = responseTextFromFile(rawOptions.kgfResponsePath, 'KGF dashboard/API', checks);
    const pukText = responseTextFromFile(
      rawOptions.pukalakkattResponsePath,
      'Pukalakkatt dashboard/API',
      checks,
    );
    const kgfToken = String(rawOptions.kgfCanaryToken || liveCanary.kgfToken || '').trim();
    const pukToken = String(
      rawOptions.pukalakkattCanaryToken || liveCanary.pukalakkattToken || '',
    ).trim();
    const loadedLegacyTokens = Boolean(kgfToken && pukToken);
    if (rawOptions.liveCanaryResultPath) {
      addCheck(
        checks,
        loadedLegacyTokens,
        'live canary dashboard proof tokens loaded',
        loadedLegacyTokens
          ? 'Derived KGF and Pukalakkatt canary tokens from the live canary result.'
          : 'Live canary result is missing dashboardProofTokens for both tenants.',
      );
    }

    addCheck(checks, Boolean(kgfToken), 'KGF Redis-origin canary token supplied');
    addCheck(checks, Boolean(pukToken), 'Pukalakkatt Redis-origin canary token supplied');

    if (kgfText || kgfToken) {
      addCheck(
        checks,
        includesToken(kgfText, kgfToken),
        'KGF dashboard/API sees KGF Redis-origin canary only',
      );
    }
    if (kgfText || pukToken) {
      addCheck(
        checks,
        !includesToken(kgfText, pukToken),
        'KGF dashboard/API does not expose Pukalakkatt Redis-origin canary',
      );
    }
    if (pukText || pukToken) {
      addCheck(
        checks,
        includesToken(pukText, pukToken),
        'Pukalakkatt dashboard/API sees Pukalakkatt Redis-origin canary only',
      );
    }
    if (pukText || kgfToken) {
      addCheck(
        checks,
        !includesToken(pukText, kgfToken),
        'Pukalakkatt dashboard/API does not expose KGF Redis-origin canary',
      );
    }
  }

  const evidenceRef = safeEvidenceRef(rawOptions.evidenceRef, checks);
  const result = {
    suite: 'redis-publisher-dashboard-visibility-proof',
    ok: checks.every((check) => check.ok),
    liveCanaryRunId: liveCanaryRunId || null,
    evidenceRef,
    checks,
    failed: checks.filter((check) => !check.ok),
  };

  const outPath = rawOptions.outPath || defaultOutPath(liveCanaryRunId);
  if (result.ok || rawOptions.writeFailedResult) {
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`);
    result.resultPath = outPath;
  }

  return result;
}

function parseArgs(argv) {
  const options = {
    kgfResponsePath: '',
    pukalakkattResponsePath: '',
    liveCanaryResultPath: '',
    kgfCanaryToken: '',
    pukalakkattCanaryToken: '',
    tenantResponses: [],
    evidenceRef: '',
    liveCanaryRunId: '',
    outPath: '',
    json: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--kgf-response') options.kgfResponsePath = argv[++index] || '';
    else if (arg === '--pukalakkatt-response') {
      options.pukalakkattResponsePath = argv[++index] || '';
    } else if (arg === '--tenant-response') {
      const assignment = argv[++index] || '';
      const separatorIndex = assignment.indexOf('=');
      if (separatorIndex <= 0) {
        throw new Error('--tenant-response must use <key>=<response-file>');
      }
      options.tenantResponses.push({
        key: assignment.slice(0, separatorIndex),
        responsePath: assignment.slice(separatorIndex + 1),
      });
    } else if (arg === '--live-canary-result') {
      options.liveCanaryResultPath = argv[++index] || '';
    } else if (arg === '--kgf-canary-token') options.kgfCanaryToken = argv[++index] || '';
    else if (arg === '--pukalakkatt-canary-token') {
      options.pukalakkattCanaryToken = argv[++index] || '';
    } else if (arg === '--evidence-ref') options.evidenceRef = argv[++index] || '';
    else if (arg === '--live-canary-run-id') options.liveCanaryRunId = argv[++index] || '';
    else if (arg === '--out') options.outPath = argv[++index] || '';
    else if (arg === '--json') options.json = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return options;
}

function printHelp() {
  console.log(`Usage: node tools/quality/redis-publisher-dashboard-visibility-proof.mjs \\
  --kgf-response <kgf-dashboard-or-api-response.json> \\
  --pukalakkatt-response <pukalakkatt-dashboard-or-api-response.json> \\
  --live-canary-result <redis-publisher-live-canary-result.json> \\
  --evidence-ref <safe-non-secret-ref> \\
  [--kgf-canary-token <manual-token>] [--pukalakkatt-canary-token <manual-token>] \\
  [--tenant-response <tenant-key=response.json>]... \\
  [--live-canary-run-id <run-id>] [--out <redis-publisher-dashboard-proof-result.json>] [--json]`);
}

function printResult(result, json) {
  if (json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  for (const check of result.checks) {
    console.log(`${check.ok ? 'PASS' : 'FAIL'} ${check.name}${check.details ? ` - ${check.details}` : ''}`);
  }
  if (result.ok) {
    console.log(`EVIDENCE ${result.evidenceRef}`);
    if (result.resultPath) console.log(`RESULT ${result.resultPath}`);
  }
}

const isCli = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isCli) {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }
  if (options.help) {
    printHelp();
    process.exit(0);
  }
  const result = runRedisPublisherDashboardVisibilityProof(options);
  printResult(result, options.json);
  if (!result.ok) process.exit(1);
}
