'use strict';
// Tool contract fixtures only; no provider, database, installation or product acceptance.
const test=require('node:test'),assert=require('node:assert/strict'),m=require('./central-connected-runtime.cjs'),profile=require('./central-connected-profile.cjs');
const clone=x=>JSON.parse(JSON.stringify(x)),bytes=x=>Buffer.from(JSON.stringify(x)),hash=x=>profile.sha(profile.canonical(x));
const source='a'.repeat(40),id='11111111-1111-4111-8111-111111111111';
function fixture(){
 const template={id:'verify-readback',name:'node@sha256:'+'1'.repeat(64),entrypoint:'node',args:['tools/deploy/verified-runner.cjs','$EXECUTOR_SOURCE']};
 const contract={kind:'central-prerequisite-runner-contract-v1',sourceRevision:'$EXECUTOR_SOURCE',roles:{indexes:{sourceRevision:'$EXECUTOR_SOURCE',region:'asia-south1',stepIds:['verify-readback'],steps:[template]}}};
 const runner=m.resolveRunner(contract,'indexes',source),provider={id,projectId:'veyviz-staging',status:'SUCCESS',source:{connectedRepository:{repository:'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2',revision:source}},steps:runner.steps.map(step=>({...clone(step),status:'SUCCESS',exitCode:0}))};
 const readback={providerId:id,sourceRevision:source,complete:true,productAcceptance:false},providerBytes=bytes(provider),readbackBytes=bytes(readback);
 const member={providerId:id,region:'asia-south1',providerResourceName:'projects/veyviz-staging/locations/asia-south1/builds/'+id,providerSha256:profile.sha(providerBytes),readbackUri:'gs://veyviz-staging-release-evidence/release-evidence/fixture/readback.json',readbackGeneration:'123',readbackSha256:profile.sha(readbackBytes),sourceRevision:source,stepScriptSha256:hash(runner.steps)};
 const f={contract,runner,provider,providerBytes,readback,readbackBytes,member};m.providerRecord(provider,member,runner);return f;
}
test('resolves reviewed literal runner bytes from one verified source without self-referencing hashes',()=>{const f=fixture();assert.deepEqual(f.runner.steps[0].args,['tools/deploy/verified-runner.cjs',source]);assert.equal(f.member.stepScriptSha256,hash(f.runner.steps));});
test('queries the official regional provider and exact retained generation before returning joined proof',()=>{const f=fixture(),calls=[],files={'central-indexes-provider.original.json':f.providerBytes,'central-indexes-readback.original.json':f.readbackBytes};const result=m.verifyMember('indexes',f.member,f.contract,name=>files[name],(cmd,args)=>{calls.push([cmd,args]);return args[0]==='builds'?f.providerBytes.toString():f.readbackBytes.toString();},source);assert.equal(result.providerId,id);assert.deepEqual(calls[0],['gcloud',['builds','describe',id,'--region=asia-south1','--project=veyviz-staging','--format=json']]);assert.equal(calls[1][1][2],f.member.readbackUri+'#123');});
for(const [name,change,error]of [
 ['failed provider',f=>{f.provider.status='FAILURE';},'CENTRAL_OFFICIAL_PROVIDER_REQUIRED'],
 ['wrong source',f=>{f.provider.source.connectedRepository.revision='b'.repeat(40);},'CENTRAL_PROVIDER_SOURCE_CHANGED'],
 ['changed script',f=>{f.provider.steps[0].args.push('different');},'CENTRAL_REVIEWED_RUNNER_STEPS_CHANGED'],
 ['allowed exit',f=>{f.provider.steps[0].allowExitCodes=[1];},'CENTRAL_PROVIDER_INNER_EXIT_FAILED'],
 ['synthetic provider',f=>{f.provider.synthetic=true;},'CENTRAL_SYNTHETIC_PROVIDER_REFUSED'],
 ['unbound executable field',f=>{f.provider.steps[0].script='different';},'CENTRAL_UNBOUND_STEP_FIELD'],
])test('refuses '+name+' from a valid provider example',()=>{const f=fixture();change(f);assert.throws(()=>m.providerRecord(f.provider,f.member,f.runner),new RegExp(error));});
test('refuses changed generation bytes after the original provider has passed',()=>{const f=fixture();assert.throws(()=>m.verifyMember('indexes',f.member,f.contract,name=>name.includes('provider')?f.providerBytes:f.readbackBytes,(cmd,args)=>args[0]==='builds'?f.providerBytes.toString():'{}',source),/CENTRAL_GENERATION_READBACK_CHANGED/);});
function indexes(){const f=fixture(),policy={prerequisites:{indexes:clone(profile.INDEXES)}};const body={kind:'central-connected-indexes-readback-v1',intent:clone(profile.INDEXES),automaticIndexDeletes:0,jobUid:'real-job-identity-fixture',rows:profile.INDEXES.map(index=>({collection:index.collection,index:{v:2,name:index.name,key:Object.fromEntries(index.key),...index.options}}))};const result={providerId:id,providerSha256:f.member.providerSha256,readbackSha256:f.member.readbackSha256,body};m.prerequisiteResult('indexes',result,policy);return {policy,result};}
test('requires full exact named ordered index readbacks and a concrete completed Job',()=>{const f=indexes();f.result.body.rows[0].index.key={wrong:1};assert.throws(()=>m.prerequisiteResult('indexes',f.result,f.policy),/CENTRAL_ACTUAL_INDEX_ORDER_CHANGED/);});
test('refuses index deletion or a missing readback independently of provider success',()=>{let f=indexes();f.result.body.automaticIndexDeletes=1;assert.throws(()=>m.prerequisiteResult('indexes',f.result,f.policy),/CENTRAL_INDEX_DELETE_REFUSED/);f=indexes();f.result.body.rows.pop();assert.throws(()=>m.prerequisiteResult('indexes',f.result,f.policy),/CENTRAL_ACTUAL_INDEX_COUNT_CHANGED/);});
function iam(){const policy={prerequisites:{iamAdditions:[{secret:'owned-secret',workload:'analytics-service'}]}},snapshot={items:[{kind:'Deployment',metadata:{name:'analytics-service'},spec:{template:{spec:{serviceAccountName:'analytics-service'}}}},{kind:'ServiceAccount',metadata:{name:'analytics-service',annotations:{'iam.gke.io/gcp-service-account':'analytics-owned@veyviz-staging.iam.gserviceaccount.com'}}}]},readback={bindings:[{secret:'owned-secret',workload:'analytics-service',member:'serviceAccount:analytics-owned@veyviz-staging.iam.gserviceaccount.com'}]};m.actualIamBindings(readback,snapshot,policy);return {policy,snapshot,readback};}
test('joins secret access to the actual Deployment service account identity instead of a claimed nonempty member',()=>{const f=iam();f.readback.bindings[0].member='allUsers';assert.throws(()=>m.actualIamBindings(f.readback,f.snapshot,f.policy),/CENTRAL_IAM_ACTUAL_MEMBER_CHANGED/);});
test('requires both rendered and actual release floor switches to stay disabled',()=>{const parts={manifest:[{kind:'ConfigMap',metadata:{name:'alerts-config'},data:{I4_CONFIGURED_PATH_QUALIFIED:'false'}},{kind:'Deployment',metadata:{name:'alerts-service'},spec:{template:{spec:{containers:[{name:'alerts-service',envFrom:[{configMapRef:{name:'alerts-config'}}]}]}}}}]};m.floorConfiguration(parts);parts.manifest[0].data.I4_CONFIGURED_PATH_QUALIFIED='true';assert.throws(()=>m.floorConfiguration(parts),/CENTRAL_FLOOR_CONFIG_OFF_REQUIRED/);});
function recoveryFixture(){const f=fixture(),policy={applicationSource:{revision:source,tree:'b'.repeat(40)},images:{owned:{toDigest:'sha256:'+'c'.repeat(64)}}},plan={kind:'central-connected-compatible-floor-v1',applicationSource:policy.applicationSource,images:policy.images,floorFlags:m.FLOOR_FLAGS,sourceMarkerCompatible:true,originalBaselineRollback:false,minimumRecoveryReserveMs:4290000,chartSha256:'c'.repeat(64),valuesSha256:'d'.repeat(64),repair:{maxAttempts:1,timeoutMinutes:15,postproofReserveMs:300000,retentionReserveMs:180000}},result={body:{kind:'central-connected-compatible-floor-preflight-v1',plan,preinstallation:true,focusedChecksPassed:true,effectsOffConfigurationChecked:true,repairProtocolChecked:true}};m.recoveryResult(result,plan,policy);return {result,plan,policy};}
test('requires exact candidate recovery preparation without claiming preinstallation health',()=>{recoveryFixture();});
test('refuses old baseline rollback as a substitute for compatible same-cohort recovery',()=>{const f=recoveryFixture();f.plan.originalBaselineRollback=true;assert.throws(()=>m.recoveryResult(f.result,f.plan,f.policy),/CENTRAL_COMPATIBLE_RECOVERY_REQUIRED/);});
for(const claim of ['healthy','recovered','runtimeVerified','healthyCompatibleFloor'])test('refuses premature runtime claim '+claim,()=>{const f=recoveryFixture();f.result.body[claim]=true;assert.throws(()=>m.recoveryResult(f.result,f.plan,f.policy),/CENTRAL_PREINSTALL_RUNTIME_CLAIM_REFUSED/);});
for(const proof of ['preinstallation','focusedChecksPassed','effectsOffConfigurationChecked','repairProtocolChecked'])test('requires recovery preparation proof '+proof,()=>{const f=recoveryFixture();f.result.body[proof]=false;assert.throws(()=>m.recoveryResult(f.result,f.plan,f.policy),/CENTRAL_COMPATIBLE_RECOVERY_NOT_QUALIFIED/);});

function repairFixture(){const now=Date.parse('2026-11-06T00:00:00Z'),a={baselineRevision:262,expiresAt:new Date(now+90*60000).toISOString()},plan={repair:{maxAttempts:1,timeoutMinutes:15,postproofReserveMs:300000,retentionReserveMs:180000}},effects=[{phase:'compatible-floor',invocationFinished:true}],state={metadata:JSON.stringify({revision:263,status:'failed'}),history:[{revision:262,status:'deployed'},{revision:263,status:'failed'}]};assert.equal(m.repairAdmission(a,plan,effects,state,now),263);return {now,a,plan,effects,state};}
test('admits one distinct compatible-floor repair only after exact terminal owned revision',()=>{repairFixture();});
for(const [name,change,error]of [
 ['pending predecessor',f=>{f.state.metadata=JSON.stringify({revision:263,status:'pending-upgrade'});},'CENTRAL_REPAIR_PREDECESSOR_UNRESOLVED'],
 ['unknown command outcome',f=>{f.effects[0].invocationFinished=false;},'CENTRAL_PRIMARY_OUTCOME_UNRESOLVED'],
 ['intervening release',f=>{f.state.history.push({revision:264,status:'deployed'});},'CENTRAL_REPAIR_PREDECESSOR_UNRESOLVED'],
 ['second repair',f=>{f.effects.push({phase:'compatible-floor-repair'});},'CENTRAL_PRIMARY_OUTCOME_UNRESOLVED'],
 ['insufficient reserve',f=>{f.a.expiresAt=new Date(f.now+22*60000).toISOString();},'CENTRAL_REPAIR_RESERVE_EXHAUSTED'],
])test('holds '+name+' without a repeated deployment',()=>{const f=repairFixture();change(f);assert.throws(()=>m.repairAdmission(f.a,f.plan,f.effects,f.state,f.now),new RegExp(error));});

function permitFixture(){const now=Date.parse('2026-11-06T00:00:00Z'),a={baselineRevision:262,expiresAt:new Date(now+90*60000).toISOString()},policy={applicationSource:{revision:source}},permit={version:1,tenantId:'tenant',prepareId:'prepare',permitId:id,sourceRevision:source,baselineRevision:262,expiresAt:now+60000};m.sourcePermit(permit,a,policy,now);return{now,a,policy,permit};}
test('checks the same strict SOURCE permit identity and scope before a floor release',()=>{permitFixture();});
for(const [name,change,error]of [
 ['unknown field',f=>{f.permit.success=true;},'CENTRAL_SOURCE_PERMIT_FIELDS_CHANGED'],
 ['invalid identity',f=>{f.permit.tenantId=' tenant';},'CENTRAL_SOURCE_PERMIT_IDENTITY_CHANGED'],
 ['wrong source',f=>{f.permit.sourceRevision='b'.repeat(40);},'CENTRAL_SOURCE_PERMIT_SCOPE_CHANGED'],
 ['coerced expiry',f=>{f.permit.expiresAt=String(f.permit.expiresAt);},'CENTRAL_SOURCE_PERMIT_SCOPE_CHANGED'],
 ['expired permit',f=>{f.permit.expiresAt=f.now;},'CENTRAL_SOURCE_PERMIT_SCOPE_CHANGED'],
])test('refuses '+name+' from a valid strict permit',()=>{const f=permitFixture();change(f);assert.throws(()=>m.sourcePermit(f.permit,f.a,f.policy,f.now),new RegExp(error));});

for(const location of ['literal','configmap'])test('keeps count writers OFF in '+location+' before exact reader admission',()=>{
 const config={kind:'ConfigMap',metadata:{name:'alerts-config'},data:{D4_COUNT_PATH_QUALIFIED:'false'}},container={name:'alerts-service',env:[{name:'D4_COUNT_PATH_QUALIFIED',value:'false'}],envFrom:[{configMapRef:{name:'alerts-config'}}]},parts={manifest:[config,{kind:'Deployment',metadata:{name:'alerts-service'},spec:{template:{spec:{containers:[container]}}}}]};
 m.floorConfiguration(parts);assert(m.FLOOR_FLAGS.includes('D4_COUNT_PATH_QUALIFIED'));
 if(location==='literal')container.env[0].value='true';else config.data.D4_COUNT_PATH_QUALIFIED='true';
 assert.throws(()=>m.floorConfiguration(parts),new RegExp(location==='literal'?'CENTRAL_FLOOR_LITERAL_OFF_REQUIRED':'CENTRAL_FLOOR_CONFIG_OFF_REQUIRED'));
});
