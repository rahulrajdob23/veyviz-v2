'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
async function run({input,connection,receipt,browser,freeze}){
 const proof=input.image04;assert(proof?.c06?.completed&&proof.c07?.completed,'completed genuine main C06/C07 required');
 const custody=require('../permissions/P02-native-graph-inverse-custody20-20261006.cjs'),prefix=proof.sessionPrefix;
 assert.equal(prefix,path.resolve(input.image04.mainPrefix)+'-c06-sessions');
 const lease={pins:freeze.pins,currentCheckpoint:null,runtimeDescriptor:{prefix},graphInverseCustody:{path:path.join('C:/secure','veyviz-'+path.basename(prefix)+'-graph-inverse-20261006.dpapi'),currentUserDPAPI:true}};
 const clear=custody.read(lease,proof.sessionCustody),states=clear.before.states;assert.equal(states.length,3);assert.equal(new Set(states.map(x=>x.human.sub)).size,3);
 assert.equal(clear.before.http,input.webUrl);assert.equal(clear.originalSource.genuineCallbacks,3);
 const checks=require('../permissions/P02-native-attached-checks-20261006.cjs'),permission=require('../permissions/P-real-role-readonly.cjs'),role=require('./C06-C07-C05-image04-role.cjs'),f=proof.c06.ownerObjects,plan=role.routes(f);
 assert.equal(f.recordingId,input.recordingId);assert.equal(f.cameraId,input.cameraId);assert.equal(f.reportId,input.report.id);
 const out=receipt.c06={completed:false,authFlows:0,source:'existing sealed genuine main sessions',reads:[],privateProxy:[],phoneArabicExecuted:false};
 for(const row of states){
  const actor=proof.c06.actors.find(x=>x.subjectSHA256===sha(row.human.sub));assert(actor);assert.equal(actor.realm,row.human.realm);assert.equal(actor.actualSignedRole,row.human.signedRole);
  const context=await browser.newContext({storageState:row.storageState});try{
   const page=await context.newPage();await page.goto(new URL('en/analytics',input.webUrl).href);assert.equal(new URL(page.url()).origin,new URL(input.webUrl).origin);
   const session={context,page},me=await checks.request(session,input.webUrl,{route:'iam/me'});assert.equal(me.status,200);const summary=JSON.parse(me.bytes);
   assert.equal(summary.principalType,'user');assert(summary.principalIds.includes(row.human.sub));assert(summary.roles.includes(row.human.signedRole));assert(!summary.roles.includes(row.human.signedRole==='admin'?'viewer':'admin'));
   for(const spec of plan){
    const recorded=proof.c06.reads.find(x=>x.human===row.human.key&&x.route===spec.route);assert(recorded?.passed);const foreign=row.human.realm!==input.tenantId,expected=!permission.permitted(spec,summary)?403:foreign&&spec.discipline!=='watchlist'?404:200;
    assert.equal(recorded.expectedStatus,expected);const response=await checks.request(session,input.webUrl,spec);assert.equal(response.status,expected);
    if(expected>=400)checks.denyOracle(response,{...spec,id:'C06-cold-'+spec.discipline,expectedDenial:expected},Object.values(f));
    else if(spec.discipline==='reports'){assert.equal(sha(response.bytes),input.report.pdfSHA);assert.equal(response.bytes.subarray(0,5).toString(),'%PDF-');}
    else{const body=JSON.parse(response.bytes),data=body.data??body;if(spec.discipline==='watchlist'){assert(Array.isArray(body.data));assert.equal(body.data.some(x=>x.id===f.personId),!foreign);}else if(spec.discipline==='alerts')checks.positiveOracle(response,{id:'C06-cold-deliveries',kind:'deliveries'});else if(spec.discipline==='drawings'){assert(data.published);assert.equal(data.published.registryId,f.cameraId);}else{assert.equal(data.id,spec.ownerObjectId);if(spec.discipline==='recordings')assert.equal(data.cameraId,f.cameraId);}}
    out.reads.push({human:row.human.key,route:spec.route,exactOwnerId:spec.ownerObjectId,status:response.status,sha256:sha(response.bytes)});
   }
   const clip=proof.c06.privateClipReads.find(x=>x.human===row.human.key);assert(clip?.passed);const response=await checks.request(session,input.webUrl,{route:clip.route});assert.equal(response.status,clip.expectedStatus);
   if(response.status===200)assert.equal(sha(response.bytes),input.clipSHA);else checks.denyOracle(response,{id:'C06-cold-private-clip',route:clip.route,expectedDenial:clip.expectedStatus},Object.values(f));
   out.privateProxy.push({human:row.human.key,recordingId:f.recordingId,status:response.status,sha256:sha(response.bytes)});
  }finally{await context.close();row.storageState=undefined;}
 }
 out.completed=true;
 const{BSON}=require('mongodb'),raw=x=>BSON.EJSON.stringify(x,{relaxed:false}),c07=proof.c07,e=c07.independentNativeRows;assert.equal(c07.scope.tenantId,input.tenantId);assert.equal(c07.scope.database,input.database);
 const row=await connection.db.collection('lpr_visit_sessions').findOne({tenantId:input.tenantId,$or:[{id:c07.scope.visitId},{sourceEventId:c07.scope.visitId}]});assert(row);
 const actions=row.operatorActions.filter(x=>x.id===e.actionId);assert.equal(actions.length,1);assert.equal(sha(raw(actions[0])),e.actionSHA256);assert.equal(actions[0].notificationIntent.status,'emitted');
 const alerts=await connection.db.collection('alerts').find({tenantId:input.tenantId,'payload.lpr.actionId':e.actionId}).toArray();assert.equal(alerts.length,1);assert.equal(alerts[0].id,e.alertId);assert.equal(sha(raw(alerts[0])),e.alertSHA256);
 const alertOutbox=await connection.db.collection('alerts_outbox_events').find({tenantId:input.tenantId,aggregateId:e.alertId,eventType:'alerts.alert.created.v1'}).toArray();assert.equal(alertOutbox.length,1);assert.equal(String(alertOutbox[0]._id),e.alertOutbox.id);assert.equal(sha(raw(alertOutbox[0])),e.alertOutbox.sha256);
 const commandOutbox=await connection.db.collection('lpr_outbox_events').find({tenantId:input.tenantId,aggregateId:c07.scope.visitId,eventType:'lpr.visit-session.decision.requested',idempotencyKey:'lpr.visit_sessions.decision:action:'+e.actionId}).toArray();assert.equal(commandOutbox.length,1);assert.equal(commandOutbox[0].eventId,e.commandOutbox.eventId);assert.equal(sha(raw(commandOutbox[0])),e.commandOutbox.sha256);
 const projection=await connection.db.collection('lpr_read_model_projections').findOne({tenantId:input.tenantId,projectionKey:'lpr.visit-summary'});assert(projection);assert.equal(projection.sourceCursor,c07.nativeProjection.sourceCursor);assert.equal(sha(raw(projection)),c07.nativeProjection.rowSHA256);
 receipt.c07={completed:true,actualMainCrashPID:c07.crashBoundary.ownerPID,restartedPID:c07.restart.newPID,sameActionId:e.actionId,sameAlertId:e.alertId,actionSHA256:e.actionSHA256,alertSHA256:e.alertSHA256,alertOutboxSHA256:e.alertOutbox.sha256,commandOutboxSHA256:e.commandOutbox.sha256,nativeProjectionSHA256:c07.nativeProjection.rowSHA256,fullRowsExact:true,nativeClockMutation:false};
 receipt.ownerWritesNotClaimed=true;delete receipt.ownerWrites;
 return{C06Cold:true,C07Cold:true};
}
module.exports={run};
