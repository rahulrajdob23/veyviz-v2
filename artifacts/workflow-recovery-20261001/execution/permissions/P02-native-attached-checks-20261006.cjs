'use strict';
// Attach to an admitted retained W06 native graph. Importing or self-checking starts nothing.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../../../..'),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const collections=['cameras','sites','camera_calibrations','camera_calibration_frames','camera_calibration_readiness','ai_rule_criteria','topology_sync_events','sync_counters','lnpr_events','lpr_visit_sessions','lpr_vehicle_policies','lpr_workflow_outbox','lpr_outbox_events','recordings','w06_owned_media_objects','reportRuns','alerts','alert_incidents','alerts_incident_changes','alerts_incident_journal','alerts_outbox_events','notification_routing','notification_delivery_jobs','notification_delivery_attempts','watchlist_people','watchlist_matches','iam_permissions','iam_roles','iam_role_permissions','iam_principal_bindings'];
async function tableNames(db){const{rows}=await db.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND left(table_name,10)=$1 ORDER BY table_name",['forensics_']);assert(rows.length<=32);const names=rows.map(row=>row.table_name);assert(names.every(name=>/^forensics_[a-z_]+$/.test(name)));for(const required of ['forensics_searches','forensics_dispatch_attempts','forensics_retry_receipts','forensics_audit_events'])assert(names.includes(required),'P02 native durable table missing:'+required);return names.filter(name=>name!=='forensics_audit_events');}
async function auditSnapshot(db){const{rows}=await db.query('SELECT * FROM forensics_audit_events ORDER BY audit_id');assert(rows.length<=512);return Object.fromEntries(rows.map(row=>[row.audit_id,{sha256:sha(JSON.stringify(row)),tenantId:row.tenant_id,searchId:row.search_id,actorId:row.actor_id,eventType:row.event_type}]));}
function auditOracle(before,after,lease,positive){for(const[id,row]of Object.entries(before))assert.deepEqual(after[id],row,'P02 original audit row changed:'+id);const appended=Object.entries(after).filter(([id])=>!before[id]);for(const[,row]of appended){assert.equal(row.tenantId,lease.scope.tenantId);assert.equal(row.searchId,lease.fixture.searchId);assert.equal(row.actorId,positive.human.sub);assert.equal(row.eventType,'forensics.search.read','P02 undeclared audit append');}return{originalRowsRawExact:true,allowedReadAppends:appended.length,afterSHA256:sha(JSON.stringify(after))};}
function readSpec(lease,human,spec){const expected=lease.readDenials?.[human]?.[spec.id];assert([200,403,404].includes(expected),'P02 exact per-human read denial predeclared:'+human+':'+spec.id);if(expected===200)assert(['list','counts','history'].includes(spec.kind),'P02 private record cannot pass as empty');return{...spec,expectedDenial:expected};}
function admit(lease){
 assert.equal(lease?.kind,'P02-retained-attached-continuation');assert.equal(lease.authorizedBy,'root');assert.equal(lease.authorized,true);assert.equal(lease.used,false);
 assert.equal(lease.newCodeFlows,0);assert.equal(lease.newFixtureRows,0);assert.equal(lease.externalMessages,0);assert.equal(lease.fullFamilyReady,true,'P02_missing_native_inputs_must_be_resolved_before_requests');
 assert.equal(lease.scope.tenantId,'f06-8c48a3cf');assert.equal(lease.scope.siteId,'owned-site');assert.equal(lease.scope.database,'workflow_w06_26ad8a1446c443b1aafeb17999870e63');
 for(const [file,hash] of Object.entries(lease.pins)){assert.equal(sha(fs.readFileSync(path.resolve(root,file))),hash,'P02_frozen_input_changed:'+file);}
 assert(Object.keys(lease.pins).length>=10,'P02_frozen_contracts_required');return lease;
}
function cases(f){
 for(const key of ['registryId','ruleId','visitId','visitCameraId','recordingCameraId','searchId','recordingId','reportId','alertId'])assert(typeof f[key]==='string'&&f[key]);
 const enc=encodeURIComponent,rule='topology/cameras/'+enc(f.registryId)+'/ai-rule-criteria',visit='lpr/visit-sessions/'+enc(f.visitId),search='forensics/searches/'+enc(f.searchId),report='reports/'+enc(f.reportId);
 const reads=[
 {id:'rules',route:rule,permission:'topology.ai_rule_criteria.read',expectedDenial:403,kind:'rules',recordId:f.ruleId},
 {id:'visits',route:visit,permission:'analytics.lnpr.read',expectedDenial:404,kind:'record',recordId:f.visitId},
 {id:'jobs',route:search,permission:'forensics.searches.read',expectedDenial:404,kind:'record',recordId:f.searchId},
 {id:'delivery-jobs',route:'alerts/'+enc(f.alertId)+'/deliveries',permission:'alerts.alerts.read',expectedDenial:404,kind:'deliveries',recordId:f.alertId},
 {id:'media',route:'media/recordings/'+enc(f.recordingId)+'/clip',permission:'recording.files.read',expectedDenial:404,kind:'bytes',bytesSHA256:f.clipSHA256},
 {id:'reports',route:report+'/artifact',permission:'report.summary.read',expectedDenial:404,kind:'bytes',bytesSHA256:f.pdfSHA256},
 {id:'visit-list-count',route:'lpr/visit-sessions?cameraId='+enc(f.visitCameraId),permission:'analytics.lnpr.read',expectedDenial:200,kind:'list',recordId:f.visitId},
 {id:'visit-detection-count',route:'lpr/lnpr-stats?cameraId='+enc(f.visitCameraId),permission:'analytics.lnpr.read',expectedDenial:200,kind:'counts'},
 {id:'recording-list-count',route:'recordings?cameraId='+enc(f.recordingCameraId),permission:'recording.files.read',expectedDenial:200,kind:'list',recordId:f.recordingId},
 {id:'report-history-count',route:'reports/history',permission:'report.summary.read',expectedDenial:200,kind:'history',recordId:f.reportId}
 ];
 const writes=[
 {id:'rule-activate',route:rule,permission:'topology.ai_rule_criteria.write',body:f.criteria},
 {id:'visit-decision',route:visit+'/decision',permission:'lpr.visits.annotate',body:{decision:'resolved',approvalNote:'P02 denied scope'},headers:{'idempotency-key':f.idempotencyKey}},
 {id:'visitor-log',route:visit+'/visitor-log',permission:'lpr.visits.annotate',body:{notes:'P02 denied scope'}},
 {id:'authority-flag',route:visit+'/authority-flag',permission:'lpr.authorities.notify',body:{reason:'P02 denied scope'}},
 {id:'job-cancel',route:search+'/cancel',permission:'forensics.searches.execute',body:{reason:'P02 denied scope'}},
 {id:'job-retry',route:search+'/retry',permission:'forensics.searches.execute',body:{retryKey:f.idempotencyKey}},
 {id:'job-start',route:'forensics/searches',permission:'forensics.searches.execute',body:f.searchRequest},
 {id:'report-refresh',route:report+'/artifact/refresh',permission:'report.summary.read',body:{}},
 {id:'report-run',route:'reports/run',permission:'report.jobs.execute',body:f.reportRunRequest},
 {id:'report-upload',route:'reports/upload',permission:'report.uploads.write',body:f.reportUploadRequest},
 {id:'report-delivery-retry',route:report+'/deliveries/retry',permission:'report.jobs.execute'}
 ].map(row=>({...row,method:'POST'}));
 // Media streaming is read-only. Recording DELETE needs an actual positive same-ID deletion and inverse;
 // it is intentionally an unresolved input, never disguised as a positive GET counterpart.
 writes.push({id:'recording-delete',route:'recordings/'+enc(f.recordingId),permission:'recording.files.delete',method:'DELETE'});
 return{reads,writes};
}
async function snapshot(connection,forensicsDb){
 const{BSON}=require('mongodb'),result={};for(const {name} of (await connection.db.listCollections().toArray()).sort((a,b)=>a.name.localeCompare(b.name))){const rows=await connection.db.collection(name).find({}).sort({_id:1}).toArray();assert(rows.length<=512,'P02_bounded_collection:'+name);result[name]={rows:rows.length,sha256:sha(BSON.EJSON.stringify(rows,{relaxed:false}))};}
 for(const table of await tableNames(forensicsDb)){const {rows}=await forensicsDb.query('SELECT * FROM '+table+' ORDER BY to_jsonb('+table+')::text');assert(rows.length<=512,'P02_bounded_table:'+table);result[table]={rows:rows.length,sha256:sha(JSON.stringify(rows))};}return result;
}
function denyOracle(row,spec,sensitive){
 assert.equal(row.status,spec.expectedDenial,'P02_exact_denial:'+spec.id);assert(/no-store/i.test(row.headers['cache-control']??''),'P02_denial_cache_policy');
 assert(!row.headers.location&&!row.headers['content-range'],'P02_denial_metadata_leak');assert(/application\/problem\+json/i.test(row.headers['content-type']??''),'P02_problem_contract');
 const value=JSON.parse(row.bytes.toString());assert.equal(value.status,spec.expectedDenial);assert.equal(typeof value.type,'string');assert.equal(typeof value.title,'string');
 assert(Object.keys(value).every(key=>['type','title','status','detail','instance','traceId','code'].includes(key)),'P02_denial_contains_records_or_counts');
 assert(typeof spec.route==='string'&&spec.route.length>0,'P02_denial_request_route_required');assert.equal(value.instance,'/api/'+spec.route,'P02_denial_instance_must_equal_requested_API_path');
 // Only the verified caller-supplied request instance is exempt; private values anywhere else still fail.
 const privateResponse=[...Object.entries(value).filter(([key])=>key!=='instance'),...Object.entries(row.headers)].map(([key,item])=>key+'\n'+(typeof item==='string'?item:JSON.stringify(item))).join('\n');
 for(const token of sensitive){assert(typeof token==='string'&&token.length>=4);assert(!privateResponse.includes(token),'P02_private_error_detail_leak');}
 return{type:value.type,title:value.title,status:value.status,detail:value.detail??'',code:value.code??null};
}
function emptyOracle(row,spec){
 assert.equal(row.status,200,'P02_exact_empty_contract:'+spec.id);const value=JSON.parse(row.bytes.toString());
 if(spec.kind==='counts'){for(const key of ['totalDetections','uniquePlates','watchlistHits','whitelisted','unknown','inbound','outbound','unknownDirection','cameraCount'])assert.equal(value[key],0,'P02_private_count_leak:'+key);return{emptyCounts:true};}
 assert.deepEqual(value.data,[],'P02_private_list_record_leak');if(spec.kind==='list'){assert.equal(value.meta.total,0,'P02_private_list_total_leak');if(value.meta.aggregate){assert.equal(value.meta.aggregate.total,0);assert.deepEqual(value.meta.aggregate.byDisposition,[]);}}else assert.equal(spec.kind,'history');return{emptyRows:true,total:0};
}
function positiveOracle(row,spec){
 assert.equal(row.status,200,'P02_authorized_route_must_succeed:'+spec.id);
 if(spec.kind==='bytes'){assert.equal(sha(row.bytes),spec.bytesSHA256,'P02_original_media_or_pdf_bytes');return;}
 const value=JSON.parse(row.bytes.toString()),data=value.data??value;
 if(spec.kind==='counts'){assert(value.totalDetections>0,'P02_actual_positive_detection_count');return;}
 if(spec.kind==='list')assert(Array.isArray(data)&&data.some(item=>item.id===spec.recordId)&&value.meta.total>0,'P02_actual_positive_list_count');
 else if(spec.kind==='history')assert(Array.isArray(data)&&data.some(item=>item.reportId===spec.recordId),'P02_actual_positive_report_history');
 else if(spec.kind==='rules')assert(Array.isArray(data)&&data.some(item=>item.ruleId===spec.recordId),'P02_real_rule_row_required');
 else if(spec.kind==='record')assert.equal(data.id,spec.recordId,'P02_exact_positive_record');
 else if(spec.kind==='deliveries')assert(Array.isArray(value.data)&&value.data.length>=1,'P02_actual_retained_job_required');
}
async function request(session,webUrl,spec){
 const url=new URL('web-api/'+spec.route,webUrl);assert.equal(url.origin,new URL(webUrl).origin);assert.equal(new URL(session.page.url()).origin,url.origin,'P02_native_same_origin_page_required');
 const row=await session.page.evaluate(async({url,method,body,headers})=>{const response=await fetch(url,{method,credentials:'include',headers:{...(body===undefined?{}:{'content-type':'application/json'}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});const bytes=new Uint8Array(await response.arrayBuffer());if(bytes.length>33554432)throw Error('P02_response_too_large');const bytesBase64=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onerror=()=>reject(Error('P02_response_binary_encoding_failed'));reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.readAsDataURL(new Blob([bytes]));});return{status:response.status,headers:Object.fromEntries(response.headers),bytesBase64};},{url:url.href,method:spec.method??'GET',body:spec.body,headers:spec.headers??{}});
 const{bytesBase64,...metadata}=row;return{...metadata,bytes:Buffer.from(bytesBase64,'base64')};
}
async function verifyHuman(state,row,lease,receipt){
 const binding=await state.connection.db.collection('iam_principal_bindings').findOne({tenantId:row.human.realm,id:row.bindingId,principalId:row.human.sub,scope:'site',scopeId:row.siteId,principalType:'user'});assert(binding,'P02_exact_native_site_binding');
 assert(await state.connection.db.collection('sites').findOne({tenantId:row.human.realm,id:row.siteId}),'P02_real_native_assigned_site');
 const actual=await row.session.context.request.get(new URL('api/auth/session',state.http.webUrl).href,{maxRedirects:0});assert.equal(actual.status(),200);const session=await actual.json();assert.equal(session.authMode,'oidc');assert.equal(session.tenant,row.human.realm);assert(session.roles.includes('admin'),'P02_scope_write_test_needs_signed_admin_not_role_guard_denial');
 const callbacks=state.receipt?.auth??lease.observedCallbacks;assert(callbacks.some(proof=>proof.human===row.human.key&&proof.sub===row.human.sub&&proof.realm===row.human.realm&&proof.sessionFromNativeCallback),'P02_actual_callback_provenance');
 assert(Array.isArray(lease.fixture.protectedCameraIds)&&lease.fixture.protectedCameraIds.length>=2,'P02_registry_and_canonical_scope_ids_required');const found=[],permissionResult=await state.iamRpc('iam.permissions.resolve',{principalType:'user',principalId:row.human.sub,context:{siteId:row.siteId}},row.human.realm);for(const permission of lease.requiredPermissions){assert(permissionResult.data.includes(permission),'P02_real_permission_missing:'+permission);const cameraResult=await state.iamRpc('iam.allowed_cameras.resolve',{principalType:'user',principalIds:[row.human.sub],permissionId:permission},row.human.realm);assert(Array.isArray(cameraResult.data));assert(lease.fixture.protectedCameraIds.every(id=>!cameraResult.data.includes(id)),'P02_guessed_record_already_authorized');if(row.emptyCameraSet)assert.deepEqual(cameraResult.data,[],'P02_native_empty_camera_scope');found.push({permission,cameraIds:cameraResult.data});}
 receipt.nativeAuthority.push({human:row.human.key,tenant:row.human.realm,site:row.siteId,bindingId:row.bindingId,signedAdmin:true,found});
}
async function runAttached({state,lease,receipt,onState=()=>{}}){
 admit(lease);assert.equal(state.connection.name,lease.scope.database);assert(state.additional?.forensics?.db&&state.http&&state.iamRpc);const plan=cases(lease.fixture),positive=state.sessions.find(row=>row.human.key===lease.positiveHuman),negatives=lease.negativeHumans.map(key=>state.sessions.find(row=>row.human.key===key));assert(positive&&negatives.every(Boolean));assert(negatives.some(row=>row.human.realm===lease.scope.tenantId&&row.siteId!==lease.scope.siteId),'P02_other_site_same_tenant_human_missing');assert(negatives.some(row=>row.human.realm!==lease.scope.tenantId),'P02_other_tenant_human_missing');assert(negatives.some(row=>row.emptyCameraSet),'P02_empty_camera_human_missing');
 receipt.p02={kind:'P02-native-attached-main',familyAccepted:false,nativeAuthority:[],http:[],writes:[],newCodeFlows:0,productResponseMocks:0,retainedIds:lease.fixture};const proof=receipt.p02,persist=()=>onState();await snapshot(state.connection,state.additional.forensics.db);
 for(const key of ['criteria','searchRequest','reportRunRequest','reportUploadRequest'])assert(lease.fixture[key]&&typeof lease.fixture[key]==='object','P02_native_valid_write_body_required:'+key);assert(lease.fixture.idempotencyKey?.length>=8);assert(lease.sensitiveTokens.length>0,'P02_owned_private_labels_required_for_error_oracle');
 for(const row of negatives)await verifyHuman(state,row,lease,proof);
 // Every write must already have an actual, hash-bound positive at this exact same route/method/ID.
 // Root supplies these reached receipts and their registered inverses; preparation flags cannot pass.
 for(const spec of plan.writes){const anchor=lease.positiveWriteEvidence.find(row=>row.id===spec.id);assert(anchor,'P02_missing_actual_positive_write:'+spec.id);assert.equal(anchor.route,spec.route);assert.equal(anchor.method,spec.method);assert.equal(anchor.ownerRawReadback,true);assert.equal(anchor.inverseRegistered,true);const bytes=fs.readFileSync(path.resolve(root,anchor.path));assert.equal(sha(bytes),anchor.sha256);let observed=JSON.parse(bytes);for(const key of anchor.pointer)observed=observed[key];assert.equal(observed.method,spec.method);assert.equal(observed.route,spec.route);assert.equal(observed.status,anchor.status);assert([200,201,204].includes(observed.status));}
 const before=await snapshot(state.connection,state.additional.forensics.db);proof.before=before;proof.auditBefore=await auditSnapshot(state.additional.forensics.db);persist();
 for(const spec of plan.reads){const response=await request(positive.session,state.http.webUrl,spec);proof.http.push({human:positive.human.key,id:spec.id,route:spec.route,status:response.status,bytes:response.bytes.length,sha256:sha(response.bytes),positive:true});persist();positiveOracle(response,spec);}
 assert.deepEqual(await snapshot(state.connection,state.additional.forensics.db),before,'P02_positive_read_changed_owner_state');
 for(const row of negatives){
  for(const planned of plan.reads){const spec=readSpec(lease,row.human.key,planned);let normalized;for(let repeat=0;repeat<2;repeat++){const response=await request(row.session,state.http.webUrl,spec);proof.http.push({human:row.human.key,id:spec.id,route:spec.route,status:response.status,bytes:response.bytes.length,sha256:sha(response.bytes),cacheControl:response.headers['cache-control'],contentType:response.headers['content-type'],repeat});persist();const safe=spec.expectedDenial===200?emptyOracle(response,spec):denyOracle(response,spec,lease.sensitiveTokens);if(normalized)assert.deepEqual(safe,normalized,'P02_browser_cache_or_error_detail_changed');normalized=safe;}}
  for(const spec of plan.writes){const expected=lease.writeDenials[row.human.key]?.[spec.id];assert([403,404].includes(expected),'P02_exact_write_denial_predeclared');const baseline=await snapshot(state.connection,state.additional.forensics.db),auditBefore=await auditSnapshot(state.additional.forensics.db),response=await request(row.session,state.http.webUrl,spec);proof.writes.push({human:row.human.key,id:spec.id,method:spec.method,route:spec.route,status:response.status,bytes:response.bytes.length,sha256:sha(response.bytes)});persist();denyOracle(response,{...spec,expectedDenial:expected},lease.sensitiveTokens);assert.deepEqual(await snapshot(state.connection,state.additional.forensics.db),baseline,'P02_forbidden_write_changed_owner_state:'+spec.id);assert.deepEqual(await auditSnapshot(state.additional.forensics.db),auditBefore,'P02 forbidden write appended or changed Forensics audit:'+spec.id);}
 }
 proof.after=await snapshot(state.connection,state.additional.forensics.db);assert.deepEqual(proof.after,before);proof.auditAfter=await auditSnapshot(state.additional.forensics.db);proof.auditReadback=auditOracle(proof.auditBefore,proof.auditAfter,lease,positive);proof.mainPassed=true;proof.independentColdRequired=true;proof.parentCleanupRequired=true;persist();return proof;
}
async function coldReadback({connection,forensicsDb,expected,receipt}){
 assert.equal(connection.name,'workflow_w06_26ad8a1446c443b1aafeb17999870e63');assert.equal(receipt.independentProcess,true);assert.equal(receipt.independentMongoPool,true);assert.equal(receipt.independentPgPool,true);
 const actual=await snapshot(connection,forensicsDb);assert.deepEqual(actual,expected,'P02_same_ID_independent_cold_owner_changed');receipt.ownerReadbackPassed=true;receipt.ownerHashes=actual;return actual;
}
function selfCheck(){
 assert.throws(()=>admit({}),/P02-retained-attached-continuation/);
 const p=cases({registryId:'camera',ruleId:'rule',visitId:'visit',visitCameraId:'visit-camera',recordingCameraId:'recording-camera',searchId:'search',recordingId:'recording',reportId:'report',alertId:'alert',idempotencyKey:'P02-denied'});assert.equal(p.reads.length,10);assert.equal(p.writes.length,12);assert.equal(p.reads.find(row=>row.id==='visit-list-count').route,'lpr/visit-sessions?cameraId=visit-camera');
 const row={status:404,headers:{'cache-control':'no-store','content-type':'application/problem+json'},bytes:Buffer.from(JSON.stringify({type:'https://httpstatuses.com/404',title:'Not Found',status:404,detail:'media not found',instance:'/api/media/recordings/recording/clip'}))};denyOracle(row,{id:'media',route:'media/recordings/recording/clip',expectedDenial:404},['PRIVATE-CUSTOMER-LABEL']);
 assert.throws(()=>denyOracle({...row,bytes:Buffer.from(JSON.stringify({type:'x',title:'Not Found',status:404,data:[{id:'private'}]}))},{id:'media',expectedDenial:404},[]),/records_or_counts/);
 assert.throws(()=>denyOracle({...row,headers:{...row.headers,'cache-control':'public, max-age=60'}},{id:'media',expectedDenial:404},[]),/cache_policy/);
 assert.throws(()=>positiveOracle({...row,status:403},{id:'visits',kind:'record',recordId:'visit'}),/authorized_route/);
 assert.throws(()=>emptyOracle({status:200,bytes:Buffer.from(JSON.stringify({data:[],meta:{total:1}}))},{id:'visit-list-count',kind:'list'}),/private_list_total_leak/);
 const actualBody={type:'https://httpstatuses.com/403',title:'Forbidden',status:403,detail:'insufficient permission',instance:'/api/topology/cameras/analytics-golden-26ad8a14-camera-one/ai-rule-criteria'},actual={status:403,headers:row.headers,bytes:Buffer.from(JSON.stringify(actualBody))},spec={id:'rules',route:'topology/cameras/analytics-golden-26ad8a14-camera-one/ai-rule-criteria',expectedDenial:403},knownInput='analytics-golden-26ad8a14-camera-one';assert.equal(actual.bytes.length,196);assert.equal(sha(actual.bytes),'ce8528f8260bda81dd3aba82b6287a9d1bde04220282fd584d85c1905f473308');denyOracle(actual,spec,[knownInput]);
 for(const field of ['type','title','detail','code','traceId'])assert.throws(()=>denyOracle({...actual,bytes:Buffer.from(JSON.stringify({...actualBody,[field]:knownInput}))},spec,[knownInput]),/private_error_detail_leak/);
 assert.throws(()=>denyOracle({...actual,headers:{...actual.headers,'x-private-label':knownInput}},spec,[knownInput]),/private_error_detail_leak/);
 for(const instance of [undefined,actualBody.instance+'/unexpected','/api/other-private-record'])assert.throws(()=>denyOracle({...actual,bytes:Buffer.from(JSON.stringify({...actualBody,instance}))},spec,[knownInput]),/instance_must_equal_requested_API_path/);
 console.log(JSON.stringify({selfCheck:true,routeContracts:22,negativeOracleChecks:4,instancePrivacyChecks:10,actualFailedResponseByteExact:true,verifiedCallerInstanceOnlyExcluded:true,allOtherFieldsAndHeadersChecked:true,requests:0,nativeOwnersStarted:0,authenticationFlows:0,dataWrites:0,acceptance:false}));
}
module.exports={admit,cases,snapshot,denyOracle,emptyOracle,positiveOracle,request,verifyHuman,runAttached,coldReadback,readSpec,auditSnapshot,auditOracle};
if(require.main===module)selfCheck();
