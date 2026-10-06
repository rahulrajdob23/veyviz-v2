// Explicit unit regression: real Web hooks/components/store, in-memory API/socket adapters.
// This never substitutes for the retained genuine native browser main/cold proof.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { execFileSync } = require('node:child_process');
const rootDir = path.resolve(__dirname, '../../../..');
const webRequire = createRequire(path.join(rootDir, 'apps/web/package.json'));
const React = webRequire('react');
// The root dependency tree also has React 19; this standalone unit process must
// give Zustand's peer import the same React 18 instance as the actual Web renderer.
require('react');
require.cache[require.resolve('react')].exports = React;
const zustandRequire = createRequire(webRequire.resolve('zustand'));
zustandRequire('react');
require.cache[zustandRequire.resolve('react')].exports = React;
const { act } = React;
const { createRoot } = webRequire('react-dom/client');
const ts = webRequire('typescript');
const { JSDOM } = webRequire('jsdom');
const baseline = process.argv.includes('--baseline');
const dom = new JSDOM('<!doctype html><div id="hook"></div><div id="history"></div>', { url: 'http://localhost:3000/en/alerts' });
global.window = dom.window;
global.document = dom.window.document;
const document = dom.window.document;
Object.defineProperty(global, 'navigator', { value: dom.window.navigator, configurable: true });
global.IS_REACT_ACT_ENVIRONMENT = true;
const sockets = [];
const reconnectTimers = new Map();
let nextTimer = 0;
class UnitSocket {
  constructor() { sockets.push(this); }
  open() { this.onopen?.(); }
  close() { this.onclose?.(); }
  message(payload) { this.onmessage?.({ data: JSON.stringify(payload) }); }
}
global.WebSocket = UnitSocket;
let listCount = 2;
let historyCount = 2;
let listDeferred = null;
let rejectHistory = false;
const reads = [];
const incidentId = 'unit-owned-incident';
const apiList = () => ({ data: [{ id: `unit-event-${listCount}`, incidentId, cameraId: 'unit-owned-camera', ts: 1700000000000, type: 'unit-event', severity: 'high', detectionCount: listCount }], meta: { page: 1, limit: 50, total: 1 } });
global.fetch = async (url) => {
  reads.push(String(url));
  if (String(url).includes('/incidents/')) {
    if (rejectHistory) return { ok: false, status: 503 };
    return { ok: true, json: async () => ({ sourceEvents: Array.from({ length: historyCount }, (_, i) => ({ id: `unit-event-${i + 1}`, ts: 1700000000000 + i, summary: `event ${i + 1}` })) }) };
  }
  const payload = listDeferred ? await listDeferred : apiList();
  return { ok: true, json: async () => payload };
};
const loaded = new Map();
const overrides = {
  'next-auth/react': { useSession: () => ({ data: { tenant: 'unit-tenant', user: { email: 'unit@example.invalid' } } }) },
  'next-intl': { useTranslations: () => (key, values) => values ? `${key} ${values.count}` : key },
  '@/lib/pwa/indexed-db': { getKv: async () => null, setKv: async () => {} },
  '@/lib/ws-ticket': { fetchWsTicket: async () => 'explicit-unit-ticket' },
  '@/hooks/use-effective-access': {},
  '@/store/filters': {},
  '@/components/alerts/alert-snapshot-image': { AlertSnapshotImage: () => null },
};
function load(relative) {
  if (loaded.has(relative)) return loaded.get(relative).exports;
  const filename = path.join(rootDir, relative);
  const source = baseline && relative.startsWith('apps/web/')
    ? execFileSync('git', ['show', `HEAD:${relative.replaceAll('\\', '/')}`], { cwd: rootDir, encoding: 'utf8' })
    : fs.readFileSync(filename, 'utf8');
  const module = { exports: {} };
  loaded.set(relative, module);
  const output = ts.transpileModule(source, { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const localRequire = (name) => {
    if (Object.hasOwn(overrides, name)) return overrides[name];
    if (name.startsWith('@/')) {
      const base = `apps/web/${name.slice(2)}`;
      const file = ['.ts', '.tsx', '/index.ts'].map((suffix) => base + suffix).find((candidate) => fs.existsSync(path.join(rootDir, candidate)));
      assert(file, `missing native unit dependency ${name}`);
      return load(file);
    }
    return webRequire(name);
  };
  new Function('require', 'module', 'exports', 'setTimeout', 'clearTimeout', output)(localRequire, module, module.exports,
    (callback) => { const id = ++nextTimer; reconnectTimers.set(id, callback); return id; },
    (id) => reconnectTimers.delete(id));
  return module.exports;
}
function sheetExpression(relative, tag) {
  const source = baseline
    ? execFileSync('git', ['show', `HEAD:${relative}`], { cwd: rootDir, encoding: 'utf8' })
    : fs.readFileSync(path.join(rootDir, relative), 'utf8');
  const parsed = ts.createSourceFile(relative, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let expression;
  function visit(node) {
    if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === tag) {
      expression = node.attributes.properties.find((attr) => ts.isJsxAttribute(attr) && attr.name.getText(parsed) === 'alert')?.initializer?.expression;
    }
    ts.forEachChild(node, visit);
  }
  visit(parsed);
  assert(expression, `${tag} native alert prop not found`);
  return expression.getText(parsed);
}
const results = [];
async function check(name, callback) {
  try { await callback(); results.push({ name, pass: true }); }
  catch (error) { results.push({ name, pass: false, error: error.message }); }
}
async function flush() { await act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); }); }
async function main() {
  const { useAlertsStream } = load('apps/web/store/alertsStream.ts');
  const { useAlerts } = load('apps/web/hooks/use-mock-data.ts');
  const { IncidentEventHistory } = load('apps/web/components/alerts/incident-event-history.tsx');
  const hookRoot = createRoot(document.getElementById('hook'));
  const historyRoot = createRoot(document.getElementById('history'));
  let latest;
  const filters = { view: 'incidents', siteId: 'unit-owned-site', query: 'unit-query' };
  function Consumer() { latest = useAlerts(filters); return null; }
  await act(async () => hookRoot.render(React.createElement(Consumer)));
  await flush();
  // Baseline page owned the subscription; use the same native store action if hook does not.
  if (!sockets.length) { await act(async () => useAlertsStream.getState().connect()); await flush(); }
  await act(async () => sockets.at(-1).open());
  await flush();
  await check('authorized missed-event refetch on native socket reconnect', async () => {
    assert.equal(latest.alerts[0].detectionCount, 2);
    const before = reads.length;
    listCount = 3;
    let resolveList;
    listDeferred = new Promise((resolve) => { resolveList = resolve; });
    await act(async () => sockets.at(-1).close());
    const reconnect = reconnectTimers.values().next().value;
    assert(reconnect, 'native reconnect timer missing');
    reconnectTimers.clear();
    await act(async () => reconnect());
    await flush();
    const previousUpdatedAt = latest.updatedAt;
    await act(async () => sockets.at(-1).open());
    await flush();
    assert(reads.length > before, 'reconnected socket did not refetch native authorized query');
    assert(reads.at(-1).includes('siteId=unit-owned-site') && reads.at(-1).includes('query=unit-query'));
    assert.equal(latest.stale, true, 'socket open incorrectly marked cached list synchronized');
    assert.equal(latest.updatedAt, previousUpdatedAt, 'socket open invented successful-read timestamp');
    await act(async () => resolveList(apiList()));
    listDeferred = null;
    await flush();
    assert.equal(latest.alerts[0].detectionCount, 3);
    assert.equal(latest.stale, false);
    assert.equal(typeof latest.updatedAt, 'number');
  });
  await check('expanded native history refresh preserves selection DOM across count and reconnect', async () => {
    await act(async () => historyRoot.render(React.createElement(IncidentEventHistory, { incidentId, detectionCount: 2 })));
    const details = document.querySelector('#history > details');
    await act(async () => { details.open = true; details.dispatchEvent(new dom.window.Event('toggle')); });
    await flush();
    assert.equal(details.querySelectorAll('article').length, 2);
    historyCount = 3;
    await act(async () => historyRoot.render(React.createElement(IncidentEventHistory, { incidentId, detectionCount: 3 })));
    await flush();
    assert.equal(document.querySelector('#history > details'), details);
    assert.equal(details.open, true);
    assert.equal(details.querySelectorAll('article').length, 3);
    const before = reads.filter((url) => url.includes('/incidents/')).length;
    await act(async () => sockets.at(-1).open());
    await flush();
    assert(reads.filter((url) => url.includes('/incidents/')).length > before, 'same-count reconnect reused old history');
    rejectHistory = true;
    await act(async () => sockets.at(-1).open());
    await flush();
    assert(details.querySelector('[role="alert"]'), 'failed history refresh is not disclosed');
    assert.equal(details.querySelectorAll('article').length, 3);
    rejectHistory = false;
    await act(async () => details.querySelector('button').click());
    await flush();
    assert.equal(details.querySelector('[role="alert"]'), null);
  });
  await check('real producer frames deduplicate by stable incident identity', async () => {
    const frame = { kind: 'alert', id: 'unit-event-3', cameraId: 'unit-owned-camera', ts: 1700000000002, type: 'unit-event', severity: 'high', incidentId, incidentDetectionCount: 3 };
    await act(async () => { sockets.at(-1).message(frame); sockets.at(-1).message(frame); });
    assert.equal(useAlertsStream.getState().rows.length, 1);
    assert.equal(useAlertsStream.getState().rows[0].incidentDetectionCount, 3);
    assert.equal(useAlertsStream.getState().countsByCamera['unit-owned-camera'], 1);
  });
  await check('both grouped sheet callers follow stable incident while exact event selection stays exact', async () => {
    const oldRecord = { id: 'unit-event-2', incidentId, detectionCount: 2 };
    const currentRecord = { id: 'unit-event-3', incidentId, detectionCount: 3 };
    const selectedPage = new Function('selectedAlert', 'selectedAlertTenantRef', 'tenantId', 'combinedAlerts', 'queryFilters',
      `return ${sheetExpression('apps/web/app/[locale]/alerts/page.tsx', 'AlertSheet')}`);
    assert.equal(selectedPage(oldRecord, { current: 'unit-tenant' }, 'unit-tenant', [currentRecord], { view: 'incidents' }), currentRecord);
    assert.equal(selectedPage(oldRecord, { current: 'unit-tenant' }, 'unit-tenant', [oldRecord, currentRecord], { view: 'events' }), oldRecord);
    assert.equal(selectedPage(oldRecord, { current: 'foreign' }, 'unit-tenant', [currentRecord], { view: 'incidents' }), null);
    const selectedHub = new Function('selectedDashAlert', 'alerts',
      `return ${sheetExpression('apps/web/components/dashboard/hub-dashboard.tsx', 'DashboardAlertSheet')}`);
    assert.equal(selectedHub(oldRecord, [currentRecord]), currentRecord);
  });
  await act(async () => { hookRoot.unmount(); historyRoot.unmount(); useAlertsStream.getState().disconnect(); });
  reconnectTimers.clear();
  dom.window.close();
  const receipt = { explicitUnitOnly: true, baseline, results, pass: results.every((result) => result.pass), nativeNetwork: false, auth: false, intake: false };
  fs.writeFileSync(path.join(__dirname, `DA06-web-reconnect-regression-${baseline ? 'baseline' : 'fixed'}-20261006.json`), JSON.stringify(receipt, null, 2));
  console.log(JSON.stringify(receipt));
  if (!receipt.pass) process.exitCode = 1;
}
main().catch((error) => { console.error(error.stack); process.exitCode = 1; dom.window.close(); });
