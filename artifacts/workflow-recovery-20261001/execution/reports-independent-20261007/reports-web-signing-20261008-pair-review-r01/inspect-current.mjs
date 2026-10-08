import fs from 'node:fs';
const base='E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/iam-successor-runtime-20261008/';
const read=name=>JSON.parse(fs.readFileSync(base+name,'utf8'));
for(const name of ['final-runtime-READY03.json','final-runtime-continuation-ROOT03.json','final-successor38-actual-result02.json']) {
 const x=read(name); console.log(JSON.stringify({name,keys:Object.keys(x),packet:x.packet,continuation:x.continuation,request:x.request,selectedPlan:x.selectedPlan,finalCandidate:x.finalCandidate,proof38:x.proof38,selected:x.selectedProofs?.length,records:x.effectiveRecords?.length,imports:x.importedSelectedProofs?.length}));
}
const r=read('final-runtime-continuation-ROOT03.json'),p=read('final-full38-continuation-READY02.json');
console.log(JSON.stringify({changedFields:Object.keys(r).filter(k=>JSON.stringify(r[k])!==JSON.stringify(p[k])),sameRecords:JSON.stringify(r.effectiveRecords)===JSON.stringify(p.effectiveRecords),sameImports:JSON.stringify(r.importedSelectedProofs)===JSON.stringify(p.importedSelectedProofs)}));
console.log(JSON.stringify({replacements:r.replacements.filter(x=>['reports-service','web'].includes(x.key)),retired:r.retiredSubmissions.filter(x=>['reports-service','web'].includes(x.key)),sameExecutorCommit:r.executorCommit===p.executorCommit,currentExecutorConfig:r.executorConfigDigest,currentSigning:r.currentSigningConfig}));
