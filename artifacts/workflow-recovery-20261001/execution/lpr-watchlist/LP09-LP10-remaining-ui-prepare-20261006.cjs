'use strict';
// Derive new leaves only. Executed LP06 and its native denial proofs stay immutable.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const base=__dirname,read=name=>fs.readFileSync(path.join(base,name),'utf8'),write=(name,text)=>fs.writeFileSync(path.join(base,name),text,{flag:'wx'});
const replace=(text,before,after)=>{assert(text.includes(before),before.slice(0,100));return text.replace(before,after);};
let workflow=read('LP09-LP10-latest-checkpoint-attached-20261006.cjs');
const diagnostic=String.raw`
function retainedProof(){
 const file=path.join(__dirname,'LP09-LP10-scoped-annotation-native-06-20261006.state.json'),bytes=fs.readFileSync(file);assert.equal(sha(bytes),'d30ced5e523f8c4e6825d4d68aee623f8d01c839365f0496eb11181158744727');const old=JSON.parse(bytes),p=old.lp10Admin;
 assert(old.resourcesClosed&&old.originalIamRawExact&&old.originalSourceDatabaseRawExact&&p.newFixtureRemoved);assert.deepEqual(old.cleanupErrors,[]);assert(p.denialsUnchanged.allThreeGenuineHumans);assert(p.http.some(row=>row.method==='POST'&&row.route==='vehicle-policies'&&row.status===201));for(const key of ['lpr.visits.annotate','lpr.policies.write'])assert(p.grants.some(row=>row.removedExactGrant===key&&row.denied&&row.nativeRowsUnchanged));assert.equal(p.ui.length,0);
 return{path:path.relative(root,file).replaceAll('\\','/'),sha256:sha(bytes),policyCreate201:true,threeGenuineHumanDenials:true,exactAnnotationAndPolicyWriteRevocation403:true,nativeRowsUnchanged:true,resourcesClosed:true,originalIAMRawExact:true,originalSourceRawExact:true,replayed:false,priorFixtureRemoved:true};
}
function rawVisit(row){assert(row);const keys=['id','tenantId','cameraId','agentId','siteId','entryAt','exitAt','plateText','normalizedPlateText','sourceEventId','sourceRecognitionId','createdAt','updatedAt','recordingId'];return{fields:Object.fromEntries(keys.filter(key=>row[key]!==undefined).map(key=>[key,row[key]])),modelKeys:Object.keys(row).sort(),rawSHA256:digest(row)};}
function rowsIn(value,visitId,plateText,out=[]){if(!value||typeof value!=='object')return out;if(Array.isArray(value)){for(const row of value)rowsIn(row,visitId,plateText,out);}else{if(value.id===visitId||value.plateText===plateText)out.push(value);else for(const row of Object.values(value))if(row&&typeof row==='object')rowsIn(row,visitId,plateText,out);}return out;}
const ledgerUrl=url=>{try{return new URL(url).pathname.endsWith('/analytics/lpr-visit-sessions');}catch{return false;}};
const scrub=text=>String(text).replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,'[private JWT omitted]').replace(/(authorization|cookie|password|token|secret)\s*[:=]\s*\S+/gi,'$1=[private omitted]').slice(0,1200);
async function openVisit({session,http,visitId,plateText,entryAt,expect,proof,onState=()=>{}}){
 const page=session.page,diagnostic={visitId,plateText,startedAt:new Date().toISOString(),requests:[],responses:[],console:[],pageErrors:[],requestFailures:[],navigationStarted:false,physicalNativeConsumer:false};proof.ledgerDiagnostics??=[];proof.ledgerDiagnostics.push(diagnostic);onState();let pending=[];
 const request=request=>{if(ledgerUrl(request.url())){diagnostic.requests.push({url:request.url(),method:request.method(),query:Object.fromEntries(new URL(request.url()).searchParams)});onState();}};
 const response=response=>{if(!ledgerUrl(response.url()))return;const task=(async()=>{await response.finished();const bytes=await response.body();let body;try{body=JSON.parse(bytes);}catch{body=null;}diagnostic.responses.push({url:response.url(),query:Object.fromEntries(new URL(response.url()).searchParams),status:response.status(),bytes:bytes.length,bodySHA256:sha(bytes),bodyTopLevelKeys:body&&typeof body==='object'?Object.keys(body):[],pertinentVisitRows:rowsIn(body,visitId,plateText)});onState();})().catch(error=>{diagnostic.responseReadError=scrub(error.message);onState();});pending.push(task);};
 const consoleLog=message=>{diagnostic.console.push({type:message.type(),text:scrub(message.text())});onState();},pageError=error=>{diagnostic.pageErrors.push(scrub(error.message));onState();},failed=request=>{if(ledgerUrl(request.url())){diagnostic.requestFailures.push({url:request.url(),failure:scrub(request.failure()?.errorText)});onState();}};
 page.on('request',request);page.on('response',response);page.on('console',consoleLog);page.on('pageerror',pageError);page.on('requestfailed',failed);
 try{
  diagnostic.navigationStarted=true;onState();await page.goto(new URL('en/lnpr',http.webUrl).href,{waitUntil:'domcontentloaded',timeout:15000});
  if(entryAt){await page.getByRole('button',{name:'Filters',exact:true}).click();const filters=page.getByRole('dialog',{name:'LPR filters',exact:true}),dates=filters.locator('input[type=date]');await expect(dates).toHaveCount(2);const values=await page.evaluate(ts=>[-86400000,86400000].map(delta=>{const day=new Date(ts+delta);return day.getFullYear()+'-'+String(day.getMonth()+1).padStart(2,'0')+'-'+String(day.getDate()).padStart(2,'0');}),entryAt);diagnostic.explicitEnclosingUIDates=values;await dates.nth(0).fill(values[0]);await dates.nth(1).fill(values[1]);await filters.getByRole('button',{name:'Done',exact:true}).click();}
  const completed=page.waitForResponse(response=>ledgerUrl(response.url())&&new URL(response.url()).searchParams.get('plateText')===plateText,{timeout:15000});
  await page.getByPlaceholder('Search plate number',{exact:true}).fill(plateText);const actual=await completed;await actual.finished();const bytes=await actual.body();diagnostic.targetResponse={url:actual.url(),query:Object.fromEntries(new URL(actual.url()).searchParams),status:actual.status(),bytes:bytes.length,bodySHA256:sha(bytes),pertinentVisitRows:rowsIn(JSON.parse(bytes),visitId,plateText)};onState();
  const row=page.getByRole('row').filter({hasText:plateText});diagnostic.renderedRowCount=await row.count();diagnostic.dom={url:page.url(),text:(await page.locator('body').innerText()).slice(0,24000)};onState();
  if(diagnostic.renderedRowCount!==1||actual.status()!==200||!diagnostic.targetResponse.pertinentVisitRows.some(row=>row.id===visitId)){
   const same=await session.context.request.get(actual.url(),{timeout:15000,maxRedirects:0}),raw=await same.body();let body;try{body=JSON.parse(raw);}catch{body=null;}diagnostic.sameSessionExactNativeQuery={url:actual.url(),status:same.status(),bytes:raw.length,bodySHA256:sha(raw),pertinentVisitRows:rowsIn(body,visitId,plateText),queryUnchanged:true};onState();
  }
  assert.equal(actual.status(),200,'LP_remaining_actual_ledger_status');await expect(row).toHaveCount(1,{timeout:5000});await row.click();diagnostic.rowOpened=true;onState();return diagnostic;
 }catch(error){diagnostic.failure=scrub(error.message);diagnostic.dom={url:page.url(),text:await page.locator('body').innerText({timeout:3000}).then(text=>text.slice(0,24000),()=>null)};const file=path.join(__dirname,'LP09-LP10-remaining-ledger-failure-'+Date.now()+'.png');await page.screenshot({path:file,fullPage:true,timeout:3000}).then(()=>{diagnostic.screenshot={path:path.relative(root,file).replaceAll('\\','/'),sha256:sha(fs.readFileSync(file))};},()=>{});onState();throw error;
 }finally{await Promise.all(pending);page.off('request',request);page.off('response',response);page.off('console',consoleLog);page.off('pageerror',pageError);page.off('requestfailed',failed);onState();}
}
`;
workflow=replace(workflow,'async function confirmation(',diagnostic+'\nasync function confirmation(');
workflow=replace(workflow,'save,proof,label}){','save,proof,label,onState}){');
const start=workflow.indexOf(' const page=session.page;await page.goto',workflow.indexOf('async function confirmation'));
const end=workflow.indexOf('const trigger=',start);assert(start>0&&end>start);
workflow=workflow.slice(0,start)+' const page=session.page;await openVisit({session,http,visitId,plateText,expect,proof,onState});'+workflow.slice(end);
workflow=replace(workflow,'receipt.lp10Admin=proof;','receipt.lp10Admin=proof;proof.retainedLP06NativeProof=retainedProof();const persist=input.onState??(()=>{});persist();');
workflow=replace(workflow,'const response=await additional.lpr.write.controller.ingestRecognition(',"const producerTs=Date.now()-1000;proof.newFixture.producerFields={registryId:camera.id,cameraId:camera.id,agentId:camera.agentId,siteId:camera.siteId,plateText,ts:producerTs,sourceEventId:visitId,idempotencyKey:admin.prefix+'-recognition'};persist();const response=await additional.lpr.write.controller.ingestRecognition(");
workflow=replace(workflow,'ts:Date.now()-1000','ts:producerTs');
workflow=replace(workflow,"assert.equal(await connection.db.collection('lpr_visit_sessions').countDocuments({tenantId,id:visitId}),1);","assert.equal(await connection.db.collection('lpr_visit_sessions').countDocuments({tenantId,id:visitId}),1);proof.newFixture.rawVisit=rawVisit(await connection.db.collection('lpr_visit_sessions').findOne({tenantId,id:visitId}));proof.newFixture.producerResult={materialized:response.materialized};persist();");
const grantStart=workflow.indexOf(' const accessResponse=',workflow.indexOf('async function runAdmin')),grantEnd=workflow.indexOf(' const{expect}=',grantStart);assert(grantEnd>grantStart);
workflow=workflow.slice(0,grantStart)+' const policyId=null; // No policy fixture is needed to confirm false_read/resolved decisions.\n'+workflow.slice(grantEnd);
workflow=workflow.replaceAll('expect,save:','expect,onState:persist,save:');
workflow=replace(workflow," await request(admin.session.context,http.webUrl,'DELETE','vehicle-policies/'+policyId,undefined,200,proof.http);assert.equal(await connection.db.collection('lpr_vehicle_policies').countDocuments({tenantId,plateText}),0);",' ');
workflow=replace(workflow,'positiveAndDenialNativeChecks:true','retainedNativePolicyAndDenialChecks:true');
workflow=replace(workflow,'module.exports={run,runAdmin,sessionGate,confirmation,deny,snapshot,request};','module.exports={run,runAdmin,sessionGate,confirmation,deny,snapshot,request,retainedProof,rawVisit,openVisit};');
write('LP09-LP10-remaining-ui-workflow-20261006.cjs',workflow);
let media=read('LP09-LP10-latest-checkpoint-media-main-cold-20261006.cjs');
media=replace(media,'async function show({session,http,row,expect}){',"let diagnosticInput;\nasync function show({session,http,row,expect}){");
const showStart=media.indexOf('await session.page.goto',media.indexOf('async function show')),showEnd=media.indexOf('const sheet=',showStart);assert(showEnd>showStart);
media=media.slice(0,showStart)+"const capture=require('./LP09-LP10-remaining-ui-workflow-20261006.cjs'),proof=diagnosticInput.receipt.lp09;proof.rawVisits??=[];const raw=await diagnosticInput.connection.db.collection('lpr_visit_sessions').findOne({tenantId:diagnosticInput.fixture.tenantId,id:row.id});proof.rawVisits.push(capture.rawVisit(raw));diagnosticInput.onState?.();await capture.openVisit({session,http,visitId:row.id,plateText:row.plate,entryAt:row.entryAt,expect,proof,onState:diagnosticInput.onState});"+media.slice(showEnd);
media=replace(media,'async function runStates(input){','async function runStates(input){\n diagnosticInput=input;');
write('LP09-LP10-remaining-ui-media-20261006.cjs',media);
let main=read('LP09-LP10-global-catalogue-main-20261006.cjs');
main="require('../analytics/LP09-LP10-scoped-annotation-build-admission-20261006.cjs').install();\n"+main;
main=replace(main,"workflow=require('./LP09-LP10-latest-checkpoint-attached-20261006.cjs')","workflow=require('./LP09-LP10-remaining-ui-workflow-20261006.cjs')");
main=replace(main,"media=require('./LP09-LP10-latest-checkpoint-media-main-cold-20261006.cjs')","media=require('./LP09-LP10-remaining-ui-media-20261006.cjs')");
main=replace(main,'workflow.runAdmin({...state,admin,receipt,cleanup:fixtureCleanup})','workflow.runAdmin({...state,admin,receipt,cleanup:fixtureCleanup,onState:persist})');
main=replace(main,'media.runStates({...state,admin,fixture,receipt,cleanup:fixtureCleanup,','media.runStates({...state,admin,fixture,receipt,cleanup:fixtureCleanup,onState:persist,');
main=replace(main,'persist();common.assertPins(receipt.freeze.sourcePins);','persist();common.assertPins(receipt.freeze.sourcePins);');
const nativeStart=main.indexOf(' const plateText=fixture.plateText+'),nativeEnd=main.indexOf(" const{expect}=",nativeStart);assert(nativeEnd>nativeStart);
main=main.slice(0,nativeStart)+' proof.retainedLP06NativeProof=workflow.retainedProof();\n'+main.slice(nativeEnd);
main=replace(main,"await workflow.request(admin.session.context,http.webUrl,'DELETE','vehicle-policies/'+policyId,undefined,200,proof.http);assert.equal(await connection.db.collection('lpr_vehicle_policies').countDocuments({tenantId:fixture.tenantId,plateText}),0);",'');
main=replace(main,"proof.completed=true;return proof;","proof.physicalNativeConsumer=false;proof.completed=true;return proof;");
main=replace(main,"const fixture=input.decision,proof={","const fixture=input.decision,proof={");
main=replace(main,"receipt.lp10=proof;const visit=", "receipt.lp10=proof;const visit=");
main=replace(main,"assert(visit);const actions=", "assert(visit);proof.rawVisit=workflow.rawVisit(visit);const actions=");
main=replace(main,"receipt={kind:'LP09-LP10-actual-native-main',","receipt={kind:'LP09-LP10-remaining-ui-media-native-main',");
main=replace(main,"const state=await graph.start", "receipt.retainedLP06NativeProof=workflow.retainedProof();persist();const state=await graph.start");
write('LP09-LP10-remaining-ui-main-20261006.cjs',main);
let launch=read('LP09-LP10-scoped-annotation-private-launch-20261006.cjs');launch=replace(launch,'LP09-LP10-scoped-annotation-main-20261006.cjs','LP09-LP10-remaining-ui-main-20261006.cjs');write('LP09-LP10-remaining-ui-private-launch-20261006.cjs',launch);
console.log(JSON.stringify({derivedLeaves:4,executedLP06Unchanged:true,runtimeEffects:0,rootQualificationRequired:true}));
