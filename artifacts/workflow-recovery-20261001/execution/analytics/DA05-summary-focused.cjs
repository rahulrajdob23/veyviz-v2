// Unit hook seam for locale only; actual component, next-intl translator and catalog.
// This does not assert browser hydration or owner/network behavior.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const Module = require('node:module');
const root = path.resolve(__dirname, '../../../..');
const web = path.join(root, 'apps/web');
const appRequire = Module.createRequire(path.join(web, 'package.json'));
const ts = appRequire('typescript');
const React = appRequire('react');
const { renderToStaticMarkup } = appRequire('react-dom/server');
const { createTranslator } = appRequire('next-intl');
let currentLocale = 'en';
const cache = new Map();
function loadSource(file) {
  if (cache.has(file)) return cache.get(file).exports;
  const result = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    fileName: file, reportDiagnostics: true,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  });
  assert.equal((result.diagnostics || []).filter((d) => d.category === ts.DiagnosticCategory.Error).length, 0);
  const m = new Module(file);
  m.filename = file;
  m.require = (name) => name === 'next-intl' ? {
    useLocale: () => currentLocale,
    useTranslations: (namespace) => createTranslator({ locale: currentLocale, messages: DASHBOARD_MESSAGES[currentLocale], namespace }),
  } : name.startsWith('@/') ? loadSource(path.join(web, name.slice(2) + '.ts')) : appRequire(name);
  cache.set(file, m);
  m._compile(result.outputText, file);
  return m.exports;
}
const { IncidentSummaryDetails } = loadSource(path.join(web, 'components/alerts/incident-summary-details.tsx'));
const { DASHBOARD_MESSAGES } = loadSource(path.join(web, 'i18n/messages/dashboard.ts'));
const checks = [];
function render(locale, aiRule) {
  currentLocale = locale;
  return renderToStaticMarkup(React.createElement(IncidentSummaryDetails, { payload: { aiRule } }));
}
function check(name, fn) { fn(); checks.push(name); }
check('queue actual value and reported limit outside technical details', () => {
  const html = render('en', { thresholdType: 'ai_rule_queue_threshold', metrics: { queueDepth: 12 }, thresholds: { queueDepthThreshold: 11 } });
  assert.match(html.split('<details')[0], /Queue depth: 12 · Limit: 11/);
});
check('missing limit stays explicitly unreported and zero measurement is retained', () => {
  assert.match(render('en', { thresholdType: 'ai_rule_queue_threshold', metrics: { queueDepth: 0 } }).split('<details')[0], /Queue depth: 0 · Limit not reported/);
});
check('invalid and unknown measurements do not invent a primary value', () => {
  for (const value of [undefined, null, '12', NaN, Infinity, -1]) {
    assert.doesNotMatch(render('en', { thresholdType: 'ai_rule_queue_threshold', metrics: { queueDepth: value } }).split('<details')[0], /Queue depth:/);
  }
  assert.doesNotMatch(render('en', { thresholdType: 'unrecognized', metrics: { queueDepth: 12 }, thresholds: { queueDepthThreshold: 11 } }).split('<details')[0], /Queue depth:/);
});
check('invalid reported limit does not become a guessed threshold', () => {
  for (const limit of ['11', NaN, Infinity, -1]) {
    assert.match(render('en', { thresholdType: 'ai_rule_queue_threshold', metrics: { queueDepth: 12 }, thresholds: { queueDepthThreshold: limit } }).split('<details')[0], /Limit not reported/);
  }
});
check('crowd dwell and restricted metrics keep their own actual limits', () => {
  for (const [type, metrics, thresholds, expected] of [
    ['crowd_threshold_exceeded', { occupancy: 15 }, { crowdThreshold: 14 }, 'Occupancy: 15 · Limit: 14'],
    ['ai_rule_dwell_threshold', { dwellSeconds: 61 }, { dwellThresholdSeconds: 60 }, 'Dwell time (seconds): 61 · Limit: 60'],
    ['ai_rule_restricted_presence', { occupancy: 2, dwellSeconds: 31 }, { presenceThreshold: 1, dwellThresholdSeconds: 30 }, 'Occupancy: 2 · Limit: 1'],
  ]) assert.ok(render('en', { thresholdType: type, metrics, thresholds }).split('<details')[0].includes(expected));
});
check('Arabic uses actual catalogue labels and locale number formatting', () => {
  const html = render('ar', { thresholdType: 'ai_rule_queue_threshold', metrics: { queueDepth: 12 }, thresholds: { queueDepthThreshold: 11 } });
  assert.ok(html.includes('طول الطابور'));
  assert.ok(html.includes('الحد'));
  assert.ok(html.includes(new Intl.NumberFormat('ar').format(12)));
  assert.ok(html.includes(new Intl.NumberFormat('ar').format(11)));
});
console.log(JSON.stringify({ checkedAt: new Date().toISOString(), checks, count: checks.length }, null, 2));
