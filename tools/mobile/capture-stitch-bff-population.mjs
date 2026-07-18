#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const rootRequire = createRequire(path.join(repoRoot, 'package.json'));
const webRequire = createRequire(path.join(repoRoot, 'apps', 'web', 'package.json'));
const ts = rootRequire('typescript');
const { chromium } = webRequire('@playwright/test');

const outputDir = path.join(repoRoot, 'artifacts', 'screens', 'stitch-bff-populated');
const baseUrl = process.env.MOBILE_PREVIEW_BASE_URL ?? 'http://localhost:3000/mobile-preview/stitch';
const moduleCache = new Map();

function loadTypeScriptModule(sourcePath) {
  const resolvedPath = path.resolve(sourcePath);
  if (moduleCache.has(resolvedPath)) return moduleCache.get(resolvedPath).exports;
  const source = fs.readFileSync(resolvedPath, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: resolvedPath,
  }).outputText;
  const module = { exports: {} };
  moduleCache.set(resolvedPath, module);
  const localRequire = (specifier) => {
    if (!specifier.startsWith('.')) return rootRequire(specifier);
    const candidate = path.resolve(path.dirname(resolvedPath), specifier);
    return loadTypeScriptModule(fs.existsSync(candidate) ? candidate : `${candidate}.ts`);
  };
  vm.runInNewContext(compiled, {
    module,
    exports: module.exports,
    require: localRequire,
    console,
    Date,
    Math,
    process: { env: {} },
  }, { filename: resolvedPath });
  return module.exports;
}

const { buildScreenStateBridgeScript } = loadTypeScriptModule(
  path.join(repoRoot, 'apps', 'mobile', 'src', 'stitch', 'screenHost.ts'),
);
const { RUNTIME_SCREEN_HTML } = loadTypeScriptModule(
  path.join(repoRoot, 'apps', 'mobile', 'src', 'stitch', 'runtimeScreenAssets.generated.ts'),
);

const generatedAt = '2026-07-10T10:30:00.000Z';
const captures = [
  {
    id: 'c01-dashboard-operator-center',
    asset: 'c01_dashboard_operator_center_v3/code.html',
    state: {
      summary: { activeAlerts: 3, camerasTotal: 48, camerasOffline: 2, camerasDegraded: 1 },
      sections: {
        criticalEvents: [{ title: 'Critical access alert', siteName: 'North Campus', floorLabel: 'Floor 3', zoneLabel: 'Vault', cameraName: 'Vault Door' }],
        quickLive: [{ cameraName: 'Main Gate' }, { cameraName: 'Loading Bay' }],
        recentIncidents: [
          { title: 'Door forced open', siteName: 'North Campus', floorLabel: 'Floor 3', zoneLabel: 'Vault' },
          { title: 'Camera health degraded', siteName: 'North Campus', floorLabel: 'Ground', zoneLabel: 'Loading' },
        ],
        lnprHits: [{ plateMasked: 'KA ** 1234' }, { plateMasked: 'TN ** 8901' }, { plateMasked: 'MH ** 4567' }],
      },
    },
  },
  {
    id: 'd01-live-grid-high-visibility',
    asset: 'd01_live_grid_high_visibility/code.html',
    state: {
      liveGroups: {
        needsAttention: [
          { cameraId: 'cam-vault', cameraName: 'Vault Door', status: 'critical' },
          { cameraId: 'cam-loading', cameraName: 'Loading Dock', status: 'offline' },
        ],
        pinned: [{ cameraId: 'cam-gate', cameraName: 'Main Gate', status: 'online' }],
        recentlyActive: [],
        totals: { cameras: 48, online: 45, offline: 2, degraded: 1 },
        sites: [{
          id: 'site-north',
          label: 'North Campus',
          floors: [{
            id: 'floor-3',
            label: 'Floor 3',
            zones: [{
              id: 'zone-vault',
              label: 'Vault',
              cameras: [
                { cameraId: 'cam-corridor', cameraName: 'Secure Corridor', status: 'online' },
                { cameraId: 'cam-lobby', cameraName: 'Lift Lobby', status: 'online' },
              ],
            }],
          }],
        }],
      },
      pins: [{ targetId: 'cam-gate' }],
    },
  },
  {
    id: 'e01-alert-inbox-live-queue',
    asset: 'e01_alert_inbox_live_queue/code.html',
    state: [
      { id: 'alert-1', title: 'Vault access denied', severity: 'critical', status: 'new', siteName: 'North Campus', floorLabel: 'Floor 3', cameraName: 'Vault Door', createdAt: '2026-07-10T10:28:15.000Z' },
      { id: 'alert-2', title: 'Loading dock camera offline', severity: 'high', status: 'open', siteName: 'North Campus', floorLabel: 'Ground', cameraName: 'Loading Dock', createdAt: '2026-07-10T10:26:02.000Z' },
      { id: 'alert-3', title: 'Watchlist vehicle detected', severity: 'medium', status: 'open', siteName: 'South Campus', zoneLabel: 'Gate 2', cameraName: 'Entry Lane', createdAt: '2026-07-10T10:22:44.000Z' },
    ],
  },
  {
    id: 'f01-lnpr-visit-list',
    asset: 'f01_lnpr_visit_list_live_feed/code.html',
    state: [
      { id: 'visit-1', authorityStatus: 'watchlist detected', plateMasked: 'KA ** 1234', vehicleSummary: 'Silver SUV', startedAt: '2026-07-10T10:20:45.000Z' },
      { id: 'visit-2', authorityStatus: 'restricted', plateMasked: 'TN ** 8901', vehicleSummary: 'Black Van', startedAt: '2026-07-10T10:15:12.000Z', endedAt: '2026-07-10T10:18:30.000Z' },
      { id: 'visit-3', authorityStatus: 'authorized', plateMasked: 'MH ** 4567', vehicleSummary: 'White Sedan', startedAt: '2026-07-10T10:10:05.000Z', endedAt: '2026-07-10T10:15:45.000Z' },
    ],
  },
  {
    id: 'g01-recordings-browser',
    asset: 'g01_recordings_browser_wired/code.html',
    state: [
      { id: 'recording-1', cameraName: 'Vault Door', siteName: 'North Campus', floorLabel: 'Floor 3', zoneLabel: 'Vault', status: 'available', startedAt: '2026-07-10T10:25:02.000Z' },
      { id: 'recording-2', cameraName: 'Loading Dock', siteName: 'North Campus', floorLabel: 'Ground', zoneLabel: 'Loading', eventType: 'motion event', startedAt: '2026-07-10T10:12:01.000Z' },
      { id: 'recording-3', cameraName: 'Entry Lane', siteName: 'South Campus', floorLabel: 'Ground', zoneLabel: 'Gate 2', status: 'processing', startedAt: '2026-07-10T09:58:40.000Z' },
    ],
  },
];

fs.mkdirSync(outputDir, { recursive: true });
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  for (const capture of captures) {
    const url = `${baseUrl.replace(/\/$/, '')}/${capture.asset}`;
    const response = await page.goto(url, { waitUntil: 'networkidle' });
    if (!response?.ok()) throw new Error(`Preview failed (${response?.status()}): ${url}`);
    const script = buildScreenStateBridgeScript({
      screenId: capture.id,
      status: 'ready',
      resource: capture.id,
      data: capture.state,
      meta: { generatedAt, requestId: `proof-${capture.id}` },
    });
    await page.addScriptTag({ content: script });
    await page.evaluate(() => document.fonts?.ready);
    const sourceApplied = await page.locator('[data-veyviz-binding]').count();
    if (sourceApplied < 3) throw new Error(`${capture.id} source applied only ${sourceApplied} bindings`);
    const sourceMetrics = await layoutMetrics(page);
    await page.screenshot({
      path: path.join(outputDir, `${capture.id}-source-reference.png`),
      fullPage: true,
    });

    const runtimeHtml = RUNTIME_SCREEN_HTML[capture.asset];
    if (!runtimeHtml) throw new Error(`Missing bundled runtime asset: ${capture.asset}`);
    await page.setContent(runtimeHtml, { waitUntil: 'networkidle' });
    await page.evaluate(script);
    await page.evaluate(() => document.fonts?.ready);
    const runtimeApplied = await page.locator('[data-veyviz-binding]').count();
    if (runtimeApplied !== sourceApplied) {
      throw new Error(`${capture.id} binding drift: source=${sourceApplied}, runtime=${runtimeApplied}`);
    }
    const runtimeMetrics = await layoutMetrics(page);
    assertLayoutEquivalent(capture.id, sourceMetrics, runtimeMetrics);
    await page.screenshot({
      path: path.join(outputDir, `${capture.id}-populated.png`),
      fullPage: true,
    });
    console.log(`${capture.id}: ${runtimeApplied} bindings, layout equivalent`);
  }
} finally {
  await browser.close();
}

async function layoutMetrics(page) {
  return page.evaluate(() => {
    const selectors = ['body', 'body > header', 'main', 'body > nav', 'main > section', 'main article'];
    const result = {};
    for (const selector of selectors) {
      result[selector] = Array.from(document.querySelectorAll(selector)).slice(0, 20).map((node) => {
        const rect = node.getBoundingClientRect();
        return {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        };
      });
    }
    return result;
  });
}

function assertLayoutEquivalent(screenId, source, runtime) {
  for (const selector of Object.keys(source)) {
    const expected = source[selector];
    const actual = runtime[selector];
    if (expected.length !== actual.length) {
      throw new Error(`${screenId} ${selector} node count drift: ${expected.length} != ${actual.length}`);
    }
    for (let index = 0; index < expected.length; index += 1) {
      for (const field of ['x', 'y', 'width', 'height']) {
        const tolerance = field === 'x' || field === 'width' ? 2 : 32;
        if (Math.abs(expected[index][field] - actual[index][field]) > tolerance) {
          throw new Error(`${screenId} ${selector}[${index}].${field} drift: ${expected[index][field]} != ${actual[index][field]}`);
        }
      }
    }
  }
}
