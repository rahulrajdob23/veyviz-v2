import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const DEFAULTS = {
  tenantId: 'kgf-studio',
  processorBaseUrl: 'https://kgfaiservices.veyviz.com/api',
  allowedProcessorBaseUrls: ['https://kgfaiservices.veyviz.com/api'],
  callbackBaseUrl: 'https://hubingest.veyviz.com',
  callbackRouteRef: '/ingest-api/api/forensics/callbacks/search-results',
  callbackClientId: 'kgf-studio-ai-service',
  bearerToken: 'mock-forensics-processor-token-do-not-leak',
  approvedSourceHosts: ['hub.veyviz.com', 'storage.googleapis.com'],
};

function addCheck(checks, ok, name, detail) {
  checks.push({ ok, name, detail });
}

function normalizeBaseUrl(value) {
  const parsed = new URL(value);
  parsed.pathname = parsed.pathname.replace(/\/+$/, '');
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString().replace(/\/$/, '');
}

function buildProcessorRequest(config) {
  const tenantId = String(config.tenantId ?? '').trim();
  const processorBaseUrl = normalizeBaseUrl(config.processorBaseUrl);
  const callbackUrl = new URL(config.callbackRouteRef, config.callbackBaseUrl).toString();
  const body = {
    searchId: 'search-canary-1',
    taskId: 'search-canary-1:person-canary-1:task-canary-1',
    tenantId,
    requestId: 'forensics-processor-mock-canary',
    callbackUrl,
    source: {
      type: 'approvedUrl',
      url: 'https://hub.veyviz.com/api/forensics/approved-media/canary.mp4',
      cameraId: 'cam-01',
      siteId: 'full-screen-cinemas-ground',
    },
    person: {
      personId: 'person-canary-1',
      personName: 'Canary Person',
      faceUrl: 'https://hub.veyviz.com/api/watchlist/faces/person-canary-1.jpg',
    },
  };

  return {
    url: new URL('/api/forensics/searches', `${processorBaseUrl}/`).toString(),
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: config.bearerToken ? 'Bearer <redacted>' : undefined,
      'x-veyviz-tenant-id': tenantId,
    },
    body,
    redirect: 'error',
    timeoutMs: 15000,
  };
}

function isSafeExternalHttpsBaseUrl(value) {
  try {
    const parsed = new URL(value);
    return (
      parsed.protocol === 'https:' &&
      !parsed.username &&
      !parsed.password &&
      parsed.hostname &&
      parsed.hostname !== 'localhost' &&
      !parsed.hostname.endsWith('.localhost')
    );
  } catch {
    return false;
  }
}

function isPlaceholderIdentifier(value) {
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

function checkSourceContracts(checks) {
  const adapterSource = readFileSync(
    'services/forensics/src/services/processor-adapter.service.ts',
    'utf8',
  );
  const controllerSource = readFileSync(
    'services/api-gateway/src/api/forensics/forensics.controller.ts',
    'utf8',
  );
  const serviceSource = readFileSync(
    'services/api-gateway/src/api/forensics/forensics.service.ts',
    'utf8',
  );
  const guardSource = readFileSync(
    'services/api-gateway/src/api/forensics/client-principal.guard.ts',
    'utf8',
  );
  const helmSource = readFileSync('deploy/helm/veyviz-hub/templates/runtime-bundle.yaml', 'utf8');

  addCheck(
    checks,
    adapterSource.includes('FORENSICS_ALLOWED_PROCESSOR_BASE_URLS') &&
      adapterSource.includes('assertAllowedOutboundUrl') &&
      adapterSource.includes("redirect: requestInit.redirect ?? 'error'"),
    'processor outbound allowlist source guard',
    'Forensics adapter must enforce allowed processor URLs and refuse redirects.',
  );
  addCheck(
    checks,
    adapterSource.includes("'x-veyviz-tenant-id'") &&
      adapterSource.includes('FORENSICS_PROCESSOR_BEARER_TOKEN_FILE'),
    'processor outbound auth source guard',
    'Forensics adapter must send tenant header and support Secret-file bearer token.',
  );
  addCheck(
    checks,
    controllerSource.includes("@Post('callbacks/search-results')") &&
      controllerSource.includes('ForensicsClientPrincipalGuard'),
    'callback receiver route guard',
    'Callback receiver must use the guarded search-results route.',
  );
  addCheck(
    checks,
    guardSource.includes("principalType !== 'client'") &&
      guardSource.includes('forensics callbacks require a client principal'),
    'callback receiver client principal guard',
    'Callback receiver must require a service-client principal.',
  );
  addCheck(
    checks,
    serviceSource.includes('FORENSICS_CALLBACK_CLIENT_ID') &&
      serviceSource.includes('unexpected callback client identity') &&
      serviceSource.includes('forensics.callback.write'),
    'callback receiver expected client guard',
    'Callback receiver must match the configured callback client id and audit writes.',
  );
  addCheck(
    checks,
    helmSource.includes('FORENSICS_PROCESSOR_BEARER_TOKEN') &&
      helmSource.includes('FORENSICS_CALLBACK_ROUTE_REF') &&
      helmSource.includes('forensics-processor-bearer-token'),
    'forensics Helm secret and callback wiring',
    'Helm runtime must render callback route and processor bearer token secret wiring.',
  );
}

export function runForensicsProcessorMockCanary(options = {}) {
  const config = { ...DEFAULTS, ...options };
  const checks = [];
  const request = buildProcessorRequest(config);
  const allowedBases = config.allowedProcessorBaseUrls.map(normalizeBaseUrl);
  const processorBase = normalizeBaseUrl(config.processorBaseUrl);
  const serialized = JSON.stringify(request);

  addCheck(
    checks,
    isSafeExternalHttpsBaseUrl(config.processorBaseUrl),
    'processor base URL safe',
    'Processor base URL must be HTTPS, credential-free, and externally routable.',
  );
  addCheck(
    checks,
    allowedBases.includes(processorBase),
    'processor base URL allowlisted',
    'FORENSICS_ALLOWED_PROCESSOR_BASE_URLS must include FORENSICS_PROCESSOR_BASE_URL.',
  );
  addCheck(
    checks,
    request.method === 'POST' && request.url.endsWith('/api/forensics/searches'),
    'processor request method and path',
    'Forensics processor submission must POST to /api/forensics/searches.',
  );
  addCheck(
    checks,
    request.redirect === 'error',
    'processor request redirect mode',
    'Forensics processor submission must refuse redirects.',
  );
  addCheck(
    checks,
    request.headers['x-veyviz-tenant-id'] === config.tenantId && Boolean(config.tenantId),
    'processor request tenant header',
    'Processor request must include a non-empty X-Veyviz-Tenant-Id.',
  );
  addCheck(
    checks,
    request.body.tenantId === config.tenantId && Boolean(config.tenantId),
    'processor request body tenant',
    'Processor request body tenantId must match the tenant header.',
  );
  addCheck(
    checks,
    request.body.callbackUrl ===
      'https://hubingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results',
    'processor request callback URL',
    'Processor callbackUrl must use the trusted ingest edge callback receiver.',
  );
  addCheck(
    checks,
    request.headers.authorization === 'Bearer <redacted>',
    'processor bearer token redacted in evidence',
    'Mock evidence should prove bearer usage without exposing the bearer token.',
  );
  addCheck(
    checks,
    !serialized.includes(config.bearerToken),
    'processor bearer token not leaked',
    'Forensics mock request evidence must not expose bearer token material.',
  );
  addCheck(
    checks,
    Array.isArray(config.approvedSourceHosts) && config.approvedSourceHosts.length > 0,
    'approved source hosts configured',
    'FORENSICS_ALLOWED_SOURCE_HOSTS must be configured before processor-backed forensics is enabled.',
  );
  addCheck(
    checks,
    Boolean(String(config.callbackClientId || '').trim()) &&
      !isPlaceholderIdentifier(config.callbackClientId),
    'callback client id concrete',
    'FORENSICS_CALLBACK_CLIENT_ID must name a real registered service-client allowed to send callbacks, not a placeholder.',
  );
  checkSourceContracts(checks);

  const failed = checks.filter((check) => !check.ok);
  return {
    suite: 'forensics-processor-mock-canary',
    ok: failed.length === 0,
    checks,
    failed,
  };
}

function parseArgs(argv) {
  const options = { json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--json') options.json = true;
    if (arg === '--tenant-id') options.tenantId = argv[++index];
    if (arg === '--processor-base-url') options.processorBaseUrl = argv[++index];
    if (arg === '--callback-base-url') options.callbackBaseUrl = argv[++index];
  }
  return options;
}

function printResult(result, options) {
  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  for (const check of result.checks) {
    console.log(`${check.ok ? 'PASS' : 'FAIL'} ${check.name} - ${check.detail}`);
  }
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const result = runForensicsProcessorMockCanary(options);
  printResult(result, options);
  if (!result.ok) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
