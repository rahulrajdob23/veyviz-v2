'use strict';
// Render-only baseline: original persisted native owner runs -> actual enterprise HTML/charts/Chromium.
require('reflect-metadata');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const {createHash, randomUUID} = require('node:crypto'), {execFile} = require('node:child_process');
const {promisify} = require('node:util'), mongoose = require('mongoose');
const {deadline, safeError} = require('../ai-sync/runtime.cjs');
const exec = promisify(execFile), root = path.resolve(__dirname, '../../../..');
const product = name => require(path.join(root, 'services/reports/dist/services/reports/src', name));
const runtime = 'C:/Users/rahul/.cache/codex-runtimes/codex-primary-runtime/dependencies';
const python = `${runtime}/python/python.exe`;
const sourceName = 'summary-admission-real-analytics-2026-10-02T11-11-32.936Z-464a76fb-9c0b-44bf-9b4c-88434e1bdef3.json';
const sha = value => createHash('sha256').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)).digest('hex');
const json = value => JSON.parse(JSON.stringify(value));
const metrics = data => Object.fromEntries(['kpis','alerts','analytics','demographics','timeAnalysis','floorPerformance','operatorFacts','incidentFacts','siteFacts','forecast','sourceAvailability','evidence'].filter(key => data[key] !== undefined).map(key => [key, data[key]]));
const runId = randomUUID(), prefix = path.join(__dirname, `enterprise-pdf-frozen-${new Date().toISOString().replaceAll(':', '-')}-${runId}`);
const receipt = {runId, capturedAt: new Date().toISOString(), sourceReceipt: sourceName, completed: false, stage: 'preflight', checks: [], outputs: [], visualReview: 'pending_all_page_PNG_review', limits: [
  'Render-only baseline using unchanged persisted English/Arabic accepted runs admitted through actual native Topology/Analytics; no manufactured metrics, source availability or long-name variant.',
  'Actual compiled ReportsService saved-summary render and enterprise HTML/charts/Chromium PDF; independent installed pypdf/pdfplumber/PDFium extraction and every-page PNG previews.',
  'No public run, artifact receipt, GCS object/signing, delivery, scheduling, browser journey or staging renderer acceptance; original stored artifact and history are unchanged.',
  'Numeric truth checks compare every frozen fact value and saved count7 before/after; text extraction and glyph bounds are separate checks, not proof of all layout/Arabic shaping. Every-page visual review remains required.',
  'Unavailable source/forecast/coverage qualifiers stay frozen. No Analytics source reads, other-tenant mutations, storage writes or external network/message effects.',
]};
const cleanup = [];
let connect;
const frozenRows = [];
const effects = {summaryGenerations: 0, snapshotWrites: 0, storageCalls: 0, externalFetches: 0};
const extractScript = String.raw`
import sys,json,re,hashlib,pathlib
from pypdf import PdfReader
import pdfplumber
import pypdfium2 as pdfium
pdf_path=pathlib.Path(sys.argv[1]); output=pathlib.Path(sys.argv[2]); locale=sys.argv[3]
reader=PdfReader(str(pdf_path)); assert not reader.is_encrypted
assert 1 < len(reader.pages) <= 40, 'Expected bounded multipage native enterprise PDF'
font_rows=[]; pages=[]; texts=[]; previews=[]
with pdfplumber.open(str(pdf_path)) as doc:
    assert len(doc.pages)==len(reader.pages)
    for number,(page,measure) in enumerate(zip(reader.pages,doc.pages),1):
        width=float(page.mediabox.width); height=float(page.mediabox.height)
        assert 590 <= width <= 600 and 835 <= height <= 850, 'Expected native A4 page bounds'
        text=page.extract_text() or ''; texts.append(text)
        resources=page.get('/Resources',{}).get_object(); fonts=resources.get('/Font',{}).get_object()
        for key,ref in fonts.items():
            font=ref.get_object(); desc=font.get('/FontDescriptor')
            if desc is None:
                children=font.get('/DescendantFonts',[])
                if children: desc=children[0].get_object().get('/FontDescriptor')
            desc=desc.get_object() if desc is not None else {}
            font_rows.append({'page':number,'resource':str(key),'baseFont':str(font.get('/BaseFont','')),'subtype':str(font.get('/Subtype','')),'unicodeMap':font.get('/ToUnicode') is not None,'embedded':any(k in desc for k in ['/FontFile','/FontFile2','/FontFile3'])})
        outside=[c for c in measure.chars if c.get('x0',0)<-2 or c.get('x1',0)>width+2 or c.get('top',0)<-2 or c.get('bottom',0)>height+2]
        pages.append({'page':number,'width':width,'height':height,'textChars':len(text),'measuredGlyphs':len(measure.chars),'outsidePageGlyphs':len(outside),'outsideSamples':[{'codepoints':[hex(ord(x)) for x in c.get('text','')],'x0':round(c['x0'],2),'x1':round(c['x1'],2),'top':round(c['top'],2),'bottom':round(c['bottom'],2)} for c in outside[:8]]})
    all_measured=''.join(c.get('text','') for p in doc.pages for c in p.chars)
document=pdfium.PdfDocument(str(pdf_path)); pdfium_text=[]
for number in range(len(document)):
    page=document[number]; textpage=page.get_textpage(); pdfium_text.append(textpage.get_text_range()); textpage.close()
    bitmap=page.render(scale=1.25); image=bitmap.to_pil(); destination=output.with_name(output.name+f'-page-{number+1:02d}.png'); image.save(destination)
    previews.append({'page':number+1,'filename':destination.name,'width':image.width,'height':image.height,'sha256':hashlib.sha256(destination.read_bytes()).hexdigest()}); image.close(); bitmap.close(); page.close()
document.close()
combined='\n'.join(texts); textfile=output.with_name(output.name+'-text.txt'); textfile.write_text(combined,encoding='utf-8')
glyph_text=all_measured+'\n'+'\n'.join(pdfium_text)
arabic=sum(1 for ch in glyph_text if '\u0600'<=ch<='\u06ff' or '\u0750'<=ch<='\u077f' or '\u08a0'<=ch<='\u08ff' or '\ufb50'<=ch<='\ufdff' or '\ufe70'<=ch<='\ufeff')
replacement=glyph_text.count('\ufffd')
assert sum(p['measuredGlyphs'] for p in pages)>100, 'No independently measurable PDF glyphs'
assert replacement==0, 'Replacement glyphs in independently extracted text'
if locale=='ar':
    assert arabic>20, 'Arabic glyph codepoints missing'
    assert any(f['embedded'] and f['unicodeMap'] for f in font_rows), 'Arabic embedded Unicode font evidence absent'
result={'extractors':{'pypdf':__import__('pypdf').__version__,'pdfplumber':pdfplumber.__version__,'pdfium':'installed pypdfium2'},'pages':pages,'fonts':font_rows,'arabicGlyphCodepoints':arabic,'replacementGlyphs':replacement,'textCharacters':len(combined),'textSha256':hashlib.sha256(combined.encode()).hexdigest(),'outsidePageGlyphs':sum(p['outsidePageGlyphs'] for p in pages),'numericTokens':sorted(set(re.findall(r'[0-9٠-٩۰-۹]+(?:[.,٫][0-9٠-٩۰-۹]+)?',combined)))[:256],'textFile':textfile.name,'previews':previews,'visualReview':'pending_all_page_PNG_review'}
output.with_name(output.name+'-extraction.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(result,ensure_ascii=False))
`;
async function main() {
  const originalFetch = global.fetch;
  try {
    const source = JSON.parse(fs.readFileSync(path.join(__dirname, sourceName), 'utf8'));
    assert.equal(source.completed, true); assert.equal(source.runId, '464a76fb-9c0b-44bf-9b4c-88434e1bdef3');
    assert.equal(source.tenantId, `workflow-summary-admission-${source.runId}`);
    const selected = ['en','ar'].map(locale => {const rows = source.runs.filter(row => row.locale === locale && row.variant === 'accepted'); assert.equal(rows.length,1); return rows[0];});
    receipt.tenantId = source.tenantId; receipt.dbName = source.dbName;
    receipt.hashes = {runner: sha(fs.readFileSync(__filename)), prepared: sha(fs.readFileSync(path.join(__dirname, 'ENTERPRISE-PDF-FROZEN-PREPARED.md'))), sourceReceipt: sha(fs.readFileSync(path.join(__dirname, sourceName)))};
    for (const file of ['services/reports.service','services/report-snapshots.service','services/report-pdf.renderer','services/report-enterprise-html.renderer','services/report-charts','services/report-pdf']) {
      const sourceFile = path.join(root, 'services/reports/src', `${file}.ts`), compiled = require.resolve(path.join(root, 'services/reports/dist/services/reports/src', file));
      assert(fs.statSync(compiled).mtimeMs >= fs.statSync(sourceFile).mtimeMs, `stale_compiled:${file}`);
      receipt.hashes[file] = {source: sha(fs.readFileSync(sourceFile)), compiled: sha(fs.readFileSync(compiled))};
    }
    assert(fs.existsSync(python));
    for (const name of ['pypdf','pdfplumber','pypdfium2']) assert(fs.existsSync(`${runtime}/python/Lib/site-packages/${name}`), `missing_extractor:${name}`);
    Object.assign(process.env, {NODE_ENV: 'test', REPORT_RENDERER: 'html_playwright', REPORT_SUMMARY_LLM_ENABLED: 'false', INTERNAL_SERVICE_TLS_ENABLED: 'false'});
    for (const key of ['REPORT_SUMMARY_LLM_API_KEY','REPORT_SUMMARY_LLM_API_KEY_FILE','REPORTS_GATEWAY_BASE_URL','SMTP_HOST','SMTP_USER','SMTP_PASS','SMTP_FROM']) delete process.env[key];
    global.fetch = async () => {effects.externalFetches++; throw new Error('External fetch forbidden in frozen renderer baseline');};
    connect = async () => {const conn = await deadline(mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', {dbName: source.dbName, serverSelectionTimeoutMS: 3000, socketTimeoutMS: 15000, autoCreate: false, autoIndex: false}).asPromise(), 'mongo'); cleanup.push(() => conn.close()); return conn;};
    const conn = await connect();
    const {ReportRunSchema} = product('models/report-run.model'), {ReportSnapshotsService} = product('services/report-snapshots.service');
    const snapshots = new ReportSnapshotsService(conn.model('EnterpriseFrozenRun', ReportRunSchema));
    const rows = [];
    for (const selectedRun of selected) {
      const row = await snapshots.readRun(source.tenantId, selectedRun.context.reportRunId);
      assert.equal(row.tenantId, source.tenantId); assert.equal(row.reportRunId, selectedRun.context.reportRunId);
      assert.equal(typeof row.summary, 'string'); assert.equal(row.snapshot.summaryValidation, 'fact-id-v1');
      assert.equal(row.snapshot.template.meta.locale, selectedRun.locale);
      assert.equal(row.snapshot.template.operatorFacts.status, 'available');
      assert.equal(row.snapshot.template.operatorFacts.areas[0].currentPeople.value, 7);
      assert.equal(sha(metrics(row.snapshot.template)), selectedRun.metricHash);
      rows.push({row, selectedRun, before: json(row)});
      frozenRows.push({tenantId: row.tenantId, reportRunId: row.reportRunId, before: json(row)});
    }
    const {ReportsService} = product('services/reports.service'), {ReportSettingsService} = product('services/report-settings.service'), {ReportSettingsSchema} = product('models/report-settings.model'), {ReportSummaryLlmService} = product('services/report-summary-llm.service');
    const generic = name => conn.model(name, new mongoose.Schema({}, {strict: false, id: false, versionKey: false}), name);
    const settings = new ReportSettingsService(conn.model('EnterpriseFrozenSettings', ReportSettingsSchema));
    const llm = new ReportSummaryLlmService(); llm.generateSummary = async () => {effects.summaryGenerations++; throw new Error('Saved summary must not be regenerated');};
    snapshots.saveSummary = async () => {effects.snapshotWrites++; throw new Error('Snapshot writes forbidden');};
    snapshots.freeze = async () => {effects.snapshotWrites++; throw new Error('Snapshot writes forbidden');};
    snapshots.saveArtifact = async () => {effects.snapshotWrites++; throw new Error('Artifact receipt writes forbidden');};
    const storage = new Proxy({isEnabled: () => false}, {get(target, key) {
      if (key in target) return target[key];
      return async () => {effects.storageCalls++; throw new Error('Storage calls forbidden in frozen rendering baseline');};
    }});
    const owner = new ReportsService(...['occupancy_counts','alerts','camera_live_states','recordings','agents','cameras','perimeters','perimeter_events','scheduled_report_ticks'].map(generic), storage, settings, llm, snapshots);
    cleanup.push(() => owner.onModuleDestroy());
    const {renderReportPdf, resolveReportRendererMode} = product('services/report-pdf.renderer');
    assert.equal(resolveReportRendererMode(), 'html_playwright');
    receipt.stage = 'render_frozen_enterprise_pdfs';
    for (const {row, selectedRun, before} of rows) {
      const data = await deadline(owner.renderFrozenSnapshot(row), `saved_${selectedRun.locale}`);
      assert.deepEqual(json(metrics(data)), json(metrics(row.snapshot.template)));
      assert.equal(data.summary.text, row.summary); assert.equal(data.operatorFacts.areas[0].currentPeople.value, 7);
      const html = owner.renderTemplateHtml(data, data.meta.runContext);
      assert(!/\b(?:src|href)\s*=\s*["']https?:\/\//i.test(html), 'External HTML asset not allowed in native baseline');
      assert(!/@import|url\(\s*["']?https?:\/\//i.test(html), 'External HTML font/CSS not allowed in native baseline');
      const result = await deadline(renderReportPdf({data, localeInput: data.meta.runContext}), `native_pdf_${selectedRun.locale}`, 60000);
      assert.equal(result.pdfBuffer.subarray(0, 5).toString(), '%PDF-');
      const outputBase = `${prefix}-${selectedRun.locale}`, pdf = `${outputBase}.pdf`;
      fs.writeFileSync(pdf, result.pdfBuffer, {flag: 'wx'});
      const extracted = await exec(python, ['-c', extractScript, pdf, outputBase, selectedRun.locale], {windowsHide: true, timeout: 60000, maxBuffer: 4 * 1024 * 1024, env: {...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8'}});
      const info = JSON.parse(extracted.stdout);
      receipt.outputs.push({locale: selectedRun.locale, reportRunId: row.reportRunId, filename: path.basename(pdf), nativeFilename: result.filename, sha256: sha(result.pdfBuffer), sizeBytes: result.pdfBuffer.length, metricHash: sha(metrics(data)), summaryHash: sha(row.summary), originalArtifact: row.artifact ? {version: row.artifact.sha256, generation: row.artifact.generation} : null, htmlHash: sha(html), extraction: info});
      // Preserve genuinely failing output/measurements; do not crop or change native PDF output to conceal them.
      assert.equal(info.outsidePageGlyphs, 0, `outside_pdf_page_bounds:${selectedRun.locale}`);
      assert.deepEqual(json(row), before); assert.deepEqual(json(metrics(data)), json(metrics(row.snapshot.template)));
      receipt.checks.push({name: `${selectedRun.locale} actual frozen summary/facts render as multipage enterprise PDF`, passed: true, pages: info.pages.length, frozenPeople: data.operatorFacts.areas[0].currentPeople.value});
    }
    receipt.stage = 'independent_cold_readback';
    const cold = await connect(), coldSnapshots = new ReportSnapshotsService(cold.model('EnterpriseColdRun', ReportRunSchema));
    for (const {row, before} of rows) assert.deepEqual(json(await coldSnapshots.readRun(source.tenantId, row.reportRunId)), before);
    assert.deepEqual(effects, {summaryGenerations: 0, snapshotWrites: 0, storageCalls: 0, externalFetches: 0});
    receipt.checks.push({name: 'second Mongo connection proves exact original facts/summary/artifact/history unchanged', passed: true});
    receipt.completed = true; receipt.stage = 'complete_render_baseline_visual_review_pending';
  } catch (error) {receipt.error = safeError(error); process.exitCode = 1;}
  finally {
    global.fetch = originalFetch;
    if (!receipt.completed && connect && frozenRows.length) {
      try {
        const cold = await connect();
        const {ReportRunSchema} = product('models/report-run.model'), {ReportSnapshotsService} = product('services/report-snapshots.service');
        const snapshots = new ReportSnapshotsService(cold.model('EnterpriseFailureColdRun', ReportRunSchema));
        for (const row of frozenRows) assert.deepEqual(json(await snapshots.readRun(row.tenantId, row.reportRunId)), row.before);
        receipt.failureColdInvariance = {passed: true, checkedRuns: frozenRows.length};
      } catch (error) {receipt.failureColdInvariance = {passed: false, error: safeError(error)};}
    }
    for (const close of cleanup.reverse()) try {await deadline(Promise.resolve().then(close), 'cleanup', 10000);} catch (error) {(receipt.cleanupErrors ??= []).push(safeError(error)); receipt.completed = false; process.exitCode = 1;}
    receipt.effects = effects;
    fs.writeFileSync(`${prefix}.json`, JSON.stringify(receipt, null, 2), {flag: 'wx'});
    console.log(JSON.stringify({receipt: path.basename(`${prefix}.json`), completed: receipt.completed, stage: receipt.stage, outputs: receipt.outputs.map(item => ({locale: item.locale, filename: item.filename, sha256: item.sha256, pages: item.extraction.pages.length})), error: receipt.error}));
  }
}
main().catch(error => {console.error(safeError(error)); process.exitCode = 1;});
