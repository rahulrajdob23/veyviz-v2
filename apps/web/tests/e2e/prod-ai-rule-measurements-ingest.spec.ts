import { expect, request as playwrightRequest, test, type Page } from '@playwright/test';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
const DUMMY_HASH = 'sha256:0000000000000000000000000000000000000000000000000000000000000000';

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

type AiRuleCriteriaResult = {
  criteriaHash: string;
  criteriaRevisionId: string;
  ruleId: string;
  geometryId: string;
  intent: string;
};

function assertProdCreds(username: string | undefined, password: string | undefined) {
  expect(username, 'Missing E2E_PROD_ADMIN_USERNAME').toBeTruthy();
  expect(password, 'Missing E2E_PROD_ADMIN_PASSWORD').toBeTruthy();
  expect(
    REQUIRE_MUTATION,
    'Set E2E_PROD_MUTATION_TESTS=1 for the live AI-rule callback canary',
  ).toBe(true);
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
  const health = await page.goto('/api/healthz', { waitUntil: 'load' });
  expect(health?.status()).toBe(200);
  await ensureLegalAccepted(page);
}

async function apiRequest<T = unknown>(
  page: Page,
  requestPath: string,
  method = 'GET',
  body?: Record<string, unknown>,
): Promise<ApiResponse<T>> {
  return page.evaluate(
    async ({ requestPath: path, method: requestMethod, body: requestBody }) => {
      const response = await fetch(path, {
        method: requestMethod,
        credentials: 'include',
        headers: {
          Accept: 'application/json',
          ...(requestBody ? { 'Content-Type': 'application/json' } : {}),
        },
        body: requestBody ? JSON.stringify(requestBody) : undefined,
      });
      const text = await response.text();
      let parsed: T | null = null;
      try {
        parsed = text ? (JSON.parse(text) as T) : null;
      } catch {
        parsed = null;
      }
      return { status: response.status, body: parsed, text };
    },
    { requestPath, method, body },
  );
}

function expectOk(response: ApiResponse, label: string) {
  expect(response.status, `${label} failed: ${response.text.slice(0, 500)}`).toBeGreaterThanOrEqual(
    200,
  );
  expect(response.status, `${label} failed: ${response.text.slice(0, 500)}`).toBeLessThan(300);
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
  label?: string;
  timeoutMs?: number;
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
        timeout: input.timeoutMs ?? 30_000,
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
      const label = input.label ? ` (${input.label})` : '';
      request.destroy(new Error(`mTLS ingest request timed out${label}: ${target.pathname}`));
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
      label: 'without-client-cert',
      timeoutMs: 8_000,
    });
    statusText = String(result.statusCode);
    rejected = !/^2\d\d$/.test(statusText);
  } catch {
    rejected = true;
  }
  expect(
    rejected,
    `AI-rule ingest accepted request without client cert, status=${statusText}`,
  ).toBe(true);
}

async function postWithClientCert(input: {
  certPath: string;
  keyPath: string;
  payloadPath: string;
  url: string;
}) {
  const responsePath = path.join(
    path.dirname(input.payloadPath),
    `${path.basename(input.payloadPath)}.response.json`,
  );
  const result = await postJsonWithNodeHttps({
    url: input.url,
    payload: readFileSync(input.payloadPath, 'utf8'),
    cert: readFileSync(input.certPath, 'utf8'),
    key: readFileSync(input.keyPath, 'utf8'),
    label: path.basename(input.payloadPath),
  });
  writeFileSync(responsePath, result.body, 'utf8');
  expect(String(result.statusCode), result.body.slice(0, 500)).toMatch(/^2\d\d$/);
  return result.body ? unwrapRecord<Record<string, unknown>>(JSON.parse(result.body)) : {};
}

function buildCalibrationDraft(runId: number) {
  return {
    schemaVersion: '1',
    frame: {
      streamVariant: 'hd_ai',
      width: 1920,
      height: 1080,
      rotationDegrees: 0,
      mirrored: false,
      capturedAt: new Date().toISOString(),
      frameHash: `e2e-ai-rule-frame-${runId}`,
    },
    entranceLines: [
      {
        id: 'line_lpr_gate_canary',
        name: 'AI canary LPR gate',
        enabled: true,
        lineType: 'lpr_gate',
        enterFrom: 'bottom',
        isMallEntry: true,
        points: [
          { x: 0.15, y: 0.78 },
          { x: 0.85, y: 0.78 },
        ],
        rule: {
          ruleId: 'rule_lpr_gate_canary',
          intent: 'lpr_gate',
          objectClass: 'vehicle',
          gateDirection: 'entry',
        },
      },
    ],
    perimeterPolygons: [
      {
        id: 'poly_queue_canary',
        name: 'AI canary queue',
        enabled: true,
        areaType: 'queue',
        isCommonArea: true,
        points: [
          { x: 0.2, y: 0.2 },
          { x: 0.48, y: 0.2 },
          { x: 0.48, y: 0.48 },
          { x: 0.2, y: 0.48 },
        ],
        rule: {
          ruleId: 'rule_queue_canary',
          intent: 'queue_zone',
          objectClass: 'person',
          countBehavior: 'count_latest',
        },
      },
      {
        id: 'poly_dwell_canary',
        name: 'AI canary dwell',
        enabled: true,
        areaType: 'dwell',
        isCommonArea: true,
        points: [
          { x: 0.52, y: 0.2 },
          { x: 0.78, y: 0.2 },
          { x: 0.78, y: 0.48 },
          { x: 0.52, y: 0.48 },
        ],
        rule: {
          ruleId: 'rule_dwell_canary',
          intent: 'dwell_zone',
          objectClass: 'person',
        },
      },
      {
        id: 'poly_restricted_canary',
        name: 'AI canary restricted',
        enabled: true,
        areaType: 'restricted',
        isCommonArea: true,
        points: [
          { x: 0.2, y: 0.52 },
          { x: 0.48, y: 0.52 },
          { x: 0.48, y: 0.76 },
          { x: 0.2, y: 0.76 },
        ],
        rule: {
          ruleId: 'rule_restricted_canary',
          intent: 'restricted_zone',
          objectClass: 'person',
        },
      },
    ],
    ignoreRegions: [],
    validationErrors: [],
  };
}

function buildCriteria(input: {
  runId: number;
  calibrationVersion: number;
  intent: 'queue_zone' | 'dwell_zone' | 'restricted_zone' | 'lpr_gate';
  geometryId: string;
  ruleId: string;
}) {
  const base = {
    calibrationVersion: input.calibrationVersion,
    geometryId: input.geometryId,
    ruleId: input.ruleId,
    criteriaRevisionId: `crit-${input.intent}-${input.runId}`,
    criteriaHash: DUMMY_HASH,
    active: true,
    enabled: true,
    intent: input.intent,
    schedule: { mode: 'always_active', timezone: 'Asia/Kolkata' },
  };

  if (input.intent === 'queue_zone') {
    return {
      ...base,
      severity: 'medium',
      objectClass: 'person',
      queueDepthThreshold: 2,
      crowdThreshold: 5,
      countBehavior: 'count_latest',
      contributesToOccupancy: true,
      contributesToAnalytics: true,
    };
  }
  if (input.intent === 'dwell_zone') {
    return {
      ...base,
      severity: 'medium',
      objectClass: 'person',
      dwellThresholdSeconds: 5,
      minTrackConfidence: 0.5,
      contributesToAnalytics: true,
    };
  }
  if (input.intent === 'restricted_zone') {
    return {
      ...base,
      severity: 'high',
      objectClass: 'person',
      presenceThreshold: 1,
      dwellThresholdSeconds: 1,
      alwaysActive: true,
      contributesToAnalytics: true,
    };
  }
  return {
    ...base,
    severity: 'high',
    objectClass: 'vehicle',
    gateFlowRole: 'entry',
    automationAllowed: false,
    contributesToAnalytics: true,
  };
}

function buildMeasurementBase(input: {
  criteria: AiRuleCriteriaResult;
  runId: number;
  siteId: string;
  agentId: string;
  cameraId: string;
  registryId: string;
  calibrationVersion: number;
  topologyCursor: string;
}) {
  return {
    tenantId: DEFAULT_TENANT,
    siteId: input.siteId,
    agentId: input.agentId,
    cameraId: input.cameraId,
    registryId: input.registryId,
    calibrationVersion: input.calibrationVersion,
    topologyCursor: input.topologyCursor,
    ruleId: input.criteria.ruleId,
    geometryId: input.criteria.geometryId,
    criteriaHash: input.criteria.criteriaHash,
    criteriaRevisionId: input.criteria.criteriaRevisionId,
    occurredAt: new Date().toISOString(),
    sourceStreamName: `e2e-ai-rule-stream-${input.runId}`,
  };
}

async function pollApiContains(page: Page, pathName: string, expected: string, label: string) {
  await expect
    .poll(
      async () => {
        const response = await apiRequest(page, pathName);
        if (response.status !== 200) {
          return `status:${response.status}`;
        }
        return response.text.includes(expected) ? 'found' : response.text.slice(0, 180);
      },
      { timeout: 120_000 },
    )
    .toBe('found', { message: label });
}

function getPayloadRows(payload: unknown): Record<string, unknown>[] {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return [];
  }
  const data = (payload as Record<string, unknown>).data;
  return Array.isArray(data)
    ? data.filter(
        (item): item is Record<string, unknown> =>
          Boolean(item) && typeof item === 'object' && !Array.isArray(item),
      )
    : [];
}

function findRowContaining(rows: Record<string, unknown>[], value: string) {
  return rows.find((row) => JSON.stringify(row).includes(value));
}

function summarizeLnprUiResponse(url: string, status: number, text: string, plateText: string) {
  const redactedUrl = url
    .replace(new RegExp(encodeURIComponent(plateText), 'g'), '<plate>')
    .replace(new RegExp(plateText, 'g'), '<plate>');
  let total: unknown = undefined;
  let rowCount: unknown = undefined;
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const data = parsed.data;
    const meta = parsed.meta;
    rowCount = Array.isArray(data) ? data.length : undefined;
    total =
      meta && typeof meta === 'object' && !Array.isArray(meta)
        ? (meta as Record<string, unknown>).total
        : undefined;
  } catch {
    // Keep the proof summary metadata-only.
  }
  return {
    url: redactedUrl,
    status,
    containsPlate: text.includes(plateText),
    rowCount,
    total,
    textLength: text.length,
  };
}

test.describe('production AI-rule measurement callback canary', () => {
  test.setTimeout(480_000);

  test('posts Queue, Dwell, Restricted, and LPR rule measurements through scoped mTLS and verifies downstream state', async ({
    page,
  }) => {
    assertProdCreds(ADMIN_USERNAME, ADMIN_PASSWORD);
    await signIn(page, ADMIN_USERNAME!, ADMIN_PASSWORD!);

    const runId = Date.now();
    const siteId = `e2e-ai-rule-site-${runId}`;
    const agentId = `e2e-ai-rule-agent-${runId}`;
    const zoneId = `e2e-ai-rule-zone-${runId}`;
    const cameraId = `e2e-ai-rule-cam-${runId}`;
    const registryId = cameraId;
    const clientId = `e2e-ai-rule-client-${runId}`;
    const topologyCursor = `e2e-ai-rule-topology-${runId}`;
    const plateText = `AIR${String(runId).slice(-6)}`;

    expectOk(
      await apiRequest(page, '/web-api/sites', 'POST', {
        id: siteId,
        name: 'E2E AI Rule Site',
      }),
      'site create',
    );
    expectOk(
      await apiRequest(page, '/web-api/agents/register', 'POST', {
        id: agentId,
        name: 'E2E AI Rule Agent',
        siteId,
        lastSeen: Date.now(),
      }),
      'agent create',
    );
    expectOk(
      await apiRequest(page, '/web-api/zones', 'POST', {
        id: zoneId,
        floorId: agentId,
        name: 'E2E AI Rule Zone',
        bounds: { x: 0.1, y: 0.1, width: 0.6, height: 0.6 },
      }),
      'zone create',
    );
    expectOk(
      await apiRequest(page, '/web-api/cameras/register', 'POST', {
        id: registryId,
        agentId,
        cameraId,
        siteId,
        zoneId,
        name: 'E2E AI Rule Camera',
        labels: ['e2e', 'ai-rule-canary'],
        permitted: true,
        rtspUrl: 'rtsp://example.invalid/e2e-ai-rule',
        health: { status: 'healthy', lastStreamUp: Date.now() },
        lnprEnabled: true,
        gateControlEnabled: true,
        lprFlowRole: 'entry',
        enabledAiRuleIntents: ['queue_zone', 'dwell_zone', 'restricted_zone', 'lpr_gate'],
      }),
      'camera create',
    );
    await pollApiContains(
      page,
      '/web-api/cameras/registry',
      registryId,
      'registered camera should be readable before AI-rule ingest',
    );

    const calibrationPath = `/web-api/topology/cameras/${encodeURIComponent(registryId)}/calibration`;
    expectOk(
      await apiRequest(page, calibrationPath, 'PUT', buildCalibrationDraft(runId)),
      'calibration draft save',
    );
    const publishResponse = await apiRequest<Record<string, unknown>>(
      page,
      `${calibrationPath}/publish`,
      'POST',
    );
    expectOk(publishResponse, 'calibration publish');
    const published =
      publishResponse.body && typeof publishResponse.body === 'object'
        ? unwrapRecord<Record<string, unknown>>(publishResponse.body)
        : unwrapRecord<Record<string, unknown>>(
            (await apiRequest<Record<string, unknown>>(page, calibrationPath, 'GET')).body,
          );
    const calibrationVersion = Number(published.calibrationVersion);
    expect(calibrationVersion, publishResponse.text).toBeGreaterThan(0);

    const criteriaDefinitions = [
      {
        intent: 'queue_zone' as const,
        geometryId: 'poly_queue_canary',
        ruleId: 'rule_queue_canary',
      },
      {
        intent: 'dwell_zone' as const,
        geometryId: 'poly_dwell_canary',
        ruleId: 'rule_dwell_canary',
      },
      {
        intent: 'restricted_zone' as const,
        geometryId: 'poly_restricted_canary',
        ruleId: 'rule_restricted_canary',
      },
      {
        intent: 'lpr_gate' as const,
        geometryId: 'line_lpr_gate_canary',
        ruleId: 'rule_lpr_gate_canary',
      },
    ];
    const criteria = new Map<string, AiRuleCriteriaResult>();
    for (const definition of criteriaDefinitions) {
      const criteriaResponse = await apiRequest<Record<string, unknown>>(
        page,
        `/web-api/topology/cameras/${encodeURIComponent(registryId)}/ai-rule-criteria`,
        'POST',
        buildCriteria({ ...definition, runId, calibrationVersion }),
      );
      expectOk(criteriaResponse, `${definition.intent} criteria activate`);
      const row = unwrapRecord<Record<string, unknown>>(criteriaResponse.body);
      expect(String(row.criteriaHash ?? '')).toMatch(/^sha256:[a-f0-9]{64}$/);
      criteria.set(definition.intent, {
        criteriaHash: String(row.criteriaHash),
        criteriaRevisionId: String(row.criteriaRevisionId),
        ruleId: String(row.ruleId),
        geometryId: String(row.geometryId),
        intent: String(row.intent),
      });
    }

    const operationsAreaId = `e2e-ai-rule-area-${runId}`;
    expectOk(
      await apiRequest(page, '/web-api/operations-ledger/areas', 'POST', {
        id: operationsAreaId,
        siteId,
        name: 'E2E AI Rule Operations Area',
        areaType: 'queue',
        cameraIds: [registryId],
        drawingRefs: [
          {
            registryId,
            calibrationVersion,
            lineIds: ['line_lpr_gate_canary'],
            polygonIds: ['poly_queue_canary', 'poly_dwell_canary', 'poly_restricted_canary'],
          },
        ],
        enabledRulePackIds: ['occupancy_above_limit', 'restricted_area_presence'],
        enabled: true,
      }),
      'operations ledger area upsert',
    );
    expectOk(
      await apiRequest(page, '/web-api/operations-ledger/rule-instances', 'POST', {
        siteId,
        areaId: operationsAreaId,
        rulePackId: 'occupancy_above_limit',
        ruleTemplateId: 'occupancy_above_limit',
        name: 'E2E AI Rule queue ledger rule',
        enabled: true,
        deployabilityStatus: 'ready',
        financialBasisStatus: 'not_configured',
        parameters: {
          polygonId: 'poly_queue_canary',
          cameraId: registryId,
          maxOccupancy: 2,
          areaLabel: 'E2E AI Rule Operations Area',
        },
      }),
      'operations ledger queue rule create',
    );

    expectOk(
      await apiRequest(page, '/web-api/service-clients', 'POST', {
        clientId,
        displayName: 'E2E AI rule service client',
        vendor: 'Veyviz E2E',
        owner: 'Veyviz QA',
        contactEmail: 'e2e-ai-rule@veyviz.test',
        environment: 'production-proof',
        requestedPurposes: [
          'topology_sync',
          'calibration_readiness',
          'ai_rule_measurements_ingest',
          'lpr_recognitions_ingest',
          'self_cert_rotation',
        ],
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
    expect(bootstrap.aiRuleMeasurementsIngestEndpoint).toBe(
      `${INGEST_BASE}/ingest-api/api/topology/ai-rule-measurements`,
    );
    expect(bootstrap.lprRecognitionsIngestEndpoint).toBe(
      `${INGEST_BASE}/ingest-api/api/lpr/recognitions`,
    );

    const tempRoot = mkdtempSync(path.join(tmpdir(), 'veyviz-ai-rule-ingest-'));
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

      const readinessPayload = {
        tenantId: DEFAULT_TENANT,
        siteId,
        agentId,
        cameraId,
        registryId,
        status: 'ready',
        calibrationVersion,
        topologyCursor,
        streamVariant: 'hd_ai',
        checkedAt: new Date().toISOString(),
        ruleReadiness: Array.from(criteria.values()).map((row) => ({
          ruleId: row.ruleId,
          geometryId: row.geometryId,
          intent: row.intent,
          status: 'ready',
          criteriaRevisionId: row.criteriaRevisionId,
          criteriaHash: row.criteriaHash,
          aiGeometryHash: 'sha256:1111111111111111111111111111111111111111111111111111111111111111',
          supportedMetricKinds:
            row.intent === 'queue_zone'
              ? ['queue_depth', 'count']
              : row.intent === 'dwell_zone'
                ? ['dwell_seconds', 'count']
                : row.intent === 'restricted_zone'
                  ? ['restricted_presence']
                  : ['lpr_gate'],
        })),
        workerId: `e2e-ai-worker-${runId}`,
        sourceSystem: 'e2e-ai-rule-canary',
        modelVersion: 'e2e-canary',
      };
      const readinessPath = path.join(tempRoot, 'readiness.json');
      writeFileSync(readinessPath, JSON.stringify(readinessPayload), 'utf8');
      await postWithClientCert({
        certPath,
        keyPath,
        payloadPath: readinessPath,
        url: `${INGEST_BASE}/ingest-api/api/topology/calibration-readiness`,
      });

      const measurementUrl = `${INGEST_BASE}/ingest-api/api/topology/ai-rule-measurements`;
      const queueCriteria = criteria.get('queue_zone')!;
      const dwellCriteria = criteria.get('dwell_zone')!;
      const restrictedCriteria = criteria.get('restricted_zone')!;
      const lprCriteria = criteria.get('lpr_gate')!;
      const baseInput = {
        runId,
        siteId,
        agentId,
        cameraId,
        registryId,
        calibrationVersion,
        topologyCursor,
      };
      const measurements = [
        {
          ...buildMeasurementBase({ ...baseInput, criteria: queueCriteria }),
          eventId: `evt-ai-rule-queue-${runId}`,
          sourceMessageId: `msg-ai-rule-queue-${runId}`,
          kind: 'queue_data',
          intent: 'queue_zone',
          queueDepth: 3,
          occupancy: 7,
          subjectCount: 7,
          objectClass: 'person',
        },
        {
          ...buildMeasurementBase({ ...baseInput, criteria: dwellCriteria }),
          eventId: `evt-ai-rule-dwell-${runId}`,
          sourceMessageId: `msg-ai-rule-dwell-${runId}`,
          kind: 'dwell_data',
          intent: 'dwell_zone',
          dwellSeconds: 8,
          subjectCount: 2,
          objectClass: 'person',
        },
        {
          ...buildMeasurementBase({ ...baseInput, criteria: restrictedCriteria }),
          eventId: `evt-ai-rule-restricted-${runId}`,
          sourceMessageId: `msg-ai-rule-restricted-${runId}`,
          kind: 'restricted_presence_data',
          intent: 'restricted_zone',
          occupancy: 1,
          dwellSeconds: 2,
          subjectCount: 1,
          objectClass: 'person',
        },
        {
          ...buildMeasurementBase({ ...baseInput, criteria: lprCriteria }),
          eventId: `evt-ai-rule-lpr-${runId}`,
          sourceMessageId: `msg-ai-rule-lpr-${runId}`,
          kind: 'lpr_gate_data',
          intent: 'lpr_gate',
          plateText,
          confidence: 0.96,
          direction: 'inbound',
          bbox: {
            topLeft: { x: 0.34, y: 0.44 },
            bottomRight: { x: 0.52, y: 0.56 },
          },
          objectClass: 'vehicle',
        },
      ];

      const firstPayloadPath = path.join(tempRoot, 'measurement-without-cert.json');
      writeFileSync(firstPayloadPath, JSON.stringify(measurements[0]), 'utf8');
      await expectIngestRejectsWithoutClientCert(firstPayloadPath, measurementUrl);

      for (const measurement of measurements) {
        const payloadPath = path.join(tempRoot, `${measurement.eventId}.json`);
        writeFileSync(payloadPath, JSON.stringify(measurement), 'utf8');
        const result = await postWithClientCert({
          certPath,
          keyPath,
          payloadPath,
          url: measurementUrl,
        });
        expect(result.accepted, JSON.stringify(result)).toBe(true);
        expect(result.eventId).toBe(measurement.eventId);
      }

      // Machine-client certificate setup is intentionally separate from the human
      // browser session used to prove the resulting product state.
      await signIn(page, ADMIN_USERNAME!, ADMIN_PASSWORD!);

      await pollApiContains(
        page,
        `/web-api/analytics/perimeters?type=perimeter`,
        `ai:${registryId}:poly_queue_canary`,
        'analytics perimeter should contain AI queue rule',
      );
      await pollApiContains(
        page,
        '/web-api/alerts?limit=50',
        `evt-ai-rule-queue-${runId}`,
        'alerts should contain queue threshold AI rule event',
      );
      await pollApiContains(
        page,
        '/web-api/alerts?limit=50',
        `evt-ai-rule-dwell-${runId}`,
        'alerts should contain dwell threshold AI rule event',
      );
      await pollApiContains(
        page,
        '/web-api/alerts?limit=50',
        `evt-ai-rule-restricted-${runId}`,
        'alerts should contain restricted-zone AI rule event',
      );
      await pollApiContains(
        page,
        `/web-api/analytics/queue-breaches?from=${runId - 120_000}&to=${Date.now() + 120_000}&limit=50`,
        `evt-ai-rule-queue-${runId}`,
        'analytics queue breaches should contain queue threshold AI rule event',
      );
      await pollApiContains(
        page,
        `/web-api/operations-ledger/events?areaId=${encodeURIComponent(operationsAreaId)}&limit=50`,
        `evt-ai-rule-queue-${runId}`,
        'operations ledger should contain queue threshold AI rule event',
      );
      const alertsResponse = await apiRequest<Record<string, unknown>>(
        page,
        '/web-api/alerts?limit=50',
      );
      expectOk(alertsResponse, 'alerts downstream context read');
      const alertRows = getPayloadRows(alertsResponse.body);
      const queueAlert = findRowContaining(alertRows, `evt-ai-rule-queue-${runId}`);
      const dwellAlert = findRowContaining(alertRows, `evt-ai-rule-dwell-${runId}`);
      const restrictedAlert = findRowContaining(alertRows, `evt-ai-rule-restricted-${runId}`);
      expect(queueAlert, alertsResponse.text).toBeTruthy();
      expect(dwellAlert, alertsResponse.text).toBeTruthy();
      expect(restrictedAlert, alertsResponse.text).toBeTruthy();
      const queueAiRule = unwrapRecord<Record<string, unknown>>(
        unwrapRecord<Record<string, unknown>>(queueAlert?.payload).aiRule,
      );
      const queueMetrics = unwrapRecord<Record<string, unknown>>(queueAiRule.metrics);
      const queueThresholds = unwrapRecord<Record<string, unknown>>(queueAiRule.thresholds);
      expect(queueAiRule.ruleId).toBe('rule_queue_canary');
      expect(queueMetrics.queueDepth).toBe(3);
      expect(queueMetrics.occupancy).toBe(7);
      expect(queueThresholds.queueDepthThreshold).toBe(2);
      expect(queueThresholds.crowdThreshold).toBe(5);
      const dwellAiRule = unwrapRecord<Record<string, unknown>>(
        unwrapRecord<Record<string, unknown>>(dwellAlert?.payload).aiRule,
      );
      const dwellMetrics = unwrapRecord<Record<string, unknown>>(dwellAiRule.metrics);
      expect(dwellAiRule.ruleId).toBe('rule_dwell_canary');
      expect(dwellMetrics.dwellSeconds).toBe(8);
      const restrictedAiRule = unwrapRecord<Record<string, unknown>>(
        unwrapRecord<Record<string, unknown>>(restrictedAlert?.payload).aiRule,
      );
      const restrictedMetrics = unwrapRecord<Record<string, unknown>>(restrictedAiRule.metrics);
      expect(restrictedAiRule.ruleId).toBe('rule_restricted_canary');
      expect(restrictedMetrics.occupancy).toBe(1);
      await pollApiContains(
        page,
        `/web-api/analytics/lpr-visit-sessions?plateText=${encodeURIComponent(plateText)}&limit=10`,
        plateText,
        'LNPR visits should contain LPR gate AI rule event',
      );
      const visitsResponse = await apiRequest<Record<string, unknown>>(
        page,
        `/web-api/analytics/lpr-visit-sessions?plateText=${encodeURIComponent(plateText)}&limit=10`,
      );
      expectOk(visitsResponse, 'LNPR downstream context read');
      const visitRows = getPayloadRows(visitsResponse.body);
      const lprVisit = visitRows.find((row) => row.plateText === plateText);
      expect(lprVisit, visitsResponse.text).toBeTruthy();
      expect(lprVisit?.aiRuleId).toBe('rule_lpr_gate_canary');
      expect(lprVisit?.aiRuleGeometryId).toBe('line_lpr_gate_canary');
      expect(lprVisit?.aiRuleLineId).toBe('line_lpr_gate_canary');
      expect(lprVisit?.criteriaHash).toBe(lprCriteria.criteriaHash);
      expect(lprVisit?.criteriaRevisionId).toBe(lprCriteria.criteriaRevisionId);
      expect(lprVisit?.sourceEventId).toBe(`evt-ai-rule-lpr-${runId}`);
      expect(lprVisit?.calibrationVersion).toBe(calibrationVersion);
      expect(lprVisit?.topologyCursor).toBe(topologyCursor);

      const proofArtifactDir = process.env.AI_RULES_PROOF_ARTIFACT_DIR?.trim();
      if (proofArtifactDir) {
        mkdirSync(proofArtifactDir, { recursive: true });
        const alertFrom = runId - 120_000;
        const alertTo = Date.now() + 120_000;

        await page.goto(`/en/alerts?from=${alertFrom}&to=${alertTo}&limit=200`, {
          waitUntil: 'domcontentloaded',
        });
        await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
        const queueAlertSummary = page.locator('span[title*="Queue zone rule_queue_canary"]');
        await expect(queueAlertSummary).toHaveCount(1, { timeout: 45_000 });
        await expect(queueAlertSummary).toBeVisible({ timeout: 30_000 });
        await expect(queueAlertSummary).toHaveAttribute('title', /queue depth 3/);
        await expect(queueAlertSummary).toHaveAttribute('title', /threshold 2/);
        await page.screenshot({
          path: path.join(proofArtifactDir, 'live-ai-rule-downstream-alerts-proof.png'),
          fullPage: true,
        });

        await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });
        const lnprUiResponses: ReturnType<typeof summarizeLnprUiResponse>[] = [];
        page.on('response', async (response) => {
          const url = response.url();
          if (!url.includes('/web-api/analytics/lpr-visit-sessions')) {
            return;
          }
          try {
            lnprUiResponses.push(
              summarizeLnprUiResponse(url, response.status(), await response.text(), plateText),
            );
          } catch {
            lnprUiResponses.push(summarizeLnprUiResponse(url, response.status(), '', plateText));
          }
        });
        await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
        await page.getByPlaceholder('Search plate number').fill(plateText);
        await expect
          .poll(
            () =>
              lnprUiResponses.some((response) => response.containsPlate)
                ? 'found'
                : JSON.stringify(lnprUiResponses.slice(-5)),
            { timeout: 45_000 },
          )
          .toBe('found');
        await expect(page.getByText(plateText, { exact: false })).toBeVisible({ timeout: 45_000 });
        const visibleLprRuleLabels = page.locator('div.text-xs:visible').filter({
          hasText: 'AI rule: rule_lpr_gate_canary',
        });
        await expect
          .poll(async () => visibleLprRuleLabels.count(), { timeout: 45_000 })
          .toBeGreaterThan(0);
        await page.getByText(plateText, { exact: false }).click();
        await expect(page.getByText('AI rule context')).toBeVisible({ timeout: 30_000 });
        const inspectorAiRule = page.locator('span.font-mono').filter({
          hasText: 'rule_lpr_gate_canary',
        });
        const inspectorGeometry = page.locator('span.font-mono').filter({
          hasText: 'line_lpr_gate_canary',
        });
        const inspectorCalibration = page.locator('span.font-mono').filter({
          hasText: `v${calibrationVersion}`,
        });
        await expect(inspectorAiRule).toHaveCount(1, { timeout: 30_000 });
        await expect(inspectorAiRule).toBeVisible({ timeout: 30_000 });
        await expect(inspectorGeometry).toHaveCount(1, { timeout: 30_000 });
        await expect(inspectorGeometry).toBeVisible({ timeout: 30_000 });
        await expect(inspectorCalibration).toHaveCount(1, { timeout: 30_000 });
        await expect(inspectorCalibration).toBeVisible({
          timeout: 30_000,
        });
        await page.screenshot({
          path: path.join(proofArtifactDir, 'live-ai-rule-downstream-lnpr-proof.png'),
          fullPage: true,
        });

        writeFileSync(
          path.join(proofArtifactDir, 'live-ai-rule-downstream-ui-proof.json'),
          JSON.stringify(
            {
              checkedAt: new Date().toISOString(),
              baseURL: BASE_URL,
              runId,
              plateText,
              calibrationVersion,
              topologyCursor,
              checks: {
                apiQueueMetrics: true,
                apiDwellMetrics: true,
                apiRestrictedMetrics: true,
                apiLprContext: true,
                apiQueueBreaches: true,
                apiOperationsLedgerEvent: true,
                alertsUiQueueSummary: true,
                lnprUiAiRuleContext: true,
              },
            },
            null,
            2,
          ),
        );
      }
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
      await apiRequest(page, calibrationPath, 'DELETE').catch(() => undefined);
      await apiRequest(page, `/web-api/cameras/${encodeURIComponent(registryId)}`, 'DELETE').catch(
        () => undefined,
      );
    }
  });
});
