'use strict';
// Tool contract fixtures only; no provider, database, installation or product acceptance.
const test=require('node:test'),assert=require('node:assert/strict'),m=require('./central-connected-runtime.cjs'),profile=require('./central-connected-profile.cjs');
const clone=x=>JSON.parse(JSON.stringify(x)),bytes=x=>Buffer.from(JSON.stringify(x)),hash=x=>profile.sha(profile.canonical(x));
const source='a'.repeat(40),id='11111111-1111-4111-8111-111111111111';
function inputBinding(policy){const input={uri:'gs://veyviz-staging-release-evidence/release-evidence/fixture/input.json',generation:'123',sha256:'1'.repeat(64),operationSha256:'2'.repeat(64),policySha256:hash(policy),baselineSha256:hash(policy.baseline),baselineRevision:policy.baseline.revision,leaseSha256:'3'.repeat(64)};return {input,body:{inputClosureSha256:input.sha256,operationSha256:input.operationSha256,policySha256:input.policySha256,baselineSha256:input.baselineSha256,leaseSha256:input.leaseSha256,source:clone(policy.applicationSource),baseline:clone(policy.baseline)}};}
const baseline={revision:262,valuesSha256:'4'.repeat(64),manifestSha256:'5'.repeat(64),hooksSha256:'6'.repeat(64),chartSha256:'7'.repeat(64)};
function fixture(){
 const template={id:'verify-readback',name:'node@sha256:'+'1'.repeat(64),entrypoint:'node',args:['tools/deploy/verified-runner.cjs','$EXECUTOR_SOURCE'],env:['BUILD_ID=$BUILD_ID','CENTRAL_INPUT_URI=$INPUT_URI','CENTRAL_INPUT_GENERATION=$INPUT_GENERATION','CENTRAL_INPUT_SHA256=$INPUT_SHA256']};
 const contract={kind:'central-prerequisite-runner-contract-v1',sourceRevision:'$EXECUTOR_SOURCE',roles:{indexes:{sourceRevision:'$EXECUTOR_SOURCE',region:'asia-south1',stepIds:['verify-readback'],steps:[template]}}};
 const input=inputBinding({applicationSource:{revision:source,tree:'b'.repeat(40)},baseline}).input,runner=m.resolveRunner(contract,'indexes',source,input,id),provider={serviceAccount:'projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com',id,projectId:'veyviz-staging',status:'SUCCESS',source:{connectedRepository:{repository:'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2',revision:source}},steps:runner.steps.map(step=>({...clone(step),status:'SUCCESS',exitCode:0}))};
 const readback={providerId:id,sourceRevision:source,complete:true,productAcceptance:false},providerBytes=bytes(provider),readbackBytes=bytes(readback);
 const member={input,providerId:id,region:'asia-south1',providerResourceName:'projects/veyviz-staging/locations/asia-south1/builds/'+id,providerSha256:profile.sha(providerBytes),readbackUri:'gs://veyviz-staging-release-evidence/release-evidence/fixture/readback.json',readbackGeneration:'123',readbackSha256:profile.sha(readbackBytes),sourceRevision:source,stepScriptSha256:hash(runner.steps)};
 const f={contract,runner,provider,providerBytes,readback,readbackBytes,member};m.providerRecord(provider,member,runner);return f;
}
test('resolves reviewed literal runner bytes from one verified source without self-referencing hashes',()=>{const f=fixture();assert.deepEqual(f.runner.steps[0].args,['tools/deploy/verified-runner.cjs',source]);assert.equal(f.member.stepScriptSha256,hash(f.runner.steps));});
test('queries the official regional provider and exact retained generation before returning joined proof',()=>{const f=fixture(),calls=[],files={'central-indexes-provider.original.json':f.providerBytes,'central-indexes-readback.original.json':f.readbackBytes};const result=m.verifyMember('indexes',f.member,f.contract,name=>files[name],(cmd,args)=>{calls.push([cmd,args]);return args[0]==='builds'?f.providerBytes.toString():f.readbackBytes.toString();},source);assert.equal(result.providerId,id);assert.deepEqual(calls[0],['gcloud',['builds','describe',id,'--region=asia-south1','--project=veyviz-staging','--format=json']]);assert.equal(calls[1][1][2],f.member.readbackUri+'#123');});
for(const [name,change,error]of [
 ['failed provider',f=>{f.provider.status='FAILURE';},'CENTRAL_OFFICIAL_PROVIDER_REQUIRED'],
 ['foreign account',f=>{f.provider.serviceAccount=f.provider.serviceAccount.replace('staging-admin-55','foreign');},'CENTRAL_PROVIDER_ACCOUNT_CHANGED'],
 ['wrong source',f=>{f.provider.source.connectedRepository.revision='b'.repeat(40);},'CENTRAL_PROVIDER_SOURCE_CHANGED'],
 ['changed script',f=>{f.provider.steps[0].args.push('different');},'CENTRAL_REVIEWED_RUNNER_STEPS_CHANGED'],
 ['allowed exit',f=>{f.provider.steps[0].allowExitCodes=[1];},'CENTRAL_PROVIDER_INNER_EXIT_FAILED'],
 ['synthetic provider',f=>{f.provider.synthetic=true;},'CENTRAL_SYNTHETIC_PROVIDER_REFUSED'],
 ['unbound executable field',f=>{f.provider.steps[0].script='different';},'CENTRAL_UNBOUND_STEP_FIELD'],
])test('refuses '+name+' from a valid provider example',()=>{const f=fixture();change(f);assert.throws(()=>m.providerRecord(f.provider,f.member,f.runner),new RegExp(error));});
test('refuses changed generation bytes after the original provider has passed',()=>{const f=fixture();assert.throws(()=>m.verifyMember('indexes',f.member,f.contract,name=>name.includes('provider')?f.providerBytes:f.readbackBytes,(cmd,args)=>args[0]==='builds'?f.providerBytes.toString():'{}',source),/CENTRAL_GENERATION_READBACK_CHANGED/);});
function indexes(){const f=fixture(),policy={applicationSource:{revision:source,tree:'b'.repeat(40)},baseline,prerequisites:{indexes:clone(profile.INDEXES)}};const binding=inputBinding(policy),body={...binding.body,kind:'central-connected-indexes-readback-v1',intent:clone(profile.INDEXES),automaticIndexDeletes:0,jobUid:'real-job-identity-fixture',rows:profile.INDEXES.map(index=>({collection:index.collection,index:{v:2,name:index.name,key:Object.fromEntries(index.key),...index.options}}))};const result={input:binding.input,providerId:id,providerSha256:f.member.providerSha256,readbackSha256:f.member.readbackSha256,body};m.prerequisiteResult('indexes',result,policy);return {policy,result};}
test('requires full exact named ordered index readbacks and a concrete completed Job',()=>{const f=indexes();f.result.body.rows[0].index.key={wrong:1};assert.throws(()=>m.prerequisiteResult('indexes',f.result,f.policy),/CENTRAL_ACTUAL_INDEX_ORDER_CHANGED/);});
test('consumes producer raw background metadata without changing retained index bytes',()=>{
 const f=indexes(),producer=require('./central-prerequisite-index.cjs');
 const groups=[['ledger-visit-arrival-due',['operations_visits']],['topology-policy-locations',['topology_policy_location_heads','topology_policy_location_revisions']],['analytics-policy-coverage',['policy_coverage_current','policy_coverage_journal','policy_coverage_delivery']],['alerts-source-cutover',['notification_delivery_jobs','alerts','alerts_response_policy_records']]];
 const authorities=groups.map(([name,collections])=>({name,migrations:[{collections:collections.map(name=>({name,indexes:profile.INDEXES.filter(i=>i.collection===name).map(({name,key,options})=>({name,key,options}))}))}]}));
 const rows=authorities.flatMap(a=>a.migrations.flatMap(m=>m.collections.flatMap(c=>c.indexes.map(i=>({authority:a.name,collection:c.name,index:{v:2,ns:'fixture.'+c.name,name:i.name,key:Object.fromEntries(i.key),...i.options,background:true}})))));
 const log=rows.map(row=>'workspace-index-readback '+JSON.stringify(row)).join('\n')+'\ncentral-index-migrations complete authorities=4';
 f.result.body.rows=producer.readback(log,authorities);const original=JSON.stringify(f.result.body.rows);
 assert(f.result.body.rows.every(row=>row.index.background===true));m.prerequisiteResult('indexes',f.result,f.policy);assert.equal(JSON.stringify(f.result.body.rows),original);
 for(const value of [false,1,'true']){const bad=clone(f.result);bad.body.rows[0].index.background=value;assert.throws(()=>m.prerequisiteResult('indexes',bad,f.policy),/CENTRAL_BACKGROUND_METADATA_REFUSED/);}
 for(const [key,value]of [['expireAfterSeconds',1],['collation',{locale:'en'}],['unknown',true]]){const bad=clone(f.result);bad.body.rows[0].index[key]=value;assert.throws(()=>m.prerequisiteResult('indexes',bad,f.policy),/CENTRAL_ACTUAL_INDEX_SPEC_CHANGED/);}
});

test('refuses index deletion or a missing readback independently of provider success',()=>{let f=indexes();f.result.body.automaticIndexDeletes=1;assert.throws(()=>m.prerequisiteResult('indexes',f.result,f.policy),/CENTRAL_INDEX_DELETE_REFUSED/);f=indexes();f.result.body.rows.pop();assert.throws(()=>m.prerequisiteResult('indexes',f.result,f.policy),/CENTRAL_ACTUAL_INDEX_COUNT_CHANGED/);});
function iam(){const policy={prerequisites:{iamAdditions:[{secret:'owned-secret',workload:'analytics-service'}]}},snapshot={items:[{kind:'Deployment',metadata:{name:'analytics-service'},spec:{template:{spec:{serviceAccountName:'analytics-service'}}}},{kind:'ServiceAccount',metadata:{name:'analytics-service',annotations:{'iam.gke.io/gcp-service-account':'analytics-owned@veyviz-staging.iam.gserviceaccount.com'}}}]},readback={bindings:[{secret:'owned-secret',workload:'analytics-service',member:'serviceAccount:analytics-owned@veyviz-staging.iam.gserviceaccount.com'}]};m.actualIamBindings(readback,snapshot,policy);return {policy,snapshot,readback};}
test('joins secret access to the actual Deployment service account identity instead of a claimed nonempty member',()=>{const f=iam();f.readback.bindings[0].member='allUsers';assert.throws(()=>m.actualIamBindings(f.readback,f.snapshot,f.policy),/CENTRAL_IAM_ACTUAL_MEMBER_CHANGED/);});
test('requires both rendered and actual release floor switches to stay disabled',()=>{const parts={manifest:[{kind:'ConfigMap',metadata:{name:'alerts-config'},data:{I4_CONFIGURED_PATH_QUALIFIED:'false'}},{kind:'Deployment',metadata:{name:'alerts-service'},spec:{template:{spec:{containers:[{name:'alerts-service',envFrom:[{configMapRef:{name:'alerts-config'}}]}]}}}}]};m.floorConfiguration(parts);parts.manifest[0].data.I4_CONFIGURED_PATH_QUALIFIED='true';assert.throws(()=>m.floorConfiguration(parts),/CENTRAL_FLOOR_CONFIG_OFF_REQUIRED/);});
function recoveryFixture(){const f=fixture(),policy={baseline,applicationSource:{revision:source,tree:'b'.repeat(40)},images:{owned:{toDigest:'sha256:'+'c'.repeat(64)}}},plan={kind:'central-connected-compatible-floor-v1',applicationSource:policy.applicationSource,images:policy.images,floorFlags:m.FLOOR_FLAGS,sourceMarkerCompatible:true,originalBaselineRollback:false,minimumRecoveryReserveMs:4290000,chartSha256:'c'.repeat(64),valuesSha256:'d'.repeat(64),repair:{maxAttempts:1,timeoutMinutes:15,postproofReserveMs:300000,retentionReserveMs:180000}},qualification={buildId:id,sha256:'8'.repeat(64),sourceRevision:source,stepIds:['qualification']},binding=inputBinding(policy),result={input:binding.input,body:{...binding.body,qualification,kind:'central-connected-compatible-floor-preflight-v1',plan,preinstallation:true,focusedChecksPassed:true,effectsOffConfigurationChecked:true,repairProtocolChecked:true}};m.recoveryResult(result,plan,policy,qualification);return {result,plan,policy,qualification};}
test('requires exact candidate recovery preparation without claiming preinstallation health',()=>{recoveryFixture();});
test('refuses old baseline rollback as a substitute for compatible same-cohort recovery',()=>{const f=recoveryFixture();f.plan.originalBaselineRollback=true;assert.throws(()=>m.recoveryResult(f.result,f.plan,f.policy,f.qualification),/CENTRAL_COMPATIBLE_RECOVERY_REQUIRED/);});
for(const claim of ['healthy','recovered','runtimeVerified','healthyCompatibleFloor'])test('refuses premature runtime claim '+claim,()=>{const f=recoveryFixture();f.result.body[claim]=true;assert.throws(()=>m.recoveryResult(f.result,f.plan,f.policy,f.qualification),/CENTRAL_PREINSTALL_RUNTIME_CLAIM_REFUSED/);});
for(const proof of ['preinstallation','focusedChecksPassed','effectsOffConfigurationChecked','repairProtocolChecked'])test('requires recovery preparation proof '+proof,()=>{const f=recoveryFixture();f.result.body[proof]=false;assert.throws(()=>m.recoveryResult(f.result,f.plan,f.policy,f.qualification),/CENTRAL_COMPATIBLE_RECOVERY_NOT_QUALIFIED/);});

function repairFixture(){const now=Date.parse('2026-11-06T00:00:00Z'),a={baselineRevision:262,expiresAt:new Date(now+90*60000).toISOString()},plan={repair:{maxAttempts:1,timeoutMinutes:15,postproofReserveMs:300000,retentionReserveMs:180000}},effects=[{phase:'qualified-final',invocationFinished:true}],state={metadata:JSON.stringify({revision:263,status:'failed'}),history:[{revision:262,status:'deployed'},{revision:263,status:'failed'}]};assert.equal(m.repairAdmission(a,plan,effects,state,now),263);return {now,a,plan,effects,state};}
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

test('binds exact input generation and bytes in the executed official runner',()=>{const f=fixture();assert.deepEqual(f.runner.steps[0].env,['BUILD_ID='+id,'CENTRAL_INPUT_URI='+f.member.input.uri,'CENTRAL_INPUT_GENERATION=123','CENTRAL_INPUT_SHA256='+f.member.input.sha256]);for(const field of ['generation','sha256','uri']){const changed=clone(f.member.input);changed[field]=field==='generation'?'124':field==='sha256'?'9'.repeat(64):changed.uri+'.different';const runner=m.resolveRunner(f.contract,'indexes',source,changed,id);assert.throws(()=>m.providerRecord(f.provider,f.member,runner),/CENTRAL_REVIEWED_RUNNER_STEPS_CHANGED/);}});
for(const [field,error]of [['inputClosureSha256','CENTRAL_READBACK_INPUTCLOSURESHA256_CHANGED'],['operationSha256','CENTRAL_READBACK_OPERATIONSHA256_CHANGED'],['policySha256','CENTRAL_READBACK_POLICYSHA256_CHANGED'],['baselineSha256','CENTRAL_READBACK_BASELINESHA256_CHANGED'],['leaseSha256','CENTRAL_READBACK_LEASESHA256_CHANGED'],['source','CENTRAL_READBACK_SOURCE_CHANGED'],['baseline','CENTRAL_READBACK_BASELINE_CHANGED']])test('rejects substituted prerequisite readback '+field,()=>{const f=indexes();f.result.body[field]=field==='source'||field==='baseline'?{}:'0'.repeat(64);assert.throws(()=>m.prerequisiteResult('indexes',f.result,f.policy),new RegExp(error));});
test('rejects recovery qualification substitution after a valid preparation',()=>{const f=recoveryFixture();f.result.body.qualification={...f.qualification,sha256:'0'.repeat(64)};assert.throws(()=>m.recoveryResult(f.result,f.plan,f.policy,f.qualification),/CENTRAL_RECOVERY_QUALIFICATION_CHANGED/);});

for(const options of [null,[],'invalid',{env:['UNREVIEWED_ENV=1']},{secretEnv:['UNREVIEWED_SECRET']},{automapSubstitutions:true},{env:{}},{secretEnv:''}])test('rejects unbound build-wide environment '+JSON.stringify(options)+' even with matching retained and live provider hashes',()=>{
 const f=fixture();f.provider.options=options;f.providerBytes=bytes(f.provider);f.member.providerSha256=profile.sha(f.providerBytes);let calls=0;
 assert.throws(()=>m.verifyMember('indexes',f.member,f.contract,name=>name.includes('provider')?f.providerBytes:f.readbackBytes,()=>{calls++;return f.providerBytes.toString();},source),/CENTRAL_PROVIDER_GLOBAL_ENV_REFUSED/);assert.equal(calls,0);
});
test('accepts empty build-wide environment without weakening exact step inputs',()=>{const f=fixture();f.provider.options={env:[],secretEnv:[],automapSubstitutions:false,logging:'CLOUD_LOGGING_ONLY'};m.providerRecord(f.provider,f.member,f.runner);});

test('official provider identity resolves only the declared BUILD_ID environment',()=>{const f=fixture();assert.equal(f.runner.steps[0].env[0],'BUILD_ID='+id);f.provider.steps[0].env[0]='BUILD_ID=22222222-2222-4222-8222-222222222222';assert.throws(()=>m.providerRecord(f.provider,f.member,f.runner),/CENTRAL_REVIEWED_RUNNER_STEPS_CHANGED/);});

test('only current Ledger-owned pods are excluded from unrelated-pod comparison',()=>{
 const admission={controllerUids:{'Deployment/operations-ledger-service':'ledger-uid'}};const snapshot={items:[{kind:'Deployment',metadata:{name:'operations-ledger-service',uid:'ledger-uid'}},{kind:'ReplicaSet',metadata:{uid:'ledger-rs',ownerReferences:[{kind:'Deployment',uid:'ledger-uid',controller:true}]}},{kind:'Pod',metadata:{name:'ledger',ownerReferences:[{kind:'ReplicaSet',uid:'ledger-rs',controller:true}]}},{kind:'Pod',metadata:{name:'unrelated',ownerReferences:[{kind:'ReplicaSet',uid:'foreign-rs',controller:true}]}},{kind:'Pod',metadata:{name:'spoof',ownerReferences:[{kind:'ReplicaSet',uid:'ledger-rs',controller:false}]}}]};
 assert.deepEqual(m.withoutLedgerPods(snapshot,admission).items.filter(x=>x.kind==='Pod').map(x=>x.metadata.name),['unrelated','spoof']);
 const wrong=JSON.parse(JSON.stringify(snapshot));wrong.items[0].metadata.uid='foreign';assert.throws(()=>m.withoutLedgerPods(wrong,admission),/CENTRAL_LEDGER_CONTROLLER_CHANGED/);assert.throws(()=>m.withoutLedgerPods(snapshot,{controllerUids:{}}),/CENTRAL_LEDGER_CONTROLLER_UID_REQUIRED/);
});

test('repair accepts only the derived Ledger floor template and refuses final or foreign templates',()=>{
 const a={slots:clone(profile.SLOTS),images:Object.fromEntries(profile.SERVICES.map(x=>[x,{toDigest:'sha256:'+'2'.repeat(64)}])),controllerUids:{'Deployment/operations-ledger-service':'ledger-uid'}};
 const items=profile.SLOTS.map(slot=>({kind:'Deployment',metadata:{name:slot.name,uid:slot.name},spec:{template:{spec:{containers:[{name:slot.container,image:'old'}]}}}}));
 const ledger={kind:'Deployment',metadata:{name:'operations-ledger-service',uid:'ledger-uid'},spec:{template:{metadata:{annotations:{gate:'old'}},spec:{containers:[{name:'operations-ledger-service',image:'ledger-unchanged'}]}}}};items.push(ledger);const before={items},floor=clone(ledger);floor.spec.template.metadata.annotations.gate='floor';const policy={resourceDeltas:[{part:'manifest',kind:'Deployment',name:'operations-ledger-service',beforeSha256:'a'.repeat(64),after:floor}]};
 const actual=clone(before);actual.items.at(-1).spec.template=clone(floor.spec.template);const helpers={operatorControllers:()=>[],protectedObjects:()=>[],scopedRuntimeUnrelatedPods:()=>[]};m.repairOwnedState(before,actual,a,policy,helpers);
 actual.items.at(-1).spec.template.metadata.annotations.gate='final';assert.throws(()=>m.repairOwnedState(before,actual,a,policy,helpers),/CENTRAL_REPAIR_UNREVIEWED_TEMPLATE/);
});

test('a proved OFF floor requires a current owner legacy status for healthy recovery',()=>{
 for(const attempted of [false,true]){assert.deepEqual(m.recoveryDisposition(attempted,true,{status:'legacy_available'}),{healthyCompatibleFloor:true,sourceHeld:false});for(const status of [undefined,{status:'recovery_held',reason:'pending_paused'},{status:'active',drainReceiptHash:'c'.repeat(64)}])assert.deepEqual(m.recoveryDisposition(attempted,true,status),{healthyCompatibleFloor:false,sourceHeld:true});}
 assert.equal(m.recoveryDisposition(false,false,{status:'legacy_available'}).healthyCompatibleFloor,false);
});

test('captures the actual SOURCE-active Count C and binds canonical private body to the sealed inventory',()=>{
 const digest='sha256:'+'a'.repeat(64),images=Object.fromEntries(profile.SERVICES.map(service=>[service,{toDigest:digest}]));
 const runtime=profile.SLOTS.map(slot=>({kind:'Deployment',metadata:{name:slot.name,uid:slot.name==='alerts-service'?'alerts-uid':slot.name},spec:{template:{spec:{containers:[{name:slot.container,image:'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/'+slot.service+'@'+digest}]}}}}));
 runtime.push({kind:'Pod',metadata:{name:'alerts-pod',uid:'pod-uid'}});const state={metadata:JSON.stringify({status:'deployed',revision:263}),values:JSON.stringify({privateValue:'private-fixture'}),manifest:'manifest',hooks:'hooks',runtime:{items:runtime},release:{chart:{chart:'original'}}},admission={images,controllerUids:{'Deployment/alerts-service':'alerts-uid'}},helpers={documents:text=>[{source:text}],chartContent:chart=>chart},sourceResult={status:'active',resultHash:'b'.repeat(64)};
 const body=m.countCapture(state,admission,'c'.repeat(40),'d'.repeat(40),sourceResult,helpers,id),bodyBytes=Buffer.from(profile.canonical(body)+'\n'),key='e'.repeat(64),sealed={kind:'canonical-cloud-runtime-sealed-originals-v1',buildId:id,publicKeySHA256:key,accepted:false,inventory:[{sha256:profile.sha(bodyBytes),bytes:bodyBytes.length}]},reference={uri:'gs://veyviz-staging-release-evidence/release-evidence/central-connected-floor/build/originals.sealed.json',generation:'123',sha256:'f'.repeat(64)};
 const envelope=m.countSafeEnvelope(body,sealed,reference,key);assert.equal(envelope.bodySha256,profile.sha(profile.canonical(body)));assert.deepEqual(envelope.sealedOriginal,reference);assert(!JSON.stringify(envelope).includes('private-fixture'));assert.equal(body.helmRevision,263);assert.equal(body.alertsDeploymentUid,'alerts-uid');assert.deepEqual(body.runtime,runtime);assert.equal(body.sourceResultHash,sourceResult.resultHash);
 assert.throws(()=>m.countCapture(state,admission,'c'.repeat(40),'d'.repeat(40),{status:'pending'},helpers,id),/COUNT_C_SOURCE_ACTIVE_REQUIRED/);
 const changed=clone(state);changed.runtime.items[0].spec.template.spec.containers[0].image='foreign';assert.throws(()=>m.countCapture(changed,admission,'c'.repeat(40),'d'.repeat(40),sourceResult,helpers,id),/COUNT_C_ACTUAL_IMAGE_CHANGED/);
 assert.throws(()=>m.countSafeEnvelope(body,{...sealed,inventory:[]},reference,key),/COUNT_C_SEALED_BODY_NOT_INCLUDED/);assert.throws(()=>m.countSafeEnvelope(body,sealed,reference,'0'.repeat(64)),/COUNT_C_SEALED_BINDING_REQUIRED/);assert.throws(()=>m.countSafeEnvelope(body,sealed,{...reference,generation:'0'},key),/COUNT_C_SEALED_REFERENCE_REQUIRED/);
});

test('a failed post-SOURCE Count C read never triggers a Helm recovery effect',()=>{assert.equal(m.shouldAttemptRecovery('COUNT_C_CAPTURE',[{phase:'qualified-final'}],{}),false);assert.equal(m.shouldAttemptRecovery('SOURCE_RELEASE',[{phase:'qualified-final'}],{}),true);assert.equal(m.shouldAttemptRecovery('SOURCE_RELEASE',[],{}),false);});

test('binds private volume declarations in the same complete runner recipe',()=>{const f=fixture();f.runner.steps[0].volumes=[{name:'owned-private',path:'/run/veyviz-private'}];f.provider.steps[0].volumes=clone(f.runner.steps[0].volumes);f.member.stepScriptSha256=hash(f.runner.steps);m.providerRecord(f.provider,f.member,f.runner);f.provider.steps[0].volumes[0].name='foreign';assert.throws(()=>m.providerRecord(f.provider,f.member,f.runner),/CENTRAL_REVIEWED_RUNNER_STEPS_CHANGED/);});


// Exercise the shared post-upgrade helper, including its separate Ledger ownership filter.
const sharedRelease=require('./reports-image-update.cjs');
function centralPodFixture(){
 const names=[...new Set(profile.SLOTS.map(slot=>slot.name)),'operations-ledger-service'];
 const admission={kind:'central-connected-update-v1',slots:clone(profile.SLOTS),controllerUids:Object.fromEntries([...names,'reports-service'].map(name=>['Deployment/'+name,'deployment-'+name]))};
 const snapshot=version=>({items:[...names,'reports-service'].flatMap(name=>{
  const owned=name!=='reports-service',suffix=owned?version:'retained',uid='deployment-'+name,rs='rs-'+name+'-'+suffix;
  return [{kind:'Deployment',metadata:{name,uid},spec:{replicas:1}},
   {kind:'ReplicaSet',metadata:{name:rs,uid:rs,ownerReferences:[{kind:'Deployment',uid,controller:true}]},spec:{template:{spec:{containers:[{name,image:'image-'+suffix}]}}}},
   {kind:'Pod',metadata:{name:name+'-pod-'+suffix,uid:'pod-'+name+'-'+suffix,ownerReferences:[{kind:'ReplicaSet',uid:rs,controller:true}]},spec:{containers:[{name,image:'image-'+suffix}]},status:{containerStatuses:[{name,restartCount:0}]}}];
 })});
 const before=snapshot('before'),after=snapshot('after');
 const compare=(state,prior)=>sharedRelease.scopedRuntimeUnrelatedPods(m.withoutLedgerPods(state,admission),admission,prior&&m.withoutLedgerPods(prior,admission));
 assert.deepEqual(compare(before).map(row=>row.name),['reports-service-pod-retained']);
 assert.deepEqual(compare(after,before),compare(before));
 return {admission,before,after,compare};
}
test('central postproof accepts all eleven owned pod replacements through the actual shared helper',()=>{centralPodFixture();});
test('central postproof rejects replacement of an unrelated Reports pod from a valid rollout',()=>{
 const f=centralPodFixture(),pod=f.after.items.find(row=>row.kind==='Pod'&&row.metadata.name==='reports-service-pod-retained');pod.metadata.uid='replaced-reports';
 assert.throws(()=>f.compare(f.after,f.before),/SCOPED_UNRELATED_EXISTING_POD_CHANGED/);
});
test('central postproof rejects an unrelated Reports container restart from a valid rollout',()=>{
 const f=centralPodFixture(),pod=f.after.items.find(row=>row.kind==='Pod'&&row.metadata.name==='reports-service-pod-retained');pod.status.containerStatuses[0].restartCount=1;
 assert.throws(()=>f.compare(f.after,f.before),/SCOPED_UNRELATED_EXISTING_POD_CHANGED/);
});
test('central pod ownership never accepts a same-name pod under a foreign controller uid',()=>{
 const f=centralPodFixture(),pod=f.after.items.find(row=>row.kind==='Pod'&&row.metadata.name==='alerts-service-pod-after');
 f.after.items.push({kind:'ReplicaSet',metadata:{name:'foreign-rs',uid:'foreign-rs',ownerReferences:[{kind:'Deployment',uid:'foreign-deployment',controller:true}]},spec:{template:{}}});
 pod.metadata.ownerReferences=[{kind:'ReplicaSet',uid:'foreign-rs',controller:true}];
 assert(f.compare(f.after).some(row=>row.name===pod.metadata.name));
 assert.throws(()=>f.compare(f.after,f.before),/SCOPED_SCALEOUT_PREEXISTING_REPLICASET_REQUIRED/);
});
test('central postproof refuses an altered slot inventory before excluding any pods',()=>{
 const f=centralPodFixture();f.admission.slots[0].name='reports-service';
 assert.throws(()=>f.compare(f.after,f.before),/CENTRAL_EXACT_SLOTS_CHANGED/);
});
