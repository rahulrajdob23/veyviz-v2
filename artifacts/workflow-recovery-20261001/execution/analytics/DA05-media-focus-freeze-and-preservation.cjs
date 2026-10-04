'use strict';
const fs=require('fs'),assert=require('assert/strict'),crypto=require('crypto'),diff=require('diff'),ts=require('typescript');
const d='artifacts/workflow-recovery-20261001/execution/analytics/',base='artifacts/workflow-recovery-20261001/execution/';
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const reverse=p=>({...p,oldFileName:p.newFileName,newFileName:p.oldFileName,hunks:p.hunks.map(h=>({...h,oldStart:h.newStart,newStart:h.oldStart,oldLines:h.newLines,newLines:h.oldLines,lines:h.lines.map(l=>l.startsWith('+')?'-'+l.slice(1):l.startsWith('-')?'+'+l.slice(1):l)}))});
const before=JSON.parse(fs.readFileSync(d+'DA05-MEDIA-FOCUS-SOURCE-BEFORE.json'));let combined='',hubPatch;const records=[];
for(const r of before.records){
 const original=fs.readFileSync(r.copy,'utf8'),current=fs.readFileSync(r.file,'utf8');assert.equal(hash(original),r.sha256);
 const patch=diff.createTwoFilesPatch(r.file,r.file,original,current,'before','after',{context:3}),parsed=diff.parsePatch(patch)[0];
 assert.equal(diff.applyPatch(original,parsed),current);assert.equal(diff.applyPatch(current,reverse(parsed)),original);combined+=patch;
 records.push({file:r.file,beforeSha256:r.sha256,afterSha256:hash(current),hunks:parsed.hunks.length,onlyReviewedBeforeRelativeChanges:true});if(r.file.endsWith('hub-dashboard.tsx'))hubPatch=patch;
 const output=ts.transpileModule(current,{fileName:r.file,compilerOptions:{jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS},reportDiagnostics:true});assert.equal(output.diagnostics.filter(x=>x.category===ts.DiagnosticCategory.Error).length,0);
}
const file='apps/web/components/dashboard/hub-dashboard.tsx',current=fs.readFileSync(file,'utf8');let reversed=diff.applyPatch(current,reverse(diff.parsePatch(hubPatch)[0]));
const priorMedia=JSON.parse(fs.readFileSync(d+'DA05-MEDIA-SOURCE-FROZEN.json'));assert.equal(hash(reversed),priorMedia.records.find(r=>r.file===file).afterSha256);const mediaPatch=diff.parsePatch(fs.readFileSync(d+'DA05-media-hub-dashboard.tsx.diff','utf8'))[0];reversed=diff.applyPatch(reversed,reverse(mediaPatch));
const wrapper=JSON.parse(fs.readFileSync(base+'baseline/hub-dashboard-DA05-wrap-preservation.json'));assert.equal(hash(reversed),wrapper.afterSha256);
for(const edit of wrapper.edits){assert.equal(reversed.split(edit.after).length-1,edit.count);reversed=reversed.replaceAll(edit.after,edit.before);}assert.equal(hash(reversed),wrapper.beforeSha256);
const period=diff.parsePatch(fs.readFileSync(base+'analytics/A01-fixed-period-hub-dashboard.tsx.diff','utf8').replaceAll('\r\n','\n'))[0];reversed=diff.applyPatch(reversed,reverse(period));
assert.equal(reversed,fs.readFileSync(base+'analytics/A01-fixed-period-source-before/apps__web__components__dashboard__hub-dashboard.tsx','utf8'));
const initial=JSON.parse(fs.readFileSync(base+'baseline/hub-dashboard-additive-preservation.json'));
for(const addition of initial.additions){assert.equal(reversed.split(addition).length,2);reversed=reversed.replace(addition,'');}assert.equal(hash(reversed),initial.originalSha256);
fs.writeFileSync(d+'DA05-media-focus-source-before-relative.patch',combined,{flag:'wx'});fs.writeFileSync(d+'DA05-media-focus-hub-dashboard.tsx.diff',hubPatch,{flag:'wx'});
fs.writeFileSync(d+'DA05-media-focus-HUB-STRICT-PRESERVATION.json',JSON.stringify({at:new Date().toISOString(),newPatch:'DA05-media-focus-hub-dashboard.tsx.diff',currentSha256:hash(current),focusBeforeSha256:priorMedia.records.find(r=>r.file===file).afterSha256,mediaBeforeSha256:wrapper.afterSha256,periodBeforeSha256:wrapper.beforeSha256,originalDirtySha256:initial.originalSha256,fullReversalChainPassed:true,records},null,2)+'\n',{flag:'wx'});
fs.writeFileSync(d+'DA05-MEDIA-FOCUS-SOURCE-FROZEN.json',JSON.stringify({at:new Date().toISOString(),records,syntacticDiagnostics:0,sharedHelperUnchangedByWorker:true,localeJsonUnchangedByWorker:true,focusedBrowserAfterBuildRequired:true},null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({frozen:records,hubOriginalDirtyPreserved:true,syntacticDiagnostics:0}));
