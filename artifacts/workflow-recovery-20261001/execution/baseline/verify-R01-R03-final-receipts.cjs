'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto'),path=require('node:path');
const base='artifacts/workflow-recovery-20261001/execution/',dir=base+'reports/',prefix=dir+'R01-R03-display-after-2026-10-03T08-54-43.638Z-d66903bd-4d66-4497-987f-c8542c057fdc';
const read=p=>JSON.parse(fs.readFileSync(p)),digest=b=>crypto.createHash('sha256').update(b).digest('hex'),sha=p=>digest(fs.readFileSync(p));
const r=read(prefix+'.json'),c=read(prefix+'-chain.json'),cold=read(prefix+'-independent-cold.json'),pins=read(dir+'R01-R03-display-after-prepared-pins.json');
assert(r.completed&&c.completed&&cold.completed);assert.equal(r.stage,'complete');
assert.equal(sha(dir+'R01-R03-joined-display-after.cjs'),r.hashes.runner);
assert.equal(sha('apps/web/tests/e2e/report-preview-generation-output-connected-owner.spec.ts'),r.hashes.spec);
for(const p of r.nativePins){assert.equal(sha(p.source),p.sourceSha256,p.source);assert.equal(sha(p.dist),p.distSha256,p.dist);assert(fs.statSync(p.dist).mtimeMs>=fs.statSync(p.source).mtimeMs,p.source);}
for(const [file,hash]of Object.entries(r.hashes.webSources))assert.equal(sha('apps/web/'+file),hash,file);
for(const [file,hash]of Object.entries(pins.helpers))assert.equal(sha(path.join(dir,file)),hash,file);
assert.equal(fs.readFileSync('apps/web/.next/BUILD_ID','utf8').trim(),r.buildId);
const before=c.generated.cold,after=c.finalCold,row=before.runs[0],meta=c.preview.data.meta,ctx=meta.runContext;
assert.equal(ctx.tenantId,r.tenantId);assert.equal(ctx.site,'siteA');assert.equal(ctx.timezone,'America/New_York');assert.equal(new Date(ctx.to)-new Date(ctx.from),3600000);
const clock=new Intl.DateTimeFormat('en-GB',{timeZone:ctx.timezone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}),date=new Intl.DateTimeFormat('en-US',{timeZone:ctx.timezone,year:'numeric',month:'2-digit',day:'2-digit'});
const window=clock.format(new Date(ctx.from))+' - '+clock.format(new Date(ctx.to))+' ('+ctx.timezone+')';assert.equal(meta.window,window);
assert.equal(row.reportRunId,meta.reportId);assert.equal(c.generated.response.reportId,row.reportRunId);assert.deepEqual(before.renderInput,c.preview.data);assert.deepEqual(row.snapshot.template,c.preview.data);
const html=fs.readFileSync(prefix+'-paired-preview.html','utf8'),htmlWindow=date.format(new Date(ctx.from))+', '+clock.format(new Date(ctx.from))+' – '+date.format(new Date(ctx.to))+', '+clock.format(new Date(ctx.to))+' ('+ctx.timezone+')';
assert(html.includes(htmlWindow)&&html.includes(meta.reportId)&&html.includes('siteA'));assert.equal(digest(JSON.stringify(html)),c.preview.htmlSha256);
// Python hashes extracted LF text before Windows write_text translates line endings.
const extracted=fs.readFileSync(c.originalExtraction.semanticTextFile,'utf8');assert.equal(digest(extracted.replace(/\r\n/g,'\n')),c.originalExtraction.semanticTextSha256);
const text=extracted.replace(/\s+/g,' ');
for(const value of ['siteA',window,'America/New_York','Alerts: 1','operational=1','Mall People Estimate: Unavailable','Reporting-day Entries: Unavailable'])assert(text.includes(value),value);
assert(text.replace(/\s+/g,'').includes(row.reportRunId.replace(/\s+/g,'')));assert.equal(c.preview.data.alerts.total,1);assert.equal(c.preview.data.alertTotals.operational,1);
assert.equal(c.preview.data.kpis.mallPeopleEstimate,null);assert.equal(c.preview.data.kpis.totalEntries,null);
const pdfSha=sha(prefix+'-original.pdf');assert.equal(pdfSha,row.artifact.sha256);assert.equal(pdfSha,c.downloadSha256);assert.equal(pdfSha,c.originalExtraction.pdfSha256);assert.equal(pdfSha,before.smtp.submissions[0].pdfSha256);
assert.equal(digest(Buffer.from(before.objects[0].bytes,'base64')),pdfSha);assert.equal(before.objects[0].key,row.artifact.objectKey);assert.equal(before.objects[0].generation,row.artifact.generation);
assert.equal(before.smtp.accepted,1);assert.equal(before.smtp.submissions[0].sourceId,row.reportRunId);assert.equal(before.jobs[0].sourceId,row.reportRunId);assert.equal(before.jobs[0].providerAcceptanceState,'accepted');
assert.equal(c.mutation.ack.data.status,'accepted');assert.deepEqual(after.runs.find(x=>x.reportRunId===row.reportRunId),row);
for(const collection of ['objects','jobs','attempts'])assert.deepEqual(after[collection],before[collection],collection);
assert.equal(after.runs.length,2);assert.equal(c.refreshed.data.incidentFacts.detectionTotal,2);assert.notEqual(c.refreshed.data.meta.reportId,row.reportRunId);assert.deepEqual(after.sourceCounts,{alerts:2,journal:2});
for(const collection of ['runs','objects','jobs','attempts']){const entry=cold.checks.find(x=>x.name===collection+' whole rows unchanged');assert(entry);assert.equal(entry.count,after[collection].length);assert.equal(entry.sha256,digest(JSON.stringify(after[collection])));}
assert(cold.checks.filter(x=>x.name==='owned listener closed').every(x=>x.result==='ECONNREFUSED'));assert.equal(r.smtp.accepted,1);assert.deepEqual(r.smtp.failures,[]);
const result={passed:true,families:['R01','R03'],nativePairs:r.nativePins.length,webSources:Object.keys(r.hashes.webSources).length,helpers:Object.keys(pins.helpers).length,pdfSha256:pdfSha,receiptSha256:sha(prefix+'.json'),chainSha256:sha(prefix+'-chain.json'),coldSha256:sha(prefix+'-independent-cold.json'),checks:'Original paired HTML/PDF semantic fields, frozen full snapshot, unchanged old run, new refresh, whole independent cold rows and exact object/download/SMTP hashes',limits:r.limits};
fs.writeFileSync(base+'baseline/R01-R03-final-independent-verification.json',JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({passed:true,families:result.families,nativePairs:result.nativePairs,webSources:result.webSources}));
