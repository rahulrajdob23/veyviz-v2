'use strict';
// One native-renderer regression check; no owner/service/browser imports.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),os=require('node:os'),crypto=require('node:crypto');
const here=__dirname,base=path.join(here,'../offline-current-3f'),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const pins=JSON.parse(fs.readFileSync(path.join(here,'source-pins.json')));
assert(os.freemem()/1048576>=3072,'Fresh 3072MiB admission required; no automatic retry');
for(const root of [base,here]){
  const expected=JSON.parse(fs.readFileSync(path.join(root,'source-pins.json')));
  for(const [name,hash] of Object.entries(expected.sources))assert.equal(sha(fs.readFileSync(path.join(root,'native',name))),hash,name);
}
require('ts-node').register({transpileOnly:true,skipProject:true,compilerOptions:{module:'CommonJS',target:'ES2021',moduleResolution:'node',esModuleInterop:true}});
const modules=root=>({html:require(path.join(root,'native/services/reports/src/services/report-enterprise-html.renderer.ts')).renderEnterpriseReportHtml,
  forecast:require(path.join(root,'native/services/reports/src/services/report-forecast-renderer.ts')).renderDetectionForecast});
const old=modules(base),fixed=modules(here),raw=fs.readFileSync(pins.snapshot.path);
assert.equal(sha(raw),pins.snapshot.sha256);
const snapshot=JSON.parse(raw),data=structuredClone(snapshot.template),summary=fs.readFileSync(path.join(here,'../summary-readonly/retained-row-summary.txt'));
assert.equal(sha(summary),'14342f91fe5168b64698ef0103acfb753048e88e9afb7a9485c2d6073672c55f');
data.summary.text=summary.toString('utf8');data.meta.siteName='Demo Site '.repeat(24).trim();
const restored=structuredClone(data);restored.summary.text=snapshot.template.summary.text;restored.meta.siteName=snapshot.template.meta.siteName;
assert.deepEqual(restored,snapshot.template,'Only saved summary/display label may vary');
const escapeHtmlForCheck=require(path.join(here,'native/services/reports/src/utils/html.ts')).escapeHtml;
const stripDirections=html=>html.replace(/<\/?bdi\b[^>]*>/g,'').replace(/ dir="auto"/g,'');
const unchanged=structuredClone(data);
let checkedIsoTokens=0;
for(const locale of ['en','ar']){
  const input={data,localeInput:{...data.meta.runContext,locale}},before=old.html(input),after=fixed.html(input);
  assert.equal(stripDirections(after),stripDirections(before),`${locale}: text/roles/tables/metrics changed`);
  assert(after.includes('<p dir="auto">'+summary.toString('utf8').split('\n')[0]),'Saved English summary needs natural direction');
  for(const source of Object.values(data.siteFacts.sources)){
    assert(after.includes(`<p dir="auto">${escapeHtmlForCheck(source.reason)} `),'Leading owner text must remain outside bdi for natural paragraph direction');
  }
  assert(after.includes('<td dir="auto">'),'Shared cells need natural direction');
  if(locale==='ar'){
    const facts=data.siteFacts,tokens=[facts.capturedAt,...Object.values(facts.sources).flatMap(source=>[source.capturedAt,source.dataThrough,source.evaluatedFrom,source.evaluatedThrough]).filter(Boolean)];
    for(const token of tokens){
      assert(!before.includes(`<bdi dir="ltr">${token}</bdi>`),'Original unexpectedly isolates token');
      assert(after.includes(`<bdi dir="ltr">${token}</bdi>`),`Missing ISO isolation: ${token}`);checkedIsoTokens++;
    }
    assert(after.includes(`<bdi dir="ltr">[${new Date(facts.scope.from).toISOString()}, ${new Date(facts.scope.to).toISOString()})</bdi>`),'Window punctuation needs one LTR isolate');
  }
  assert.deepEqual(data,unchanged,'Native rendering must not mutate input');
}
const escape=require(path.join(here,'native/services/reports/src/utils/html.ts')).escapeHtml;
const hostile='<img src=x onerror=alert(1)>',synthetic=structuredClone(data);
synthetic.siteFacts.scope.siteId=hostile;
for(const source of Object.values(synthetic.siteFacts.sources)){source.reason=hostile;source.timeBasis=hostile;source.basis=hostile;}
const safe=fixed.html({data:synthetic,localeInput:{...data.meta.runContext,locale:'ar'}});
assert(!safe.includes(hostile));assert(safe.includes(`<bdi dir="ltr">${escape(hostile)}</bdi>`));assert(safe.includes(`<bdi dir="auto">${escape(hostile)}</bdi>`));
const forecast={status:'available',scope:{sourceRevision:'checked',timezone:'UTC'},forecast:[{day:'2026-10-05',point:1,lower:0,upper:2}],quality:{candidateMae:0}};
for(const locale of ['en','ar']){
  const before=old.forecast(forecast,locale),after=fixed.forecast(forecast,locale);
  assert.equal(stripDirections(after),stripDirections(before));assert(after.includes('<bdi dir="ltr">2026-10-05</bdi>'));
}
const receipt={status:'passed',checkedIsoTokens,englishAndArabicTextStructureIdenticalAfterDirectionAttributesRemoved:true,sharedTableAndSummaryDirection:true,forecastDateIsolation:true,escapingPreserved:true,
  originalSnapshotSHA256:sha(raw),originalSummarySHA256:sha(summary),repair:pins.repair,freeMiB:Math.floor(os.freemem()/1048576),rssMiB:Math.ceil(process.memoryUsage().rss/1048576),heapMiB:Math.ceil(process.memoryUsage().heapUsed/1048576),browserLaunches:0,databaseQueries:0};
assert(receipt.freeMiB>=3072);assert(receipt.rssMiB<=192);assert(receipt.heapMiB<=128);
const receiptPath=path.join(here,'check-bidi-receipt-final-source.json');
if(!fs.existsSync(receiptPath))fs.writeFileSync(receiptPath,JSON.stringify(receipt,null,2),{flag:'wx'});
console.log(JSON.stringify(receipt));
