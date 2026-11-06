'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),zlib=require('node:zlib'),assert=require('node:assert/strict');
const profile=require('./central-connected-profile.cjs');
const {canonical,sha}=profile,clone=x=>JSON.parse(JSON.stringify(x));
const same=(a,b,code)=>assert.equal(canonical(a),canonical(b),code);
const ROOT='/workspace',REPOSITORY='projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2';
const FLOOR_FLAGS=['I4_CONFIGURED_PATH_QUALIFIED','I3_HEALTH_PATH_QUALIFIED','I3_LEDGER_PATH_QUALIFIED','RESPONSE_POLICY_STAFF_DISPATCH_ENABLED','D4_COUNT_PATH_QUALIFIED','I3_PREDICATE_PATH_QUALIFIED','I3_VISIT_PATH_QUALIFIED','OPERATIONS_VISIT_POLICY_LINK_QUALIFIED','OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED','OPERATIONS_VISIT_CAMERA_BINDING_QUALIFIED'];
function exact(value,keys,code){assert(value&&typeof value==='object'&&!Array.isArray(value),code);same(Object.keys(value).sort(),keys.slice().sort(),code);}
function original(raw,hash,code){assert.equal(sha(raw),hash,code);return JSON.parse(raw);}
function recipe(step){
 const fields=['id','name','entrypoint','args','env','waitFor','timeout'];
 for(const key of Object.keys(step))assert([...fields,'status','timing','pullTiming','exitCode','allowFailure','allowExitCodes'].includes(key),'CENTRAL_UNBOUND_STEP_FIELD');
 return Object.fromEntries(fields.filter(key=>Object.hasOwn(step,key)).map(key=>[key,clone(step[key])]));
}
function resolveRunner(contract,kind,executorSource,input,providerId){
 assert(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(providerId),'CENTRAL_PROVIDER_IDENTITY_REQUIRED');
 profile.prerequisiteInput(input);
 assert(contract.kind==='central-prerequisite-runner-contract-v1'&&contract.sourceRevision==='$EXECUTOR_SOURCE'&&/^[a-f0-9]{40}$/.test(executorSource),'CENTRAL_REVIEWED_RUNNER_CONTRACT_REQUIRED');
 const runner=contract.roles?.[kind];assert(runner,'CENTRAL_REVIEWED_RUNNER_REQUIRED');exact(runner,['sourceRevision','region','stepIds','steps'],'CENTRAL_RUNNER_FIELDS_CHANGED');
 const resolve=value=>{
  if(typeof value==='string')return value==='BUILD_ID=$BUILD_ID'?'BUILD_ID='+providerId:value.replaceAll('$EXECUTOR_SOURCE',executorSource).replaceAll('$INPUT_URI',input.uri).replaceAll('$INPUT_GENERATION',input.generation).replaceAll('$INPUT_SHA256',input.sha256);
  return Array.isArray(value)?value.map(resolve):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([key,child])=>[key,resolve(child)])):value;
 };
 const result=resolve(runner);assert(Array.isArray(result.steps)&&result.steps.length>0,'CENTRAL_REVIEWED_RUNNER_STEPS_REQUIRED');same(result.steps.map(step=>recipe(step).id),result.stepIds,'CENTRAL_RUNNER_STEP_IDS_CHANGED');return result;
}
function providerRecord(value,member,runner){
 const options=Object.hasOwn(value,'options')?value.options:{};assert(options&&typeof options==='object'&&!Array.isArray(options),'CENTRAL_PROVIDER_GLOBAL_ENV_REFUSED');for(const key of ['env','secretEnv'])assert(options[key]===undefined||Array.isArray(options[key])&&options[key].length===0,'CENTRAL_PROVIDER_GLOBAL_ENV_REFUSED');assert(options.automapSubstitutions===undefined||options.automapSubstitutions===false,'CENTRAL_PROVIDER_GLOBAL_ENV_REFUSED');
 for(const key of ['synthetic','syntheticMerged','merged','mergedFrom','mergedFromBuilds','reconstructed','reconstructedReceipt'])assert(!Object.hasOwn(value,key),'CENTRAL_SYNTHETIC_PROVIDER_REFUSED');
 assert(value.id===member.providerId&&value.projectId==='veyviz-staging'&&value.status==='SUCCESS','CENTRAL_OFFICIAL_PROVIDER_REQUIRED');
 assert.equal(value.source?.connectedRepository?.repository,REPOSITORY,'CENTRAL_PROVIDER_REPOSITORY_CHANGED');assert.equal(value.source.connectedRepository.revision,member.sourceRevision,'CENTRAL_PROVIDER_SOURCE_CHANGED');
 assert.equal(runner.sourceRevision,member.sourceRevision,'CENTRAL_REVIEWED_RUNNER_SOURCE_CHANGED');same(value.steps?.map(recipe),runner.steps,'CENTRAL_REVIEWED_RUNNER_STEPS_CHANGED');same(value.steps.map(step=>step.id),runner.stepIds,'CENTRAL_REVIEWED_RUNNER_IDS_CHANGED');
 assert.equal(sha(canonical(runner.steps)),member.stepScriptSha256,'CENTRAL_REVIEWED_RUNNER_HASH_CHANGED');
 for(const step of value.steps)assert(step.status==='SUCCESS'&&!step.allowFailure&&!step.allowExitCodes?.length&&(!Object.hasOwn(step,'exitCode')||step.exitCode===0),'CENTRAL_PROVIDER_INNER_EXIT_FAILED');
 return value;
}
function verifyMember(kind,member,runnerContract,read,run,executorSource){
 const runner=resolveRunner(runnerContract,kind,executorSource,member.input,member.providerId);assert.equal(member.region,runner.region,'CENTRAL_PROVIDER_REGION_CHANGED');
 const expectedName=`projects/veyviz-staging/locations/${member.region}/builds/${member.providerId}`;assert.equal(member.providerResourceName,expectedName,'CENTRAL_PROVIDER_RESOURCE_CHANGED');
 const local=original(read(`central-${kind}-provider.original.json`),member.providerSha256,'CENTRAL_PROVIDER_ORIGINAL_BYTES_CHANGED');providerRecord(local,member,runner);
 const live=JSON.parse(run('gcloud',['builds','describe',member.providerId,'--region='+member.region,'--project=veyviz-staging','--format=json']));providerRecord(live,member,runner);same(live,local,'CENTRAL_LIVE_PROVIDER_ORIGINAL_CHANGED');
 assert(/^gs:\/\/veyviz-staging-release-evidence\/release-evidence\/[A-Za-z0-9_./-]+$/.test(member.readbackUri)&&!member.readbackUri.includes('..')&&/^[1-9][0-9]*$/.test(String(member.readbackGeneration)),'CENTRAL_PRIVATE_READBACK_LOCATION_REFUSED');
 const bytes=read(`central-${kind}-readback.original.json`),body=original(bytes,member.readbackSha256,'CENTRAL_READBACK_ORIGINAL_BYTES_CHANGED');
 const actual=run('gcloud',['storage','cat',member.readbackUri+'#'+member.readbackGeneration,'--project=veyviz-staging']);assert.equal(sha(Buffer.from(actual)),member.readbackSha256,'CENTRAL_GENERATION_READBACK_CHANGED');
 assert(body.providerId===member.providerId&&body.sourceRevision===member.sourceRevision&&body.complete===true&&body.productAcceptance===false,'CENTRAL_READBACK_PROVIDER_JOIN_CHANGED');
 return {provider:local,body,input:member.input,providerId:member.providerId,providerSha256:member.providerSha256,readbackSha256:member.readbackSha256};
}
function sourcePermit(permit,a,policy,now=Date.now()){
 exact(permit,['version','tenantId','prepareId','permitId','sourceRevision','baselineRevision','expiresAt'],'CENTRAL_SOURCE_PERMIT_FIELDS_CHANGED');
 const ref=value=>typeof value==='string'&&value.length>0&&value.length<=200&&value.trim()===value&&!/[\u0000-\u001f\u007f]/.test(value);
 assert(permit.version===1&&ref(permit.tenantId)&&ref(permit.prepareId)&&typeof permit.permitId==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(permit.permitId),'CENTRAL_SOURCE_PERMIT_IDENTITY_CHANGED');
 assert(permit.sourceRevision===policy.applicationSource.revision&&Number.isSafeInteger(permit.baselineRevision)&&permit.baselineRevision>0&&permit.baselineRevision===a.baselineRevision&&Number.isSafeInteger(permit.expiresAt)&&permit.expiresAt<=Date.parse(a.expiresAt)&&permit.expiresAt>now,'CENTRAL_SOURCE_PERMIT_SCOPE_CHANGED');return permit;
}
function readbackBinding(result,policy){
 const input=profile.prerequisiteInput(result.input),body=result.body;
 assert.equal(input.policySha256,sha(canonical(policy)),'CENTRAL_INPUT_POLICY_CHANGED');
 assert.equal(input.baselineSha256,sha(canonical(policy.baseline)),'CENTRAL_INPUT_BASELINE_CHANGED');assert.equal(input.baselineRevision,policy.baseline.revision,'CENTRAL_INPUT_BASELINE_CHANGED');
 for(const [field,expected] of [['inputClosureSha256',input.sha256],['operationSha256',input.operationSha256],['policySha256',input.policySha256],['baselineSha256',input.baselineSha256],['leaseSha256',input.leaseSha256]])assert.equal(body[field],expected,'CENTRAL_READBACK_'+field.toUpperCase()+'_CHANGED');
 same(body.source,policy.applicationSource,'CENTRAL_READBACK_SOURCE_CHANGED');same(body.baseline,policy.baseline,'CENTRAL_READBACK_BASELINE_CHANGED');return result;
}
function prerequisiteResult(kind,result,policy){
 readbackBinding(result,policy);
 const expected=kind==='iam'?policy.prerequisites.iamAdditions:policy.prerequisites.indexes;
 same(result.body.intent,expected,'CENTRAL_READBACK_INTENT_CHANGED');
 assert.equal(result.body.kind,'central-connected-'+kind+'-readback-v1','CENTRAL_READBACK_KIND_CHANGED');
 if(kind==='indexes'){
  assert.equal(result.body.automaticIndexDeletes,0,'CENTRAL_INDEX_DELETE_REFUSED');assert(typeof result.body.jobUid==='string'&&result.body.jobUid,'CENTRAL_ACTUAL_INDEX_JOB_REQUIRED');
  assert.equal(result.body.rows?.length,expected.length,'CENTRAL_ACTUAL_INDEX_COUNT_CHANGED');
  for(const wanted of expected){const found=result.body.rows.filter(row=>row.collection===wanted.collection&&row.index?.name===wanted.name);assert.equal(found.length,1,'CENTRAL_ACTUAL_INDEX_IDENTITY_CHANGED');const index=clone(found[0].index);delete index.v;delete index.ns;same(Object.entries(index.key),wanted.key,'CENTRAL_ACTUAL_INDEX_ORDER_CHANGED');same(index,{name:wanted.name,key:Object.fromEntries(wanted.key),...wanted.options},'CENTRAL_ACTUAL_INDEX_SPEC_CHANGED');}
 }else{
  assert.equal(result.body.bindings?.length,expected.length,'CENTRAL_ACTUAL_IAM_COUNT_CHANGED');
  for(const wanted of expected){const found=result.body.bindings.filter(row=>row.secret===wanted.secret&&row.workload===wanted.workload);assert.equal(found.length,1,'CENTRAL_ACTUAL_IAM_IDENTITY_CHANGED');assert(found[0].role==='roles/secretmanager.secretAccessor'&&found[0].condition===null&&typeof found[0].member==='string'&&found[0].member,'CENTRAL_ACTUAL_IAM_BINDING_CHANGED');}
 }
 return {status:'SUCCESS',providerId:result.providerId,providerSha256:result.providerSha256,readbackSha256:result.readbackSha256,intent:expected};
}
function actualIamBindings(readback,snapshot,policy){
 for(const wanted of policy.prerequisites.iamAdditions){
  const deployment=snapshot.items.find(row=>row.kind==='Deployment'&&row.metadata.name===wanted.workload);assert(deployment,'CENTRAL_IAM_WORKLOAD_REQUIRED');
  const sa=snapshot.items.find(row=>row.kind==='ServiceAccount'&&row.metadata.name===deployment.spec.template.spec.serviceAccountName),gsa=sa?.metadata.annotations?.['iam.gke.io/gcp-service-account'];
  assert(typeof gsa==='string'&&/^[a-z0-9-]+@veyviz-staging\.iam\.gserviceaccount\.com$/.test(gsa),'CENTRAL_IAM_WORKLOAD_IDENTITY_REQUIRED');
  const rows=readback.bindings.filter(row=>row.secret===wanted.secret&&row.workload===wanted.workload);assert.equal(rows.length,1,'CENTRAL_IAM_WORKLOAD_BINDING_REQUIRED');assert.equal(rows[0].member,'serviceAccount:'+gsa,'CENTRAL_IAM_ACTUAL_MEMBER_CHANGED');
 }
}
function recoveryResult(result,plan,policy,qualification){
 readbackBinding(result,policy);assert(qualification&&typeof qualification==='object','CENTRAL_RECOVERY_QUALIFICATION_REQUIRED');same(result.body.qualification,qualification,'CENTRAL_RECOVERY_QUALIFICATION_CHANGED');
 exact(plan.repair,['maxAttempts','timeoutMinutes','postproofReserveMs','retentionReserveMs'],'CENTRAL_REPAIR_ALLOWANCE_REQUIRED');assert(plan.repair.maxAttempts===1&&plan.repair.timeoutMinutes===15&&plan.repair.postproofReserveMs>=300000&&plan.repair.retentionReserveMs>=180000,'CENTRAL_REPAIR_ALLOWANCE_CHANGED');for(const hash of [plan.chartSha256,plan.valuesSha256])assert(/^[a-f0-9]{64}$/.test(hash),'CENTRAL_RECOVERY_BYTES_REQUIRED');
 assert.equal(result.body.kind,'central-connected-compatible-floor-preflight-v1','CENTRAL_COMPATIBLE_RECOVERY_KIND_REQUIRED');
 for(const claim of ['healthy','recovered','runtimeVerified','healthyCompatibleFloor'])assert(!Object.hasOwn(result.body,claim),'CENTRAL_PREINSTALL_RUNTIME_CLAIM_REFUSED');
 same(result.body.plan,plan,'CENTRAL_RECOVERY_ACTUAL_PLAN_CHANGED');same(plan.applicationSource,policy.applicationSource,'CENTRAL_RECOVERY_SOURCE_CHANGED');
 same(plan.images,policy.images,'CENTRAL_RECOVERY_IMAGES_CHANGED');same(plan.floorFlags,FLOOR_FLAGS,'CENTRAL_RECOVERY_FLOOR_FLAGS_CHANGED');
 assert(plan.kind==='central-connected-compatible-floor-v1'&&plan.sourceMarkerCompatible===true&&plan.originalBaselineRollback===false&&plan.minimumRecoveryReserveMs>=4290000,'CENTRAL_COMPATIBLE_RECOVERY_REQUIRED');
 assert(result.body.preinstallation===true&&result.body.focusedChecksPassed===true&&result.body.effectsOffConfigurationChecked===true&&result.body.repairProtocolChecked===true,'CENTRAL_COMPATIBLE_RECOVERY_NOT_QUALIFIED');
 return result;
}
function floorConfiguration(parts){
 const maps=new Map(parts.manifest.filter(row=>row.kind==='ConfigMap').map(row=>[row.metadata.name,row]));
 for(const deployment of parts.manifest.filter(row=>row.kind==='Deployment'))for(const container of deployment.spec.template.spec.containers){
  for(const variable of container.env||[])if(FLOOR_FLAGS.includes(variable.name))assert(variable.value==='false','CENTRAL_FLOOR_LITERAL_OFF_REQUIRED');
  for(const from of container.envFrom||[])if(from.configMapRef){const data=maps.get(from.configMapRef.name)?.data;assert(data,'CENTRAL_FLOOR_CONFIGMAP_REQUIRED');for(const flag of FLOOR_FLAGS)if(Object.hasOwn(data,flag))assert.equal(data[flag],'false','CENTRAL_FLOOR_CONFIG_OFF_REQUIRED');}
 }
}
function runtimeComparison(before,after,a,policy,helpers){
 const expected=profile.expectedRuntime(before,a,policy);
 same(helpers.operatorControllers(after,a,null),helpers.operatorControllers(expected,a,null),'CENTRAL_RUNTIME_CONTROLLER_DELTA_CHANGED');
 same(helpers.protectedObjects(after),helpers.protectedObjects(expected),'CENTRAL_RUNTIME_PROTECTED_DELTA_CHANGED');
 same(profile.networkPolicies(after,policy,true),profile.networkPolicies(expected,policy,true),'CENTRAL_RUNTIME_NETWORK_DELTA_CHANGED');
 const accounts=snapshot=>snapshot.items.filter(row=>row.kind==='ServiceAccount').map(row=>({name:row.metadata.name,uid:row.metadata.uid,automountServiceAccountToken:row.automountServiceAccountToken,annotations:row.metadata.annotations||{},labels:row.metadata.labels||{},secrets:row.secrets,imagePullSecrets:row.imagePullSecrets})).sort((a,b)=>a.name.localeCompare(b.name));
 same(accounts(after),accounts(before),'CENTRAL_SERVICE_ACCOUNTS_CHANGED');
}
function repairAdmission(a,plan,effects,state,now=Date.now()){
 exact(plan.repair,['maxAttempts','timeoutMinutes','postproofReserveMs','retentionReserveMs'],'CENTRAL_REPAIR_ALLOWANCE_REQUIRED');
 assert(plan.repair.maxAttempts===1&&plan.repair.timeoutMinutes===15&&plan.repair.postproofReserveMs>=300000&&plan.repair.retentionReserveMs>=180000,'CENTRAL_REPAIR_ALLOWANCE_CHANGED');
 assert(effects.length===1&&effects[0].phase==='compatible-floor'&&effects[0].invocationFinished===true,'CENTRAL_PRIMARY_OUTCOME_UNRESOLVED');
 const metadata=JSON.parse(state.metadata),latest=Math.max(...state.history.map(row=>Number(row.revision)));
 assert(Number(metadata.revision)===a.baselineRevision+1&&latest===a.baselineRevision+1&&['failed','deployed'].includes(metadata.status),'CENTRAL_REPAIR_PREDECESSOR_UNRESOLVED');
 assert(state.history.filter(row=>Number(row.revision)===latest).length===1&&state.history.find(row=>Number(row.revision)===latest).status===metadata.status,'CENTRAL_REPAIR_HISTORY_UNRESOLVED');
 assert(Date.parse(a.expiresAt)-now>=plan.repair.timeoutMinutes*60000+plan.repair.postproofReserveMs+plan.repair.retentionReserveMs,'CENTRAL_REPAIR_RESERVE_EXHAUSTED');return latest;
}
function repairOwnedState(before,actual,a,policy,helpers){
 const expected=profile.expectedRuntime(before,a,policy),normal=clone(actual);
 for(const slot of [...a.slots,...(policy.resourceDeltas.some(row=>row.part==='manifest'&&row.kind==='Deployment'&&row.name==='operations-ledger-service')?[{name:'operations-ledger-service'}]:[])]){const old=before.items.find(row=>row.kind==='Deployment'&&row.metadata.name===slot.name),next=expected.items.find(row=>row.kind==='Deployment'&&row.metadata.name===slot.name),current=normal.items.find(row=>row.kind==='Deployment'&&row.metadata.name===slot.name);assert(old&&next&&current&&current.metadata.uid===old.metadata.uid,'CENTRAL_REPAIR_CONTROLLER_IDENTITY_CHANGED');assert([canonical(old.spec.template),canonical(next.spec.template)].includes(canonical(current.spec.template)),'CENTRAL_REPAIR_UNREVIEWED_TEMPLATE');current.spec.template=clone(old.spec.template);}
 for(const delta of policy.resourceDeltas.filter(row=>row.part==='manifest'&&row.kind!=='Deployment')){
  const old=before.items.find(row=>row.kind===delta.kind&&row.metadata.name===delta.name),next=expected.items.find(row=>row.kind===delta.kind&&row.metadata.name===delta.name),current=normal.items.find(row=>row.kind===delta.kind&&row.metadata.name===delta.name);
  if(!old){if(current){assert(delta.kind==='NetworkPolicy'&&typeof current.metadata.uid==='string'&&current.metadata.uid,'CENTRAL_REPAIR_CREATED_IDENTITY_CHANGED');same(current.spec,next.spec,'CENTRAL_REPAIR_UNREVIEWED_RESOURCE');normal.items.splice(normal.items.indexOf(current),1);}continue;}
  assert(current&&current.metadata.uid===old.metadata.uid,'CENTRAL_REPAIR_RESOURCE_IDENTITY_CHANGED');const body=row=>delta.kind==='ConfigMap'?{data:row.data||{},binaryData:row.binaryData||{}}:{spec:row.spec};assert([canonical(body(old)),canonical(body(next))].includes(canonical(body(current))),'CENTRAL_REPAIR_UNREVIEWED_RESOURCE');if(delta.kind==='ConfigMap'){current.data=clone(old.data||{});current.binaryData=clone(old.binaryData||{});}else current.spec=clone(old.spec);
 }
 same(helpers.operatorControllers(normal,a,null),helpers.operatorControllers(before,a,null),'CENTRAL_REPAIR_UNRELATED_CONTROLLER_CHANGED');same(helpers.protectedObjects(normal),helpers.protectedObjects(before),'CENTRAL_REPAIR_UNRELATED_PROTECTED_CHANGED');same(profile.networkPolicies(normal,policy),profile.networkPolicies(before,policy),'CENTRAL_REPAIR_UNRELATED_NETWORK_CHANGED');
 const accounts=snapshot=>snapshot.items.filter(row=>row.kind==='ServiceAccount').map(row=>({name:row.metadata.name,uid:row.metadata.uid,annotations:row.metadata.annotations||{},labels:row.metadata.labels||{},automountServiceAccountToken:row.automountServiceAccountToken,secrets:row.secrets,imagePullSecrets:row.imagePullSecrets})).sort((a,b)=>a.name.localeCompare(b.name));same(accounts(actual),accounts(before),'CENTRAL_REPAIR_SERVICE_ACCOUNTS_CHANGED');same(helpers.scopedRuntimeUnrelatedPods(ledgerScope(actual,a,policy),a,ledgerScope(before,a,policy)),helpers.scopedRuntimeUnrelatedPods(ledgerScope(before,a,policy),a),'CENTRAL_REPAIR_UNRELATED_RESTART');
}
function withoutLedgerPods(snapshot,a){const uid=a.controllerUids['Deployment/operations-ledger-service'];assert(typeof uid==='string'&&uid,'CENTRAL_LEDGER_CONTROLLER_UID_REQUIRED');const ledger=snapshot.items.find(row=>row.kind==='Deployment'&&row.metadata.name==='operations-ledger-service');assert(ledger?.metadata.uid===uid,'CENTRAL_LEDGER_CONTROLLER_CHANGED');const owners=new Set(snapshot.items.filter(row=>row.kind==='ReplicaSet'&&row.metadata.ownerReferences?.some(o=>o.kind==='Deployment'&&o.uid===uid&&o.controller===true)).map(row=>row.metadata.uid));return {...snapshot,items:snapshot.items.filter(row=>row.kind!=='Pod'||!row.metadata.ownerReferences?.some(o=>o.kind==='ReplicaSet'&&o.controller===true&&owners.has(o.uid)))};}
function ledgerScope(snapshot,a,policy){return policy.resourceDeltas.some(row=>row.part==='manifest'&&row.kind==='Deployment'&&row.name==='operations-ledger-service')?withoutLedgerPods(snapshot,a):snapshot;}
function mainCentral(helpers){
 assert(process.env.BUILD_ID&&process.env.PROJECT_ID==='veyviz-staging'&&!process.argv[2],'CENTRAL_CLOUD_ONLY');
 const out='/run/veyviz-private/capture-central-connected-runtime';fs.mkdirSync(out,{recursive:true,mode:0o700});assert(!fs.existsSync(path.join(out,'effect-ledger.json')),'CENTRAL_PRIOR_ATTEMPT_REQUIRES_RECONCILIATION');const effects=[];let seq=0,admission,recoveryContext,stage='INPUT_BINDING',success=false,recovered=false;
 const save=(name,body)=>fs.writeFileSync(path.join(out,name),typeof body==='string'||Buffer.isBuffer(body)?body:JSON.stringify(body)+'\n',{mode:0o600});
 const read=name=>fs.readFileSync(path.join(ROOT,name));
 const run=(command,args,options={})=>{const n=String(++seq).padStart(3,'0'),result=cp.spawnSync(command,args,{encoding:'utf8',timeout:options.timeout||150000,maxBuffer:64*1024*1024,input:options.input});save(n+'.command.private.json',{command,args});save(n+'.stdout.private.txt',result.stdout||'');save(n+'.stderr.private.txt',result.stderr||'');if(result.status!==0||result.error){const error=new Error('CENTRAL_COMMAND_FAILED_'+n);error.operationOutcomeUncertain=!!result.error;throw error;}return result.stdout;};
 const kube=(...args)=>run('kubectl',['--namespace=veyviz-staging','--request-timeout=25s',...args]),helm=(...args)=>run('helm',[...args,'--namespace=veyviz-staging']);
 const capture=label=>{const result={};for(const [operation,key,extra]of [['values','values',['--all','--output=json']],['manifest','manifest',[]],['hooks','hooks',[]],['metadata','metadata',['--output=json']]])result[key]=helm('get',operation,'veyviz-staging',...extra);result.history=JSON.parse(helm('history','veyviz-staging','--output=json'));result.runtime=JSON.parse(kube('get','deployment,statefulset,daemonset,replicaset,pod,hpa,configmap,secretproviderclasses.secrets-store.csi.x-k8s.io,serviceaccount,networkpolicy','--show-managed-fields=true','--output=json'));const rev=JSON.parse(result.metadata).revision,secret=JSON.parse(kube('get','secret','sh.helm.release.v1.veyviz-staging.v'+rev,'--output=json'));result.release=JSON.parse(zlib.gunzipSync(Buffer.from(Buffer.from(secret.data.release,'base64').toString(),'base64')));save(label+'.private.json',result);return result;};
 const parts=state=>({manifest:helpers.documents(state.manifest),hooks:helpers.documents(state.hooks)});
 function baseline(state,a){const metadata=JSON.parse(state.metadata);assert(Number(metadata.revision)===a.baselineRevision&&metadata.status==='deployed'&&[undefined,'','csa'].includes(metadata.applyMethod),'CENTRAL_BASELINE_NOT_DEPLOYED');assert.equal(Math.max(...state.history.map(row=>Number(row.revision))),a.baselineRevision,'CENTRAL_BASELINE_HISTORY_ADVANCED');assert.equal(state.history.filter(row=>row.status==='deployed').length,1,'CENTRAL_BASELINE_HISTORY_AMBIGUOUS');for(const name of ['values','manifest','hooks'])assert.equal(sha(state[name]),a.baseline[name+'Sha256'],'CENTRAL_BASELINE_'+name.toUpperCase()+'_CHANGED');const chartHash=run('python3',['-c','import sys,json,hashlib;print(hashlib.sha256(json.dumps(json.load(sys.stdin),sort_keys=True).encode()).hexdigest())'],{input:JSON.stringify(state.release.chart)}).trim();assert.equal(chartHash,a.baseline.chartSha256,'CENTRAL_BASELINE_CHART_CHANGED');assert(state.release.version===a.baselineRevision&&state.release.name==='veyviz-staging'&&state.release.namespace==='veyviz-staging'&&state.release.info.status==='deployed','CENTRAL_STORED_BASELINE_CHANGED');}
 function floorEnvironment(snapshot,a){for(const slot of [...a.slots,{name:'operations-ledger-service',container:'operations-ledger-service'}]){const deployment=snapshot.items.find(row=>row.kind==='Deployment'&&row.metadata.name===slot.name);const replicas=deployment?.spec.replicas??1;assert(replicas>0,'CENTRAL_AFFECTED_DEPLOYMENT_NOT_ACTIVE');const replicaSets=snapshot.items.filter(row=>row.kind==='ReplicaSet'&&row.metadata.ownerReferences?.some(owner=>owner.uid===deployment.metadata.uid)).map(row=>row.metadata.uid);const pods=snapshot.items.filter(row=>row.kind==='Pod'&&!row.metadata.deletionTimestamp&&row.metadata.ownerReferences?.some(owner=>replicaSets.includes(owner.uid)));assert(pods.length>=replicas,'CENTRAL_FLOOR_PODS_REQUIRED');for(const pod of pods){const code='process.stdout.write(JSON.stringify('+JSON.stringify(FLOOR_FLAGS)+'.map(name=>[name,process.env[name]??null])))';const flags=JSON.parse(kube('exec',pod.metadata.name,'-c',slot.container,'--','node','-e',code));same(flags.map(row=>row[0]),FLOOR_FLAGS,'CENTRAL_FLOOR_ENV_IDENTITY_CHANGED');assert(flags.every(row=>row[1]===null||row[1]==='false'),'CENTRAL_ACTUAL_FLOOR_NOT_OFF');}}}
 try{
  admission=JSON.parse(read('operator-label-image-update.REQUIRED.json'));const a=admission,policy=JSON.parse(read('central-connected-policy.original.json'));profile.admission(a,policy,a.central.policySha256);
  const prerequisites=original(read('central-prerequisites.original.json'),a.central.prerequisitesSha256,'CENTRAL_PREREQUISITE_BYTES_CHANGED'),permit=original(read('central-source-permit.original.json'),a.central.sourcePermitSha256,'CENTRAL_SOURCE_PERMIT_BYTES_CHANGED'),recovery=original(read('central-recovery-plan.original.json'),a.central.recoveryPlanSha256,'CENTRAL_RECOVERY_PLAN_BYTES_CHANGED');
  sourcePermit(permit,a,policy);
  const runners=original(fs.readFileSync(path.join(__dirname,'central-prerequisite-runners.json')),a.central.runnerContractSha256,'CENTRAL_RUNNER_CONTRACT_BYTES_CHANGED');const executorSource=run('git',['rev-parse','HEAD']).trim();assert.equal(executorSource,policy.applicationSource.revision,'CENTRAL_EXECUTOR_SOURCE_CHANGED');
  helpers.scopedRuntimeQualification(read('operator-checks.original.json'),a);for(const service of profile.SERVICES)helpers.operatorQualifiedBuild(read('qualified-build.'+service+'.original.json'),a,service);
  const verified={},members={};for(const kind of ['iam','indexes']){members[kind]=verifyMember(kind,a.central.prerequisiteMembers[kind],runners,read,run,executorSource);verified[kind]=prerequisiteResult(kind,members[kind],policy);}recoveryResult(verifyMember('recovery',a.central.recoveryQualification,runners,read,run,executorSource),recovery,policy,a.qualification);
  const verify=proof=>{const kind=['iam','indexes'].find(name=>verified[name].providerId===proof.providerId);assert(kind,'CENTRAL_UNKNOWN_PREREQUISITE_PROVIDER');return verified[kind];};
  assert.match(run('helm',['version','--short']),/^v4\.1\.4(?:\+|\s|$)/,'CENTRAL_HELM_VERSION_REFUSED');run('gcloud',['container','clusters','get-credentials','veyviz-staging-gke-asia-south1','--location=asia-south1-b','--project=veyviz-staging','--quiet']);
  stage='BASELINE';const before=capture('before');baseline(before,a);actualIamBindings(members.iam.body,before.runtime,policy);helpers.operatorControllers(before.runtime,a,null);const names=[...profile.SLOTS.map(slot=>slot.name),'operations-ledger-service'];helpers.workloads(before.runtime,names);floorEnvironment(before.runtime,a);
  const beforeParts=parts(before),oldValues=JSON.parse(before.values),finalValues=profile.candidateValues(oldValues,a,policy),nextValues=profile.visitFloorValues(finalValues),floorPolicy=profile.visitFloorPolicy(policy),candidate=profile.candidateChart(before.release.chart,policy),oldDir=out+'/baseline-chart',candidateDir=out+'/candidate-chart';helpers.writeChart(before.release.chart,oldDir);helpers.writeChart(candidate,candidateDir);save('values.before.json',oldValues);save('values.candidate.json',nextValues);save('values.final.json',finalValues);
  const render=(chart,file)=>{helm('lint',chart,'--values',file);const result=JSON.parse(helm('upgrade','veyviz-staging',chart,'--values',file,'--no-hooks','--dry-run=server','--output=json'));return {manifest:helpers.documents(result.manifest),hooks:(result.hooks||[]).flatMap(hook=>helpers.documents(hook.manifest))};};
  stage='FULL_SERVER_RENDER';profile.compareParts(beforeParts,render(oldDir,out+'/values.before.json'),a,policy,'fromDigest');const finalRendered=render(candidateDir,out+'/values.final.json');profile.compareParts(beforeParts,finalRendered,a,policy);const rendered=render(candidateDir,out+'/values.candidate.json');profile.compareParts(beforeParts,rendered,a,floorPolicy);floorConfiguration(rendered);
  stage='IMMEDIATE_REBIND';const immediate=capture('immediate');baseline(immediate,a);same(helpers.operatorControllers(immediate.runtime,a,null),helpers.operatorControllers(before.runtime,a,null),'CENTRAL_IMMEDIATE_CONTROLLERS_CHANGED');same(helpers.protectedObjects(immediate.runtime),helpers.protectedObjects(before.runtime),'CENTRAL_IMMEDIATE_PROTECTED_CHANGED');same(profile.networkPolicies(immediate.runtime,policy),profile.networkPolicies(before.runtime,policy),'CENTRAL_IMMEDIATE_NETWORK_CHANGED');helpers.workloads(immediate.runtime,names);floorEnvironment(immediate.runtime,a);
  assert.equal(recovery.valuesSha256,sha(canonical(nextValues)),'CENTRAL_RECOVERY_VALUES_CHANGED');assert.equal(recovery.chartSha256,sha(canonical(helpers.chartContent(candidate))),'CENTRAL_RECOVERY_CHART_CHANGED');
  const proveFloor=(after,expectedRevision)=>{const metadata=JSON.parse(after.metadata);assert([undefined,'','csa'].includes(metadata.applyMethod)&&Number(metadata.revision)===expectedRevision&&metadata.status==='deployed','CENTRAL_POST_REVISION_CHANGED');assert.equal(Math.max(...after.history.map(row=>Number(row.revision))),expectedRevision,'CENTRAL_POST_HISTORY_CHANGED');assert.equal(after.history.filter(row=>row.status==='deployed').length,1,'CENTRAL_POST_HISTORY_AMBIGUOUS');assert(after.release.version===expectedRevision&&after.release.name==='veyviz-staging'&&after.release.namespace==='veyviz-staging'&&after.release.info.status==='deployed','CENTRAL_POST_STORED_RELEASE_CHANGED');helpers.compareCharts(candidate,after.release.chart);same(JSON.parse(after.values),nextValues,'CENTRAL_POST_VALUES_CHANGED');profile.compareParts(beforeParts,parts(after),a,floorPolicy);runtimeComparison(before.runtime,after.runtime,a,floorPolicy,helpers);helpers.workloads(after.runtime,names);floorEnvironment(after.runtime,a);same(helpers.scopedRuntimeUnrelatedPods(withoutLedgerPods(after.runtime,a),a,withoutLedgerPods(before.runtime,a)),helpers.scopedRuntimeUnrelatedPods(withoutLedgerPods(before.runtime,a),a),'CENTRAL_UNRELATED_RESTART');
  actualIamBindings(members.iam.body,after.runtime,policy);run('env',['RUNTIME_BASE_URL=https://staging.veyviz.com','RUNTIME_GATEWAY_HEALTH_URL=https://staging.veyviz.com/api/healthz','RUNTIME_LOGIN_URL=https://staging.veyviz.com/login','node',ROOT+'/tools/quality/runtime-slo-security-check.mjs'],{timeout:180000});};
  recoveryContext={a,policy,floorPolicy,recovery,before,candidate,nextValues,candidateDir,proveFloor};
  profile.dispatchGate(a,policy,a.central.policySha256,prerequisites,effects,verify);stage='ONE_FLOOR_UPGRADE';effects.push({phase:'compatible-floor',attemptedAt:new Date().toISOString(),commandReturnedSuccess:false,invocationFinished:false,postproofPassed:false});save('effect-ledger.json',effects);
  try{run('helm',['upgrade','veyviz-staging',candidateDir,'--namespace=veyviz-staging','--values',out+'/values.candidate.json','--no-hooks','--wait','--wait-for-jobs','--timeout','30m','--history-max','20'],{timeout:1900000});effects[0].commandReturnedSuccess=true;effects[0].invocationFinished=true;}catch(error){effects[0].invocationFinished=!error.operationOutcomeUncertain;throw error;}finally{save('effect-ledger.json',effects);}
  stage='ACTUAL_POSTPROOF';const after=capture('after');proveFloor(after,a.baselineRevision+1);
  effects[0].postproofPassed=true;effects[0].actualRevision=a.baselineRevision+1;save('effect-ledger.json',effects);save('runtime-proof.json',{kind:'central-connected-compatible-floor-runtime-v1',complete:true,helmRevision:a.baselineRevision+1,images:a.images,slots:a.slots,effectsOff:true,sourcePhasesRun:0,indexesCreated:0,sendRequests:0,providerRequests:0,productAcceptance:false});success=true;stage='COMPATIBLE_FLOOR_PROVED';
 }catch(error){
  save('error.private.txt',error.stack||String(error));
  if(effects.length&&recoveryContext)try{
   const c=recoveryContext,state=capture('failure');
   try{c.proveFloor(state,c.a.baselineRevision+1);recovered=true;stage='RECOVERED_BY_OBSERVATION';}
   catch{
    const predecessor=repairAdmission(c.a,c.recovery,effects,state);repairOwnedState(c.before.runtime,state.runtime,c.a,c.floorPolicy,helpers);
    same(c.candidate,profile.candidateChart(c.before.release.chart,c.policy),'CENTRAL_REPAIR_CHART_CHANGED');same(c.nextValues,profile.visitFloorValues(profile.candidateValues(JSON.parse(c.before.values),c.a,c.policy)),'CENTRAL_REPAIR_VALUES_CHANGED');
    // This is a separately admitted recovery effect; never reset the primary once-only ledger.
    const repair={phase:'compatible-floor-repair',predecessorRevision:predecessor,valuesSha256:c.recovery.valuesSha256,chartSha256:c.recovery.chartSha256,attemptedAt:new Date().toISOString(),commandReturnedSuccess:false,invocationFinished:false,postproofPassed:false};effects.push(repair);save('effect-ledger.json',effects);stage='ONE_COMPATIBLE_FLOOR_REPAIR';
    try{run('helm',['upgrade','veyviz-staging',c.candidateDir,'--namespace=veyviz-staging','--values',out+'/values.candidate.json','--no-hooks','--wait','--wait-for-jobs','--timeout','15m','--history-max','20'],{timeout:950000});repair.commandReturnedSuccess=true;repair.invocationFinished=true;}catch(repairError){repair.invocationFinished=!repairError.operationOutcomeUncertain;throw repairError;}finally{save('effect-ledger.json',effects);}
    c.proveFloor(capture('recovered'),predecessor+1);repair.postproofPassed=true;repair.actualRevision=predecessor+1;save('effect-ledger.json',effects);recovered=true;stage='COMPATIBLE_FLOOR_RECOVERED';
   }
  }catch(recoveryError){save('recovery-observation-error.private.txt',recoveryError.stack||String(recoveryError));stage='RECOVERY_HELD_UNPROVED';}
 }

 finally{save('outcome.json',{complete:success,healthyCompatibleFloor:success||recovered,recovered,stage,mutationStarted:effects.length>0,effects,productAcceptance:false});try{assert(admission?.retention,'CENTRAL_RETENTION_BINDING_REQUIRED');const request=out+'/seal-request.json',sealed=ROOT+'/central-originals.sealed.json';fs.writeFileSync(request,JSON.stringify({roots:[out],publicKey:{path:ROOT+'/retention-public.pem',sha256:admission.retention.publicKeySha256},buildId:process.env.BUILD_ID,attempt:'stg133-20261010-'+process.env.BUILD_ID})+'\n',{flag:'wx',mode:0o600});run('node',[ROOT+'/tools/deploy/cloud-runtime/seal-runtime-originals.mjs',request,sealed]);run('gcloud',['storage','cp',sealed,'gs://veyviz-staging-release-evidence/release-evidence/central-connected-floor/'+process.env.BUILD_ID+'/originals.sealed.json','--if-generation-match=0','--project=veyviz-staging','--quiet']);}catch{success=false;}console.log(JSON.stringify({kind:'central-connected-floor-outcome-v1',complete:success,healthyCompatibleFloor:success||recovered,recovered,stage,mutationStarted:effects.length>0,productAcceptance:false}));process.exitCode=success?0:2;}
}
module.exports={withoutLedgerPods,FLOOR_FLAGS,recipe,resolveRunner,repairAdmission,repairOwnedState,providerRecord,verifyMember,sourcePermit,readbackBinding,prerequisiteResult,actualIamBindings,recoveryResult,floorConfiguration,runtimeComparison,mainCentral};
