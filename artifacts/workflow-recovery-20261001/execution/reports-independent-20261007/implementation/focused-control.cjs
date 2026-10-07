'use strict';
// Isolated component regression. Mocked access/read responses are not acceptance evidence.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const {createRequire, Module} = require('node:module');
const req = createRequire(path.join(process.cwd(), 'apps/web/package.json'));
const {JSDOM} = req('jsdom'), React = req('react'), ts = req('typescript');
const dom = new JSDOM('<!doctype html><body></body>', {url: 'https://component.invalid/en/reports'});
for (const [key, value] of Object.entries({window: dom.window, document: dom.window.document,
  navigator: dom.window.navigator, HTMLElement: dom.window.HTMLElement,
  HTMLButtonElement: dom.window.HTMLButtonElement, IS_REACT_ACT_ENVIRONMENT: false})) {
  Object.defineProperty(global, key, {value, configurable: true, writable: true});
}
const {createRoot} = req('react-dom/client'), {flushSync} = req('react-dom');
async function settle() {await new Promise(resolve => setImmediate(resolve)); flushSync(() => {});}
const native = tag => React.forwardRef(({asChild, ...props}, ref) => React.createElement(tag, {...props, ref}));
const toast = () => {};
const translate = key => key;
const mocks = {
  'next-auth/react': {useSession: () => ({status: 'authenticated'})},
  'next-intl': {useLocale: () => 'en', useTranslations: () => translate},
  '@veyviz/contracts/dist/report-artifact-access': {reportArtifactHistoryResponseSchema: {parse: x => x}},
  '@/components/access-denied-state': {AccessDeniedState: () => null},
  '@/components/ui/button': {Button: native('button')}, '@/components/ui/input': {Input: native('input')},
  '@/hooks/use-effective-access': {useEffectiveAccess: () => ({access: {}, loading: false})},
  '@/i18n/navigation': {Link: native('a')}, '@/lib/delivery-truth': {},
  '@/lib/report-delivery-status': {}, '@/hooks/use-toast': {useToast: () => ({toast})},
  '@/lib/access-control': {hasAccess: () => true, canFetchProtectedFrontendData: () => true},
};
function compile(filename) {
  const source = fs.readFileSync(filename, 'utf8');
  const result = ts.transpileModule(source, {reportDiagnostics: true, compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  }});
  assert.equal(result.diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
  const mod = new Module(filename);
  mod.require = id => id in mocks ? mocks[id] : req(id);
  mod._compile(result.outputText, filename);
  return mod.exports;
}
mocks['@/lib/report-run'] = compile(path.join(process.cwd(), 'apps/web/lib/report-run.ts'));
async function scenario(filename, moveFocus, success) {
  let finish;
  global.fetch = async url => {
    if (url === '/web-api/reports/summary') return new Promise(resolve => {finish = resolve;});
    if (url === '/web-api/reports/history') return {ok: true, json: async () => ({data: []})};
    if (url === '/web-api/reports/recipients') return {ok: true, json: async () => ({emails: []})};
    throw new Error('Unexpected component request: ' + url);
  };
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host), Page = compile(filename).default;
  try {
    flushSync(() => root.render(React.createElement(Page))); await settle();
    const button = [...host.querySelectorAll('button')].find(e => e.textContent === 'loadSummary');
    const site = host.querySelector('input[aria-label="siteLabel"]');
    button.focus(); assert.ok(document.activeElement === button);
    flushSync(() => button.dispatchEvent(new window.MouseEvent('click', {bubbles: true})));
    assert.equal(button.disabled, true, 'real component must enter pending state');
    // JSDOM does not reproduce Chromium's disabled-button blur; model that platform seam explicitly.
    document.body.tabIndex = -1; document.body.focus(); assert.ok(document.activeElement === document.body);
    if (moveFocus) site.focus();
    finish({ok: success, text: async () => JSON.stringify(success ? {display: {text: 'Component summary'}} : {})});
    await settle();
    return {focusRestoredOrPreserved: document.activeElement === (moveFocus ? site : button),
      errorAlert: success || host.querySelector('[role="alert"]')?.textContent === 'summaryFailed',
      pendingCleared: !button.disabled,
      summaryLive: !success || host.querySelector('[data-testid="report-summary-result"]')?.getAttribute('aria-live') === 'polite'};
  } finally {flushSync(() => root.unmount()); host.remove();}
}
async function cssControl(variant) {
  const filename = path.join(__dirname, variant, 'apps/web/components/layout/top-bar.tsx');
  const result = await req('postcss')([req('tailwindcss')({content: [{raw: fs.readFileSync(filename, 'utf8'),
    extension: 'tsx'}], corePlugins: {preflight: false}})]).process('@tailwind utilities;', {from: undefined});
  let truncateRule = false;
  result.root.walkRules(rule => {
    if (!rule.selector.includes('>span')) return;
    const values = Object.fromEntries(rule.nodes.filter(n => n.type === 'decl').map(n => [n.prop, n.value]));
    if (values.overflow === 'hidden' && values['text-overflow'] === 'ellipsis' && values['white-space'] === 'nowrap') truncateRule = true;
  });
  if (variant === 'patched') fs.writeFileSync(path.join(__dirname, 'picker-utilities.css'), result.css);
  return truncateRule;
}
(async () => {
  const deadline = setTimeout(() => {console.error('Focused component control exceeded 45 seconds'); process.exit(1);}, 45000);
  const results = {};
  for (const variant of ['original', 'patched']) {
    console.log('Checking ' + variant + ' component');
    const file = path.join(__dirname, variant, 'apps/web/app/[locale]/reports/page.tsx');
    results[variant] = {failure: await scenario(file, false, false),
      movedFocus: await scenario(file, true, false), success: await scenario(file, false, true),
      selectedValueTruncates: await cssControl(variant)};
  }
  assert.equal(results.original.failure.errorAlert, false, 'negative control must reproduce missing alert');
  assert.equal(results.original.failure.focusRestoredOrPreserved, false, 'negative control must reproduce lost focus');
  assert.equal(results.original.selectedValueTruncates, false);
  for (const row of ['failure', 'movedFocus', 'success']) {
    for (const [check, value] of Object.entries(results.patched[row])) assert.equal(value, true, row + ': ' + check);
  }
  assert.equal(results.patched.selectedValueTruncates, true);
  clearTimeout(deadline);
  fs.writeFileSync(path.join(__dirname, 'focused-control-result.json'), JSON.stringify({
    at: new Date().toISOString(), result: 'PASS', evidenceType: 'mocked isolated component and generated CSS',
    browserDisabledBlur: 'explicit platform seam; JSDOM does not implement it', familyAccepted: [], results,
  }, null, 2) + '\n');
  console.log(JSON.stringify({result: 'PASS', negativeControl: 'missing alert/lost focus/no truncation',
    patched: 'alert/restored focus/preserved moved focus/success focus/scoped CSS', familyAccepted: []}));
  dom.window.close();
})().catch(error => {console.error(error.stack); dom.window.close(); process.exitCode = 1;});
