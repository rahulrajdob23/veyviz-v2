'use strict';
// I1 simulated measurements only; the owner, not this source, creates incidents.
const crypto=require('node:crypto');
const TENANT='gated-community',SITE='aluva-ekm',RULE='i1-camera-isolation-20261102-r01';
const CAMERAS=Object.freeze({A:{registryId:'kgf-studio-cam-05',cameraId:'cam-05'},B:{registryId:'kgf-studio-cam-04',cameraId:'cam-04'}});
const STEPS=Object.freeze([
 {id:'A6',camera:'A',value:6},{id:'B2',camera:'B',value:2},{id:'B7',camera:'B',value:7},
 {id:'A_REPLAY',camera:'A',replay:'A6'},{id:'B1_START',camera:'B',value:1},{id:'B1_CONFIRM',camera:'B',value:1,after:'B1_START'},
 {id:'B7_REOPEN',camera:'B',value:7},{id:'A1_START',camera:'A',value:1},{id:'A1_CONFIRM',camera:'A',value:1,after:'A1_START'},
 {id:'B1_FINAL_START',camera:'B',value:1},{id:'B1_FINAL_CONFIRM',camera:'B',value:1,after:'B1_FINAL_START'},
]);
const sha=s=>crypto.createHash('sha256').update(typeof s==='string'?s:JSON.stringify(s)).digest('hex');
const fail=code=>{const e=new Error(code);e.code=code;throw e;};
const id=s=>typeof s==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,100}$/.test(s);
const hash=s=>typeof s==='string'&&/^sha256:[a-f0-9]{64}$/.test(s);
const instant=s=>typeof s==='string'&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
function validateManifest(m){
 if(!m||m.tenantId!==TENANT||m.siteId!==SITE||m.ruleId!==RULE||!id(m.runId)||!id(m.clientId)||m.clientId!=='gated-local-mock-20261029'||!id(m.fixtureAlertTypeKey))fail('manifest_identity_invalid');
 if(!instant(m.startAt)||!instant(m.expiresAt)||Date.parse(m.expiresAt)-Date.parse(m.startAt)!==30*60*1000)fail('window_invalid');
 if(!Number.isSafeInteger(m.clearDurationSeconds)||m.clearDurationSeconds<1||m.clearDurationSeconds>60)fail('clear_duration_invalid');
 if(!m.projections||Object.keys(m.projections).sort().join(',')!=='A,B')fail('camera_set_invalid');
 for(const name of ['A','B'])validateProjection(m,name);
 return m;
}
function validateProjection(m,name){
 const c=CAMERAS[name],p=m.projections?.[name];if(!c||!p||p.tenantId!==TENANT||p.siteId!==SITE||p.registryId!==c.registryId||p.cameraId!==c.cameraId)fail('projection_scope_invalid');
 if(!Number.isSafeInteger(p.calibrationVersion)||p.calibrationVersion<1||!Number.isSafeInteger(p.projectionSeq)||p.projectionSeq<1||!Array.isArray(p.bindings)||!Array.isArray(p.rules))fail('projection_invalid');
 const matches=p.rules.filter(r=>r.ruleId===RULE);if(matches.length!==1)fail('rule_not_unique');const r=matches[0];
 if(r.tenantId!==TENANT||r.registryId!==c.registryId||r.cameraId!==c.cameraId||r.calibrationVersion!==p.calibrationVersion||r.enabled!==true||r.active!==true||r.reviewStatus!=='approved'||r.alertTypeKey!==m.fixtureAlertTypeKey||!id(r.ruleRevisionId)||!hash(r.ruleHash)||r.episodePolicy?.clearDurationSeconds!==m.clearDurationSeconds)fail('rule_scope_invalid');
 if(r.condition?.operator!=='all'||r.condition?.predicates?.length!==1||r.condition.predicates[0]?.predicate!=='occupancy_count'||r.condition.predicates[0]?.comparison!=='gte'||r.condition.predicates[0]?.value!==5||!Array.isArray(r.measurementBindingIds)||r.measurementBindingIds.length!==1)fail('rule_condition_invalid');
 const bindings=p.bindings.filter(b=>b.measurementBindingId===r.measurementBindingIds[0]);if(bindings.length!==1)fail('binding_not_unique');const b=bindings[0];
 if(b.tenantId!==TENANT||b.siteId!==SITE||b.registryId!==c.registryId||b.cameraId!==c.cameraId||b.calibrationVersion!==p.calibrationVersion||b.geometryId!==r.geometryId||b.enabled!==true||b.measurementKind!=='occupancy'||b.objectClass!=='person'||!id(b.geometryId)||!id(b.measurementBindingId)||!id(b.bindingRevisionId)||!hash(b.bindingHash))fail('binding_scope_invalid');
 return {camera:c,projection:p,rule:r,binding:b};
}
function initialState(m){validateManifest(m);return {version:1,manifestHash:sha(m),nextIndex:0,sequences:{A:0,B:0},lastAt:{A:0,B:0},completed:{},pending:null};}
function assertFrame(m,body,step,sequence){
 let f;try{f=JSON.parse(body)}catch{fail('frame_invalid')};const target=step.replay?STEPS.find(x=>x.id===step.replay):step,{camera,projection,rule,binding}=validateProjection(m,target.camera);
 const keys=['calibrationVersion','deliveryMode','emittedAt','eventId','observations','occurredAt','projectionSeq','registryId','ruleTargets','schemaVersion','sequence','sourceInstanceId','tenantId'];
 if(!f||Object.keys(f).sort().join(',')!==keys.sort().join(',')||f.schemaVersion!==2||f.tenantId!==TENANT||f.registryId!==camera.registryId||f.calibrationVersion!==projection.calibrationVersion||f.projectionSeq!==projection.projectionSeq||f.sourceInstanceId!==`i1-${m.runId}-${target.camera}`||f.sequence!==sequence||f.eventId!==`i1-${m.runId}-${target.camera}-${sequence}`||f.deliveryMode!=='replay'||!instant(f.occurredAt)||!instant(f.emittedAt))fail('frame_scope_invalid');
 if(!Array.isArray(f.ruleTargets)||f.ruleTargets.length!==1||JSON.stringify(f.ruleTargets[0])!==JSON.stringify({ruleId:RULE,ruleRevisionId:rule.ruleRevisionId,ruleHash:rule.ruleHash}))fail('frame_target_invalid');
 const expected={geometryId:binding.geometryId,measurementBindingId:binding.measurementBindingId,bindingRevisionId:binding.bindingRevisionId,bindingHash:binding.bindingHash,objectClass:'person',measurementKind:'occupancy',occupancy:target.value};
 if(!Array.isArray(f.observations)||f.observations.length!==1||JSON.stringify(f.observations[0])!==JSON.stringify(expected))fail('frame_observation_invalid');return f;
}
function validateState(m,s){
 validateManifest(m);if(!s||s.version!==1||s.manifestHash!==sha(m)||!Number.isInteger(s.nextIndex)||s.nextIndex<0||s.nextIndex>STEPS.length||!s.sequences||!s.lastAt||!s.completed)fail('state_invalid');
 const expectedSteps=STEPS.slice(0,s.nextIndex);if(Object.keys(s.completed).sort().join(',')!==expectedSteps.map(x=>x.id).sort().join(','))fail('state_history_invalid');const counts={A:0,B:0},last={A:0,B:0};
 for(const step of expectedSteps){const c=s.completed[step.id];if(!c||typeof c.body!=='string'||c.sha256!==sha(c.body)||!Number.isSafeInteger(c.ackAt)||c.ackAt<Date.parse(m.startAt)||c.ackAt>=Date.parse(m.expiresAt)||!['accepted','duplicate'].includes(c.ownerResult)||(step.replay&&c.ownerResult!=='duplicate'))fail('state_history_invalid');if(!step.replay)counts[step.camera]++;const frame=assertFrame(m,c.body,step,counts[step.camera]);if(c.eventId!==frame.eventId)fail('state_history_invalid');if(step.replay&&c.body!==s.completed[step.replay]?.body)fail('state_history_invalid');if(!step.replay){const emitted=Date.parse(frame.emittedAt);if(c.ackAt<emitted||emitted<=last[step.camera]||Date.parse(frame.occurredAt)!==emitted-1)fail('state_history_invalid');last[step.camera]=emitted;}}
 for(const c of ['A','B'])if(s.sequences[c]!==counts[c]||s.lastAt[c]!==last[c])fail('state_sequence_invalid');
 if(s.pending){const step=STEPS[s.nextIndex];if(!step||s.pending.step!==step.id||s.pending.camera!==step.camera||s.pending.replay!==!!step.replay||s.pending.sequence!==(step.replay?counts[step.camera]:counts[step.camera]+1)||typeof s.pending.body!=='string'||s.pending.sha256!==sha(s.pending.body)||!Number.isSafeInteger(s.pending.preparedAt)||s.pending.preparedAt<Date.parse(m.startAt)||s.pending.preparedAt>=Date.parse(m.expiresAt))fail('pending_invalid');const frame=assertFrame(m,s.pending.body,step,s.pending.sequence);if(!step.replay&&(Date.parse(frame.emittedAt)!==s.pending.preparedAt||Date.parse(frame.occurredAt)!==s.pending.preparedAt-1||s.pending.preparedAt<=last[step.camera]))fail('pending_invalid');if(step.replay&&s.pending.body!==s.completed[step.replay]?.body)fail('pending_invalid');}
 return s;
}
function prepare(m,s,stepId,now=Date.now()){
 validateState(m,s);if(!Number.isSafeInteger(now)||now<Date.parse(m.startAt)||now>=Date.parse(m.expiresAt))fail('window_closed');const step=STEPS[s.nextIndex];if(!step||step.id!==stepId)fail('step_out_of_order');
 if(s.pending)return s.pending;
 if(step.after){const before=s.completed[step.after];if(!before||now-before.ackAt<m.clearDurationSeconds*1000)fail('clear_duration_not_elapsed');}
 let body,sequence=s.sequences[step.camera];
 if(step.replay){const original=s.completed[step.replay];if(!original||typeof original.body!=='string'||sha(original.body)!==original.sha256)fail('replay_original_missing');body=original.body;}
 else{const {camera,projection,rule,binding}=validateProjection(m,step.camera);sequence++;if(!Number.isSafeInteger(sequence)||now<=s.lastAt[step.camera])fail('sequence_or_clock_invalid');const frame={schemaVersion:2,eventId:`i1-${m.runId}-${step.camera}-${sequence}`,sourceInstanceId:`i1-${m.runId}-${step.camera}`,sequence,occurredAt:new Date(now-1).toISOString(),emittedAt:new Date(now).toISOString(),tenantId:TENANT,registryId:camera.registryId,calibrationVersion:projection.calibrationVersion,projectionSeq:projection.projectionSeq,ruleTargets:[{ruleId:RULE,ruleRevisionId:rule.ruleRevisionId,ruleHash:rule.ruleHash}],deliveryMode:'replay',observations:[{geometryId:binding.geometryId,measurementBindingId:binding.measurementBindingId,bindingRevisionId:binding.bindingRevisionId,bindingHash:binding.bindingHash,objectClass:'person',measurementKind:'occupancy',occupancy:step.value}]};body=JSON.stringify(frame);}
 s.pending={step:step.id,camera:step.camera,sequence,body,sha256:sha(body),preparedAt:now,replay:!!step.replay};return s.pending;
}
function acknowledge(m,s,reply,now=Date.now()){
 validateState(m,s);const p=s.pending;if(!p||now>=Date.parse(m.expiresAt))fail('pending_or_window_invalid');let frame;try{frame=JSON.parse(p.body)}catch{fail('pending_invalid')}
 if(reply?.data?.eventId!==frame.eventId||reply?.data?.reason||!['accepted','duplicate'].includes(reply?.data?.result)||(p.replay&&reply.data.result!=='duplicate'))fail('owner_ack_invalid');
 if(!p.replay){s.sequences[p.camera]=p.sequence;s.lastAt[p.camera]=p.preparedAt;}
 s.completed[p.step]={eventId:frame.eventId,sha256:p.sha256,body:p.body,ackAt:now,ownerResult:reply.data.result};s.pending=null;s.nextIndex++;return s;
}
module.exports={TENANT,SITE,RULE,CAMERAS,STEPS,validateManifest,validateProjection,initialState,validateState,prepare,acknowledge,sha};
