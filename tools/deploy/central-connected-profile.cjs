'use strict';
// Source qualification and exact private delta binding are required before this
// closed profile may be selected by the canonical runtime caller.
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const SERVICES=Object.freeze(['alerts-service','analytics-service','topology-service','api-gateway','web','redis-publisher-lifecycle-service','device-identity-service','signaling','tenancy-service','iam-service']);
const IMAGE_STEP_IDS=Object.freeze(["verify-release-provenance","admit-source","build-component-image","inspect-image","retain-safe-image-proof"]);
const SLOTS=Object.freeze(SERVICES.flatMap(service=>service==='api-gateway'?['api-gateway-core','api-gateway-alerts'].map(name=>({part:'manifest',kind:'Deployment',name,container:name,service})):[{part:'manifest',kind:'Deployment',name:service,container:service,service}]));
const IAM_ADDITIONS=Object.freeze([{secret:'veyviz-staging-premium-cell-device-identity-internal-service-token',workload:'redis-publisher-lifecycle-service'},{secret:'veyviz-staging-premium-cell-redis-publisher-lifecycle-internal-service-token',workload:'analytics-service'}]);
const INDEXES=Object.freeze([{collection:'topology_policy_location_heads',name:'policy_location_head_v1',key:[['tenantId',1],['locationId',1]],options:{unique:true}},{collection:'topology_policy_location_revisions',name:'policy_location_revision_v1',key:[['tenantId',1],['locationId',1],['revision',1]],options:{unique:true}},{collection:'topology_policy_location_revisions',name:'policy_location_command_v1',key:[['tenantId',1],['commandId',1]],options:{unique:true}},{collection:'policy_coverage_current',name:'policy_coverage_current_scope_v1',key:[['tenantId',1],['registryId',1]],options:{unique:true}},{collection:'policy_coverage_journal',name:'policy_coverage_journal_scope_sequence_v1',key:[['tenantId',1],['registryId',1],['sequence',1]],options:{unique:true}},{collection:'policy_coverage_journal',name:'policy_coverage_journal_identity_v1',key:[['tenantId',1],['observationId',1]],options:{unique:true}},{collection:'policy_coverage_delivery',name:'policy_coverage_delivery_episode_v1',key:[['tenantId',1],['registryId',1],['sourceId',1],['episodeId',1]],options:{unique:true}},{collection:'policy_coverage_delivery',name:'policy_coverage_delivery_due_v1',key:[['data.status',1],['nextAttemptAt',1],['_id',1]],options:{}},{collection:'notification_delivery_jobs',name:'i4_legacy_cutover_status_v1',key:[['tenantId',1],['sourceDomain',1],['i4Reference.decisionKey',1],['status',1],['providerAcceptanceState',1],['dryRun',1],['_id',1]],options:{}},{collection:'alerts',name:'i4_legacy_alert_inventory_v1',key:[['tenantId',1],['_id',1]],options:{}},{collection:'alerts_response_policy_records',name:'response_policy_count_pending_due_v1',key:[['data.dueAt',1],['_id',1]],options:{partialFilterExpression:{kind:'count_progress',key:'head','data.status':'pending'}}},{collection:'alerts_response_policy_records',name:'i4_pending_occurrence_due_v1',key:[['kind',1],['data.status',1],['data.nextAttemptAt',1],['_id',1]],options:{partialFilterExpression:{'data.nextAttemptAt':{$exists:true}}}},{collection:'operations_visits',name:'visit_arrival_followup_due_v1',key:[['tenantId',1],['arrivalFollowUp.status',1],['arrivalFollowUp.deadlineAt',1],['id',1]],options:{}}]);
const CONFIG_OWNERS=['analytics-service','alerts-service','redis-publisher-lifecycle-service','device-identity-service'];
const RESOURCE_IDS=new Set([
 ...CONFIG_OWNERS.map(n=>'manifest/Deployment/'+n),
 ...CONFIG_OWNERS.map(n=>'manifest/ConfigMap/'+n+'-config'),
 ...CONFIG_OWNERS.map(n=>'manifest/SecretProviderClass/'+n+'-secret-manager'),
 'manifest/NetworkPolicy/measurement-issued-route-did-ingress',
 'manifest/NetworkPolicy/policy-coverage-analytics-gateway-egress',
 'manifest/Deployment/operations-ledger-service',
 'manifest/ConfigMap/operations-ledger-config',
 'manifest/NetworkPolicy/policy-coverage-gateway-ingress-from-analytics',
 'manifest/NetworkPolicy/alerts-ingress-boundary',
 'manifest/NetworkPolicy/device-identity-service-boundary',
 'manifest/NetworkPolicy/redis-publisher-lifecycle-service-boundary',
 'hooks/Job/mongodb-index-migrations',
]);
const TEMPLATE_NAMES=new Set(['templates/runtime-bundle.yaml','templates/runtime-bundle-cost-cell.yaml','templates/extracted-owner-services.yaml','templates/measurement-issued-route-network-policy.yaml','templates/policy-coverage-observation-network-policy.yaml','templates/mongodb-index-migrations.yaml']);
const VALUE_PATHS=new Set(['/mongodbIndexMigrations/policyLocationIndexes','/mongodbIndexMigrations/policyCoverageIndexes','/mongodbIndexMigrations/sourceCutoverIndexes','/mongodbIndexMigrations/visitArrivalIndexes']);
const VISIT_VALUE_PATHS=Object.freeze(['/connectedRelease/i3-visit-path-qualified','/connectedRelease/operations-visit-follow-up-qualified','/connectedRelease/operations-visit-camera-binding-qualified','/connectedRelease/operations-visit-policy-link-qualified','/connectedRelease/i4-configured-path-qualified','/connectedRelease/i3-health-path-qualified','/connectedRelease/i3-ledger-path-qualified','/connectedRelease/d4-count-path-qualified','/connectedRelease/i3-predicate-path-qualified','/connectedRelease/response-policy-staff-dispatch-enabled','/connectedRelease/operations-manual-visits-enabled']);
const clone=x=>JSON.parse(JSON.stringify(x));
const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const same=(a,b,code)=>assert.equal(canonical(a),canonical(b),code);
const exact=(value,keys,code)=>{assert(value&&typeof value==='object'&&!Array.isArray(value),code);same(Object.keys(value).sort(),keys.slice().sort(),code);};
const hash=value=>assert(typeof value==='string'&&/^[a-f0-9]{64}$/.test(value),'CENTRAL_HASH_REQUIRED');
const identity=(part,body)=>part+'/'+body.kind+'/'+body.metadata.name;
function validatePolicy(policy,expectedSha){
 hash(expectedSha);assert.equal(sha(canonical(policy)),expectedSha,'CENTRAL_REVIEWED_DELTA_BYTES_CHANGED');
 exact(policy,['kind','applicationSource','baseline','images','resourceDeltas','templateDeltas','valueDeltas','prerequisites'],'CENTRAL_DELTA_FIELDS_CHANGED');
 assert.equal(policy.kind,'central-connected-private-delta-v1','CENTRAL_DELTA_KIND_CHANGED');
 exact(policy.applicationSource,['revision','tree'],'CENTRAL_APPLICATION_SOURCE_CHANGED');for(const h of Object.values(policy.applicationSource))assert(/^[a-f0-9]{40}$/.test(h),'CENTRAL_APPLICATION_SOURCE_CHANGED');
 exact(policy.baseline,['revision','valuesSha256','manifestSha256','hooksSha256','chartSha256'],'CENTRAL_BASELINE_FIELDS_CHANGED');assert(Number.isSafeInteger(policy.baseline.revision)&&policy.baseline.revision>0,'CENTRAL_BASELINE_REVISION_REQUIRED');for(const [k,h]of Object.entries(policy.baseline))if(k!=='revision')hash(h);
 same(Object.keys(policy.images).sort(),SERVICES.slice().sort(),'CENTRAL_EXACT_TEN_IMAGES_REQUIRED');
 for(const [service,pin]of Object.entries(policy.images)){
  exact(pin,['fromDigest','toDigest','imageSourceRevision','qualifiedBuildId','qualifiedBuildSha256','qualifiedStepIds','qualifiedImageServices'],'CENTRAL_IMAGE_FIELDS_CHANGED');
  for(const k of ['fromDigest','toDigest'])assert(/^sha256:[a-f0-9]{64}$/.test(pin[k]),'CENTRAL_IMAGE_DIGEST_REQUIRED');assert.notEqual(pin.fromDigest,pin.toDigest,'CENTRAL_IMAGE_DELTA_REQUIRED');
  assert(/^[a-f0-9]{40}$/.test(pin.imageSourceRevision)&&/^[a-f0-9-]{36}$/.test(pin.qualifiedBuildId),'CENTRAL_IMAGE_PROVIDER_REQUIRED');hash(pin.qualifiedBuildSha256);same(pin.qualifiedStepIds,IMAGE_STEP_IDS,'CENTRAL_IMAGE_RECIPE_CHANGED');same(pin.qualifiedImageServices,[service],'CENTRAL_SINGLE_IMAGE_PROVIDER_REQUIRED');
 }
 assert(Array.isArray(policy.resourceDeltas)&&policy.resourceDeltas.length<=28,'CENTRAL_RESOURCE_DELTA_BOUND');const seen=new Set();
 for(const row of policy.resourceDeltas){
  exact(row,['part','kind','name','beforeSha256','afterSha256','after'],'CENTRAL_RESOURCE_DELTA_FIELDS');const id=row.part+'/'+row.kind+'/'+row.name;assert(RESOURCE_IDS.has(id)&&!seen.has(id),'CENTRAL_RESOURCE_IDENTITY_REFUSED');seen.add(id);hash(row.afterSha256);
  assert(row.beforeSha256===null||/^[a-f0-9]{64}$/.test(row.beforeSha256),'CENTRAL_RESOURCE_PREIMAGE_REQUIRED');assert(row.beforeSha256!==null||['manifest/NetworkPolicy/measurement-issued-route-did-ingress','manifest/NetworkPolicy/policy-coverage-analytics-gateway-egress','manifest/NetworkPolicy/policy-coverage-gateway-ingress-from-analytics'].includes(id),'CENTRAL_UNREVIEWED_RESOURCE_CREATION');
  assert.equal(identity(row.part,row.after),id,'CENTRAL_RESOURCE_AFTER_IDENTITY_CHANGED');assert.equal(row.after.metadata.namespace||'veyviz-staging','veyviz-staging','CENTRAL_NAMESPACE_CHANGED');assert.equal(sha(canonical(row.after)),row.afterSha256,'CENTRAL_RESOURCE_AFTER_BYTES_CHANGED');
  if(row.kind==='Deployment')for(const slot of SLOTS.filter(s=>s.name===row.name)){const selected=row.after.spec?.template?.spec?.containers?.filter(c=>c.name===slot.container);assert(selected&&selected.length===1,'CENTRAL_CONFIG_CONTAINER_REQUIRED');assert.equal(selected[0].image,'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/'+slot.service+'@'+policy.images[slot.service].fromDigest,'CENTRAL_CONFIG_DELTA_MUST_RETAIN_FROM_IMAGE');}
 }
 assert(Array.isArray(policy.templateDeltas)&&policy.templateDeltas.length<=6,'CENTRAL_TEMPLATE_DELTA_BOUND');const templates=new Set();
 for(const row of policy.templateDeltas){exact(row,['name','beforeSha256','afterSha256','sourceSha256','data'],'CENTRAL_TEMPLATE_FIELDS_CHANGED');assert(TEMPLATE_NAMES.has(row.name)&&!templates.has(row.name),'CENTRAL_TEMPLATE_IDENTITY_REFUSED');templates.add(row.name);for(const k of ['afterSha256','sourceSha256'])hash(row[k]);assert(row.beforeSha256===null||/^[a-f0-9]{64}$/.test(row.beforeSha256),'CENTRAL_TEMPLATE_PREIMAGE_REQUIRED');assert(row.beforeSha256!==null||['templates/measurement-issued-route-network-policy.yaml','templates/policy-coverage-observation-network-policy.yaml'].includes(row.name),'CENTRAL_TEMPLATE_CREATION_REFUSED');const bytes=Buffer.from(row.data,'base64');assert.equal(bytes.toString('base64'),row.data,'CENTRAL_TEMPLATE_BASE64_REFUSED');assert.equal(sha(bytes),row.afterSha256,'CENTRAL_TEMPLATE_BYTES_CHANGED');assert.equal(row.afterSha256,row.sourceSha256,'CENTRAL_COMMITTED_TEMPLATE_REQUIRED');}
 assert(Array.isArray(policy.valueDeltas)&&policy.valueDeltas.length===17,'CENTRAL_VALUES_DELTA_BOUND');same(policy.valueDeltas.map(x=>x.path).sort(),[...VALUE_PATHS,...VISIT_VALUE_PATHS,'/connectedRelease/i4-source-cutover-permit','/connectedRelease/d4-reader-capability-scope'].sort(),'CENTRAL_EXACT_VALUE_PATHS_REQUIRED');for(const row of policy.valueDeltas){exact(row,['path','before','after'],'CENTRAL_VALUE_FIELDS_CHANGED');if(VALUE_PATHS.has(row.path))assert([null,false].includes(row.before)&&row.after===true,'CENTRAL_NAMED_LOCATION_INDEX_ENABLE_REQUIRED');else if(row.path==='/connectedRelease/i4-source-cutover-permit'){assert(row.before===null&&typeof row.after==='string','CENTRAL_SOURCE_PERMIT_REQUIRED');const permit=JSON.parse(row.after);exact(permit,['version','tenantId','prepareId','permitId','sourceRevision','baselineRevision','expiresAt'],'CENTRAL_SOURCE_PERMIT_FIELDS');assert(permit.version===1&&permit.sourceRevision===policy.applicationSource.revision&&permit.baselineRevision===policy.baseline.revision&&typeof permit.tenantId==='string'&&typeof permit.prepareId==='string'&&/^[a-f0-9-]{36}$/.test(permit.permitId)&&Number.isSafeInteger(permit.expiresAt),'CENTRAL_SOURCE_PERMIT_BINDING');}else if(row.path==='/connectedRelease/d4-reader-capability-scope'){assert(row.before===null&&typeof row.after==='string','CENTRAL_READER_SCOPE_REQUIRED');const scope=JSON.parse(row.after);exact(scope,['tenantId','registryIds'],'CENTRAL_READER_SCOPE_FIELDS');assert(typeof scope.tenantId==='string'&&scope.tenantId.length>0&&scope.tenantId.trim()===scope.tenantId&&Array.isArray(scope.registryIds)&&scope.registryIds.length>0&&scope.registryIds.length<=2&&scope.registryIds.every((id,i)=>typeof id==='string'&&id.length>0&&id.length<=200&&id.trim()===id&&!/[\u0000-\u001f\u007f]/.test(id)&&(i===0||scope.registryIds[i-1]<id)),'CENTRAL_READER_SCOPE_INVALID');}else {assert(VISIT_VALUE_PATHS.includes(row.path),'CENTRAL_VALUE_PATH_REFUSED');assert([null,'false'].includes(row.before)&&row.after==='true','CENTRAL_VISIT_QUALIFIED_ENABLE_REQUIRED');}}
 const scope=JSON.parse(policy.valueDeltas.find(row=>row.path==='/connectedRelease/d4-reader-capability-scope').after),sourcePermit=JSON.parse(policy.valueDeltas.find(row=>row.path==='/connectedRelease/i4-source-cutover-permit').after);assert(scope.tenantId===sourcePermit.tenantId,'CENTRAL_READER_SCOPE_TENANT_CHANGED');
 same(policy.prerequisites,{iamAdditions:IAM_ADDITIONS,indexes:INDEXES},'CENTRAL_EXACT_PREREQUISITE_INTENT_REQUIRED');return policy;
}
function visitFloorValues(finalValues){
 const out=clone(finalValues);assert(out.connectedRelease&&typeof out.connectedRelease==='object','CENTRAL_VISIT_VALUES_REQUIRED');
 for(const path of VISIT_VALUE_PATHS){const key=path.split('/').at(-1);assert.equal(out.connectedRelease[key],'true','CENTRAL_VISIT_FINAL_REQUIRED');out.connectedRelease[key]='false';}return out;
}
function visitFloorPolicy(policy){
 const floor=clone(policy);for(const [name,flags] of [['analytics-service-config',['I3_HEALTH_PATH_QUALIFIED']],['alerts-service-config',['I3_VISIT_PATH_QUALIFIED','I4_CONFIGURED_PATH_QUALIFIED','I3_HEALTH_PATH_QUALIFIED','I3_LEDGER_PATH_QUALIFIED','D4_COUNT_PATH_QUALIFIED','I3_PREDICATE_PATH_QUALIFIED','RESPONSE_POLICY_STAFF_DISPATCH_ENABLED']],['operations-ledger-config',['OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED','OPERATIONS_VISIT_CAMERA_BINDING_QUALIFIED','OPERATIONS_VISIT_POLICY_LINK_QUALIFIED','OPERATIONS_MANUAL_VISITS_ENABLED']]]){
  const rows=floor.resourceDeltas.filter(row=>row.part==='manifest'&&row.kind==='ConfigMap'&&row.name===name);assert.equal(rows.length,1,'CENTRAL_VISIT_CONFIG_ROW_REQUIRED');for(const flag of flags){assert.equal(rows[0].after.data?.[flag],'true','CENTRAL_VISIT_FINAL_CONFIG_REQUIRED');rows[0].after.data[flag]='false';}rows[0].afterSha256=sha(canonical(rows[0].after));
 }
 const alertData=floor.resourceDeltas.find(row=>row.part==='manifest'&&row.kind==='ConfigMap'&&row.name==='alerts-service-config')?.after?.data,permit=alertData?.I4_SOURCE_CUTOVER_PERMIT,readerScope=alertData?.D4_COUNT_READER_CAPABILITY_SCOPE;assert(typeof permit==='string'&&permit&&typeof readerScope==='string'&&readerScope,'CENTRAL_SOURCE_PERMIT_CONFIG_REQUIRED');assert.equal(readerScope,policy.valueDeltas.find(row=>row.path==='/connectedRelease/d4-reader-capability-scope')?.after,'CENTRAL_READER_SCOPE_CONFIG_CHANGED');
 for(const [name,key,finalValues,floorValues] of [['analytics-service','checksum.veyviz.com/connected-health',['true'],['false']],['alerts-service','checksum.veyviz.com/connected-release',['true','true','true','true','true','true','true',permit,readerScope],['false','false','false','false','false','false','false',permit,readerScope]]]){
  const rows=floor.resourceDeltas.filter(row=>row.part==='manifest'&&row.kind==='Deployment'&&row.name===name);assert.equal(rows.length,1,'CENTRAL_CONNECTED_DEPLOYMENT_ROW_REQUIRED');const a=rows[0].after.spec?.template?.metadata?.annotations;assert(a&&a[key]===sha(canonical(finalValues)),'CENTRAL_CONNECTED_FINAL_CHECKSUM_CHANGED');a[key]=sha(canonical(floorValues));rows[0].afterSha256=sha(canonical(rows[0].after));
 }
 const deployment=floor.resourceDeltas.filter(row=>row.part==='manifest'&&row.kind==='Deployment'&&row.name==='operations-ledger-service');assert.equal(deployment.length,1,'CENTRAL_VISIT_DEPLOYMENT_ROW_REQUIRED');const annotations=deployment[0].after.spec?.template?.metadata?.annotations;assert(annotations,'CENTRAL_VISIT_DEPLOYMENT_ANNOTATIONS_REQUIRED');assert.equal(annotations['checksum.veyviz.com/visit-policy-gates'],sha('true|true|true|true'),'CENTRAL_VISIT_FINAL_CHECKSUM_CHANGED');annotations['checksum.veyviz.com/visit-policy-gates']=sha('false|false|false|false');deployment[0].afterSha256=sha(canonical(deployment[0].after));return floor;
}
function prerequisiteInput(input){
 exact(input,['uri','generation','sha256','operationSha256','policySha256','baselineSha256','baselineRevision','leaseSha256'],'CENTRAL_INPUT_FIELDS_REQUIRED');
 assert(typeof input.uri==='string'&&/^gs:\/\/veyviz-staging-release-evidence\/release-evidence\/[A-Za-z0-9_./-]+$/.test(input.uri)&&!input.uri.includes('..'),'CENTRAL_INPUT_LOCATION_REFUSED');
 assert(typeof input.generation==='string'&&/^[1-9][0-9]*$/.test(input.generation),'CENTRAL_INPUT_GENERATION_REQUIRED');
 for(const key of ['sha256','operationSha256','policySha256','baselineSha256','leaseSha256'])hash(input[key]);
 assert(Number.isSafeInteger(input.baselineRevision)&&input.baselineRevision>0,'CENTRAL_INPUT_BASELINE_REQUIRED');return input;
}
function admission(a,policy,expectedSha,now=Date.now()){
 validatePolicy(policy,expectedSha);exact(a,['kind','baselineRevision','images','slots','controllerUids','baseline','lease','expiresAt','providerEffectsAuthorized','sendAuthorized','qualification','retention','central'],'CENTRAL_ADMISSION_FIELDS_REQUIRED');assert.equal(a.kind,'central-connected-update-v1','CENTRAL_KIND_REQUIRED');
 exact(a.qualification,['buildId','sha256','sourceRevision','stepIds'],'CENTRAL_QUALIFICATION_FIELDS_REQUIRED');assert(/^[a-f0-9-]{36}$/.test(a.qualification.buildId)&&/^[a-f0-9]{40}$/.test(a.qualification.sourceRevision)&&Array.isArray(a.qualification.stepIds)&&a.qualification.stepIds.length>0&&new Set(a.qualification.stepIds).size===a.qualification.stepIds.length,'CENTRAL_QUALIFICATION_IDENTITY_REQUIRED');hash(a.qualification.sha256);
 exact(a.retention,['publicKeySha256'],'CENTRAL_RETENTION_FIELDS_REQUIRED');hash(a.retention.publicKeySha256);
 exact(a.central,['policySha256','prerequisitesSha256','sourcePermitSha256','recoveryPlanSha256','runnerContractSha256','prerequisiteMembers','recoveryQualification'],'CENTRAL_BINDING_FIELDS_REQUIRED');for(const k of ['policySha256','prerequisitesSha256','sourcePermitSha256','recoveryPlanSha256','runnerContractSha256'])hash(a.central[k]);assert.equal(a.central.policySha256,expectedSha,'CENTRAL_POLICY_HASH_CHANGED');
 exact(a.central.prerequisiteMembers,['iam','indexes'],'CENTRAL_PREREQUISITE_MEMBERS_REQUIRED');for(const m of [...Object.values(a.central.prerequisiteMembers),a.central.recoveryQualification]){exact(m,['providerId','region','providerResourceName','providerSha256','readbackUri','readbackGeneration','readbackSha256','sourceRevision','stepScriptSha256','input'],'CENTRAL_OFFICIAL_MEMBER_FIELDS_REQUIRED');assert(/^[a-f0-9-]{36}$/.test(m.providerId)&&['global','asia-south1'].includes(m.region)&&m.providerResourceName==='projects/veyviz-staging/locations/'+m.region+'/builds/'+m.providerId&&/^gs:\/\/veyviz-staging-release-evidence\/[A-Za-z0-9._/-]+$/.test(m.readbackUri)&&/^[1-9][0-9]*$/.test(m.readbackGeneration)&&/^[a-f0-9]{40}$/.test(m.sourceRevision),'CENTRAL_OFFICIAL_MEMBER_IDENTITY_REQUIRED');for(const k of ['providerSha256','readbackSha256','stepScriptSha256'])hash(m[k]);prerequisiteInput(m.input);assert.equal(m.input.policySha256,expectedSha,'CENTRAL_INPUT_POLICY_CHANGED');assert.equal(m.input.baselineSha256,sha(canonical(policy.baseline)),'CENTRAL_INPUT_BASELINE_CHANGED');assert.equal(m.input.baselineRevision,policy.baseline.revision,'CENTRAL_INPUT_BASELINE_CHANGED');assert.equal(m.input.leaseSha256,sha(canonical(a.lease)),'CENTRAL_INPUT_LEASE_CHANGED');}
 exact(a.lease,['owner','leaseId','exclusive','issuedAt','expiresAt'],'CENTRAL_LEASE_FIELDS_REQUIRED');assert(/^[A-Za-z0-9][A-Za-z0-9._:-]{7,199}$/.test(a.lease.leaseId),'CENTRAL_LEASE_ID_REQUIRED');same(a.slots,SLOTS,'CENTRAL_EXACT_ELEVEN_DEPLOYMENT_SLOTS_REQUIRED');same(a.images,policy.images,'CENTRAL_IMAGE_PROVENANCE_CHANGED');
 assert.equal(a.baselineRevision,policy.baseline.revision,'CENTRAL_BASELINE_CHANGED');same(a.baseline,Object.fromEntries(Object.entries(policy.baseline).filter(([k])=>k!=='revision')),'CENTRAL_BASELINE_HASHES_CHANGED');
 assert(a.providerEffectsAuthorized===false&&a.sendAuthorized===false,'CENTRAL_PROVIDER_OR_SEND_REFUSED');assert(a.controllerUids&&Object.keys(a.controllerUids).length===36,'CENTRAL_ALL_36_CONTROLLERS_REQUIRED');
 const issued=Date.parse(a.lease?.issuedAt),end=Date.parse(a.expiresAt);assert(Number.isFinite(issued)&&Number.isFinite(end)&&issued<=now&&end>now&&end-issued<=120*60000&&a.lease.expiresAt===a.expiresAt&&a.lease.owner==='Root'&&a.lease.exclusive===true,'CENTRAL_FINITE_ROOT_LEASE_REQUIRED');return a;
}
function configurationParts(before,policy){
 const expected=clone(before);
 for(const row of policy.resourceDeltas){const list=expected[row.part];assert(Array.isArray(list),'CENTRAL_MANIFEST_PART_REQUIRED');const matches=list.filter(x=>identity(row.part,x)===row.part+'/'+row.kind+'/'+row.name);assert.equal(matches.length,row.beforeSha256===null?0:1,'CENTRAL_RESOURCE_PREIMAGE_INVENTORY_CHANGED');if(matches.length){assert.equal(sha(canonical(matches[0])),row.beforeSha256,'CENTRAL_RESOURCE_PREIMAGE_BYTES_CHANGED');if(row.kind==='Deployment')same(matches[0].spec.template.spec.containers.map(c=>[c.name,c.image]),row.after.spec.template.spec.containers.map(c=>[c.name,c.image]),'CENTRAL_CONFIG_DELTA_CONTAINER_IMAGES_CHANGED');list[list.indexOf(matches[0])]=clone(row.after);}else list.push(clone(row.after));}
 return expected;
}
function compareParts(before,after,a,policy,phase='toDigest'){
 assert(['fromDigest','toDigest'].includes(phase),'CENTRAL_SINGLE_PHASE_REQUIRED');const expected=phase==='toDigest'?configurationParts(before,policy):clone(before);
 for(const slot of SLOTS){const matches=expected.manifest.filter(x=>x.kind==='Deployment'&&x.metadata.name===slot.name);assert.equal(matches.length,1,'CENTRAL_DEPLOYMENT_SLOT_REQUIRED');const containers=matches[0].spec.template.spec.containers.filter(x=>x.name===slot.container);assert.equal(containers.length,1,'CENTRAL_CONTAINER_SLOT_REQUIRED');const repo='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/'+slot.service;assert.equal(containers[0].image,repo+'@'+a.images[slot.service].fromDigest,'CENTRAL_BEFORE_IMAGE_CHANGED');if(phase==='toDigest')containers[0].image=repo+'@'+a.images[slot.service].toDigest;}
 for(const part of ['manifest','hooks'])same(expected[part].map(canonical).sort(),after[part].map(canonical).sort(),'CENTRAL_FULL_'+part.toUpperCase()+'_CHANGED');
}
function candidateValues(before,a,policy){
 const out=clone(before);for(const service of SERVICES){assert.equal(out.images[service].digest,a.images[service].fromDigest,'CENTRAL_VALUES_FROM_IMAGE_CHANGED');out.images[service].digest=a.images[service].toDigest;}
 for(const row of policy.valueDeltas){const [,group,key]=row.path.split('/'),old=out[group]?.[key];assert.equal(old===undefined?null:old,row.before,'CENTRAL_VALUES_PREIMAGE_CHANGED');out[group]={...out[group],[key]:row.after};}return out;
}
function candidateChart(before,policy){
 const out=clone(before);for(const row of policy.templateDeltas){const found=out.templates.filter(x=>x.name===row.name);assert.equal(found.length,row.beforeSha256===null?0:1,'CENTRAL_CHART_TEMPLATE_INVENTORY_CHANGED');if(found.length){assert.equal(sha(Buffer.from(found[0].data,'base64')),row.beforeSha256,'CENTRAL_CHART_TEMPLATE_PREIMAGE_CHANGED');found[0].data=row.data;}else out.templates.push({name:row.name,data:row.data});}return out;
}
function deriveConfigurationRows(before,candidate,a){
 // A genuine complete server render is normalized only at the eleven declared
 // main-image slots. Every other changed resource must be an exact policy row.
 const configOnly=clone(candidate),rows=[];
 for(const slot of SLOTS){const found=configOnly.manifest.filter(x=>x.kind===slot.kind&&x.metadata.name===slot.name);assert.equal(found.length,1,'CENTRAL_RENDER_SLOT_REQUIRED');const containers=found[0].spec.template.spec.containers.filter(x=>x.name===slot.container);assert.equal(containers.length,1,'CENTRAL_RENDER_CONTAINER_REQUIRED');const repo='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/'+slot.service;assert.equal(containers[0].image,repo+'@'+a.images[slot.service].toDigest,'CENTRAL_RENDER_TARGET_IMAGE_CHANGED');containers[0].image=repo+'@'+a.images[slot.service].fromDigest;}
 for(const part of ['manifest','hooks']){
  const left=new Map(),right=new Map();for(const [list,map]of [[before[part],left],[configOnly[part],right]])for(const body of list){const id=identity(part,body);assert(!map.has(id),'CENTRAL_RENDER_DUPLICATE_RESOURCE');map.set(id,body);}
  for(const id of new Set([...left.keys(),...right.keys()])){
   const old=left.get(id),next=right.get(id);if(old&&next&&canonical(old)===canonical(next))continue;
   assert(RESOURCE_IDS.has(id)&&next,'CENTRAL_RENDER_UNREVIEWED_RESOURCE_DELTA');
   rows.push({part,kind:next.kind,name:next.metadata.name,beforeSha256:old?sha(canonical(old)):null,afterSha256:sha(canonical(next)),after:next});
  }
 }
 return rows;
}
function expectedRuntime(before,a,policy){
 const out=clone(before);
 for(const row of policy.resourceDeltas.filter(x=>x.part==='manifest')){
  const found=out.items.filter(x=>x.kind===row.kind&&x.metadata.name===row.name);
  assert.equal(found.length,row.beforeSha256===null?0:1,'CENTRAL_RUNTIME_RESOURCE_INVENTORY_CHANGED');
  if(!found.length){const expected=clone(row.after);expected.metadata.uid='CREATED_REVIEWED_POLICY';out.items.push(expected);continue;}
  const target=found[0];
  if(row.kind==='Deployment')target.spec.template=clone(row.after.spec.template);
  else if(row.kind==='ConfigMap'){target.data=clone(row.after.data||{});target.binaryData=clone(row.after.binaryData||{});}
  else target.spec=clone(row.after.spec);
 }
 for(const slot of SLOTS){const rows=out.items.filter(x=>x.kind==='Deployment'&&x.metadata.name===slot.name);assert.equal(rows.length,1,'CENTRAL_RUNTIME_DEPLOYMENT_REQUIRED');const containers=rows[0].spec.template.spec.containers.filter(x=>x.name===slot.container);assert.equal(containers.length,1,'CENTRAL_RUNTIME_CONTAINER_REQUIRED');containers[0].image='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/'+slot.service+'@'+a.images[slot.service].toDigest;}
 return out;
}
function networkPolicies(snapshot,policy,after=false){
 const created=new Set(policy.resourceDeltas.filter(x=>x.kind==='NetworkPolicy'&&x.beforeSha256===null).map(x=>x.name));
 return snapshot.items.filter(x=>x.kind==='NetworkPolicy').map(x=>{
  assert(x.metadata.namespace==='veyviz-staging','CENTRAL_RUNTIME_POLICY_NAMESPACE_CHANGED');
  const newUid=after&&created.has(x.metadata.name);if(newUid)assert(typeof x.metadata.uid==='string'&&x.metadata.uid,'CENTRAL_NEW_NETWORK_POLICY_UID_REQUIRED');
  return {name:x.metadata.name,uid:newUid?'CREATED_REVIEWED_POLICY':x.metadata.uid,spec:x.spec};
 }).sort((a,b)=>a.name.localeCompare(b.name));
}
function prerequisiteProof(proof,policy,verifyOriginal){
 // The canonical caller supplies its official-provider + generation-pinned
 // retained-member verifier. JSON fields and source fixtures are not authority.
 assert.equal(typeof verifyOriginal,'function','CENTRAL_OFFICIAL_PREREQUISITE_VERIFIER_REQUIRED');
 exact(proof,['kind','iam','indexes'],'CENTRAL_PREREQUISITE_PROOF_FIELDS');assert.equal(proof.kind,'central-connected-prerequisites-v1','CENTRAL_PREREQUISITE_KIND');same(proof.iam.intent,policy.prerequisites.iamAdditions,'CENTRAL_IAM_INTENT_CHANGED');same(proof.indexes.intent,policy.prerequisites.indexes,'CENTRAL_INDEX_INTENT_CHANGED');
 for(const p of [proof.iam,proof.indexes]){assert(p.passed===true&&p.runtimeAcceptance===false,'CENTRAL_PREREQUISITE_NOT_PROVED');hash(p.providerSha256);hash(p.readbackSha256);assert(/^[a-f0-9-]{36}$/.test(p.providerId),'CENTRAL_PREREQUISITE_PROVIDER_REQUIRED');const official=verifyOriginal(p);assert(official&&official.status==='SUCCESS','CENTRAL_PREREQUISITE_PROVIDER_NOT_SUCCESS');same([official.providerId,official.providerSha256,official.readbackSha256,official.intent],[p.providerId,p.providerSha256,p.readbackSha256,p.intent],'CENTRAL_PREREQUISITE_OFFICIAL_JOIN_CHANGED');}return proof;
}
function dispatchGate(a,policy,expectedSha,proof,effects,verifyOriginal,now=Date.now()){
 admission(a,policy,expectedSha,now);prerequisiteProof(proof,policy,verifyOriginal);assert.equal(effects.length,0,'CENTRAL_SINGLE_DISPATCH_REQUIRED');assert(Date.parse(a.expiresAt)-now>=4290000,'INSUFFICIENT_HELM_ROLLBACK_POSTPROOF_WINDOW');
}
module.exports={IMAGE_STEP_IDS,visitFloorValues,visitFloorPolicy,VISIT_VALUE_PATHS,SERVICES,SLOTS,IAM_ADDITIONS,INDEXES,canonical,sha,validatePolicy,prerequisiteInput,admission,configurationParts,compareParts,candidateValues,candidateChart,deriveConfigurationRows,expectedRuntime,networkPolicies,prerequisiteProof,dispatchGate};
