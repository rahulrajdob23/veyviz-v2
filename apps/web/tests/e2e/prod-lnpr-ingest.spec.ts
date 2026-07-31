import { expect, request as playwrightRequest, test, type Page } from '@playwright/test';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const ADMIN_USERNAME = process.env.E2E_PROD_ADMIN_USERNAME;
const ADMIN_PASSWORD = process.env.E2E_PROD_ADMIN_PASSWORD;
const DEFAULT_TENANT = process.env.E2E_DEFAULT_TENANT ?? 'veyviz-prod';
const BASE_URL = (process.env.E2E_WEB_BASE_URL ?? 'https://hub.veyviz.com').replace(/\/$/, '');
const INGEST_BASE = (process.env.E2E_INGEST_BASE_URL ?? 'https://hubingest.veyviz.com').replace(
  /\/$/,
  '',
);
const REQUIRE_MUTATION = process.env.E2E_PROD_MUTATION_TESTS === '1';

const REPO_ROOT = path.resolve(__dirname, '../../../..');
const WEB_APP_ROOT = path.resolve(REPO_ROOT, 'apps/web');
const PROD_AUTH_BOOTSTRAP = path.join(
  WEB_APP_ROOT,
  'tests',
  'e2e',
  'helpers',
  'prod-auth-bootstrap.cjs',
);

type ApiResponse<T = unknown> = {
  status: number;
  body: T | null;
  text: string;
};

function assertProdCreds(username: string | undefined, password: string | undefined) {
  expect(username, 'Missing E2E_PROD_ADMIN_USERNAME').toBeTruthy();
  expect(password, 'Missing E2E_PROD_ADMIN_PASSWORD').toBeTruthy();
  expect(REQUIRE_MUTATION, 'Set E2E_PROD_MUTATION_TESTS=1 for live ingest mutation proof').toBe(
    true,
  );
}

async function readSession(page: Page) {
  return page.evaluate(async () => {
    const response = await fetch('/api/auth/session', { credentials: 'include' });
    return response.json();
  });
}

async function ensureLegalAccepted(page: Page) {
  const status = await apiRequest<{ productAccessAllowed?: boolean }>(page, '/web-api/legal/me');
  expect(status.status, status.text).toBe(200);
  if (status.body?.productAccessAllowed === true) {
    return;
  }

  const accepted = await apiRequest(page, '/web-api/legal/accept', 'POST');
  expect(accepted.status, accepted.text).toBeLessThan(300);

  await expect
    .poll(
      async () => {
        const nextStatus = await apiRequest<{ productAccessAllowed?: boolean }>(
          page,
          '/web-api/legal/me',
        );
        return nextStatus.status === 200 && nextStatus.body?.productAccessAllowed === true;
      },
      { timeout: 30_000 },
    )
    .toBeTruthy();
}

async function signIn(page: Page, username: string, password: string) {
  const { stdout } = await execFileAsync('node', [PROD_AUTH_BOOTSTRAP], {
    cwd: WEB_APP_ROOT,
    timeout: 240_000,
    maxBuffer: 8 * 1024 * 1024,
    env: {
      ...process.env,
      E2E_WEB_BASE_URL: BASE_URL,
      E2E_IGNORE_HTTPS_ERRORS: process.env.E2E_IGNORE_HTTPS_ERRORS ?? '1',
      E2E_DEFAULT_TENANT: DEFAULT_TENANT,
      E2E_PROD_ADMIN_USERNAME: '',
      E2E_PROD_ADMIN_PASSWORD: '',
      E2E_PROD_USERNAME: username,
      E2E_PROD_PASSWORD: password,
    },
  });

  const cookies = JSON.parse(stdout) as Array<{
    name: string;
    value: string;
    domain?: string;
    path?: string;
    expires?: number;
    httpOnly?: boolean;
    secure?: boolean;
    sameSite?: 'Strict' | 'Lax' | 'None';
  }>;

  await page.context().addCookies(cookies);
  await page.goto('/en', { waitUntil: 'domcontentloaded' });
  await expect
    .poll(
      async () => {
        try {
          const session = await readSession(page);
          return Boolean(session.roles || session.permissions || session.scopedPermissions);
        } catch {
          return false;
        }
      },
      { timeout: 30_000 },
    )
    .toBeTruthy();
  await ensureLegalAccepted(page);
}

async function apiRequest<T = unknown>(
  page: Page,
  requestPath: string,
  method = 'GET',
  body?: Record<string, unknown>,
): Promise<ApiResponse<T>> {
  const response = await page.context().request.fetch(new URL(requestPath, BASE_URL).toString(), {
    method,
    headers: {
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    data: body,
  });
  const text = await response.text();
  let parsed: T | null = null;
  try {
    parsed = text ? (JSON.parse(text) as T) : null;
  } catch {
    parsed = null;
  }
  return { status: response.status(), body: parsed, text };
}

function expectOk(response: ApiResponse, label: string) {
  expect(response.status, `${label} failed: ${response.text.slice(0, 300)}`).toBeGreaterThanOrEqual(
    200,
  );
  expect(response.status, `${label} failed: ${response.text.slice(0, 300)}`).toBeLessThan(300);
}

function unwrapRecord<T extends Record<string, unknown>>(payload: unknown): T {
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const obj = payload as Record<string, unknown>;
    const nested = obj.data;
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
      return nested as T;
    }
    return obj as T;
  }
  throw new Error('Expected object payload');
}

function extractRows(payload: unknown): Array<Record<string, unknown>> {
  const obj = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const rows = Array.isArray(obj.data) ? obj.data : Array.isArray(obj.items) ? obj.items : [];
  return rows.filter(
    (row): row is Record<string, unknown> => row !== null && typeof row === 'object',
  );
}

function resolveOpenSsl() {
  const configured = process.env.E2E_OPENSSL_PATH?.trim();
  if (configured) {
    return configured;
  }

  if (process.platform === 'win32') {
    const candidates = [
      'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
      'C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe',
      'C:\\Program Files\\OpenSSL-Win64\\bin\\openssl.exe',
      'C:\\Program Files\\OpenSSL-Win32\\bin\\openssl.exe',
    ];
    const match = candidates.find((candidate) => existsSync(candidate));
    if (match) {
      return match;
    }
  }

  return 'openssl';
}

async function createCsr(tempRoot: string, clientId: string) {
  const keyPath = path.join(tempRoot, 'service-client.key');
  const csrPath = path.join(tempRoot, 'service-client.csr');
  await execFileAsync(
    resolveOpenSsl(),
    [
      'req',
      '-new',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      keyPath,
      '-out',
      csrPath,
      '-subj',
      `/CN=${clientId}`,
    ],
    { timeout: 60_000, maxBuffer: 1024 * 1024 },
  );
  return {
    keyPath,
    csr: readFileSync(csrPath, 'utf8'),
  };
}

async function postJsonWithNodeHttps(input: {
  url: string;
  payload: string;
  cert?: string;
  key?: string;
}) {
  const target = new URL(input.url);
  return new Promise<{ statusCode: number; body: string }>((resolve, reject) => {
    const request = https.request(
      target,
      {
        method: 'POST',
        cert: input.cert,
        key: input.key,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(input.payload),
        },
        timeout: 30_000,
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        response.on('end', () => {
          resolve({
            statusCode: response.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );

    request.on('timeout', () => {
      request.destroy(new Error('mTLS ingest request timed out'));
    });
    request.on('error', reject);
    request.end(input.payload);
  });
}

async function expectIngestRejectsWithoutClientCert(payloadPath: string, ingestUrl: string) {
  let rejected = false;
  let statusText = '';
  try {
    const result = await postJsonWithNodeHttps({
      url: ingestUrl,
      payload: readFileSync(payloadPath, 'utf8'),
    });
    statusText = String(result.statusCode);
    rejected = !/^2\d\d$/.test(statusText);
  } catch {
    rejected = true;
  }
  expect(rejected, `ingest accepted request without client cert, status=${statusText}`).toBe(true);
}

async function postRecognitionWithClientCert(input: {
  certPath: string;
  keyPath: string;
  payloadPath: string;
  ingestUrl: string;
}) {
  const responsePath = path.join(path.dirname(input.payloadPath), 'ingest-response.json');
  const result = await postJsonWithNodeHttps({
    url: input.ingestUrl,
    payload: readFileSync(input.payloadPath, 'utf8'),
    cert: readFileSync(input.certPath, 'utf8'),
    key: readFileSync(input.keyPath, 'utf8'),
  });
  writeFileSync(responsePath, result.body, 'utf8');
  expect(String(result.statusCode), result.body.slice(0, 500)).toMatch(/^2\d\d$/);
  return result.body ? (JSON.parse(result.body) as Record<string, unknown>) : {};
}

test.describe('production service-client LNPR ingest proof', () => {
  test.setTimeout(300_000);

  test('bootstraps service-client cert and ingests LPR recognition through strict mTLS', async ({
    page,
  }) => {
    assertProdCreds(ADMIN_USERNAME, ADMIN_PASSWORD);
    await signIn(page, ADMIN_USERNAME!, ADMIN_PASSWORD!);

    const runId = Date.now();
    const siteId = `e2e-lnpr-site-${runId}`;
    const agentId = `e2e-lnpr-agent-${runId}`;
    const zoneId = `e2e-lnpr-zone-${runId}`;
    const cameraId = `e2e-lnpr-cam-${runId}`;
    const clientId = `e2e-lnpr-client-${runId}`;
    const plateText = `VV${String(runId).slice(-6)}`;

    expectOk(
      await apiRequest(page, '/web-api/sites', 'POST', {
        id: siteId,
        name: 'E2E LNPR Site',
      }),
      'site create',
    );
    expectOk(
      await apiRequest(page, '/web-api/agents/register', 'POST', {
        id: agentId,
        name: 'E2E LNPR Agent',
        siteId,
        lastSeen: Date.now(),
      }),
      'agent create',
    );
    expectOk(
      await apiRequest(page, '/web-api/zones', 'POST', {
        id: zoneId,
        floorId: agentId,
        name: 'E2E LNPR Zone',
        bounds: { x: 0.1, y: 0.1, width: 0.35, height: 0.35 },
      }),
      'zone create',
    );
    expectOk(
      await apiRequest(page, '/web-api/cameras/register', 'POST', {
        id: cameraId,
        agentId,
        cameraId,
        siteId,
        zoneId,
        name: 'E2E LNPR Camera',
        labels: ['e2e', 'lnpr'],
        permitted: true,
        rtspUrl: 'rtsp://example.invalid/e2e-lnpr',
        health: { status: 'healthy', lastStreamUp: Date.now() },
        lnprEnabled: true,
        gateControlEnabled: true,
        lprFlowRole: 'entry',
      }),
      'camera create',
    );
    expectOk(
      await apiRequest(page, '/web-api/service-clients', 'POST', {
        clientId,
        displayName: 'E2E LNPR service client',
        vendor: 'Veyviz E2E',
        owner: 'Veyviz QA',
        contactEmail: 'e2e-lnpr@veyviz.test',
        environment: 'production-proof',
        requestedPurposes: ['lpr_recognitions_ingest', 'self_cert_rotation'],
      }),
      'service client create',
    );
    const tokenResponse = await apiRequest<Record<string, unknown>>(
      page,
      '/web-api/service-clients/bootstrap-token',
      'POST',
      {
        clientId,
        ttlMinutes: 10,
      },
    );
    expectOk(tokenResponse, 'bootstrap token issue');
    const bootstrap = unwrapRecord<Record<string, unknown>>(tokenResponse.body);
    expect(bootstrap.bootstrapEndpoint).toBe(`${BASE_URL}/api/service-clients/bootstrap-cert`);
    expect(bootstrap.lprRecognitionsIngestEndpoint).toBe(
      `${INGEST_BASE}/ingest-api/api/lpr/recognitions`,
    );
    expect(bootstrap.aiRuleMeasurementsIngestEndpoint).toBe(
      `${INGEST_BASE}/ingest-api/api/topology/ai-rule-measurements`,
    );

    const tempRoot = mkdtempSync(path.join(tmpdir(), 'veyviz-lnpr-ingest-'));
    try {
      const { keyPath, csr } = await createCsr(tempRoot, clientId);
      const bootstrapContext = await playwrightRequest.newContext({
        ignoreHTTPSErrors: process.env.E2E_IGNORE_HTTPS_ERRORS === '1',
      });
      const certResponse = await bootstrapContext.post(String(bootstrap.bootstrapEndpoint), {
        data: {
          clientId,
          tenantId: DEFAULT_TENANT,
          bootstrapToken: bootstrap.bootstrapToken,
          csr,
        },
      });
      const certText = await certResponse.text();
      expect(certResponse.status(), certText).toBeGreaterThanOrEqual(200);
      expect(certResponse.status(), certText).toBeLessThan(300);
      const certPayload = unwrapRecord<Record<string, unknown>>(JSON.parse(certText));
      const certificatePem = String(certPayload.certificatePem ?? '');
      const chain = Array.isArray(certPayload.certificateChainPem)
        ? certPayload.certificateChainPem.map(String)
        : [];
      expect(certificatePem).toContain('BEGIN CERTIFICATE');
      expect(chain.join('\n')).toContain('BEGIN CERTIFICATE');

      const certPath = path.join(tempRoot, 'service-client-chain.pem');
      writeFileSync(certPath, [certificatePem, ...chain].join('\n'), 'utf8');

      const recognition = {
        timestamp: Date.now(),
        camera: { id: cameraId, name: 'E2E LNPR Camera' },
        agent: { id: agentId, name: 'E2E LNPR Agent' },
        zone: { id: zoneId, name: 'E2E LNPR Zone' },
        plate: { text: plateText, confidence: 0.97 },
        snapshot: {
          publicUrl: `${BASE_URL}/favicon.ico`,
          bucket: 'veyviz-prod-reports',
          objectKey: `e2e/lnpr/${plateText}.jpg`,
        },
        bbox: { x: 0.12, y: 0.18, width: 0.42, height: 0.16 },
        recording: {
          publicUrl: `${BASE_URL}/favicon.ico`,
          bucket: 'veyviz-prod-recordings',
          objectKey: `e2e/lnpr/${plateText}.mp4`,
          durationSeconds: 12,
          mimeType: 'video/mp4',
        },
      };
      const payloadPath = path.join(tempRoot, 'recognition.json');
      writeFileSync(payloadPath, JSON.stringify(recognition), 'utf8');
      const ingestUrl = `${INGEST_BASE}/ingest-api/api/lpr/recognitions`;

      await expectIngestRejectsWithoutClientCert(payloadPath, ingestUrl);
      const ingestResponse = await postRecognitionWithClientCert({
        certPath,
        keyPath,
        payloadPath,
        ingestUrl,
      });
      const materialized = unwrapRecord<Record<string, unknown>>(ingestResponse.materialized);
      expect(
        materialized.materialized,
        `native LPR accepted but did not materialize recognition: ${JSON.stringify(materialized)}`,
      ).toBe(true);

      await expect
        .poll(
          async () => {
            const response = await apiRequest(
              page,
              `/web-api/analytics/lpr-visit-sessions?plateText=${encodeURIComponent(
                plateText,
              )}&limit=10`,
            );
            if (response.status !== 200) {
              return `status:${response.status}`;
            }
            const rows = extractRows(response.body);
            return rows.some((row) => JSON.stringify(row).includes(plateText))
              ? 'found'
              : `rows:${rows.length}`;
          },
          { timeout: 90_000 },
        )
        .toBe('found');

      await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });
      await page.getByPlaceholder('Search plate number').fill(plateText);
      await expect(page.getByText(plateText).first()).toBeVisible({ timeout: 60_000 });
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});
