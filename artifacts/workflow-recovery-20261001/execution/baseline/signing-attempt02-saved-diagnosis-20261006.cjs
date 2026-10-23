const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const base = 'C:/Users/rahul/.codex/worktrees/customer-native-signin/veyviz-mobile-app-v2';
const hash = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const pin = p => ({path:p,sha256:hash(p)});
const read = p => JSON.parse(fs.readFileSync(p,'utf8'));
const admissionPath = base+'/artifacts/deploy/veyviz-staging-greenfield/customer-native-44d8dfb14df7-20261004-prep01/image-signing-builds/continuations/native-three-20261006-attempt02/admission.json';
const priorPath = path.join(path.dirname(admissionPath),'prior-readbacks.json');
const c = read(admissionPath), prior = read(priorPath);
const validation = base+'/artifacts/deploy/signing-validation';
const dirs = fs.readdirSync(validation).filter(n=>n.startsWith('signing-validator-readback-')).sort();
const proofs=[];
for (const name of dirs) {
  const dir=path.join(validation,name), consumed=path.join(dir,'consumed-continuation.json');
  if (!fs.existsSync(consumed)||hash(consumed)!==hash(admissionPath)) continue;
  for(const file of fs.readdirSync(dir).filter(n=>n.endsWith('.proof.result.json'))) {
    const resultPath=path.join(dir,file), result=read(resultPath);
    const key=file.slice(0,-'.proof.result.json'.length), job=c.jobs.find(j=>j.key===key);
    if(!job) throw Error('unexpected_saved_key:'+key);
    const proof=result.proof||result.verifiedNativeConditions;
    if(!proof||proof.buildId!==job.id) throw Error('saved_build_id_mismatch:'+key);
    proofs.push({key,buildId:job.id,result:pin(resultPath),request:pin(path.join(dir,key+'.proof.request.json')),valid:result.valid,properties:Object.keys(result),objects:proof.objects?.length,expiresAt:proof.security?.expiresAt,kmsAtBuildTime:proof.kmsVerification?.atBuildTime});
  }
}
if(proofs.length!==14||new Set(proofs.map(p=>p.key)).size!==14||proofs.some(p=>p.valid!==true||p.objects!==3||p.kmsAtBuildTime!==true)) throw Error('exact_fourteen_saved_valid_proofs_required');
if(prior.errors.length!==14||prior.errors.some(e=>!e.includes("The property 'nativeProofEligible' cannot be found"))||prior.results.length!==1||prior.results[0].key!=='keycloak'||prior.results[0].status!=='FAILURE') throw Error('actual_prior_summary_mismatch');
const report={schema:1,diagnosisOnly:true,actualAdmission:pin(admissionPath),actualPriorReadbacks:pin(priorPath),savedCoreProofs:proofs,allFourteenSavedCoreValid:true,authenticatedObjects:42,oldKeycloakFailureIsNotThrown:true,firstCondition:{file:base+'/tools/deploy/signing-validator-authenticated-20261006.ps1',expression:'blocker=$proof.blocker',error:"The property 'blocker' cannot be found on this object. Verify that the property exists.",reason:'Successful core results contain valid/proof, not blocker/verifiedNativeConditions.'},maskedBy:{expression:'$results|Where-Object{$_.nativeProofEligible}',error:"The property 'nativeProofEligible' cannot be found on this object. Verify that the property exists.",reason:'Catch rows omit the nativeProofEligible field.'},coreReevaluations:0,remoteReads:0,cloudSubmissions:0,sourceChanges:0};
const target=path.join(__dirname,'signing-attempt02-saved-diagnosis-actual-20261006.json');
fs.writeFileSync(target,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({receipt:pin(target),allFourteenSavedCoreValid:true,authenticatedObjects:42,keys:proofs.map(p=>p.key),firstCondition:report.firstCondition.expression,oldKeycloakFailureIsNotThrown:true}));
