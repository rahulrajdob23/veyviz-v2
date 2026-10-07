'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const base=__dirname,prefix='full38-admission-after-history-fix-20261007-',read=p=>JSON.parse(fs.readFileSync(p,'utf8')),pin=p=>({path:p,sha256:crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')});
const verify=(p,parse=true)=>{if(pin(p.path).sha256!==p.sha256)throw Error('immutable_pin_changed:'+p.path);return parse?read(p.path):null;};
if(!process.argv[2])throw Error('sealed_full38_packet_required');const packetPin=pin(path.resolve(process.argv[2])),c=verify(packetPin),ready={sourcePins:{executor:c.executor,wrapper:c.validator,core:c.nativeCore}},core=require(c.nativeCore.path);verify(c.nativeCore,false);verify(c.executor,false);verify(c.validator,false);
const tablePath=path.join(base,'release-gate-finish-20261007-full38-table.json'),table=read(tablePath),mapPath=path.join(base,'alerts-audit-effective38-20261007-security-disposition03.json'),map=read(mapPath);
const actual=read(path.join(base,prefix+'import-actual-readonly-result.json'));
if(!actual.admissionPassed||!actual.proofPassed)throw Error('actual_source_admission_and_Audit_proof_required');
const jobs=c.jobs.map(job=>({job,custody:[job.originalSubmitted]}));
const dirs=path.join(c.original.submissionDirectory,'continuations');
for(const dir of fs.readdirSync(dirs,{withFileTypes:true}).filter(x=>x.isDirectory()))for(const name of fs.readdirSync(path.join(dirs,dir.name)).filter(x=>x.endsWith('.planned.json'))){const p=path.join(dirs,dir.name,name),s=p.replace('.planned.json','.native-submit.json'),planned=read(p),submitted=read(s);jobs.push({job:{...planned,id:submitted.id},custody:[pin(p),pin(s)]});}
for(const key of ['analytics-service','api-gateway','device-identity-service']){const captured=map.rows.find(r=>r.key===key).reusable.nativeBuild.path,requestPath=path.join(path.dirname(captured),key+'.proof.request.json'),request=read(requestPath);jobs.push({job:request.job,custody:[pin(requestPath),request.job.originalSubmitted]});}
for(const s of c.importedSelectedProofs)jobs.push({job:s.job,custody:s.schema===1?[s.planned,s.submitted,s.nativeSubmit]:[s.admission,s.sourceRun,s.originalManifest,s.originalSubmitted,s.retainedIndex]});
const projectPath=path.join(actual.admissionDirectory,'authenticated-project.json'),admissionRequest={mode:'Admission',continuation:c,projectPath},admission=core.evaluate(admissionRequest);if(!admission.valid)throw Error(admission.blocker??'canonical_source_admission_refused');
const rows=[];
for(const record of c.effectiveRecords){const row=table.rows.find(r=>r.key===record.key),historical=map.rows.find(r=>r.key===record.key);let component=null,nativePin;
  const selectedImport=c.importedSelectedProofs.find(s=>s.key===record.key);if(selectedImport)nativePin=selectedImport.nativeBuild;
  else if(row.canonicalComponentProof){component=verify(row.canonicalComponentProof);nativePin=component.nativeBuild;}
  else nativePin=row.selected?(row.nativeSigning??historical.freshCustody?.nativeBuild??historical.reusable?.nativeBuild):(historical.freshCustody?.nativeBuild??historical.reusable?.nativeBuild??row.nativeSigning);
  const out={key:record.key,effectiveRecord:record,passed:false,blocker:null};rows.push(out);
  try{
    if(!nativePin)throw Error('selected_native_pin_missing');const native=verify(nativePin);out.nativeBuild=nativePin;out.nativeJobId=native.id;out.nativeRun=native.substitutions._EVIDENCE_PREFIX.split('/')[1];out.signingConfigDigest=native.substitutions._RELEASE_CONFIG_DIGEST;
    const exact=jobs.filter(x=>x.job.id===native.id&&core.canonical(x.job.record)===core.canonical(record));
    if(!exact.length){out.immutableJobRecord=jobs.find(x=>x.job.id===native.id)?.job.record??null;throw Error('controller_full_record_selected_coverage_missing');}
    out.job=exact[0].job;out.jobCustody=exact[0].custody;
    if(!c.acceptedSigningConfigDigests.includes(native.substitutions._RELEASE_CONFIG_DIGEST))throw Error('unadmitted_signing_config_digest');
    const admittedImport=core.importedSelection(c,out.job);if(out.nativeRun!==c.runId&&!admittedImport)throw Error('evidence_prefix_mismatch');
    let buildPath=nativePin.path,originPath,objects;
    if(record.key==='policy-audit-service'){const fresh=read(path.join(actual.proofDirectory,'policy-audit-service.proof.request.json'));buildPath=fresh.buildPath;originPath=fresh.originPath;objects=fresh.objects;}
    else if(selectedImport){verify(selectedImport.nativeOrigin);originPath=selectedImport.nativeOrigin.path;objects=selectedImport.objects;for(const o of objects){verify({path:o.contentPath,sha256:o.sha256},false);}}
    else if(component){verify(component.nativeOrigin);originPath=component.nativeOrigin.path;objects=component.objects.map(o=>{verify(o.metadata);verify(o.content);return{uri:o.uri,generation:o.generation,md5:o.md5,sha256:o.sha256,metadataPath:o.metadata.path,contentPath:o.content.path};});}
    else if(record.key==='tailscale-proxy'){
      const retainedPath='C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2/artifacts/deploy/signing-validation/signing-validator-readback-20261007T000147478Z-f1f25497c8b2410baff73cbcaf780af7/tailscale-proxy.proof.request.json',retained=read(retainedPath);
      if(core.canonical(retained.job.record)!==core.canonical(record)||retained.job.id!==native.id)throw Error('retained_proxy_record_changed');
      out.retainedAuthenticatedRequest=pin(retainedPath);originPath=retained.originPath;objects=retained.objects;
    }else {
      const originFresh=path.join(actual.admissionDirectory,'replacement.'+record.key+'.origin.json');originPath=fs.existsSync(originFresh)?originFresh:c.replacements.find(r=>r.effective.originBuildId===record.originBuildId)?.originEvidence.path;
      if(!originPath)throw Error('selected_authenticated_origin_missing');
      if(historical.freshCustody?.nativeBuild?.sha256===nativePin.sha256){objects=historical.freshCustody.objects;}
      else{const d=path.dirname(nativePin.path),stem=record.key+'.'+native.id+'.';objects=['image-sbom.cdx.json','image-provenance.json','image-vulnerabilities.json'].map(name=>{let metadataPath=path.join(d,stem+name+'.object.json');if(!fs.existsSync(metadataPath))metadataPath=path.join(d,stem+name+'.metadata.json');const contentPath=path.join(d,stem+name),meta=read(metadataPath);return{uri:'gs://'+meta.bucket+'/'+meta.name,generation:String(meta.generation),md5:meta.md5_hash,sha256:pin(contentPath).sha256,metadataPath,contentPath};});}
    }
    const request={mode:'Proof',continuation:c,job:out.job,buildPath,originPath,projectPath:path.join(actual.admissionDirectory,'authenticated-project.json'),objects};
    out.capturePins=[pin(buildPath),pin(originPath),pin(request.projectPath),...objects.flatMap(o=>[pin(o.metadataPath),pin(o.contentPath)])];
    const proof=core.evaluate(request);out.passed=proof.valid===true;out.nativeConditionsVerified=proof.valid===true||!!proof.verifiedNativeConditions;out.blocker=proof.blocker??null;out.proof=proof.proof??proof.verifiedNativeConditions??null;
  }catch(e){out.blocker=e.message;}
}
const report={kind:'current-canonical-core-exact-selected-coverage',sourcePins:ready.sourcePins,admissionRequest:packetPin,actualAuthenticatedCaptureCustody:pin(path.join(base,prefix+'import-actual-closure.json')),canonicalCurrentAdmission:admission,canonicalAdmissionRequest:admissionRequest,executorCommit:c.executorCommit,executorConfigDigest:c.executorConfigDigest,table:pin(tablePath),retainedMap:pin(mapPath),rows,selectedRecords:38,passed:rows.filter(r=>r.passed).length,nativeConditionsVerified:rows.filter(r=>r.nativeConditionsVerified).length,completed:rows.every(r=>r.passed),allOriginalJobRecordsPreserved:true,currentPolicySHA256:c.currentSecurityPolicy.sha256,rootReviewed:c.rootReviewed,submissionBudget:0,newCloudJobs:0,newScans:0,newApiReads:0,projectionPerformed:false};
const out=path.join(base,prefix+(process.argv[3]??'integrated-full38-canonical-readonly.json'));fs.writeFileSync(out,JSON.stringify(report,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({report:pin(out),passed:report.passed,nativeConditionsVerified:report.nativeConditionsVerified,completed:report.completed,blockers:rows.filter(r=>!r.nativeConditionsVerified).map(r=>({key:r.key,blocker:r.blocker}))}));
