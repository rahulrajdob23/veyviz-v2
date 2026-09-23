import {
  chromium,
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

type FeatureCheck = {
  feature: string;
  route: string;
  readApi: string;
};

type MetricSample = {
  feature: string;
  kind: 'route' | 'api';
  ok: boolean;
  status: number;
  latencyMs: number;
  timedOut: boolean;
  browserCrash: boolean;
};

const FEATURE_CHECKS: FeatureCheck[] = [
  { feature: 'dashboard', route: '/dashboard', readApi: '/web-api/dashboard/summary' },
  { feature: 'alerts', route: '/alerts', readApi: '/web-api/alerts' },
  { feature: 'recordings', route: '/recordings', readApi: '/web-api/recordings' },
  { feature: 'analytics', route: '/analytics', readApi: '/web-api/analytics/kpis' },
  { feature: 'lpr', route: '/analytics/lpr', readApi: '/web-api/analytics/lpr' },
  {
    feature: 'drawing-calibration',
    route: '/admin/tools/drawing',
    readApi: '/web-api/topology/cameras',
  },
  { feature: 'access-control', route: '/iam', readApi: '/web-api/iam/me' },
  { feature: 'site-topology', route: '/inventory', readApi: '/web-api/topology/sites' },
  { feature: 'settings', route: '/settings', readApi: '/web-api/features' },
  { feature: 'watchlist', route: '/watchlist', readApi: '/web-api/watchlist' },
  { feature: 'forensics', route: '/forensics', readApi: '/web-api/forensics/searches' },
  { feature: 'reports', route: '/reports', readApi: '/web-api/reports/summary' },
  { feature: 'live-video', route: '/live', readApi: '/web-api/live/cameras' },
  {
    feature: 'external-ai-service-client-ingest',
    route: '/devices',
    readApi: '/web-api/service-clients',
  },
];

const runEnabled = process.env.LOAD_BASELINE_RUN === '1';
const productRunEnabled = process.env.E2E_PRODUCT_READINESS_RUN === '1';
const nonMutatingMode = process.env.E2E_NON_MUTATING_MODE === '1';
const targetApproved = process.env.LOAD_BASELINE_TARGET_APPROVED === '1';
const authReady = process.env.LOAD_BASELINE_AUTH_READY === '1';
const rateCeilingApproved = process.env.LOAD_BASELINE_RATE_CEILING_APPROVED === '1';
const storageStatePath = process.env.LOAD_BASELINE_STORAGE_STATE;
const blocker = 'approved QA web/auth/load target unavailable';
const chromeExecutablePath = process.env.E2E_CHROME_EXECUTABLE_PATH?.trim();
const chromeExtensionPath = process.env.E2E_CHROME_EXTENSION_PATH?.trim();
const usePersistentContext = process.env.E2E_LOAD_USE_PERSISTENT_CONTEXT === '1';
const hostResolverRules = process.env.E2E_HOST_RESOLVER_RULES?.trim();

const maxConcurrency = Math.min(Number(process.env.LOAD_BASELINE_MAX_CONCURRENCY ?? '5'), 5);
const durationSeconds = Math.min(Number(process.env.LOAD_BASELINE_DURATION_SECONDS ?? '300'), 300);

function percentile(values: number[], percentileRank: number) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.ceil((percentileRank / 100) * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(index, sorted.length - 1))];
}

function summarize(samples: MetricSample[]) {
  const latencies = samples.map((sample) => sample.latencyMs);
  const failureCount = samples.filter((sample) => !sample.ok).length;
  const http5xxCount = samples.filter((sample) => sample.status >= 500).length;
  const http4xxCount = samples.filter(
    (sample) => sample.status >= 400 && sample.status < 500,
  ).length;
  const timeoutCount = samples.filter((sample) => sample.timedOut).length;
  const browserCrashCount = samples.filter((sample) => sample.browserCrash).length;

  return {
    request_count: samples.length,
    success_count: samples.length - failureCount,
    failure_count: failureCount,
    p50_latency_ms: percentile(latencies, 50),
    p95_latency_ms: percentile(latencies, 95),
    max_latency_ms: latencies.length ? Math.max(...latencies) : 0,
    http_5xx_count: http5xxCount,
    http_4xx_count: http4xxCount,
    timeout_count: timeoutCount,
    browser_crash_count: browserCrashCount,
  };
}

function isBrowserCrash(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /Target page, context or browser has been closed|Browser has been closed|browserContext\.close|browser\.newContext/i.test(
    message,
  );
}

async function safeClosePage(page: Page | undefined) {
  if (!page) return;
  try {
    if (!page.isClosed()) {
      await page.close({ runBeforeUnload: false });
    }
  } catch {
    // A page that already disappeared is counted by the caller if it affected the request.
  }
}

async function newPageWithRetry(context: BrowserContext) {
  try {
    return await context.newPage();
  } catch (error) {
    if (!isBrowserCrash(error)) throw error;
    return await context.newPage();
  }
}

async function launchLoadContext(storageState: string) {
  let browser: Browser | undefined;
  let context: BrowserContext;
  let userDataDir: string | undefined;
  const launchArgs = [
    '--ignore-certificate-errors',
    ...(hostResolverRules ? [`--host-resolver-rules=${hostResolverRules}`] : []),
    ...(chromeExtensionPath
      ? [
          `--disable-extensions-except=${chromeExtensionPath}`,
          `--load-extension=${chromeExtensionPath}`,
        ]
      : []),
  ];

  if (usePersistentContext) {
    userDataDir = await mkdtemp(join(tmpdir(), 'veyviz-load-soak-'));
    context = await chromium.launchPersistentContext(userDataDir, {
      executablePath: chromeExecutablePath || undefined,
      headless: !chromeExtensionPath,
      ignoreHTTPSErrors: true,
      args: launchArgs,
    });
    // Persistent contexts do not accept storageState; restore the same cookies/origin storage explicitly.
    const state: Awaited<ReturnType<BrowserContext['storageState']>> = JSON.parse(
      await readFile(storageState, 'utf8'),
    );
    await context.addCookies(state.cookies);
    await context.addInitScript((origins) => {
      const origin = origins.find((entry) => entry.origin === location.origin);
      for (const entry of origin?.localStorage ?? []) localStorage.setItem(entry.name, entry.value);
    }, state.origins);
  } else {
    browser = await chromium.launch({
      executablePath: chromeExecutablePath || undefined,
      headless: true,
      args: launchArgs,
    });
    context = await browser.newContext({
      ignoreHTTPSErrors: true,
      storageState,
    });
  }

  return {
    context,
    async close() {
      try {
        await context.close();
      } finally {
        await browser?.close();
        if (userDataDir) {
          await rm(userDataDir, { recursive: true, force: true });
        }
      }
    },
  };
}

test.describe('non-mutating load and soak baseline', () => {
  test.setTimeout((durationSeconds + 30) * 1000);

  test.beforeEach(() => {
    test.skip(
      !runEnabled ||
        !productRunEnabled ||
        !nonMutatingMode ||
        !targetApproved ||
        !authReady ||
        !rateCeilingApproved ||
        !storageStatePath,
      blocker,
    );
  });

  test('all product features sustain bounded read-only baseline', async ({
    request,
    baseURL,
  }, testInfo) => {
    expect(maxConcurrency, 'bounded concurrency').toBeLessThanOrEqual(5);
    expect(durationSeconds, 'bounded duration').toBeLessThanOrEqual(300);

    const samples: MetricSample[] = [];
    const startedAt = Date.now();
    const deadline = startedAt + durationSeconds * 1000;
    const loadContext = await launchLoadContext(storageStatePath!);
    const writeMethodsObserved: string[] = [];
    loadContext.context.on('request', (observedRequest) => {
      const method = observedRequest.method().toUpperCase();
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
        writeMethodsObserved.push(method);
      }
    });

    async function runFeature(check: FeatureCheck) {
      let page: Page | undefined;
      try {
        page = await newPageWithRetry(loadContext.context);
        const routeStarted = Date.now();
        const routeResponse = await page.goto(`/en${check.route}`, {
          waitUntil: 'domcontentloaded',
          timeout: 15_000,
        });
        const routeStatus = routeResponse?.status() ?? 200;
        samples.push({
          feature: check.feature,
          kind: 'route',
          ok: routeStatus < 500,
          status: routeStatus,
          latencyMs: Date.now() - routeStarted,
          timedOut: false,
          browserCrash: false,
        });
        await safeClosePage(page);
        page = undefined;

        const apiStarted = Date.now();
        const apiResponse = await request.get(`${baseURL}${check.readApi}`, {
          timeout: 15_000,
        });
        samples.push({
          feature: check.feature,
          kind: 'api',
          ok: apiResponse.status() < 500,
          status: apiResponse.status(),
          latencyMs: Date.now() - apiStarted,
          timedOut: false,
          browserCrash: false,
        });
      } catch (error) {
        const browserCrash = isBrowserCrash(error);
        samples.push({
          feature: check.feature,
          kind: 'api',
          ok: false,
          status: 0,
          latencyMs: 15_000,
          timedOut: !browserCrash,
          browserCrash,
        });
      } finally {
        await safeClosePage(page);
      }
    }

    try {
      while (Date.now() < deadline) {
        for (let index = 0; index < FEATURE_CHECKS.length; index += maxConcurrency) {
          const batch = FEATURE_CHECKS.slice(index, index + maxConcurrency);
          await Promise.all(batch.map((check) => runFeature(check)));

          if (Date.now() >= deadline) {
            break;
          }
        }
      }

      for (const check of FEATURE_CHECKS) {
        if (!samples.some((sample) => sample.feature === check.feature)) {
          await runFeature(check);
        }
      }
    } finally {
      await loadContext.close();
    }

    const summary = summarize(samples);
    const summaryWithSafety = {
      ...summary,
      write_method_count: writeMethodsObserved.length,
    };
    testInfo.annotations.push({
      type: 'load-soak-summary',
      description: JSON.stringify(summaryWithSafety),
    });
    console.log(`load-soak-summary ${JSON.stringify(summaryWithSafety)}`);

    expect(summary.http_5xx_count / Math.max(summary.request_count, 1)).toBeLessThanOrEqual(0.01);
    expect(summary.timeout_count / Math.max(summary.request_count, 1)).toBeLessThanOrEqual(0.01);
    expect(summary.browser_crash_count).toEqual(0);
    expect(writeMethodsObserved.length).toEqual(0);
    expect(summary.p95_latency_ms).toBeLessThanOrEqual(2000);
  });
});
