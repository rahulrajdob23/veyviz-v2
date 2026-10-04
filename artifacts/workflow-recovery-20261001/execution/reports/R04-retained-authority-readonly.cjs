'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto'),mongoose=require('mongoose');
const root=process.cwd(),dir=__dirname,sha=x=>createHash('sha256').update(x).digest('hex');
const original='R04-policy-actor-gap-2026-10-02T22-27-45.838Z-4a86dda4-d648-4ffe-8baa-13a037fd8c70.json';
const input=JSON.parse(fs.readFileSync(path.join(dir,original),'utf8'));
assert.equal(sha(fs.readFileSync(path.join(dir,original))),'7d9abc4b60f4affbd55a16a6e34c6357bcb3b5542b45ceed1fc6b5393fc0b981');
const files=['services/lpr/src/domains/lpr-recognition-materializer.service.ts','services/lpr/src/domains/lpr-authority.service.ts','services/lpr/src/domains/lpr-write.controller.ts','services/lpr/src/domains/lpr-outbox.service.ts','services/lpr/src/domains/lpr-outbox.schemas.ts','services/lpr/src/domains/lpr-read.schemas.ts','services/lpr/src/domains/lpr-read.service.ts','services/lpr/src/domains/lpr-tenant-purge.service.ts','services/api-gateway/src/api/lpr/lpr-authority-routing.service.ts','services/api-gateway/src/api/lpr/lpr.controller.ts','libs/contracts/src/report-owner-summary.ts'];
const evidence={status:'running',startedAt:new Date().toISOString(),originalReceipt:original,dbName:input.dbName,readOnly:true,sourceHashes:Object.fromEntries(files.map(p=>[p,sha(fs.readFileSync(path.join(root,p)))])),checks:[]};
let c;
async function main(){
 c=await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{dbName:input.dbName,serverSelectionTimeoutMS:4000}).asPromise();
 const digest=async()=>{const rows={};for(const name of ['lpr_visit_sessions','lnpr_events','lpr_vehicle_policies','lpr_outbox_events'])rows[name]=await c.collection(name).find({}).sort({_id:1}).toArray();return sha(JSON.stringify(rows));};
 const before=await digest(),scope={tenantId:input.tenantId,siteId:'site-owned',cameraId:'registry-camera'},window=input.window;
 const visits=await c.collection('lpr_visit_sessions').find({...scope,entryAt:{$gte:window.from,$lt:window.to}}).toArray();
 const matched=visits.filter(v=>typeof v.policyId==='string'&&v.policyId.length>0);assert.equal(matched.length,4);
 const recognitions=await c.collection('lnpr_events').find({...scope,ts:{$gte:window.from,$lt:window.to}}).toArray();
 const matchedIds=matched.map(v=>v.sourceEventId);
 const requests=await c.collection('lpr_outbox_events').find({tenantId:input.tenantId,eventType:'lpr.recognition.ingest.requested','payload.sourceEventId':{$in:matchedIds}}).toArray();assert.equal(requests.length,4);
 const facts=await c.collection('lpr_outbox_events').find({tenantId:input.tenantId,eventType:'lpr.analytics-summary-fact.v1','payload.causationEventId':{$in:requests.map(r=>r.eventId)}}).toArray();assert.equal(facts.length,4);
 const evaluations=matched.map(v=>({sourceEventIdentityHash:sha(v.sourceEventId),entryAt:v.entryAt,policyMode:v.policyStatus,policyIdPresent:!!v.policyId,
  recognitionPolicyEvidencePresent:['policyId','policyStatus','policyEvaluation'].some(k=>k in recognitions.find(r=>r.sourceEventId===v.sourceEventId)),
  commandPolicyEvidencePresent:['policyId','policyStatus','policyEvaluation'].some(k=>k in requests.find(r=>r.payload.sourceEventId===v.sourceEventId).payload),
  factPolicyEvidencePresent:['policyId','policyStatus','policyEvaluation'].some(k=>k in facts.find(f=>f.payload.causationEventId===requests.find(r=>r.payload.sourceEventId===v.sourceEventId).eventId).payload.summary)}));
 assert.ok(evaluations.every(e=>!e.recognitionPolicyEvidencePresent&&!e.commandPolicyEvidencePresent&&!e.factPolicyEvidencePresent));
 evidence.policyEvidence={retainedVisitEvaluations:evaluations,recognizedEvents:recognitions.length,matchingVisits:matched.length,
  authority:'Visit associations retain first materialization result but rebuild can replace them from recognition input using current policy; no immutable historical evaluated-policy evidence exists in recognition or outbox fact.'};
 const actions=(await c.collection('lpr_visit_sessions').find(scope).toArray()).flatMap(v=>(v.operatorActions??[]).filter(a=>a.action==='visit_decision'&&a.createdAt>=window.from&&a.createdAt<window.to));
 assert.equal(actions.length,9);const principals=actions.map(a=>a.principalId).filter(p=>typeof p==='string'&&p.trim());assert.equal(new Set(principals).size,3);assert.equal(principals.length,9);assert.ok(actions.every(a=>a.createdBySubject===a.principalId));
 assert.ok(actions.every(a=>a.principalId!=='body-cannot-authorize'));
 evidence.actorEvidence={decisionEvents:actions.length,distinctVerifiedPrincipals:new Set(principals).size,unknownPrincipalEvents:actions.length-principals.length,
  allCreatedBySubjectsEqualTrustedPrincipal:true,bodyActorSpoofExcluded:true,actionIdentityHashes:actions.map(a=>sha(a.id)),authority:'Native action principalId is mandatory trusted envelope identity; Gateway derives it from authenticated user.sub. Aggregate counts can use principalId; legacy missing principal is unknown.'};
 evidence.checks.push('Actual retained fixture has four visit policy associations but zero evaluated-policy snapshots in recognition command/event/summary history','Nine durable actions retain three principal identities independently of body actorId, with no raw identity copied to diagnostic output');
 assert.equal(await digest(),before);for(const[p,h]of Object.entries(evidence.sourceHashes))assert.equal(sha(fs.readFileSync(path.join(root,p))),h);
 evidence.rawBeforeAfterSha256=before;evidence.checks.push('All four durable collections and eleven investigated sources remain byte/hash unchanged');evidence.status='passed';
}
main().catch(e=>{evidence.status='failed';evidence.failure={name:e.name,message:e.message};process.exitCode=1;}).finally(async()=>{if(c)await c.close();evidence.finishedAt=new Date().toISOString();const file='R04-retained-authority-readonly-'+evidence.finishedAt.replaceAll(':','-')+'.json';fs.writeFileSync(path.join(dir,file),JSON.stringify(evidence,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({status:evidence.status,receipt:file,checks:evidence.checks.length,failure:evidence.failure}));});
