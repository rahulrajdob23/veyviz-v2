'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto'),path=require('node:path');
const base='artifacts/workflow-recovery-20261001/execution/',dir=base+'drawing/',read=p=>JSON.parse(fs.readFileSync(p)),sha=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const reportPath=dir+'D19-current-custody-report.json',r=read(reportPath);assert.equal(r.status,'passed');assert.equal(r.checks.length,5);assert(r.checks.every(x=>x.passed));
assert.equal(sha(dir+'D19-current-custody-audit.cjs'),r.auditSha256);
for(const x of r.receipts){assert.equal(sha(x.path),x.sha256);const receipt=read(x.path);assert.equal(receipt.status,'passed');assert(receipt.checks.every(x=>x.passed));}
for(const x of r.sourceCustody){assert.equal(sha(x.path),x.currentSha256,x.path);const old=fs.existsSync(x.receiptBytes)?x.receiptBytes:path.join(dir,x.receiptBytes);assert.equal(sha(old),x.receiptSha256,old);if(x.exactDeltaPatch)assert.equal(sha(x.exactDeltaPatch),x.patchSha256);}
const calibration=r.sourceCustody.find(x=>x.path.endsWith('/camera-calibrations.service.ts'));
const text=p=>fs.readFileSync(p,'utf8'),before=text(calibration.receiptBytes),after=text(calibration.path);
for(const value of [before,after]){const start=value.indexOf('    if (draft.drawingRuleSet) {'),end=value.indexOf('    for (const geometry',start);assert(start>=0&&end>start+100,'Nonempty actual V2 validation branch');}
assert.equal(after.slice(after.indexOf('    if (draft.drawingRuleSet) {'),after.indexOf('    for (const geometry',after.indexOf('    if (draft.drawingRuleSet) {'))),before.slice(before.indexOf('    if (draft.drawingRuleSet) {'),before.indexOf('    for (const geometry',before.indexOf('    if (draft.drawingRuleSet) {'))));
assert.equal(sha(path.join(dir,r.coldCustody.path)),r.coldCustody.sha256);
for(const x of r.nativeCustody)assert.equal(sha(path.join(dir,x.path)),x.sha256);
const snapshot=read(path.join(dir,r.coldCustody.path));for(const[k,cols]of Object.entries(snapshot)){const expected=r.coldCustody.databases[k];assert.equal(Object.keys(cols).length,expected.collections);assert.equal(Object.values(cols).reduce((n,rows)=>n+rows.length,0),expected.rows);}
const result={passed:true,family:'D19',originalReceiptChecks:r.receipts.map(x=>read(x.path).checks.length),currentSourceQualifications:4,coldCollections:Object.values(r.coldCustody.databases).reduce((n,x)=>n+x.collections,0),coldRows:Object.values(r.coldCustody.databases).reduce((n,x)=>n+x.rows,0),reportSha256:sha(reportPath),scope:'Qualified current source applicability of actual retained concurrency; one new full native BSON cold audit corroborates persistence without replaying concurrency.',limits:r.limits};
fs.writeFileSync(base+'baseline/D19-final-independent-verification.json',JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({passed:true,family:'D19',coldCollections:result.coldCollections,coldRows:result.coldRows}));
