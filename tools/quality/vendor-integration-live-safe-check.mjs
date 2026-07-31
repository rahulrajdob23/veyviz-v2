import { spawnSync } from 'node:child_process';
import dns from 'node:dns';
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { pathToFileURL } from 'node:url';

import yaml from 'js-yaml';

if (process.platform === 'win32') {
  dns.setDefaultResultOrder('ipv4first');
}

const DEFAULTS = {
  namespace: 'vevyiz-tenants',
  release: 'vevyiz-tenants',
  project: 'vevyiz-tenants',
  baseUrl: 'https://hub.veyviz.com',
  allowlistBaseUrl: 'https://kgfaiservices.veyviz.com',
  forensicsCallbackBaseUrl: 'https://hubingest.veyviz.com',
  forensicsCallbackRouteRef: '/ingest-api/api/forensics/callbacks/search-results',
  twilioWhatsAppFrom: 'whatsapp:+14155238886',
  deployments: [
    'alerts-service',
    'reports-service',
    'integration-dispatcher',
    'forensics-service',
    'api-gateway-core',
    'api-gateway-alerts',
    'web',
  ],
  configMaps: [
    'topology-service-config',
    'integration-dispatcher-config',
    'alerts-service-config',
    'reports-service-config',
    'forensics-service-config',
  ],
  secrets: [
    'vevyiz-tenants-premium-cell-alerts-twilio-auth-token',
    'vevyiz-tenants-premium-cell-alerts-smtp-password',
    'vevyiz-tenants-premium-cell-reports-smtp-user',
    'vevyiz-tenants-premium-cell-reports-smtp-pass',
    'vevyiz-tenants-premium-cell-forensics-processor-bearer-token',
  ],
};

const LIVE_CANARIES = [
  {
    key: 'vendorKgfContract',
    label: 'Vendor KGF tenant and host contract confirmation',
    env: 'VEYVIZ_VENDOR_KGF_CONTRACT_EVIDENCE',
  },
  {
    key: 'serviceClientBootstrap',
    label: 'Service-client bootstrap and tenant-scoped SAN',
    env: 'VEYVIZ_SERVICE_CLIENT_BOOTSTRAP_EVIDENCE',
  },
  {
    key: 'wrongTenantDenied',
    label: 'Wrong-tenant service-client denial',
    env: 'VEYVIZ_WRONG_TENANT_DENIAL_EVIDENCE',
  },
  {
    key: 'topologyEndpointDecision',
    label: 'Topology webhook endpoint or no-push decision',
    env: 'VEYVIZ_TOPOLOGY_WEBHOOK_ENDPOINT_DECISION_EVIDENCE',
  },
  {
    key: 'watchlistWebhook',
    label: 'Watchlist webhook delivery',
    env: 'VEYVIZ_WATCHLIST_WEBHOOK_CANARY_EVIDENCE',
  },
  {
    key: 'topologyWebhook',
    label: 'Topology webhook delivery',
    env: 'VEYVIZ_TOPOLOGY_WEBHOOK_CANARY_EVIDENCE',
  },
  {
    key: 'alertEmail',
    label: 'Alert email delivery',
    env: 'VEYVIZ_ALERT_EMAIL_CANARY_EVIDENCE',
  },
  {
    key: 'alertWhatsApp',
    label: 'Alert WhatsApp delivery',
    env: 'VEYVIZ_ALERT_WHATSAPP_CANARY_EVIDENCE',
  },
  {
    key: 'reportSmtpAuth',
    label: 'Report SMTP auth preflight',
    env: 'VEYVIZ_REPORTS_SMTP_AUTH_PREFLIGHT_EVIDENCE',
  },
  {
    key: 'reportEmail',
    label: 'Report email delivery',
    env: 'VEYVIZ_REPORT_EMAIL_CANARY_EVIDENCE',
  },
  {
    key: 'forensicsProcessor',
    label: 'Forensics processor callback',
    env: 'VEYVIZ_FORENSICS_PROCESSOR_CANARY_EVIDENCE',
  },
];

const TOPOLOGY_WEBHOOK_MODES = new Set(['push', 'no-push']);

function parseArgs(argv) {
  const options = {
    json: false,
    requireLiveCanaries: false,
    namespace: process.env.VEYVIZ_VENDOR_CANARY_NAMESPACE || DEFAULTS.namespace,
    release: process.env.VEYVIZ_VENDOR_CANARY_RELEASE || DEFAULTS.release,
    project: process.env.VEYVIZ_VENDOR_CANARY_PROJECT || DEFAULTS.project,
    baseUrl: process.env.RUNTIME_BASE_URL || DEFAULTS.baseUrl,
    allowlistBaseUrl:
      process.env.VEYVIZ_VENDOR_WEBHOOK_ALLOWLIST_BASE_URL || DEFAULTS.allowlistBaseUrl,
    twilioWhatsAppFrom: process.env.VEYVIZ_TWILIO_WHATSAPP_FROM || DEFAULTS.twilioWhatsAppFrom,
    topologyWebhookMode: process.env.VEYVIZ_TOPOLOGY_WEBHOOK_MODE || 'push',
    evidenceFilePath: process.env.VEYVIZ_VENDOR_CANARY_EVIDENCE_FILE || '',
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--json') options.json = true;
    if (arg === '--require-live-canaries') options.requireLiveCanaries = true;
    if (arg === '--namespace') options.namespace = argv[++index];
    if (arg === '--release') options.release = argv[++index];
    if (arg === '--project') options.project = argv[++index];
    if (arg === '--base-url') options.baseUrl = argv[++index];
    if (arg === '--allowlist-base-url') options.allowlistBaseUrl = argv[++index];
    if (arg === '--twilio-whatsapp-from') options.twilioWhatsAppFrom = argv[++index];
    if (arg === '--topology-webhook-mode') options.topologyWebhookMode = argv[++index];
    if (arg === '--evidence-file') options.evidenceFilePath = argv[++index];
  }

  options.topologyWebhookMode = String(options.topologyWebhookMode || 'push')
    .trim()
    .toLowerCase();
  return options;
}

function evidenceFromEnv(env = process.env) {
  return Object.fromEntries(LIVE_CANARIES.map((canary) => [canary.key, env[canary.env] || '']));
}

function evidenceFromFile(evidenceFilePath) {
  const filePath = String(evidenceFilePath || '').trim();
  if (!filePath) return {};
  const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
  const source = parsed.liveCanaryEvidence || parsed;
  return Object.fromEntries(LIVE_CANARIES.map((canary) => [canary.key, source[canary.key] || '']));
}

function isUnsafeEvidenceReference(value) {
  const raw = String(value || '').trim();
  if (!raw) return false;
  if (/-----BEGIN [A-Z ]+-----|-----END [A-Z ]+-----/u.test(raw)) return true;
  if (/\bAuthorization\s*:\s*Bearer\b/iu.test(raw)) return true;
  if (/\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/u.test(raw)) return true;
  if (/xsmtpsib-[A-Za-z0-9-]{20,}/u.test(raw)) return true;
  if (/\bAC[0-9a-f]{32}\b/iu.test(raw)) return true;
  if (/^\s*[{[]/u.test(raw)) return true;
  if (raw.length > 500) return true;
  return false;
}

function isPlaceholderEvidenceReference(value) {
  const raw = String(value || '').trim();
  if (!raw) return false;
  if (/^<[^>]+>$/u.test(raw)) return true;
  if (/\b(?:TBD|TODO|FIXME|PLACEHOLDER|REPLACE_ME|PENDING)\b/iu.test(raw)) return true;
  if (/after\s+(?:vendor|provider|canary|live)\s+test/iu.test(raw)) return true;
  return false;
}

function isPlaceholderProductionIdentifier(value) {
  const raw = String(value || '').trim();
  if (!raw) return false;
  const normalized = raw.toLowerCase();
  if (/^<[^>]+>$/u.test(raw)) return true;
  return [
    'pending',
    'placeholder',
    'replace_me',
    'replace-me',
    'todo',
    'tbd',
    'dummy',
    'sample',
    'example',
    'disabled',
    'invalid',
  ].some((marker) => normalized.includes(marker));
}

function assertSafeEvidenceReferences(evidence) {
  for (const canary of LIVE_CANARIES) {
    const value = String(evidence?.[canary.key] || '').trim();
    if (isUnsafeEvidenceReference(value)) {
      throw new Error(
        `unsafe live canary evidence for ${canary.key}: use a ticket ID, log URL, message ID, or callback reference; do not paste credentials, raw payloads, or certificate material`,
      );
    }
    if (isPlaceholderEvidenceReference(value)) {
      throw new Error(
        `placeholder live canary evidence for ${canary.key}: replace placeholders with a real ticket ID, vendor log URL, provider message ID, or callback reference`,
      );
    }
  }
}

export function mergeLiveCanaryEvidence({ evidenceFilePath = '', env = process.env } = {}) {
  const fileEvidence = evidenceFromFile(evidenceFilePath);
  const envEvidence = evidenceFromEnv(env);
  const merged = Object.fromEntries(
    LIVE_CANARIES.map((canary) => [
      canary.key,
      String(envEvidence[canary.key] || fileEvidence[canary.key] || '').trim(),
    ]),
  );
  assertSafeEvidenceReferences(merged);
  return merged;
}

function quoteWindowsArg(value) {
  const raw = String(value);
  if (!/[ \t"]/u.test(raw)) return raw;
  return `"${raw.replace(/"/gu, '\\"')}"`;
}

function run(command, args, { allowFailure = false } = {}) {
  const spawnCommand = process.platform === 'win32' ? 'cmd.exe' : command;
  const spawnArgs =
    process.platform === 'win32'
      ? ['/d', '/s', '/c', [command, ...args.map(quoteWindowsArg)].join(' ')]
      : args;
  const result = spawnSync(spawnCommand, spawnArgs, {
    encoding: 'utf8',
  });
  if (result.status !== 0 && !allowFailure) {
    const stderr = String(result.stderr || '').trim();
    const stdout = String(result.stdout || '').trim();
    throw new Error(
      `${command} ${args.join(' ')} failed: ${stderr || stdout || `exit ${result.status}`}`,
    );
  }
  return {
    status: result.status ?? 1,
    stdout: String(result.stdout || ''),
    stderr: String(result.stderr || ''),
  };
}

function parseJsonOutput(result, fallback) {
  if (result.status !== 0) return fallback;
  const output = result.stdout.trim();
  if (!output) return fallback;
  return JSON.parse(output);
}

async function fetchStatus(url) {
  const response = await fetch(url, { redirect: 'manual' });
  return response.status;
}

function envMapFromDeployment(deployment) {
  const container = deployment?.spec?.template?.spec?.containers?.[0];
  const entries = container?.env || [];
  return Object.fromEntries(
    entries.map((entry) => {
      if (entry.valueFrom?.secretKeyRef) {
        const ref = entry.valueFrom.secretKeyRef;
        return [entry.name, `valueFrom:secretKeyRef/${ref.name || ''}/${ref.key || ''}`];
      }
      if (entry.valueFrom?.configMapKeyRef) {
        const ref = entry.valueFrom.configMapKeyRef;
        return [entry.name, `valueFrom:configMapKeyRef/${ref.name || ''}/${ref.key || ''}`];
      }
      if (entry.valueFrom) {
        return [entry.name, 'valueFrom'];
      }
      return [entry.name, entry.value || ''];
    }),
  );
}

function normalizeDeployments(items) {
  const result = {};
  for (const item of items || []) {
    result[item.metadata.name] = {
      desired: item.spec?.replicas ?? 0,
      updated: item.status?.updatedReplicas ?? 0,
      available: item.status?.availableReplicas ?? 0,
      ready: item.status?.readyReplicas ?? 0,
    };
  }
  return result;
}

function normalizeDeploymentImages(items) {
  const result = {};
  for (const item of items || []) {
    const container = item.spec?.template?.spec?.containers?.[0];
    result[item.metadata.name] = container?.image || '';
  }
  return result;
}

function parseHelmDeploymentImages(manifestText) {
  const result = {};
  const documents = String(manifestText || '').split(/^---\s*$/mu);
  for (const document of documents) {
    if (!/^kind:\s*Deployment\s*$/mu.test(document)) continue;
    const nameMatch = document.match(
      /^metadata:\s*\n(?:^[ \t].*\n)*?^[ \t]{2}name:\s*["']?([^"'\s]+)["']?\s*$/mu,
    );
    const imageMatch = document.match(/^[ \t]*image:\s*["']?([^"'\n]+)["']?\s*$/mu);
    if (!nameMatch || !imageMatch) continue;
    result[nameMatch[1]] = imageMatch[1].trim();
  }
  return result;
}

function parseHelmConfigMaps(manifestText, names = DEFAULTS.configMaps) {
  const wanted = new Set(names);
  const result = {};
  const documents = yaml.loadAll(String(manifestText || ''));
  for (const document of documents) {
    if (document?.kind !== 'ConfigMap') continue;
    const name = document.metadata?.name || '';
    if (!wanted.has(name)) continue;
    result[name] = Object.fromEntries(
      Object.entries(document.data || {}).map(([key, value]) => [key, String(value)]),
    );
  }
  return result;
}

function normalizeConfigMaps(items) {
  const result = {};
  for (const item of items || []) {
    result[item.metadata.name] = item.data || {};
  }
  return result;
}

function normalizeSecretVersionCount(secretVersionsJson) {
  if (!Array.isArray(secretVersionsJson)) return 0;
  return secretVersionsJson.filter((version) => version.state === 'ENABLED').length;
}

async function collectLiveSnapshot(options) {
  const deploymentsJson = parseJsonOutput(
    run('kubectl', [
      '-n',
      options.namespace,
      'get',
      'deploy',
      ...DEFAULTS.deployments,
      '-o',
      'json',
    ]),
    { items: [] },
  );
  const configMapsJson = parseJsonOutput(
    run('kubectl', [
      '-n',
      options.namespace,
      'get',
      'configmap',
      ...DEFAULTS.configMaps,
      '-o',
      'json',
    ]),
    { items: [] },
  );
  const helmStatus = run('helm', ['status', options.release, '-n', options.namespace], {
    allowFailure: true,
  });
  const helmManifest = run('helm', ['get', 'manifest', options.release, '-n', options.namespace], {
    allowFailure: true,
  });

  const secretVersions = {};
  for (const secretName of DEFAULTS.secrets) {
    const secretJson = parseJsonOutput(
      run(
        'gcloud',
        ['secrets', 'versions', 'list', secretName, '--project', options.project, '--format=json'],
        { allowFailure: true },
      ),
      [],
    );
    secretVersions[secretName] = normalizeSecretVersionCount(secretJson);
  }

  return {
    checkedAtUtc: new Date().toISOString(),
    helmStatusText: helmStatus.stdout,
    healthStatus: await fetchStatus(`${options.baseUrl}/api/healthz`),
    webhookPolicyStatus: await fetchStatus(
      `${options.baseUrl}/web-api/integrations/webhook-policy`,
    ),
    notificationRoutingStatus: await fetchStatus(
      `${options.baseUrl}/web-api/alerts/notification-routing`,
    ),
    reportRecipientsStatus: await fetchStatus(`${options.baseUrl}/web-api/reports/recipients`),
    serviceClientWatchlistSyncStatus: await fetchStatus(
      `${options.baseUrl}/web-api/service-clients/__live_safe_probe__/watchlist-sync`,
    ),
    serviceClientTopologySyncStatus: await fetchStatus(
      `${options.baseUrl}/web-api/service-clients/__live_safe_probe__/topology-sync`,
    ),
    deployments: normalizeDeployments(deploymentsJson.items),
    liveDeploymentImages: normalizeDeploymentImages(deploymentsJson.items),
    helmDeploymentImages: parseHelmDeploymentImages(helmManifest.stdout),
    configMaps: normalizeConfigMaps(configMapsJson.items),
    helmConfigMaps: parseHelmConfigMaps(helmManifest.stdout),
    envByDeployment: Object.fromEntries(
      (deploymentsJson.items || []).map((item) => [item.metadata.name, envMapFromDeployment(item)]),
    ),
    secretVersions,
    liveCanaryEvidence: mergeLiveCanaryEvidence({
      evidenceFilePath: options.evidenceFilePath,
      env: process.env,
    }),
  };
}

function addCheck(checks, ok, name, detail, severity = 'required') {
  checks.push({ ok, name, detail, severity });
}

function hasValue(data, key, expected) {
  return String(data?.[key] || '').trim() === expected;
}

function hasNonEmpty(data, key) {
  return String(data?.[key] || '').trim().length > 0;
}

function isProtectedStatus(status) {
  return [302, 303, 307, 308, 401, 403].includes(status);
}

function normalizeUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    parsed.hash = '';
    return parsed.toString().replace(/\/+$/u, '');
  } catch {
    return raw.replace(/\/+$/u, '');
  }
}

function listValues(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function isSafeExternalHttpsBaseUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    const hostname = parsed.hostname.trim().toLowerCase();
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.search || parsed.hash) return false;
    if (!hostname || hostname === 'localhost' || hostname.endsWith('.localhost')) return false;
    if (isIP(hostname)) return false;
    if (hostname.endsWith('.local') || hostname.endsWith('.internal')) return false;
    return true;
  } catch {
    return false;
  }
}

function urlListIncludes(list, expected) {
  const normalizedExpected = normalizeUrl(expected);
  return listValues(list).some((item) => normalizeUrl(item) === normalizedExpected);
}

function urlListOnlySafeExternalHttpsBases(list) {
  const values = listValues(list);
  return values.length > 0 && values.every((item) => isSafeExternalHttpsBaseUrl(item));
}

function stableConfigMapData(data) {
  return Object.fromEntries(
    Object.entries(data || {})
      .map(([key, value]) => [key, String(value)])
      .sort(([left], [right]) => left.localeCompare(right)),
  );
}

export function evaluateSnapshot(snapshot, options = {}) {
  const expected = {
    allowlistBaseUrl: options.allowlistBaseUrl || DEFAULTS.allowlistBaseUrl,
    forensicsCallbackBaseUrl: options.forensicsCallbackBaseUrl || DEFAULTS.forensicsCallbackBaseUrl,
    forensicsCallbackRouteRef:
      options.forensicsCallbackRouteRef || DEFAULTS.forensicsCallbackRouteRef,
    twilioWhatsAppFrom: options.twilioWhatsAppFrom || DEFAULTS.twilioWhatsAppFrom,
    requireLiveCanaries: Boolean(options.requireLiveCanaries),
    topologyWebhookMode: String(options.topologyWebhookMode || 'push')
      .trim()
      .toLowerCase(),
  };
  const checks = [];
  const pending = [];

  addCheck(
    checks,
    TOPOLOGY_WEBHOOK_MODES.has(expected.topologyWebhookMode),
    'topology webhook mode is valid',
    'VEYVIZ_TOPOLOGY_WEBHOOK_MODE must be push or no-push.',
  );

  addCheck(
    checks,
    /STATUS:\s+deployed/i.test(snapshot.helmStatusText || ''),
    'helm release deployed',
    'Helm release status must be deployed.',
  );
  addCheck(
    checks,
    snapshot.healthStatus === 200,
    'gateway health',
    'GET /api/healthz returns 200.',
  );
  addCheck(
    checks,
    isProtectedStatus(snapshot.webhookPolicyStatus),
    'webhook policy route is protected',
    'Anonymous access to /web-api/integrations/webhook-policy is redirected or rejected.',
  );
  addCheck(
    checks,
    isProtectedStatus(snapshot.notificationRoutingStatus),
    'alert notification routing route is protected',
    'Anonymous access to /web-api/alerts/notification-routing is redirected or rejected.',
  );
  addCheck(
    checks,
    isProtectedStatus(snapshot.reportRecipientsStatus),
    'report recipients route is protected',
    'Anonymous access to /web-api/reports/recipients is redirected or rejected.',
  );
  addCheck(
    checks,
    isProtectedStatus(snapshot.serviceClientWatchlistSyncStatus),
    'service-client watchlist sync route is protected',
    'Anonymous access to /web-api/service-clients/:clientId/watchlist-sync is redirected or rejected.',
  );
  addCheck(
    checks,
    isProtectedStatus(snapshot.serviceClientTopologySyncStatus),
    'service-client topology sync route is protected',
    'Anonymous access to /web-api/service-clients/:clientId/topology-sync is redirected or rejected.',
  );

  for (const deploymentName of DEFAULTS.deployments) {
    const deployment = snapshot.deployments?.[deploymentName] || {};
    addCheck(
      checks,
      deployment.desired > 0 &&
        deployment.available >= deployment.desired &&
        deployment.updated >= deployment.desired,
      `${deploymentName} ready`,
      `desired=${deployment.desired || 0} updated=${deployment.updated || 0} available=${
        deployment.available || 0
      }`,
    );
    const liveImage = String(snapshot.liveDeploymentImages?.[deploymentName] || '').trim();
    const helmImage = String(snapshot.helmDeploymentImages?.[deploymentName] || '').trim();
    addCheck(
      checks,
      Boolean(liveImage) && Boolean(helmImage) && liveImage === helmImage,
      `${deploymentName} image matches Helm release`,
      `live=${liveImage || '<missing>'} helm=${helmImage || '<missing>'}`,
    );
  }

  for (const configMapName of ['topology-service-config', 'integration-dispatcher-config']) {
    const data = snapshot.configMaps?.[configMapName] || {};
    for (const key of [
      'INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS',
      'TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS',
      'WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS',
    ]) {
      addCheck(
        checks,
        hasValue(data, key, expected.allowlistBaseUrl),
        `${configMapName} ${key}`,
        `Expected ${expected.allowlistBaseUrl}.`,
      );
      addCheck(
        checks,
        urlListOnlySafeExternalHttpsBases(data[key]),
        `${configMapName} ${key} safe external HTTPS bases`,
        `${key} must contain only HTTPS, credential-free, externally routable DNS base URLs.`,
      );
    }
  }

  for (const configMapName of DEFAULTS.configMaps) {
    const liveData = stableConfigMapData(snapshot.configMaps?.[configMapName] || {});
    const helmData = stableConfigMapData(snapshot.helmConfigMaps?.[configMapName] || {});
    addCheck(
      checks,
      JSON.stringify(liveData) === JSON.stringify(helmData),
      `${configMapName} matches Helm release`,
      `liveKeys=${Object.keys(liveData).length} helmKeys=${Object.keys(helmData).length}`,
    );
  }

  const alertsConfig = snapshot.configMaps?.['alerts-service-config'] || {};
  addCheck(
    checks,
    hasValue(alertsConfig, 'ALERTS_EMAIL_ENABLED', 'true'),
    'alerts email enabled',
    'ALERTS_EMAIL_ENABLED must be true.',
  );
  addCheck(
    checks,
    hasValue(alertsConfig, 'ALERTS_TWILIO_ENABLED', 'true'),
    'alerts Twilio enabled',
    'ALERTS_TWILIO_ENABLED must be true.',
  );
  addCheck(
    checks,
    hasValue(alertsConfig, 'ALERTS_NOTIFICATION_PROVIDER_MODE', 'live'),
    'alerts provider mode live',
    'ALERTS_NOTIFICATION_PROVIDER_MODE must be live.',
  );
  addCheck(
    checks,
    hasValue(alertsConfig, 'TWILIO_WHATSAPP_FROM', expected.twilioWhatsAppFrom),
    'alerts WhatsApp sender configured',
    `Expected ${expected.twilioWhatsAppFrom}.`,
  );
  for (const key of ['SMTP_HOST', 'SMTP_FROM', 'SMTP_USER', 'TWILIO_ACCOUNT_SID']) {
    addCheck(
      checks,
      hasNonEmpty(alertsConfig, key),
      `alerts ${key} present`,
      `${key} is configured.`,
    );
  }

  const reportsConfig = snapshot.configMaps?.['reports-service-config'] || {};
  addCheck(
    checks,
    hasValue(reportsConfig, 'REPORT_EMAIL_ENABLED', 'true'),
    'reports email enabled',
    'REPORT_EMAIL_ENABLED must be true.',
  );
  for (const key of ['SMTP_HOST', 'SMTP_FROM']) {
    addCheck(
      checks,
      hasNonEmpty(reportsConfig, key),
      `reports ${key} present`,
      `${key} is configured.`,
    );
  }

  const alertsEnv = snapshot.envByDeployment?.['alerts-service'] || {};
  for (const key of ['SMTP_PASSWORD_FILE', 'TWILIO_AUTH_TOKEN_FILE']) {
    addCheck(checks, hasNonEmpty(alertsEnv, key), `alerts ${key} mounted`, `${key} env exists.`);
  }
  const reportsEnv = snapshot.envByDeployment?.['reports-service'] || {};
  for (const key of ['SMTP_USER_FILE', 'SMTP_PASS_FILE']) {
    addCheck(checks, hasNonEmpty(reportsEnv, key), `reports ${key} mounted`, `${key} env exists.`);
  }

  const forensicsConfig = snapshot.configMaps?.['forensics-service-config'] || {};
  const forensicsEnv = snapshot.envByDeployment?.['forensics-service'] || {};
  const forensicsEnabled = hasValue(forensicsConfig, 'FORENSICS_PROCESSOR_ENABLED', 'true');

  for (const secretName of DEFAULTS.secrets) {
    if (
      secretName === 'vevyiz-tenants-premium-cell-forensics-processor-bearer-token' &&
      !forensicsEnabled
    ) {
      continue;
    }
    const enabledCount = snapshot.secretVersions?.[secretName] || 0;
    addCheck(
      checks,
      enabledCount > 0,
      `${secretName} has enabled version`,
      `enabledVersions=${enabledCount}`,
    );
  }

  addCheck(
    checks,
    hasValue(
      forensicsConfig,
      'FORENSICS_PROCESSOR_CALLBACK_BASE_URL',
      expected.forensicsCallbackBaseUrl,
    ) &&
      hasValue(forensicsConfig, 'FORENSICS_CALLBACK_ROUTE_REF', expected.forensicsCallbackRouteRef),
    'forensics callback route configured',
    `Expected ${expected.forensicsCallbackBaseUrl}${expected.forensicsCallbackRouteRef}.`,
  );
  if (!forensicsEnabled) {
    pending.push({
      name: 'Forensics processor activation',
      detail:
        'FORENSICS_PROCESSOR_ENABLED is false. Configure real processor base URL, allowlist, token, and real callback service-client id before processor-backed forensics can be production-active.',
    });
    if (expected.requireLiveCanaries) {
      addCheck(
        checks,
        false,
        'forensics processor activation',
        'FORENSICS_PROCESSOR_ENABLED must be true before strict live-canary approval.',
        'live-canary',
      );
    }
  } else {
    const processorBaseUrl = forensicsConfig.FORENSICS_PROCESSOR_BASE_URL;
    const processorAllowlist = forensicsConfig.FORENSICS_ALLOWED_PROCESSOR_BASE_URLS;
    const callbackClientId = forensicsConfig.FORENSICS_CALLBACK_CLIENT_ID;
    addCheck(
      checks,
      isSafeExternalHttpsBaseUrl(processorBaseUrl),
      'forensics processor base URL safe',
      'FORENSICS_PROCESSOR_BASE_URL must be HTTPS, credential-free, and externally routable.',
    );
    addCheck(
      checks,
      hasNonEmpty(forensicsConfig, 'FORENSICS_ALLOWED_PROCESSOR_BASE_URLS') &&
        urlListIncludes(processorAllowlist, processorBaseUrl),
      'forensics processor allowlist',
      'FORENSICS_ALLOWED_PROCESSOR_BASE_URLS must include FORENSICS_PROCESSOR_BASE_URL exactly.',
    );
    addCheck(
      checks,
      hasNonEmpty(forensicsConfig, 'FORENSICS_ALLOWED_SOURCE_HOSTS'),
      'forensics approved source hosts',
      'FORENSICS_ALLOWED_SOURCE_HOSTS must be configured before processor-backed forensics is enabled.',
    );
    addCheck(
      checks,
      hasNonEmpty(forensicsConfig, 'FORENSICS_CALLBACK_CLIENT_ID') &&
        !isPlaceholderProductionIdentifier(callbackClientId),
      'forensics callback client id concrete',
      'FORENSICS_CALLBACK_CLIENT_ID must be a real registered service-client id, not pending-forensics-processor or any other placeholder.',
    );
    addCheck(
      checks,
      hasNonEmpty(forensicsEnv, 'FORENSICS_PROCESSOR_BEARER_TOKEN') ||
        hasNonEmpty(forensicsEnv, 'FORENSICS_PROCESSOR_BEARER_TOKEN_FILE'),
      'forensics processor token source',
      'Forensics deployment must have a Secret-backed FORENSICS_PROCESSOR_BEARER_TOKEN or file-backed FORENSICS_PROCESSOR_BEARER_TOKEN_FILE source.',
    );
  }

  const liveCanaries = LIVE_CANARIES.filter(
    (canary) => !(canary.key === 'topologyWebhook' && expected.topologyWebhookMode === 'no-push'),
  );
  if (expected.topologyWebhookMode === 'no-push') {
    addCheck(
      checks,
      true,
      'topology webhook delivery not required',
      'VEYVIZ_TOPOLOGY_WEBHOOK_MODE=no-push records that topology uses snapshot/delta pull instead of webhook delivery.',
    );
  }

  for (const canary of liveCanaries) {
    const evidence = String(snapshot.liveCanaryEvidence?.[canary.key] || '').trim();
    if (!evidence) {
      pending.push({
        name: canary.label,
        detail: `Set ${canary.env} to an evidence URL, ticket ID, or log reference after the live canary passes.`,
      });
      if (expected.requireLiveCanaries) {
        addCheck(
          checks,
          false,
          `${canary.label} evidence`,
          `Missing ${canary.env}.`,
          'live-canary',
        );
      }
    } else {
      addCheck(checks, true, `${canary.label} evidence`, `Evidence recorded: ${evidence}`);
    }
  }

  const failed = checks.filter((check) => !check.ok);
  return {
    ok: failed.length === 0,
    checks,
    failed,
    pending,
  };
}

function printResult(result, options) {
  const payload = {
    suite: 'vendor-integration-live-safe',
    ok: result.ok,
    checks: result.checks,
    pending: result.pending,
  };
  if (options.json) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }

  for (const check of result.checks) {
    console.log(`${check.ok ? 'PASS' : 'FAIL'} ${check.name} - ${check.detail}`);
  }
  for (const item of result.pending) {
    console.log(`PENDING ${item.name} - ${item.detail}`);
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const snapshot = await collectLiveSnapshot(options);
  const result = evaluateSnapshot(snapshot, options);
  printResult(result, options);
  if (!result.ok) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`vendor-integration-live-safe-check FAILED: ${error.message}`);
    process.exit(1);
  });
}
