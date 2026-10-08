'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),ts=require('typescript');
const root=path.resolve(__dirname,'../../../..'),lane=path.join(root,'artifacts/workflow-recovery-20261001/execution/reports-independent-20261007/bidi-repair');
const source=fs.readFileSync(path.join(lane,'native/services/reports/src/services/report-enterprise-html.renderer.ts'),'utf8');
const factsPath='C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2/services/reports/src/services/report-site-facts.ts';
const facts=fs.readFileSync(factsPath,'utf8');
const declaration=facts.match(/export type SiteReportSource = \{[\s\S]*?\n\};/)[0].replace('export ','');
const helper=source.match(/function ltr\(value: string\) \{[\s\S]*?\n\}/)[0];
const programText='declare function escapeHtml(value: unknown): string;\n'+declaration+'\n'+helper+'\ndeclare const source: SiteReportSource;\nif(source.capturedAt) ltr(source.basis);\n';
function diagnose(text) {
  const options={strict:true,noEmit:true,target:ts.ScriptTarget.ES2021,lib:['lib.es5.d.ts'],types:[]};
  const virtual=path.join(__dirname,'reports-pdf-integration-review-20261008.virtual.ts'),host=ts.createCompilerHost(options),get=host.getSourceFile.bind(host);
  host.getSourceFile=(file,...args)=>path.resolve(file)===virtual?ts.createSourceFile(file,text,options.target,true):get(file,...args);
  return ts.getPreEmitDiagnostics(ts.createProgram([virtual],options,host)).map(d=>({code:d.code,message:ts.flattenDiagnosticMessageText(d.messageText,' ')}));
}
const before=diagnose(programText),after=diagnose(programText.replace('ltr(value: string)','ltr(value: unknown)'));
assert.equal(before.length,1);assert.equal(before[0].code,2345);assert.equal(after.length,0);
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
const receipt={kind:'exact-optional-basis-type-control',passed:true,typescriptVersion:ts.version,strict:true,actualSourceSha256:sha(source),actualSiteFactsSha256:sha(facts),originalDiagnostics:before,minimumContractControlDiagnostics:after,recommendedChange:'ltr(value: unknown), matching existing escapeHtml(unknown)',effects:0,rssMiB:Math.ceil(process.memoryUsage().rss/1048576)};
fs.writeFileSync(path.join(__dirname,'reports-pdf-integration-review-20261008.type-check.actual.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({passed:true,originalDiagnostic:before[0],controlDiagnostics:after.length,rssMiB:receipt.rssMiB}));
