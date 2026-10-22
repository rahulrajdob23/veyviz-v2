'use strict';
// Cloud-only finite image replacement; every command transcript remains private.
const fs=require('node:fs'), path=require('node:path'), cp=require('node:child_process'), zlib=require('node:zlib'), crypto=require('node:crypto'), assert=require('node:assert/strict'), yaml=require('js-yaml');
const SERVICE='reports-service',ME='mobile-experience-service',REPO='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/'+SERVICE;
const clone=x=>JSON.parse(JSON.stringify(x));
const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const same=(a,b,code)=>assert.equal(canonical(a),canonical(b),code);
const OPERATOR_SERVICES=['web','api-gateway','alerts-service','mobile-experience-service','reports-service','topology-service'];
const OPERATOR_BUILD_STEPS=['verify-release-provenance','buildx',...OPERATOR_SERVICES];
const OPERATOR_OWNERS=['topology-service','alerts-service','reports-service'];
const SETUP_BUNDLE_SERVICES=['topology-service','api-gateway','web'];
const SETUP_BUNDLE_IMAGES={
 'topology-service':{source:'740536f5a66ea037b800c2683d56697033ba894a',buildId:'b65c7fc7-ca2d-4411-bd89-bbe92cb9ed0f',digest:'sha256:8cccd496e11a28bb82b55a41d42039b6566363ff36caadd8d708bc1e6bc694d1'},
 'api-gateway':{source:'4bafc5ee2e9571a9fb33e83b9648b53437b80e42',buildId:'548c8efa-982a-49a4-8d4e-97ab2ad1c789',digest:'sha256:fb066a5f68c75173d50d12427affb1725c93110ae3af60f8d588965da675fee5'},
 web:{source:'4bafc5ee2e9571a9fb33e83b9648b53437b80e42',buildId:'3952e27f-eb0b-4f77-90b2-0014073368d6',digest:'sha256:bbf884952d0d5aa39af4861c39f38172abf8b4b7c837489369f3c54b577c3f77'},
};
const SETUP_BUNDLE_SLOTS=[{part:'manifest',kind:'Deployment',name:'topology-service',container:'topology-service',service:'topology-service'},...['api-gateway-alerts','api-gateway-core'].map(name=>({part:'manifest',kind:'Deployment',name,container:name,service:'api-gateway'})),...['keycloak-prod-bootstrap','keycloak-prod-bootstrap-bhive-workspace','keycloak-prod-bootstrap-pukalakkatt-builders','keycloak-prod-bootstrap-sparemate'].map(name=>({part:'hooks',kind:'Job',name,container:'keycloak-prod-bootstrap',service:'api-gateway'})),{part:'manifest',kind:'Deployment',name:'web',container:'web',service:'web'}];
const bundleMode=a=>a.kind==='setup-bundle-image-update-v1';
const peerMode=a=>a.kind==='peer-policy-update-v1';
const PEER_SERVICES=['web','api-gateway','analytics-service','signaling','mqtt-bridge','runtime-config-controller'];
const PEER_CONFIGMAPS=['api-gateway-alerts-config','api-gateway-core-config','mqtt-bridge-config','signaling-config','web-config'];
const PEER_POLICY_DEPLOYMENTS=['api-gateway-alerts','api-gateway-core','mqtt-bridge','signaling','web'];
const PEER_POLICY_CHECKSUM='checksum.veyviz.com/viewer-delivery-policy';
const PEER_TENANT_CONTRACT='veyviz-staging-veyviz-hub-tenant-contract';
const PEER_SLOTS=[...['web','analytics-service','signaling','mqtt-bridge','runtime-config-controller'].map(name=>({part:'manifest',kind:'Deployment',name,container:name,service:name})),...['api-gateway-alerts','api-gateway-core'].map(name=>({part:'manifest',kind:'Deployment',name,container:name,service:'api-gateway'})),...['keycloak-prod-bootstrap','keycloak-prod-bootstrap-bhive-workspace','keycloak-prod-bootstrap-pukalakkatt-builders','keycloak-prod-bootstrap-sparemate'].map(name=>({part:'hooks',kind:'Job',name,container:'keycloak-prod-bootstrap',service:'api-gateway'}))];
const PEER_POLICY='{"revision":1,"peerAttemptMs":3000,"fallbackDelayMs":0,"startupDeadlineMs":15000,"variants":{"sd":["p2p","turn","cloud","jpeg"],"hd_source":["p2p","turn","cloud"]}}';
const PEER_TEMPLATE_PATHS=['templates/runtime-bundle-cost-cell.yaml','templates/runtime-bundle.yaml'];
const iamMode=a=>a.kind==='iam-image-update-v1';
const gatewayMode=a=>a.kind==='gateway-image-update-v1';
const webMode=a=>a.kind==='web-image-update-v1';
const alertsMode=a=>a.kind==='alerts-image-update-v1';
const topologyMode=a=>a.kind==='topology-image-update-v1';
const operatorServices=a=>peerMode(a)?PEER_SERVICES:bundleMode(a)?SETUP_BUNDLE_SERVICES:iamMode(a)?['iam-service']:gatewayMode(a)?['api-gateway']:webMode(a)?['web']:alertsMode(a)?['alerts-service']:topologyMode(a)?['topology-service']:OPERATOR_SERVICES;
function releaseMode(env){const flags=[['OPERATOR_LABEL_IMAGE_ONLY','operator'],['GATEWAY_IMAGE_ONLY','gateway'],['WEB_IMAGE_ONLY','web'],['ALERTS_IMAGE_ONLY','alerts'],['TOPOLOGY_IMAGE_ONLY','topology'],['IAM_IMAGE_ONLY','iam'],['SETUP_BUNDLE_IMAGE_ONLY','bundle'],['PEER_POLICY_UPDATE','peer']];for(const [flag]of flags)assert([undefined,'','0','1'].includes(env[flag]),'RELEASE_MODE_FLAG_REFUSED');const modes=flags.filter(([flag])=>env[flag]==='1');assert(modes.length<=1,'SINGLE_RELEASE_MODE_REQUIRED');return modes[0]?.[1]??'reports';}
const imageRepo=service=>'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/'+service;
const nativeImageRepo=name=>name.split('@')[0].split(':')[0];
function peerAdmission(a,now=Date.now()) {
 same(Object.keys(a).sort(),['kind','baselineRevision','images','slots','controllerUids','baseline','lease','expiresAt','providerEffectsAuthorized','sendAuthorized','policyUpdate'].sort(),'PEER_ADMISSION_FIELDS_REFUSED');
 same(Object.keys(a.images).sort(),[...PEER_SERVICES].sort(),'PEER_EXACT_SIX_IMAGES_REQUIRED');
 for(const service of PEER_SERVICES){const i=a.images[service];same(Object.keys(i).sort(),['fromDigest','toDigest','imageSourceRevision','qualifiedBuildId','qualifiedBuildSha256','qualifiedStepIds','qualifiedImageServices'].sort(),'PEER_IMAGE_FIELDS_REFUSED');admission({kind:'reports-image-update-v1',service:SERVICE,baselineRevision:a.baselineRevision,...Object.fromEntries(['fromDigest','toDigest','imageSourceRevision','qualifiedBuildId','qualifiedBuildSha256'].map(k=>[k,i[k]])),baseline:a.baseline,lease:a.lease,expiresAt:a.expiresAt,providerEffectsAuthorized:a.providerEffectsAuthorized,sendAuthorized:a.sendAuthorized},now);same(i.qualifiedStepIds,['verify-release-provenance','buildx',...PEER_SERVICES],'PEER_BUILD_STEPS_REQUIRED');same(i.qualifiedImageServices,PEER_SERVICES,'PEER_BUILD_IMAGES_REQUIRED');for(const key of ['imageSourceRevision','qualifiedBuildId','qualifiedBuildSha256'])assert.equal(i[key],a.images.web[key],'PEER_SINGLE_NATIVE_BUILD_REQUIRED');}
 same(a.slots.map(canonical).sort(),PEER_SLOTS.map(canonical).sort(),'PEER_EXACT_ELEVEN_SLOTS_REQUIRED');
 assert.equal(Object.keys(a.controllerUids||{}).length,35,'PEER_35_CONTROLLERS_REQUIRED');for(const [id,uid]of Object.entries(a.controllerUids))assert(/^(Deployment|StatefulSet|DaemonSet)\/[^/]+$/.test(id)&&typeof uid==='string'&&uid,'PEER_CONTROLLER_UID_REFUSED');
 const p=a.policyUpdate;same(Object.keys(p).sort(),['chartMembers','settings'].sort(),'PEER_POLICY_FIELDS_REFUSED');same(Object.keys(p.settings).sort(),['viewerDeliveryPolicy','sdDemandEnabled','sdDemandSeedOnDemand'].sort(),'PEER_SETTINGS_SCOPE_REFUSED');
 for(const [key,value]of Object.entries(p.settings)){same(Object.keys(value).sort(),['after','before'],'PEER_SETTING_FIELDS_REFUSED');assert.equal(value.after,key==='viewerDeliveryPolicy'?PEER_POLICY:'true','PEER_SETTING_VALUE_REFUSED');assert(key==='viewerDeliveryPolicy'?value.before===null:['false','true'].includes(value.before),'PEER_SETTING_BASELINE_REFUSED');}
 same(p.chartMembers.map(m=>m.path).sort(),PEER_TEMPLATE_PATHS,'PEER_CHART_EXACT_MEMBERS_REQUIRED');for(const m of p.chartMembers){same(Object.keys(m).sort(),['path','beforeSha256','afterSha256','candidatePath'].sort(),'PEER_CHART_FIELDS_REFUSED');assert(/^[a-f0-9]{64}$/.test(m.beforeSha256)&&/^[a-f0-9]{64}$/.test(m.afterSha256)&&m.beforeSha256!==m.afterSha256,'PEER_CHART_HASH_REFUSED');assert.equal(m.candidatePath,'peer-policy-chart/'+path.posix.basename(m.path),'PEER_CHART_PATH_REFUSED');}return a;
}
function peerNormalizeDocuments(parts,a,phase) {
 const result=clone(parts),next=phase!=='fromDigest';const maps=[],consumers=[];let controllers=0,contracts=0;
 for(const part of ['manifest','hooks'])for(const d of result[part]){
  if(peerNormalizeTenantContract(d,a,next)){assert.equal(part,'manifest','PEER_TENANT_CONTRACT_HOOK_REFUSED');contracts++;}
  if(peerNormalizePolicyChecksum(d,next)){assert.equal(part,'manifest','PEER_POLICY_CHECKSUM_HOOK_REFUSED');consumers.push(d.metadata.name);}
  if(d.kind==='ConfigMap'&&PEER_CONFIGMAPS.includes(d.metadata?.name)){assert.equal(part,'manifest','PEER_POLICY_HOOK_REFUSED');maps.push(d.metadata.name);if(next){assert.equal(d.data?.LIVE_VIEWER_DELIVERY_POLICY,PEER_POLICY,'PEER_CONFIGMAP_POLICY_CHANGED');delete d.data.LIVE_VIEWER_DELIVERY_POLICY;}else assert(!Object.hasOwn(d.data||{},'LIVE_VIEWER_DELIVERY_POLICY'),'PEER_BASELINE_POLICY_PRESENT');}
  if(d.kind==='Deployment'&&d.metadata?.name==='runtime-config-controller'){assert.equal(part,'manifest','PEER_CONTROLLER_HOOK_REFUSED');controllers++;peerNormalizeController(d.spec.template,a,next);}
 }
 same(maps.sort(),[...PEER_CONFIGMAPS].sort(),'PEER_CONFIGMAP_INVENTORY_CHANGED');same(consumers.sort(),[...PEER_POLICY_DEPLOYMENTS].sort(),'PEER_POLICY_CHECKSUM_INVENTORY_CHANGED');assert.equal(controllers,1,'PEER_CONTROLLER_INVENTORY_CHANGED');assert.equal(contracts,1,'PEER_TENANT_CONTRACT_INVENTORY_CHANGED');return result;
}
function peerNormalizeTenantContract(document,a,next) {
 if(document.metadata?.name!==PEER_TENANT_CONTRACT)return false;
 assert(document.apiVersion==='v1'&&document.kind==='ConfigMap'&&document.metadata.namespace==='veyviz-staging','PEER_TENANT_CONTRACT_OWNER_REFUSED');
 const text=document.data?.['tenant.yaml'];assert(typeof text==='string'&&text.length<=65536,'PEER_TENANT_CONTRACT_YAML_REQUIRED');
 let parsed;try{parsed=yaml.load(text,{schema:yaml.JSON_SCHEMA});}catch{assert.fail('PEER_TENANT_CONTRACT_YAML_INVALID');}
 const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
 assert(object(parsed)&&object(parsed.tenant)&&parsed.tenant.namespace==='veyviz-staging'&&object(parsed.runtime),'PEER_TENANT_CONTRACT_SHAPE_REFUSED');
 const starts=[...text.matchAll(/^runtime:\n/gm)];assert.equal(starts.length,1,'PEER_TENANT_CONTRACT_RUNTIME_PLACEMENT_REFUSED');
 const start=starts[0].index+starts[0][0].length,tail=text.slice(start),end=tail.search(/^[^ \t\n]/m),length=end<0?tail.length:end;
 let block=tail.slice(0,length);
 for(const key of ['sdDemandEnabled','sdDemandSeedOnDemand','viewerDeliveryPolicy']){
  const setting=a.policyUpdate.settings[key],expected=setting[next?'after':'before'];
  assert.equal(setting.after,key==='viewerDeliveryPolicy'?PEER_POLICY:'true','PEER_TENANT_CONTRACT_ADMISSION_CHANGED');
  assert(key==='viewerDeliveryPolicy'?setting.before===null:['false','true'].includes(setting.before),'PEER_TENANT_CONTRACT_BASELINE_BINDING_REFUSED');
  if(key==='viewerDeliveryPolicy'&&!next){assert(!Object.hasOwn(parsed.runtime,key),'PEER_TENANT_CONTRACT_BASELINE_POLICY_PRESENT');continue;}
  assert(Object.hasOwn(parsed.runtime,key)&&parsed.runtime[key]===expected,'PEER_TENANT_CONTRACT_SETTING_CHANGED');
  const line=key==='viewerDeliveryPolicy'?`  ${key}: '${PEER_POLICY}'\n`:`  ${key}: ${JSON.stringify(expected)}\n`;
  assert.equal(block.split(line).length-1,1,'PEER_TENANT_CONTRACT_SETTING_PLACEMENT_REFUSED');
  if(next)block=block.replace(line,key==='viewerDeliveryPolicy'?'':`  ${key}: ${JSON.stringify(setting.before)}\n`);
 }
 // Only these scalar lines change. Every other embedded byte, data field and
 // resource metadata field stays available to the existing complete comparison.
 if(next)document.data['tenant.yaml']=text.slice(0,start)+block+tail.slice(length);
 return true;
}
function peerNormalizePolicyChecksum(document,next) {
 const expected=document.kind==='Deployment'&&PEER_POLICY_DEPLOYMENTS.includes(document.metadata?.name),annotations=document.spec?.template?.metadata?.annotations||{};
 assert(!Object.hasOwn(document.metadata?.annotations||{},PEER_POLICY_CHECKSUM),'PEER_POLICY_CHECKSUM_PLACEMENT_REFUSED');
 if(expected&&next){assert.equal(annotations[PEER_POLICY_CHECKSUM],sha(PEER_POLICY),'PEER_POLICY_CHECKSUM_CHANGED');delete annotations[PEER_POLICY_CHECKSUM];}
 else assert(!Object.hasOwn(annotations,PEER_POLICY_CHECKSUM),'PEER_POLICY_CHECKSUM_PLACEMENT_REFUSED');
 return expected;
}
function peerChartPolicyOwners(text,line,kind,owners) {
 const found=[];
 for(const section of text.split(/^---\s*$/m)){
  const count=section.split(line).length-1;if(!count)continue;
  assert.equal(count,1,'PEER_CHART_POLICY_PLACEMENT_REFUSED');
  assert.equal(section.match(/^kind: ([^\r\n]+)$/m)?.[1],kind,'PEER_CHART_POLICY_KIND_REFUSED');
  const metadata=section.match(/^metadata:\n((?:[ \t]+[^\n]*\n|\n)*)/m)?.[1]||'';
  const name=metadata.match(/^  name: ([^\r\n]+)$/m)?.[1];
  assert(owners.includes(name),'PEER_CHART_POLICY_OWNER_REFUSED');found.push(name);
 }
 same(found.sort(),[...owners].sort(),'PEER_CHART_POLICY_OWNER_INVENTORY_REFUSED');
}
function peerNormalizeController(template,a,next) {
 const cs=template.spec.containers.filter(c=>c.name==='runtime-config-controller');assert.equal(cs.length,1,'PEER_CONTROLLER_CONTAINER_REQUIRED');const env=cs[0].env;assert(Array.isArray(env),'PEER_CONTROLLER_ENV_REQUIRED');const policies=env.filter(e=>e.name==='LIVE_VIEWER_DELIVERY_POLICY');assert.equal(policies.length,next?1:0,'PEER_CONTROLLER_POLICY_INVENTORY');if(next){same(policies[0],{name:'LIVE_VIEWER_DELIVERY_POLICY',value:PEER_POLICY},'PEER_CONTROLLER_POLICY_CHANGED');cs[0].env=env.filter(e=>e.name!=='LIVE_VIEWER_DELIVERY_POLICY');}
 for(const [name,key]of [['RUNTIME_CONFIG_SD_DEMAND_ENABLED','sdDemandEnabled'],['RUNTIME_CONFIG_SD_SEED_ON_DEMAND','sdDemandSeedOnDemand']]){const rows=cs[0].env.filter(e=>e.name===name);assert.equal(rows.length,1,'PEER_DEMAND_ENV_INVENTORY');same(rows[0],{name,value:a.policyUpdate.settings[key][next?'after':'before']},'PEER_DEMAND_ENV_CHANGED');rows[0].value=a.policyUpdate.settings[key].before;}
}
function peerChart(before,a,read) {
 const next=clone(before);assert(!Object.hasOwn(next.values.runtime,'viewerDeliveryPolicy'),'PEER_CHART_DEFAULT_ALREADY_PRESENT');next.values.runtime.viewerDeliveryPolicy=PEER_POLICY;
 const mapLine='  LIVE_VIEWER_DELIVERY_POLICY: {{ .Values.runtime.viewerDeliveryPolicy | default "" | quote }}\n';const envLine='            - name: LIVE_VIEWER_DELIVERY_POLICY\n              value: {{ .Values.runtime.viewerDeliveryPolicy | default "" | quote }}\n';
 const checksumLine='        checksum.veyviz.com/viewer-delivery-policy: \'{{ .Values.runtime.viewerDeliveryPolicy | default "" | sha256sum }}\'\n';
 for(const m of a.policyUpdate.chartMembers){const rows=next.templates.filter(t=>t.name===m.path);assert.equal(rows.length,1,'PEER_CHART_MEMBER_MISSING');const old=Buffer.from(rows[0].data,'base64'),candidate=read(m.candidatePath);assert.equal(sha(old),m.beforeSha256,'PEER_CHART_BASELINE_HASH_CHANGED');assert.equal(sha(candidate),m.afterSha256,'PEER_CHART_CANDIDATE_HASH_CHANGED');const text=candidate.toString('utf8');assert.equal(text.split(mapLine).length-1,5,'PEER_CHART_FIVE_MAP_ADDITIONS_REQUIRED');assert.equal(text.split(envLine).length-1,1,'PEER_CHART_ONE_CONTROLLER_ADDITION_REQUIRED');assert.equal(text.split(checksumLine).length-1,5,'PEER_CHART_FIVE_POLICY_CHECKSUMS_REQUIRED');peerChartPolicyOwners(text,mapLine,'ConfigMap',PEER_CONFIGMAPS);peerChartPolicyOwners(text,envLine,'Deployment',['runtime-config-controller']);peerChartPolicyOwners(text,checksumLine,'Deployment',PEER_POLICY_DEPLOYMENTS);assert.equal(text.split(mapLine).join('').replace(envLine,'').split(checksumLine).join(''),old.toString('utf8'),'PEER_CHART_UNREVIEWED_DELTA');rows[0].data=candidate.toString('base64');}return next;
}
function peerCompareCharts(before,after,a){const expected=peerChart(before,a,name=>Buffer.from(after.templates.find(t=>t.name===a.policyUpdate.chartMembers.find(m=>m.candidatePath===name).path)?.data||'','base64'));compareCharts(expected,after);}
function peerProtectedObjects(snapshot,a,phase){const copy=clone(snapshot),next=phase!=='fromDigest';let contracts=0;for(const d of copy.items){if(peerNormalizeTenantContract(d,a,next))contracts++;if(d.kind==='ConfigMap'&&PEER_CONFIGMAPS.includes(d.metadata.name)){if(next){assert.equal(d.data?.LIVE_VIEWER_DELIVERY_POLICY,PEER_POLICY,'PEER_RUNTIME_POLICY_CHANGED');delete d.data.LIVE_VIEWER_DELIVERY_POLICY;}else assert(!Object.hasOwn(d.data||{},'LIVE_VIEWER_DELIVERY_POLICY'),'PEER_BASELINE_RUNTIME_POLICY_PRESENT');}}assert.equal(contracts,1,'PEER_TENANT_CONTRACT_INVENTORY_CHANGED');return protectedObjects(copy);}
function operatorAdmission(a,now=Date.now()) {
 if(peerMode(a))return peerAdmission(a,now);
 same(Object.keys(a).sort(),['kind','baselineRevision','images','slots','controllerUids','baseline','lease','expiresAt','providerEffectsAuthorized','sendAuthorized'].sort(),'OPERATOR_ADMISSION_FIELDS_REFUSED');
 assert(['operator-label-image-update-v1','gateway-image-update-v1','web-image-update-v1','alerts-image-update-v1','topology-image-update-v1','iam-image-update-v1','setup-bundle-image-update-v1'].includes(a.kind),'OPERATOR_KIND_REFUSED');const services=operatorServices(a);same(Object.keys(a.images).sort(),[...services].sort(),'OPERATOR_CLOSED_SERVICES_REQUIRED');
 for(const service of services) {
  const i=a.images[service];same(Object.keys(i).sort(),['fromDigest','toDigest','imageSourceRevision','qualifiedBuildId','qualifiedBuildSha256','qualifiedStepIds','qualifiedImageServices'].sort(),'OPERATOR_IMAGE_FIELDS_REFUSED');
  // Reuse the Reports v1 lease, clock, source and digest validators without changing that admission.
  admission({kind:'reports-image-update-v1',service:SERVICE,baselineRevision:a.baselineRevision,...Object.fromEntries(['fromDigest','toDigest','imageSourceRevision','qualifiedBuildId','qualifiedBuildSha256'].map(k=>[k,i[k]])),baseline:a.baseline,lease:a.lease,expiresAt:a.expiresAt,providerEffectsAuthorized:a.providerEffectsAuthorized,sendAuthorized:a.sendAuthorized},now,bundleMode(a)||gatewayMode(a)||webMode(a)||alertsMode(a)||topologyMode(a)||iamMode(a)?7200000:10800000);
  assert(Array.isArray(i.qualifiedStepIds)&&i.qualifiedStepIds.length>0&&i.qualifiedStepIds.every(s=>typeof s==='string'&&s.length>0)&&new Set(i.qualifiedStepIds).size===i.qualifiedStepIds.length,'OPERATOR_NATIVE_STEPS_REQUIRED');
  assert(Array.isArray(i.qualifiedImageServices)&&i.qualifiedImageServices.includes(service)&&i.qualifiedImageServices.every(s=>services.includes(s))&&new Set(i.qualifiedImageServices).size===i.qualifiedImageServices.length,'OPERATOR_NATIVE_IMAGE_INVENTORY_REQUIRED');
  if(bundleMode(a)){
   const fixed=SETUP_BUNDLE_IMAGES[service];same(i.qualifiedStepIds,['verify-release-provenance','buildx',service],'SETUP_BUNDLE_FIXED_BUILD_STEPS_REQUIRED');same(i.qualifiedImageServices,[service],'SETUP_BUNDLE_SINGLE_NATIVE_IMAGE_REQUIRED');
   assert(i.imageSourceRevision===fixed.source&&i.qualifiedBuildId===fixed.buildId&&i.toDigest===fixed.digest,'SETUP_BUNDLE_QUALIFIED_IMAGE_CHANGED');
  }else{same(i.qualifiedStepIds,iamMode(a)?['verify-release-provenance','buildx','iam-service']:gatewayMode(a)?['verify-release-provenance','buildx','api-gateway']:webMode(a)?['verify-release-provenance','buildx','web']:alertsMode(a)?['verify-release-provenance','buildx','alerts-service']:topologyMode(a)?['verify-release-provenance','buildx','topology-service']:OPERATOR_BUILD_STEPS,'OPERATOR_FIXED_BUILD_STEPS_REQUIRED');same([...i.qualifiedImageServices].sort(),[...services].sort(),'OPERATOR_FIXED_BUILD_IMAGES_REQUIRED');for(const k of ['imageSourceRevision','qualifiedBuildId','qualifiedBuildSha256'])assert.equal(i[k],a.images[services[0]][k],'OPERATOR_SINGLE_NATIVE_BUILD_REQUIRED');}
 }
 assert(Array.isArray(a.slots)&&a.slots.length>=(webMode(a)||alertsMode(a)||topologyMode(a)||iamMode(a)?1:6),'OPERATOR_SLOT_INVENTORY_REQUIRED');const unique=new Set();
 for(const slot of a.slots) {same(Object.keys(slot).sort(),['part','kind','name','container','service'].sort(),'OPERATOR_SLOT_FIELDS_REFUSED');assert(['manifest','hooks'].includes(slot.part)&&['Deployment','Job'].includes(slot.kind)&&services.includes(slot.service)&&typeof slot.name==='string'&&slot.name&&typeof slot.container==='string'&&slot.container,'OPERATOR_SLOT_REFUSED');const id=canonical(slot);assert(!unique.has(id),'OPERATOR_DUPLICATE_SLOT');unique.add(id);}
 for(const service of services)assert(a.slots.some(s=>s.part==='manifest'&&s.kind==='Deployment'&&s.service===service),'OPERATOR_DEPLOYMENT_SLOT_REQUIRED');
 if(bundleMode(a)){same(a.slots.map(canonical).sort(),SETUP_BUNDLE_SLOTS.map(canonical).sort(),'SETUP_BUNDLE_EXACT_EIGHT_SLOTS_REQUIRED');assert.equal(Object.keys(a.controllerUids||{}).length,35,'SETUP_BUNDLE_35_CONTROLLERS_REQUIRED');}
 if(!bundleMode(a)&&!gatewayMode(a)&&!webMode(a)&&!alertsMode(a)&&!topologyMode(a)&&!iamMode(a))same(a.slots.filter(s=>s.service==='topology-service'),[{part:'manifest',kind:'Deployment',name:'topology-service',container:'topology-service',service:'topology-service'}],'OPERATOR_TOPOLOGY_SINGLE_SLOT_REQUIRED');
 if(bundleMode(a)){}else if(iamMode(a))same(a.slots,[{part:'manifest',kind:'Deployment',name:'iam-service',container:'iam-service',service:'iam-service'},{part:'hooks',kind:'Job',name:'tenant-client-reconcile',container:'reconcile',service:'iam-service'}],'IAM_EXACT_TWO_SLOTS_REQUIRED');else if(topologyMode(a))same(a.slots,[{part:'manifest',kind:'Deployment',name:'topology-service',container:'topology-service',service:'topology-service'}],'TOPOLOGY_EXACT_SINGLE_SLOT_REQUIRED');else if(alertsMode(a))same(a.slots,[{part:'manifest',kind:'Deployment',name:'alerts-service',container:'alerts-service',service:'alerts-service'}],'ALERTS_EXACT_SINGLE_SLOT_REQUIRED');else if(webMode(a))same(a.slots,[{part:'manifest',kind:'Deployment',name:'web',container:'web',service:'web'}],'WEB_EXACT_SINGLE_SLOT_REQUIRED');else if(gatewayMode(a)){assert.equal(a.slots.length,6,'GATEWAY_EXACT_SIX_SLOTS_REQUIRED');same(a.slots.filter(s=>s.part==='manifest').map(s=>[s.kind,s.name,s.container,s.service]).sort(),['api-gateway-alerts','api-gateway-core'].map(n=>['Deployment',n,n,'api-gateway']).sort(),'GATEWAY_DEPLOYMENT_ALIASES_REQUIRED');same(a.slots.filter(s=>s.part==='hooks').map(s=>[s.kind,s.name,s.container,s.service]).sort(),['keycloak-prod-bootstrap','keycloak-prod-bootstrap-bhive-workspace','keycloak-prod-bootstrap-pukalakkatt-builders','keycloak-prod-bootstrap-sparemate'].map(n=>['Job',n,'keycloak-prod-bootstrap','api-gateway']).sort(),'GATEWAY_HOOK_ALIASES_REQUIRED');}else same(a.slots.filter(s=>s.service===SERVICE).map(s=>[s.part,s.kind,s.name,s.container]).sort(),[['manifest','Deployment',SERVICE,SERVICE],['manifest','Deployment',SERVICE,'reports-printer']].sort(),'OPERATOR_REPORTS_SLOTS_REQUIRED');
 assert(a.controllerUids&&Object.keys(a.controllerUids).length>0,'OPERATOR_CONTROLLER_UIDS_REQUIRED');for(const [id,uid]of Object.entries(a.controllerUids))assert(/^(Deployment|StatefulSet|DaemonSet)\/[^/]+$/.test(id)&&typeof uid==='string'&&uid,'OPERATOR_CONTROLLER_UID_REFUSED');return a;
}
function operatorQualifiedBuild(raw,a,service) {
 const i=a.images[service];assert.equal(sha(raw),i.qualifiedBuildSha256,'OPERATOR_QUALIFIED_BYTES_CHANGED');const b=JSON.parse(raw);
 assert.equal(b.id,i.qualifiedBuildId,'OPERATOR_QUALIFIED_ID_CHANGED');assert.equal(b.projectId,'veyviz-staging','OPERATOR_QUALIFIED_PROJECT_CHANGED');assert.equal(b.status,'SUCCESS','OPERATOR_QUALIFIED_NOT_SUCCESS');
 for(const key of ['synthetic','syntheticMerged','merged','mergedFrom','mergedFromBuilds','reconstructed','reconstructedReceipt'])assert(!Object.hasOwn(b,key),'SYNTHETIC_PROVIDER_REFUSED');
 assert.equal(b.source?.connectedRepository?.repository,'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2','OPERATOR_QUALIFIED_REPOSITORY_CHANGED');assert.equal(b.source.connectedRepository.revision,i.imageSourceRevision,'OPERATOR_QUALIFIED_REVISION_CHANGED');assert.equal(b.substitutions?._SOURCE_REVISION,i.imageSourceRevision,'OPERATOR_QUALIFIED_SOURCE_CHANGED');
 same(b.steps?.map(s=>s.id),i.qualifiedStepIds,'OPERATOR_QUALIFIED_STEPS_CHANGED');for(const s of b.steps){assert.equal(s.status,'SUCCESS','OPERATOR_QUALIFIED_STEP_FAILED');assert((s.allowFailure===undefined||s.allowFailure===false)&&!s.allowExitCodes?.length,'OPERATOR_QUALIFIED_FAILURE_ALLOWANCE');if(Object.hasOwn(s,'exitCode'))assert.equal(s.exitCode,0,'OPERATOR_QUALIFIED_STEP_EXIT');}
 const images=b.results?.images;assert(Array.isArray(images),'OPERATOR_QUALIFIED_IMAGES_REQUIRED');same(images.map(x=>nativeImageRepo(x.name)).sort(),i.qualifiedImageServices.map(imageRepo).sort(),'OPERATOR_QUALIFIED_IMAGE_INVENTORY_CHANGED');
 for(const s of i.qualifiedImageServices){const matches=images.filter(x=>nativeImageRepo(x.name)===imageRepo(s));assert.equal(matches.length,1,'OPERATOR_QUALIFIED_DUPLICATE_IMAGE');assert.equal(matches[0].digest,a.images[s].toDigest,'OPERATOR_QUALIFIED_DIGEST_CHANGED');if(matches[0].name.includes('@'))assert.equal(matches[0].name,imageRepo(s)+'@'+matches[0].digest,'OPERATOR_QUALIFIED_RESULT_NAME_DIGEST_CHANGED');assert.equal(a.images[s].imageSourceRevision,i.imageSourceRevision,'OPERATOR_QUALIFIED_SHARED_SOURCE_CHANGED');}return b;
}
function operatorDigest(a,service,phase){if(peerMode(a))assert(['fromDigest','toDigest'].includes(phase),'PEER_PARTIAL_PHASE_REFUSED');if(bundleMode(a))assert(['fromDigest','toDigest'].includes(phase),'SETUP_BUNDLE_PARTIAL_PHASE_REFUSED');assert(['fromDigest','topology','owners','toDigest'].includes(phase),'OPERATOR_PHASE_REFUSED');return a.images[service][phase==='topology'?(service==='topology-service'?'toDigest':'fromDigest'):phase==='owners'?(OPERATOR_OWNERS.includes(service)?'toDigest':'fromDigest'):phase];}
function operatorCandidate(values,a,phase='toDigest'){const v=clone(values);for(const service of operatorServices(a)){assert.equal(v.images[service].digest,a.images[service].fromDigest,'OPERATOR_ACTUAL_FROM_IMAGE_CHANGED');v.images[service].digest=operatorDigest(a,service,phase);}if(peerMode(a))for(const [key,setting]of Object.entries(a.policyUpdate.settings)){assert.equal(Object.hasOwn(v.runtime,key)?v.runtime[key]:null,setting.before,'PEER_ACTUAL_SETTING_CHANGED');if(phase==='toDigest')v.runtime[key]=setting.after;}return v;}
function operatorLaunchWindow(a,phase,now=Date.now()){operatorAdmission(a,now);assert(['topology','owners','consumers'].includes(phase),'OPERATOR_PHASE_REFUSED');assert(Date.parse(a.expiresAt)-now>=({topology:130,owners:100,consumers:65}[phase])*60000,'INSUFFICIENT_OPERATOR_PHASE_ROLLBACK_POSTPROOF_WINDOW');}
function operatorDispatchGate(a,phase,ledger,now=Date.now()) {
 operatorLaunchWindow(a,phase,now);const phases=['topology','owners','consumers'];assert.equal(phase,phases[ledger.length],'OPERATOR_DISPATCH_ORDER_REFUSED');
 for(let i=0;i<ledger.length;i++){const e=ledger[i];assert(e.phase===phases[i]&&e.commandReturnedSuccess===true&&e.postproofPassed===true&&e.actualRevision===a.baselineRevision+i+1,'OPERATOR_PRIOR_PHASE_UNPROVED');}
 if(ledger.length)assert(ledger[0].capabilityPassed===true,'TOPOLOGY_CAPABILITY_REQUIRED_BEFORE_ALERTS');
}
function bundleDispatchGate(a,ledger,now=Date.now()){assert(bundleMode(a),'SETUP_BUNDLE_KIND_REQUIRED');operatorAdmission(a,now);assert.equal(ledger.length,0,'SETUP_BUNDLE_SINGLE_DISPATCH_REQUIRED');assert(Date.parse(a.expiresAt)-now>=65*60000,'INSUFFICIENT_HELM_ROLLBACK_POSTPROOF_WINDOW');}
function peerDispatchGate(a,ledger,now=Date.now()){assert(peerMode(a),'PEER_KIND_REQUIRED');peerAdmission(a,now);assert.equal(ledger.length,0,'PEER_SINGLE_DISPATCH_REQUIRED');assert(Date.parse(a.expiresAt)-now>=65*60000,'INSUFFICIENT_HELM_ROLLBACK_POSTPROOF_WINDOW');}
function gatewayLaunchWindow(a,now=Date.now()){assert(gatewayMode(a),'GATEWAY_KIND_REQUIRED');operatorAdmission(a,now);assert(Date.parse(a.expiresAt)-now>=65*60000,'INSUFFICIENT_HELM_ROLLBACK_POSTPROOF_WINDOW');}
function iamLaunchWindow(a,now=Date.now()){assert(iamMode(a),'IAM_KIND_REQUIRED');operatorAdmission(a,now);assert(Date.parse(a.expiresAt)-now>=65*60000,'INSUFFICIENT_HELM_ROLLBACK_POSTPROOF_WINDOW');}
function webLaunchWindow(a,now=Date.now()){assert(webMode(a),'WEB_KIND_REQUIRED');operatorAdmission(a,now);assert(Date.parse(a.expiresAt)-now>=65*60000,'INSUFFICIENT_HELM_ROLLBACK_POSTPROOF_WINDOW');}
function alertsLaunchWindow(a,now=Date.now()){assert(alertsMode(a),'ALERTS_KIND_REQUIRED');operatorAdmission(a,now);assert(Date.parse(a.expiresAt)-now>=65*60000,'INSUFFICIENT_HELM_ROLLBACK_POSTPROOF_WINDOW');}
function topologyLaunchWindow(a,now=Date.now()){assert(topologyMode(a),'TOPOLOGY_KIND_REQUIRED');operatorAdmission(a,now);assert(Date.parse(a.expiresAt)-now>=65*60000,'INSUFFICIENT_HELM_ROLLBACK_POSTPROOF_WINDOW');}
function operatorDocuments(parts,a,phase) {
 const normalized=peerMode(a)?peerNormalizeDocuments(parts,a,phase):clone(parts),found=[];
 for(const part of ['manifest','hooks'])for(const d of normalized[part]) {
  const walk=(v,p)=>{if(!v||typeof v!=='object')return;if(Array.isArray(v)){v.forEach((x,i)=>walk(x,[...p,String(i)]));return;}
   if(typeof v.image==='string') {const service=operatorServices(a).find(s=>v.image===imageRepo(s)||v.image.startsWith(imageRepo(s)+'@')||v.image.startsWith(imageRepo(s)+':'));if(service){assert(['Deployment','Job'].includes(d.kind)&&p.length===5&&p.slice(0,4).join('/')==='spec/template/spec/containers','OPERATOR_EXTRA_IMAGE_SLOT');const slot={part,kind:d.kind,name:d.metadata.name,container:v.name,service};assert(a.slots.some(s=>canonical(s)===canonical(slot)),'OPERATOR_UNAPPROVED_IMAGE_SLOT');assert.equal(v.image,imageRepo(service)+'@'+operatorDigest(a,service,phase),'OPERATOR_SLOT_DIGEST_CHANGED');found.push(slot);v.image=imageRepo(service)+'@IMAGE_ONLY';}}
   for(const [k,x]of Object.entries(v))walk(x,[...p,k]);};walk(d,[]);
 }
 same(found.map(canonical).sort(),a.slots.map(canonical).sort(),'OPERATOR_EXACT_SLOT_INVENTORY_CHANGED');return normalized;
}
function operatorCompareParts(before,after,a,phase='toDigest'){const b=operatorDocuments(before,a,'fromDigest'),n=operatorDocuments(after,a,phase);for(const part of ['manifest','hooks'])same(b[part].map(canonical).sort(),n[part].map(canonical).sort(),'OPERATOR_FULL_'+part.toUpperCase()+'_CHANGED');}
function operatorControllers(snapshot,a,phase) {
 const rows=snapshot.items.filter(d=>['Deployment','StatefulSet','DaemonSet'].includes(d.kind)).map(d=>({kind:d.kind,name:d.metadata.name,uid:d.metadata.uid,template:clone(d.spec.template)})).sort((x,y)=>(x.kind+'/'+x.name).localeCompare(y.kind+'/'+y.name));
 same(Object.fromEntries(rows.map(r=>[r.kind+'/'+r.name,r.uid])),a.controllerUids,'OPERATOR_CONTROLLER_INVENTORY_OR_UID_CHANGED');
 if(peerMode(a)&&phase){same(rows.filter(r=>r.kind==='Deployment'&&PEER_POLICY_DEPLOYMENTS.includes(r.name)).map(r=>r.name).sort(),[...PEER_POLICY_DEPLOYMENTS].sort(),'PEER_POLICY_CHECKSUM_INVENTORY_CHANGED');for(const d of snapshot.items)if(d.kind!=='Pod')assert(!Object.hasOwn(d.metadata?.annotations||{},PEER_POLICY_CHECKSUM),'PEER_POLICY_CHECKSUM_PLACEMENT_REFUSED');}
 if(phase)for(const row of rows){if(peerMode(a)){peerNormalizePolicyChecksum({kind:row.kind,metadata:{name:row.name},spec:{template:row.template}},phase!=='fromDigest');if(row.kind==='Deployment'&&row.name==='runtime-config-controller')peerNormalizeController(row.template,a,phase!=='fromDigest');}for(const s of a.slots.filter(s=>s.part==='manifest'&&s.kind===row.kind&&s.name===row.name)){const cs=row.template.spec.containers.filter(c=>c.name===s.container);assert.equal(cs.length,1,'OPERATOR_RUNTIME_SLOT_MISSING');assert.equal(cs[0].image,imageRepo(s.service)+'@'+operatorDigest(a,s.service,phase),'OPERATOR_RUNTIME_SLOT_IMAGE_CHANGED');cs[0].image=imageRepo(s.service)+'@IMAGE_ONLY';}}return rows;
}
function admission(a,now=Date.now(),maxLease=7200000) {
 same(Object.keys(a).sort(),['kind','service','baselineRevision','fromDigest','toDigest','imageSourceRevision','qualifiedBuildId','qualifiedBuildSha256','baseline','lease','expiresAt','providerEffectsAuthorized','sendAuthorized'].sort(),'ADMISSION_FIELDS_REFUSED');
 assert.equal(a.kind,'reports-image-update-v1','KIND_REFUSED');assert.equal(a.service,SERVICE,'SERVICE_REFUSED');assert(Number.isSafeInteger(a.baselineRevision)&&a.baselineRevision>=1&&a.baselineRevision<Number.MAX_SAFE_INTEGER,'BASELINE_REVISION_REFUSED');
 assert.match(a.fromDigest,/^sha256:[a-f0-9]{64}$/,'FROM_DIGEST_REFUSED');assert.match(a.toDigest,/^sha256:[a-f0-9]{64}$/,'TO_DIGEST_REFUSED');assert.notEqual(a.fromDigest,a.toDigest,'NO_IMAGE_CHANGE');
 assert.match(a.imageSourceRevision,/^[a-f0-9]{40}$/,'SOURCE_REVISION_REFUSED');assert.match(a.qualifiedBuildId,/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/,'QUALIFIED_BUILD_ID_REFUSED');
 assert.match(a.qualifiedBuildSha256,/^[a-f0-9]{64}$/,'QUALIFIED_BUILD_HASH_REQUIRED');
 assert.equal(a.providerEffectsAuthorized,false,'PROVIDER_EFFECTS_REFUSED'); assert.equal(a.sendAuthorized,false,'SEND_REFUSED');
 clock(a.expiresAt);assert(Date.parse(a.expiresAt)>now,'ADMISSION_EXPIRED');
 same(Object.keys(a.lease).sort(),['owner','leaseId','exclusive','issuedAt','expiresAt'].sort(),'LEASE_FIELDS_REFUSED');assert.equal(a.lease.owner,'Root','ROOT_OWNER_REQUIRED');assert.equal(a.lease.exclusive,true,'EXCLUSIVE_LEASE_REQUIRED');assert.match(a.lease.leaseId,/^[a-zA-Z0-9][a-zA-Z0-9._:-]{7,199}$/,'LEASE_ID_REQUIRED');clock(a.lease.issuedAt);clock(a.lease.expiresAt);assert.equal(a.lease.expiresAt,a.expiresAt,'LEASE_EXPIRY_MISMATCH');assert(Date.parse(a.lease.issuedAt)<=now&&Date.parse(a.expiresAt)-Date.parse(a.lease.issuedAt)>0&&Date.parse(a.expiresAt)-Date.parse(a.lease.issuedAt)<=maxLease,'LEASE_WINDOW_REFUSED');
 same(Object.keys(a.baseline).sort(),['valuesSha256','manifestSha256','hooksSha256','chartSha256'].sort(),'BASELINE_FIELDS_REFUSED');for(const k of Object.keys(a.baseline))assert.match(a.baseline[k],/^[a-f0-9]{64}$/,'BASELINE_HASH_REQUIRED');return a;
}
function candidate(values,a) {
 assert.equal(values.images[SERVICE].digest,a.fromDigest,'ACTUAL_FROM_IMAGE_CHANGED');
 const v=clone(values);v.images[SERVICE].digest=a.toDigest;return v;
}
function qualifiedBuild(raw,a) {
 assert.equal(sha(raw),a.qualifiedBuildSha256,'QUALIFIED_BUILD_HASH_CHANGED');const b=JSON.parse(raw);
 assert.equal(b.id,a.qualifiedBuildId,'QUALIFIED_BUILD_ID_CHANGED');assert.equal(b.projectId,'veyviz-staging','QUALIFIED_PROJECT_CHANGED');assert.equal(b.status,'SUCCESS','QUALIFIED_BUILD_NOT_SUCCESS');
 for(const key of ['synthetic','syntheticMerged','merged','mergedFrom','mergedFromBuilds','reconstructed','reconstructedReceipt'])assert(!Object.hasOwn(b,key),'SYNTHETIC_PROVIDER_REFUSED');
 assert(b.source?.connectedRepository,'QUALIFIED_CONNECTED_SOURCE_REQUIRED');assert.equal(b.source.connectedRepository.repository,'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2','QUALIFIED_REPOSITORY_CHANGED');assert.equal(b.source.connectedRepository.revision,a.imageSourceRevision,'QUALIFIED_CONNECTED_REVISION_CHANGED');
 same((b.steps||[]).map(s=>s.id),['verify-release-provenance','reports-buildx','reports-service'],'QUALIFIED_NATIVE_STEPS_CHANGED');for(const s of b.steps){assert.equal(s.status,'SUCCESS','QUALIFIED_NATIVE_STEP_FAILED');assert(s.allowFailure!==true&&!s.allowExitCodes?.length,'QUALIFIED_FAILURE_ALLOWANCE_REFUSED');if(Object.hasOwn(s,'exitCode'))assert.equal(s.exitCode,0,'QUALIFIED_NATIVE_STEP_EXIT');}
 assert.equal(b.substitutions?._SOURCE_REVISION,a.imageSourceRevision,'QUALIFIED_SOURCE_CHANGED');
 assert.equal(b.results?.images?.length,1,'QUALIFIED_REPORTS_IMAGE_COUNT');const image=b.results.images[0];assert(image.name.split(':')[0]===REPO&&image.digest===a.toDigest,'QUALIFIED_IMAGE_DIGEST_CHANGED');return b;
}
function launchWindow(a,now=Date.now()){admission(a,now);assert(Date.parse(a.expiresAt)-now>=65*60000,'INSUFFICIENT_HELM_ROLLBACK_POSTPROOF_WINDOW');}
function normalize(document,a,digest) {
 const d=clone(document);
 if(d.kind==='Deployment'&&d.metadata.name===SERVICE) {
  const containers=d.spec.template.spec.containers;for(const name of [SERVICE,'reports-printer']) {const matches=containers.filter(c=>c.name===name);assert.equal(matches.length,1,'REPORTS_CONTAINER_INVENTORY');assert.equal(matches[0].image,REPO+'@'+digest,'REPORTS_RENDER_IMAGE_REFUSED');matches[0].image=REPO+'@IMAGE_ONLY';}
 }
 return d;
}
const documents=text=>yaml.loadAll(text).filter(x=>x!==null&&x!==undefined);
const releaseDocs=r=>[...documents(r.manifest),...(r.hooks||[]).flatMap(h=>documents(h.manifest))];
// Sorted document hashes retain multiplicity; a Map keyed by identity would lose duplicates.
function compare(before,after,a,afterDigest=a.toDigest) {
 slots(before,a.fromDigest);slots(after,afterDigest);
 const multiset=(ds,digest)=>ds.map(d=>canonical(normalize(d,a,digest))).sort();
 same(multiset(before,a.fromDigest),multiset(after,afterDigest),'FULL_DOCUMENT_MULTISET_CHANGED');
}
function compareParts(before,after,a,afterDigest=a.toDigest) {
 compare(before.manifest,after.manifest,a,afterDigest);
 const hasImage=v=>v&&typeof v==='object'&&(Array.isArray(v)?v.some(hasImage):(typeof v.image==='string'&&(v.image===REPO||v.image.startsWith(REPO+'@')||v.image.startsWith(REPO+':')))||Object.values(v).some(hasImage));
 assert(!hasImage(before.hooks)&&!hasImage(after.hooks),'REPORTS_HOOK_IMAGE_SLOT');same(before.hooks.map(canonical).sort(),after.hooks.map(canonical).sort(),'HOOK_DOCUMENT_MULTISET_CHANGED');
}
function slots(ds,digest) {
 const owners=ds.filter(d=>d.kind==='Deployment'&&d.metadata?.name===SERVICE);assert.equal(owners.length,1,'REPORTS_DEPLOYMENT_INVENTORY');let count=0;
 const walk=(v,parts,d)=>{if(!v||typeof v!=='object')return;if(Array.isArray(v)){v.forEach((x,i)=>walk(x,[...parts,String(i)],d));return;}if(typeof v.image==='string'&&(v.image===REPO||v.image.startsWith(REPO+'@')||v.image.startsWith(REPO+':'))){assert(d===owners[0]&&parts.length===5&&parts.slice(0,4).join('/')==='spec/template/spec/containers'&&[SERVICE,'reports-printer'].includes(v.name),'EXTRA_REPORTS_IMAGE_SLOT');assert.equal(v.image,REPO+'@'+digest,'REPORTS_SLOT_DIGEST_CHANGED');count++;}for(const [k,x]of Object.entries(v))walk(x,[...parts,k],d);};
 ds.forEach(d=>walk(d,[],d));assert.equal(count,2,'REPORTS_IMAGE_SLOT_COUNT');normalize(owners[0],{},digest);return owners[0];
}
function clock(value) {
 assert(typeof value==='string','CHART_CLOCK_TYPE');const m=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);assert(m,'CHART_CLOCK_FORMAT');const [year,month,day,hour,minute,second]=m.slice(1,7).map(Number);assert(year>=1&&month>=1&&month<=12&&day>=1&&day<=new Date(Date.UTC(year===1?2001:year,month,0)).getUTCDate()&&hour<=23&&minute<=59&&second<=59,'CHART_CLOCK_RANGE');if(m[8]!=='Z')assert(Number(m[8].slice(1,3))<=23&&Number(m[8].slice(4))<=59,'CHART_CLOCK_ZONE');assert(Number.isFinite(Date.parse(value)),'CHART_CLOCK_INVALID');
}
function chartContent(chart) {
 const c=clone(chart);assert.equal(c.metadata?.name,'veyviz-hub','CHART_NAME_REFUSED');const strip=(o,k)=>{if(Object.hasOwn(o,k)){clock(o[k]);delete o[k];}};strip(c,'modtime');strip(c,'schemamodtime');
 assert(Array.isArray(c.templates)&&Array.isArray(c.files)&&c.templates.length>0,'CHART_MEMBER_INVENTORY_CHANGED');const names=new Set();for(const key of ['templates','files']){for(const member of c[key]){assert(typeof member.name==='string'&&typeof member.data==='string'&&!names.has(member.name),'CHART_MEMBER_INVALID');names.add(member.name);strip(member,'modtime');}c[key].sort((a,b)=>canonical(a).localeCompare(canonical(b)));}return c;
}
function compareCharts(before,after){same(chartContent(before),chartContent(after),'CHART_SEMANTIC_CONTENT_CHANGED');}
function writeChart(chart,root) {
 chartContent(chart);assert.equal(chart.metadata.name,'veyviz-hub','CHART_NAME_REFUSED');assert(!chart.metadata.dependencies?.length&&!chart.lock,'CHART_DEPENDENCIES_REFUSED');
 fs.mkdirSync(root,{recursive:true,mode:0o700});fs.writeFileSync(path.join(root,'Chart.yaml'),JSON.stringify(chart.metadata));fs.writeFileSync(path.join(root,'values.yaml'),JSON.stringify(chart.values));
 const decode=s=>{assert(typeof s==='string'&&Buffer.from(s,'base64').toString('base64')===s,'CHART_BASE64_INVALID');return Buffer.from(s,'base64');};
 if(chart.schema)fs.writeFileSync(path.join(root,'values.schema.json'),decode(chart.schema));
 const seen=new Set(['Chart.yaml','values.yaml','values.schema.json']);
 for(const item of [...chart.templates||[],...chart.files||[]]) {
  assert(typeof item.name==='string'&&!item.name.includes('\\')&&!path.posix.isAbsolute(item.name)&&path.posix.normalize(item.name)===item.name&&!item.name.split('/').includes('..')&&!seen.has(item.name),'CHART_MEMBER_PATH');
  seen.add(item.name);const dest=path.join(root,item.name);assert(dest.startsWith(root+path.sep),'CHART_MEMBER_PATH');fs.mkdirSync(path.dirname(dest),{recursive:true,mode:0o700});fs.writeFileSync(dest,decode(item.data),{mode:0o600});
 }
}
function ownerFacts(f,revision,image) {
 assert(f.complete&&f.helmRevisionBefore===revision&&f.helmRevisionAfter===revision,'OWNER_REVISION_CHANGED');
 const me=f.owners['mobile-experience'];assert(me.runtimeIdentityStable&&f.owners.alerts.runtimeIdentityStable,'OWNER_IDENTITY_CHANGED');
 assert.equal(me.before.image,image,'OWNER_IMAGE_CHANGED');assert(me.before.readyPods.length>=1,'READY_ME_REQUIRED');
 same(me.facts.flags,{enabled:true,providerMode:'no-send',registrationAuthority:'mobile-experience',migrationEnabled:false},'OWNER_FLAGS_CHANGED');
 same(me.facts.authorityMarker,{found:true,unique:true,state:'target_authoritative',currentAuthority:'mobile-experience',previousAuthority:'alerts',sourceRetained:true,switchEnabled:true,tenantProofPresent:true},'AUTHORITY_MARKER_CHANGED');
 assert(Number.isSafeInteger(me.facts.registry.count)&&me.facts.registry.count>=0,'REGISTRY_UNAVAILABLE');assert.equal(f.owners.alerts.facts.registry.count,0,'ALERTS_REGISTRY_CHANGED');
 for(const k of ['total','pending','due','sending','staleLease'])assert.equal(me.facts.expoJobs[k],0,'PROVIDER_JOBS_PRESENT');return me;
}
function controllers(items,names) {
 return names.map(name=>{const ds=items.filter(d=>d.kind==='Deployment'&&d.metadata.name===name);assert.equal(ds.length,1,'CONTROLLER_INVENTORY_CHANGED');const d=ds[0];return {name,uid:d.metadata.uid,template:clone(d.spec.template)};});
}
function protectedObjects(snapshot) {
 return snapshot.items.filter(o=>['HorizontalPodAutoscaler','ConfigMap','SecretProviderClass'].includes(o.kind)).map(o=>{
  const data=clone(o.data||{});
  if(o.kind==='ConfigMap'&&o.metadata.name==='runtime-config-status') {
   const status=JSON.parse(data['status.json']);same(Object.keys(status.targets).sort(),['acl','processor','transcoder'],'RUNTIME_STATUS_TARGETS_CHANGED');
   // The controller refreshes these four clocks every minute without changing configuration.
   const clock=(parent,key)=>{assert(typeof parent[key]==='string'&&Number.isFinite(Date.parse(parent[key]))&&new Date(parent[key]).toISOString()===parent[key],'RUNTIME_STATUS_CLOCK_INVALID');parent[key]='CONTROLLER_CLOCK';};
   clock(status,'lastReconcileAt');for(const target of ['acl','processor','transcoder'])clock(status.targets[target],'lastAppliedAt');
   data['status.json']=canonical(status);
  }
  return {kind:o.kind,name:o.metadata.name,uid:o.metadata.uid,...(o.kind==='ConfigMap'?{data,binaryData:o.binaryData||{}}:{spec:o.spec})};
 }).sort((a,b)=>(a.kind+'/'+a.name).localeCompare(b.kind+'/'+b.name));
}
function workloads(snapshot,names) {
 for(const name of names) {
  const d=snapshot.items.find(x=>x.kind==='Deployment'&&x.metadata.name===name);assert(d,'CONTROLLER_MISSING');
  const status=d.status||{},desired=d.spec.replicas??1;assert(desired>0&&status.observedGeneration>=d.metadata.generation&&['readyReplicas','availableReplicas','updatedReplicas'].every(k=>status[k]>=desired),'CONTROLLER_NOT_READY');
  const ownedRs=snapshot.items.filter(x=>x.kind==='ReplicaSet'&&x.metadata.ownerReferences?.some(r=>r.uid===d.metadata.uid)).map(x=>x.metadata.uid);
  const pods=snapshot.items.filter(x=>x.kind==='Pod'&&!x.metadata.deletionTimestamp&&x.metadata.ownerReferences?.some(r=>ownedRs.includes(r.uid)));
  assert(pods.length>=desired,'READY_PODS_MISSING');
  for(const p of pods) {
   assert(p.status.conditions?.some(c=>c.type==='Ready'&&c.status==='True'),'POD_NOT_READY');same(p.spec.containers.map(c=>[c.name,c.image]),d.spec.template.spec.containers.map(c=>[c.name,c.image]),'POD_IMAGE_CHANGED');
   for(const c of p.spec.containers){const s=p.status.containerStatuses?.find(s=>s.name===c.name);assert(s?.ready&&s.imageID?.endsWith(c.image.split('@')[1]),'READY_IMAGE_DIGEST_UNPROVED');}
  }
 }
}
function topologyEndpoints(snapshot,a) {
 const deployment=snapshot.items.find(o=>o.kind==='Deployment'&&o.metadata.name==='topology-service');assert(deployment,'TOPOLOGY_DEPLOYMENT_REQUIRED');
 const rs=new Set(snapshot.items.filter(o=>o.kind==='ReplicaSet'&&o.metadata.ownerReferences?.some(r=>r.uid===deployment.metadata.uid)).map(o=>o.metadata.uid));
 const pods=snapshot.items.filter(o=>o.kind==='Pod'&&o.metadata.ownerReferences?.some(r=>rs.has(r.uid)));
 const slices=snapshot.items.filter(o=>o.kind==='EndpointSlice'&&o.metadata.labels?.['kubernetes.io/service-name']==='topology-service');assert(slices.length,'TOPOLOGY_ENDPOINTS_REQUIRED');
 const qualified=[];
 for(const slice of slices)for(const endpoint of slice.endpoints||[]) {
  const c=endpoint.conditions||{};
  // Unknown readiness is ready; terminating serving endpoints can still carry traffic.
  if(c.ready===false&&c.serving===false)continue;
  assert(c.terminating!==true&&c.ready!==false,'TOPOLOGY_OLD_SERVING_ENDPOINT');
  const ref=endpoint.targetRef,p=pods.find(p=>ref?.kind==='Pod'&&ref.uid===p.metadata.uid&&ref.name===p.metadata.name&&(!ref.namespace||ref.namespace==='veyviz-staging'));
  assert(p&&!p.metadata.deletionTimestamp&&p.status.conditions?.some(c=>c.type==='Ready'&&c.status==='True'),'TOPOLOGY_ENDPOINT_POD_UNQUALIFIED');
  const image=imageRepo('topology-service')+'@'+a.images['topology-service'].toDigest,container=p.spec.containers.find(c=>c.name==='topology-service'),status=p.status.containerStatuses?.find(c=>c.name==='topology-service');
  assert(container?.image===image&&status?.ready&&status.imageID?.endsWith(a.images['topology-service'].toDigest),'TOPOLOGY_ENDPOINT_DIGEST_UNQUALIFIED');qualified.push(p.metadata.uid);
 }
 assert(qualified.length,'TOPOLOGY_READY_ENDPOINT_REQUIRED');return [...new Set(qualified)].sort();
}
function waitTopologyEndpoints(read,verify,a,now=Date.now,pause=ms=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms)) {
 const deadline=now()+120000,retryable=new Set(['TOPOLOGY_ENDPOINTS_REQUIRED','TOPOLOGY_OLD_SERVING_ENDPOINT','TOPOLOGY_ENDPOINT_POD_UNQUALIFIED','TOPOLOGY_ENDPOINT_DIGEST_UNQUALIFIED','TOPOLOGY_READY_ENDPOINT_REQUIRED']);
 while(now()<deadline) {
  const snapshot=read(deadline-now());verify(snapshot);
  try{const endpointPodUids=topologyEndpoints(snapshot,a);assert(now()<=deadline,'TOPOLOGY_ENDPOINT_CONVERGENCE_TIMEOUT');return {snapshot,endpointPodUids};}
  catch(e){if(!retryable.has(e.message))throw e;}
  const remaining=deadline-now();if(remaining>0)pause(Math.min(2000,remaining));
 }
 assert.fail('TOPOLOGY_ENDPOINT_CONVERGENCE_TIMEOUT');
}
function iamEndpoints(snapshot,a) {
 const deployment=snapshot.items.find(o=>o.kind==='Deployment'&&o.metadata.name==='iam-service');assert(deployment,'IAM_DEPLOYMENT_REQUIRED');
 const rs=new Set(snapshot.items.filter(o=>o.kind==='ReplicaSet'&&o.metadata.ownerReferences?.some(r=>r.uid===deployment.metadata.uid)).map(o=>o.metadata.uid));
 const pods=snapshot.items.filter(o=>o.kind==='Pod'&&o.metadata.ownerReferences?.some(r=>rs.has(r.uid)));
 const slices=snapshot.items.filter(o=>o.kind==='EndpointSlice'&&o.metadata.labels?.['kubernetes.io/service-name']==='iam-service');assert(slices.length,'IAM_ENDPOINTS_REQUIRED');
 const qualified=[];
 for(const slice of slices)for(const endpoint of slice.endpoints||[]) {
  const c=endpoint.conditions||{};
  // Unknown readiness is ready; terminating serving endpoints can still carry traffic.
  if(c.ready===false&&c.serving===false)continue;
  assert(c.terminating!==true&&c.ready!==false,'IAM_OLD_SERVING_ENDPOINT');
  const ref=endpoint.targetRef,p=pods.find(p=>ref?.kind==='Pod'&&ref.uid===p.metadata.uid&&ref.name===p.metadata.name&&(!ref.namespace||ref.namespace==='veyviz-staging'));
  assert(p&&!p.metadata.deletionTimestamp&&p.status.conditions?.some(c=>c.type==='Ready'&&c.status==='True'),'IAM_ENDPOINT_POD_UNQUALIFIED');
  const image=imageRepo('iam-service')+'@'+a.images['iam-service'].toDigest,container=p.spec.containers.find(c=>c.name==='iam-service'),status=p.status.containerStatuses?.find(c=>c.name==='iam-service');
  assert(container?.image===image&&status?.ready&&status.imageID?.endsWith(a.images['iam-service'].toDigest),'IAM_ENDPOINT_DIGEST_UNQUALIFIED');qualified.push(p.metadata.uid);
 }
 assert(qualified.length,'IAM_READY_ENDPOINT_REQUIRED');return [...new Set(qualified)].sort();
}
function waitIamEndpoints(read,verify,a,now=Date.now,pause=ms=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms)) {
 const deadline=now()+120000,retryable=new Set(['IAM_ENDPOINTS_REQUIRED','IAM_OLD_SERVING_ENDPOINT','IAM_ENDPOINT_POD_UNQUALIFIED','IAM_ENDPOINT_DIGEST_UNQUALIFIED','IAM_READY_ENDPOINT_REQUIRED']);
 while(now()<deadline) {
  const snapshot=read(deadline-now());verify(snapshot);
  try{const endpointPodUids=iamEndpoints(snapshot,a);assert(now()<=deadline,'IAM_ENDPOINT_CONVERGENCE_TIMEOUT');return {snapshot,endpointPodUids};}
  catch(e){if(!retryable.has(e.message))throw e;}
  const remaining=deadline-now();if(remaining>0)pause(Math.min(2000,remaining));
 }
 assert.fail('IAM_ENDPOINT_CONVERGENCE_TIMEOUT');
}
function main(operator=false,gateway=false,web=false,alerts=false,topologyOnly=false,iam=false,bundle=false,peer=false) {
 const threePhase=operator&&!gateway&&!web&&!alerts&&!topologyOnly&&!iam&&!bundle&&!peer;
 const admit=operator?operatorAdmission:admission,compareFull=operator?operatorCompareParts:compareParts;
 const root='/workspace',out=root+(peer?'/peer-policy-update-private':bundle?'/setup-bundle-image-update-private':iam?'/iam-image-update-private':topologyOnly?'/topology-image-update-private':alerts?'/alerts-image-update-private':web?'/web-image-update-private':gateway?'/gateway-image-update-private':operator?'/operator-label-image-update-private':'/reports-image-update-private');fs.mkdirSync(out,{recursive:true,mode:0o700});process.env.FCM_CAPTURE=out;
 let index=0,stage='CLOUD_ONLY',mutated=false,success=false,helmUpgrades=0,receipt={kind:'reports-image-only-update-outcome-v1',complete:false,providerEffectsAuthorized:false,sendAuthorized:false,providerRequests:0,sendRequests:0,productAcceptance:false};const effectLedger=[];
 const save=(n,v)=>fs.writeFileSync(path.join(out,n),typeof v==='string'||Buffer.isBuffer(v)?v:JSON.stringify(v)+'\n',{mode:0o600});
 function run(command,args,options={}) {
  const n=String(++index).padStart(3,'0'),r=cp.spawnSync(command,args,{encoding:'utf8',timeout:options.timeout||150000,maxBuffer:64*1024*1024,input:options.input});
  save(n+'.command.private.json',{command,args});save(n+'.stdout.private.txt',r.stdout||'');save(n+'.stderr.private.txt',r.stderr||'');if(r.error)save(n+'.error.private.txt',r.error.stack||String(r.error));
  assert(r.status===0&&!r.error,'COMMAND_FAILED_'+n);return r.stdout;
 }
 const kube=(...args)=>run('kubectl',['--namespace=veyviz-staging','--request-timeout=25s',...args]);
 const helm=(...args)=>run('helm',[...args,'--namespace=veyviz-staging']);
 const chartHash=c=>run('python3',['-c',"import sys,json,hashlib;print(hashlib.sha256(json.dumps(json.load(sys.stdin),sort_keys=True).encode()).hexdigest())"],{input:JSON.stringify(c)}).trim();
 const capture=suffix=>{
  const s={};for(const [op,name,extra]of [['values','values',['--all','--output=json']],['manifest','manifest',[]],['hooks','hooks',[]],['metadata','metadata',['--output=json']]]) {s[name]=helm('get',op,'veyviz-staging',...extra);save(name+'.'+suffix+(name==='manifest'||name==='hooks'?'.yaml':'.json'),s[name]);}
  s.history=JSON.parse(helm('history','veyviz-staging','--output=json'));save('history.'+suffix+'.json',s.history);
  s.runtime=JSON.parse(kube('get',(operator?'daemonset,':'')+'deployment,statefulset,replicaset,pod,hpa,configmap,secretproviderclasses.secrets-store.csi.x-k8s.io'+(threePhase||topologyOnly||iam||bundle?',endpointslices.discovery.k8s.io':''),'--show-managed-fields=true','--output=json'));save('runtime.'+suffix+'.private.json',s.runtime);
  const rev=JSON.parse(s.metadata).revision;const secret=JSON.parse(kube('get','secret','sh.helm.release.v1.veyviz-staging.v'+rev,'--output=json'));save('helm-secret.'+suffix+'.private.json',secret);
  s.release=JSON.parse(zlib.gunzipSync(Buffer.from(Buffer.from(secret.data.release,'base64').toString(),'base64')));save('stored-release.'+suffix+'.private.json',s.release);return s;
 };
 let a;
 const rebind=s=>{
  admit(a);const md=JSON.parse(s.metadata);assert(Number(md.revision)===a.baselineRevision&&md.status==='deployed','BASELINE_NOT_DEPLOYED');assert([undefined,'','csa'].includes(md.applyMethod),'BASELINE_APPLY_METHOD_CHANGED');assert.equal(Math.max(...s.history.map(r=>Number(r.revision))),a.baselineRevision,'HISTORY_ADVANCED');assert.equal(s.history.filter(r=>r.status==='deployed').length,1,'HISTORY_AMBIGUOUS');
  for(const k of ['values','manifest','hooks'])assert.equal(sha(s[k]),a.baseline[k+'Sha256'],'BASELINE_'+k.toUpperCase()+'_CHANGED');assert.equal(chartHash(s.release.chart),a.baseline.chartSha256,'BASELINE_CHART_CHANGED');assert.equal(s.release.version,a.baselineRevision,'STORED_REVISION_CHANGED');assert.equal(s.release.info.status,'deployed','STORED_STATUS_CHANGED');assert.equal(s.release.name,'veyviz-staging','STORED_RELEASE_CHANGED');assert.equal(s.release.namespace,'veyviz-staging','STORED_NAMESPACE_CHANGED');
 };
 const owner=(suffix,revision,image)=>{const text=run('python3',[path.join(__dirname,'read-runtime.py')]);save('prerequisites.'+suffix+'.json',text);const f=JSON.parse(text);ownerFacts(f,revision,image);return f;};
 const envProof=(snapshot,suffix)=>{
  const rows=[];
  for(const p of snapshot.items.filter(p=>p.kind==='Pod'&&!p.metadata.deletionTimestamp&&p.spec.containers.some(c=>c.name===ME))) {
   const code="const fs=require('node:fs');process.stdout.write(JSON.stringify({enabled:process.env.MOBILE_PUSH_ENABLED,mode:process.env.MOBILE_PUSH_PROVIDER_MODE,authority:process.env.MOBILE_PUSH_REGISTRATION_AUTHORITY,migration:process.env.MOBILE_PUSH_REGISTRATION_MIGRATION_ENABLED,key:fs.existsSync('/run/secrets/veyviz/MOBILE_PUSH_TOKEN_ENCRYPTION_KEY'),source:fs.existsSync('/run/secrets/veyviz/MOBILE_PUSH_REGISTRATION_MIGRATION_SOURCE_URI')}))";
   const facts=JSON.parse(kube('exec',p.metadata.name,'-c',ME,'--','node','-e',code));same(facts,{enabled:'true',mode:'no-send',authority:'mobile-experience',migration:'false',key:true,source:false},'ACTUAL_FLAGS_OR_SOURCE_CHANGED');rows.push({podUid:p.metadata.uid,...facts});
  }
  assert(rows.length>0,'ME_ENV_UNPROVED');save('target-env.'+suffix+'.json',{complete:true,rows});
 };
 try {
  assert(process.env.BUILD_ID&&process.env.PROJECT_ID==='veyviz-staging','CLOUD_ONLY');assert(!process.argv[2],'FIXED_INPUT_PATH_REQUIRED');assert([gateway,web,alerts,topologyOnly,iam,bundle,peer].filter(Boolean).length<=1,'SINGLE_RELEASE_MODE_REQUIRED');a=admit(JSON.parse(fs.readFileSync(root+(operator?'/operator-label-image-update.REQUIRED.json':'/reports-image-update.REQUIRED.json'),'utf8')));assert.equal(a.kind,peer?'peer-policy-update-v1':bundle?'setup-bundle-image-update-v1':iam?'iam-image-update-v1':topologyOnly?'topology-image-update-v1':alerts?'alerts-image-update-v1':web?'web-image-update-v1':gateway?'gateway-image-update-v1':operator?'operator-label-image-update-v1':'reports-image-update-v1','RUNTIME_MODE_KIND_CHANGED');const targetRevision=a.baselineRevision+(threePhase?3:1);save('admission.private.json',a);if(operator){receipt.kind=peer?'peer-policy-update-outcome-v1':bundle?'setup-bundle-image-only-update-outcome-v1':iam?'iam-image-only-update-outcome-v1':topologyOnly?'topology-image-only-update-outcome-v1':alerts?'alerts-image-only-update-outcome-v1':web?'web-image-only-update-outcome-v1':gateway?'gateway-image-only-update-outcome-v1':'operator-label-image-only-update-outcome-v1';for(const s of operatorServices(a))operatorQualifiedBuild(fs.readFileSync(root+'/qualified-build.'+s+'.original.json'),a,s);}else qualifiedBuild(fs.readFileSync(root+'/qualified-build.original.json'),a);
  assert.match(run('helm',['version','--short']),/^v4\.1\.4(?:\+|\s|$)/,'HELM_VERSION_REFUSED');
  run('gcloud',['container','clusters','get-credentials','veyviz-staging-gke-asia-south1','--location=asia-south1-b','--project=veyviz-staging','--quiet']);
  stage='CLOUD_FIXTURES';run('node',[path.join(__dirname,'reports-image-update.test.cjs')]);
  stage='BASELINE_CAPTURE';const before=capture('before');rebind(before);
  let names,beforeControllers,reportsBefore;
  if(operator){beforeControllers=operatorControllers(before.runtime,a,'fromDigest');names=beforeControllers.filter(c=>c.kind==='Deployment').map(c=>c.name);}else{
   const expected=JSON.parse(fs.readFileSync(root+'/expected.original179.json'));names=Object.keys(expected.workloads);assert.equal(names.length,8,'EIGHT_CONTROLLERS_REQUIRED');assert(!names.includes(SERVICE),'REPORTS_NOT_PROTECTED_EIGHT');beforeControllers=controllers(before.runtime.items,names);for(const c of beforeControllers)assert.equal(c.uid,expected.workloads[c.name].uid,'ORIGINAL_CONTROLLER_UID_CHANGED');for(const [name,expect]of Object.entries(expected.configMaps)){const cm=before.runtime.items.find(x=>x.kind==='ConfigMap'&&x.metadata.name===name);assert(cm&&cm.metadata.uid===expect.uid,'ORIGINAL_CONFIGMAP_UID_CHANGED');}reportsBefore=controllers(before.runtime.items,[SERVICE]);slots(documents(before.manifest),a.fromDigest);
  }
  const readyNames=operator?names.filter(name=>before.runtime.items.find(d=>d.kind==='Deployment'&&d.metadata.name===name).spec.replicas!==0):[...names,SERVICE];if(operator)for(const slot of a.slots.filter(s=>s.kind==='Deployment'))assert(readyNames.includes(slot.name),'OPERATOR_AFFECTED_DEPLOYMENT_NOT_ACTIVE');workloads(before.runtime,readyNames);envProof(before.runtime,'before');const values=JSON.parse(before.values),meImage=imageRepo(ME)+'@'+values.images[ME].digest,afterMeImage=threePhase?imageRepo(ME)+'@'+a.images[ME].toDigest:meImage;const beforeFacts=owner('before',a.baselineRevision,meImage);
  stage='EXACT_STORED_CHART';const baselineChart=root+'/reports-image-stored-chart',chart=peer?root+'/peer-policy-candidate-chart':baselineChart;writeChart(before.release.chart,baselineChart);if(peer)writeChart(peerChart(before.release.chart,a,name=>fs.readFileSync(path.join(root,name))),chart);const next=operator?operatorCandidate(values,a):candidate(values,a);const vf=path.join(out,'values.candidate.json');save('values.candidate.json',next);
  const oldf=path.join(out,'values.before.json');const render=(file,label)=>{const renderChart=peer&&label==='baseline'?baselineChart:chart;helm('lint',renderChart,'--values',file);const text=helm('upgrade','veyviz-staging',renderChart,'--values',file,'--no-hooks','--dry-run=server','--output=json');save(label+'.dry-run.private.json',text);const r=JSON.parse(text);return {manifest:documents(r.manifest),hooks:(r.hooks||[]).flatMap(h=>documents(h.manifest))};};
  stage='FULL_SERVER_RENDER';const stored={manifest:documents(before.manifest),hooks:documents(before.hooks)};compareFull(stored,render(oldf,'baseline'),a,operator?'fromDigest':a.fromDigest);compareFull(stored,render(vf,'candidate'),a);let topologyValues,topologyFile,ownersValues,ownersFile;if(threePhase){topologyValues=operatorCandidate(values,a,'topology');topologyFile=path.join(out,'values.topology.json');save('values.topology.json',topologyValues);compareFull(stored,render(topologyFile,'topology-candidate'),a,'topology');ownersValues=operatorCandidate(values,a,'owners');ownersFile=path.join(out,'values.owners.json');save('values.owners.json',ownersValues);compareFull(stored,render(ownersFile,'owners-candidate'),a,'owners');}
  stage='IMMEDIATE_REBIND';const immediate=capture('immediate');rebind(immediate);same(operator?operatorControllers(immediate.runtime,a,'fromDigest'):controllers(immediate.runtime.items,names),beforeControllers,'IMMEDIATE_CONTROLLERS_CHANGED');if(!operator)same(controllers(immediate.runtime.items,[SERVICE]),reportsBefore,'IMMEDIATE_REPORTS_CONTROLLER_CHANGED');same(peer?peerProtectedObjects(immediate.runtime,a,'fromDigest'):protectedObjects(immediate.runtime),protectedObjects(before.runtime),'IMMEDIATE_PROTECTED_OBJECTS_CHANGED');workloads(immediate.runtime,readyNames);envProof(immediate.runtime,'immediate');owner('immediate',a.baselineRevision,meImage);admit(a);
  const upgrade=(phase,revision,file,minutes,timeout)=>{if(threePhase)operatorDispatchGate(a,phase,effectLedger);if(bundle){assert.equal(phase,'bundle','SETUP_BUNDLE_PARTIAL_PHASE_REFUSED');bundleDispatchGate(a,effectLedger);}const effect={phase,targetRevision:revision,timeoutMinutes:minutes,dispatchAttemptedAt:new Date().toISOString(),commandReturnedSuccess:false,postproofPassed:false};effectLedger.push(effect);save('effect-ledger.json',effectLedger);mutated=true;helmUpgrades++;try{run('helm',['upgrade','veyviz-staging',chart,'--namespace=veyviz-staging','--values',file,'--no-hooks','--wait','--wait-for-jobs','--timeout',minutes+'m','--rollback-on-failure','--history-max','20'],{timeout});effect.commandReturnedSuccess=true;}catch(e){effect.commandFailureCode=/^[A-Z0-9_]+$/.test(e.message)?e.message:'HELM_COMMAND_REFUSED';try{effect.observedRelease=JSON.parse(helm('get','metadata','veyviz-staging','--output=json'));effect.observedHistory=JSON.parse(helm('history','veyviz-staging','--output=json'));}catch{effect.failureReadbackUnavailable=true;}throw e;}finally{effect.commandReturnedAt=new Date().toISOString();save('effect-ledger.json',effectLedger);}};
  if(threePhase){
   const ownerState=facts=>{for(const role of ['mobile-experience','alerts'])same(beforeFacts.owners[role].facts.registry,facts.owners[role].facts.registry,'REGISTRY_METADATA_CHANGED');const b=beforeFacts.owners['mobile-experience'].facts,n=facts.owners['mobile-experience'].facts;same(b.authorityMarker,n.authorityMarker,'MARKER_CHANGED');assert(b.keyConfigurationMetadata.cipherVersion&&b.keyConfigurationMetadata.keyFileConfigured,'KEY_VERSION_UNPROVED');same(b.keyConfigurationMetadata,n.keyConfigurationMetadata,'KEY_VERSION_CHANGED');};
   const ownerPostproof=(snapshot,label,phase='owners')=>{const md=JSON.parse(snapshot.metadata),revision=a.baselineRevision+(phase==='topology'?1:2);assert.equal(Number(md.revision),revision,'OWNER_PHASE_REVISION_UNEXPECTED');assert.equal(md.status,'deployed','OWNER_PHASE_RELEASE_NOT_DEPLOYED');assert([undefined,'','csa'].includes(md.applyMethod),'OWNER_PHASE_APPLY_METHOD_CHANGED');assert.equal(Math.max(...snapshot.history.map(r=>Number(r.revision))),revision,'OWNER_PHASE_HISTORY_ADVANCED');assert.equal(snapshot.history.filter(r=>r.status==='deployed').length,1,'OWNER_PHASE_HISTORY_AMBIGUOUS');assert.equal(snapshot.release.version,revision,'OWNER_PHASE_STORED_REVISION_CHANGED');assert.equal(snapshot.release.info.status,'deployed','OWNER_PHASE_STORED_STATUS_CHANGED');assert.equal(snapshot.release.name,'veyviz-staging','OWNER_PHASE_RELEASE_CHANGED');assert.equal(snapshot.release.namespace,'veyviz-staging','OWNER_PHASE_NAMESPACE_CHANGED');compareCharts(before.release.chart,snapshot.release.chart);same(JSON.parse(snapshot.values),phase==='topology'?topologyValues:ownersValues,'OWNER_PHASE_VALUES_CHANGED');compareFull(stored,{manifest:documents(snapshot.manifest),hooks:documents(snapshot.hooks)},a,phase);same(operatorControllers(snapshot.runtime,a,phase),beforeControllers,'OWNER_PHASE_CONTROLLER_CHANGED_BEYOND_IMAGES');same(protectedObjects(snapshot.runtime),protectedObjects(before.runtime),'OWNER_PHASE_PROTECTED_OBJECTS_CHANGED');workloads(snapshot.runtime,readyNames);envProof(snapshot.runtime,label);const facts=owner(label,revision,meImage);ownerState(facts);return facts;};
   const endpointConvergence=phase=>waitTopologyEndpoints(
    remaining=>JSON.parse(run('kubectl',['--namespace=veyviz-staging','--request-timeout='+Math.min(25,Math.max(1,Math.floor(remaining/1000)))+'s','get','deployment,statefulset,daemonset,replicaset,pod,endpointslices.discovery.k8s.io','--output=json'],{timeout:remaining})),
    snapshot=>same(operatorControllers(snapshot,a,phase),beforeControllers,'ENDPOINT_WAIT_CONTROLLER_CHANGED'),a);
   const capability=()=>{
    const {snapshot,endpointPodUids}=endpointConvergence('topology');
    const pod=snapshot.items.find(p=>p.kind==='Pod'&&!p.metadata.deletionTimestamp&&p.status.conditions?.some(c=>c.type==='Ready'&&c.status==='True')&&p.spec.containers.some(c=>c.name==='alerts-service'));assert(pod,'ALERTS_RPC_CALLER_REQUIRED');
    const code=fs.readFileSync(path.join(__dirname,'drawing-capability.cjs'),'utf8');
    const result=JSON.parse(run('kubectl',['--namespace=veyviz-staging','--request-timeout=35s','exec','-i',pod.metadata.name,'-c','alerts-service','--','node','-'],{input:code,timeout:45000}));
    same(result,{complete:true,typedEmptyReply:true,providerRequests:0,sendRequests:0},'DRAWING_CAPABILITY_UNPROVED');
    save('topology-drawing-capability-proof.json',{...result,endpointPodUids,callerPodUid:pod.metadata.uid,productAcceptance:false});
   };
   stage='OPERATOR_TOPOLOGY_IMAGES_UPGRADE';operatorLaunchWindow(a,'topology');upgrade('topology',a.baselineRevision+1,topologyFile,30,3700000);
   stage='OPERATOR_TOPOLOGY_CONVERGENCE_POSTPROOF';const topology=capture('topology');ownerPostproof(topology,'topology','topology');capability();
   Object.assign(effectLedger[0],{capabilityPassed:true,postproofPassed:true,actualRevision:a.baselineRevision+1,verifiedAt:new Date().toISOString()});save('effect-ledger.json',effectLedger);
   stage='OPERATOR_OWNER_IMMEDIATE_REBIND';capability();const topologyImmediate=capture('topology-immediate');ownerPostproof(topologyImmediate,'topology-immediate','topology');for(const k of ['values','manifest','hooks'])assert.equal(sha(topologyImmediate[k]),sha(topology[k]),'TOPOLOGY_PHASE_IMMEDIATE_'+k.toUpperCase()+'_CHANGED');compareFull(stored,render(ownersFile,'owners-dispatch-candidate'),a,'owners');topologyEndpoints(topologyImmediate.runtime,a);
   stage='OPERATOR_OWNER_IMAGES_UPGRADE';operatorLaunchWindow(a,'owners');upgrade('owners',a.baselineRevision+2,ownersFile,30,3700000);
   stage='OPERATOR_OWNER_CONVERGENCE_POSTPROOF';const owners=capture('owners');ownerPostproof(owners,'owners');endpointConvergence('owners');Object.assign(effectLedger[1],{postproofPassed:true,actualRevision:a.baselineRevision+2,verifiedAt:new Date().toISOString()});save('effect-ledger.json',effectLedger);save('owner-phase-runtime-proof.json',{complete:true,helmRevision:a.baselineRevision+2,ownerServices:OPERATOR_OWNERS,consumerImagesRetained:true,allCurrentControllersBound:true,fullCurrentRenderBound:true,ownersConvergedBeforeConsumerDispatch:true,providerMode:'no-send',providerRequests:0,sendRequests:0,productAcceptance:false});
   stage='OPERATOR_CONSUMER_IMMEDIATE_REBIND';endpointConvergence('owners');const ownerImmediate=capture('owners-immediate');ownerPostproof(ownerImmediate,'owners-immediate');topologyEndpoints(ownerImmediate.runtime,a);for(const k of ['values','manifest','hooks'])assert.equal(sha(ownerImmediate[k]),sha(owners[k]),'OWNER_PHASE_IMMEDIATE_'+k.toUpperCase()+'_CHANGED');compareFull(stored,render(vf,'consumers-candidate'),a);operatorLaunchWindow(a,'consumers');
   stage='OPERATOR_CONSUMER_IMAGES_UPGRADE';upgrade('consumers',targetRevision,vf,30,3700000);
  }else if(peer){stage='ONE_PEER_POLICY_UPGRADE';peerDispatchGate(a,effectLedger);upgrade('peer',targetRevision,vf,30,3700000);}else if(bundle){stage='ONE_SETUP_BUNDLE_IMAGES_UPGRADE';bundleDispatchGate(a,effectLedger);upgrade('bundle',targetRevision,vf,30,3700000);}else if(iam){stage='ONE_IAM_IMAGE_UPGRADE';iamLaunchWindow(a);upgrade('iam',targetRevision,vf,30,3700000);}else if(topologyOnly){stage='ONE_TOPOLOGY_IMAGE_UPGRADE';topologyLaunchWindow(a);upgrade('topology',targetRevision,vf,30,3700000);}else if(alerts){stage='ONE_ALERTS_IMAGE_UPGRADE';alertsLaunchWindow(a);upgrade('alerts',targetRevision,vf,30,3700000);}else if(web){stage='ONE_WEB_IMAGE_UPGRADE';webLaunchWindow(a);upgrade('web',targetRevision,vf,30,3700000);}else if(gateway){stage='ONE_GATEWAY_IMAGE_UPGRADE';gatewayLaunchWindow(a);upgrade('gateway',targetRevision,vf,30,3700000);}else{stage='ONE_REPORTS_IMAGE_UPGRADE';launchWindow(a);mutated=true;helmUpgrades=1;run('helm',['upgrade','veyviz-staging',chart,'--namespace=veyviz-staging','--values',vf,'--no-hooks','--wait','--wait-for-jobs','--timeout','30m','--rollback-on-failure','--history-max','20'],{timeout:3700000});}
  stage='ACTUAL_POSTPROOF';const after=capture('after');assert.equal(Number(JSON.parse(after.metadata).revision),targetRevision,'POST_REVISION_UNEXPECTED');assert.equal(JSON.parse(after.metadata).status,'deployed','POST_RELEASE_NOT_DEPLOYED');assert([undefined,'','csa'].includes(JSON.parse(after.metadata).applyMethod),'POST_APPLY_METHOD_CHANGED');assert.equal(Math.max(...after.history.map(r=>Number(r.revision))),targetRevision,'POST_HISTORY_ADVANCED');assert.equal(after.history.filter(r=>r.status==='deployed').length,1,'POST_HISTORY_AMBIGUOUS');assert.equal(after.release.version,targetRevision,'POST_STORED_REVISION_CHANGED');assert.equal(after.release.info.status,'deployed','POST_STORED_STATUS_CHANGED');if(peer)peerCompareCharts(before.release.chart,after.release.chart,a);else compareCharts(before.release.chart,after.release.chart);same(JSON.parse(after.values),next,'POST_VALUES_CHANGED');compareFull(stored,{manifest:documents(after.manifest),hooks:documents(after.hooks)},a);
  if(operator)same(operatorControllers(after.runtime,a,'toDigest'),beforeControllers,'OPERATOR_CONTROLLER_CHANGED_BEYOND_IMAGES');else{const afterControllers=controllers(after.runtime.items,names);same(afterControllers,beforeControllers,'PROTECTED_CONTROLLER_CHANGED');const reportsAfter=controllers(after.runtime.items,[SERVICE]);for(const c of reportsAfter[0].template.spec.containers)if([SERVICE,'reports-printer'].includes(c.name)){assert.equal(c.image,REPO+'@'+a.toDigest,'ACTUAL_REPORTS_IMAGE_CHANGED');c.image=REPO+'@'+a.fromDigest;}same(reportsAfter,reportsBefore,'REPORTS_CONTROLLER_CHANGED_BEYOND_IMAGES');}same(peer?peerProtectedObjects(after.runtime,a,'toDigest'):protectedObjects(after.runtime),protectedObjects(before.runtime),'PROTECTED_OBJECTS_CHANGED');workloads(after.runtime,readyNames);envProof(after.runtime,'after');const afterFacts=owner('after',targetRevision,afterMeImage);
  for(const role of ['mobile-experience','alerts'])same(beforeFacts.owners[role].facts.registry,afterFacts.owners[role].facts.registry,'REGISTRY_METADATA_CHANGED');same(beforeFacts.owners['mobile-experience'].facts.authorityMarker,afterFacts.owners['mobile-experience'].facts.authorityMarker,'MARKER_CHANGED');
  const keyBefore=beforeFacts.owners['mobile-experience'].facts.keyConfigurationMetadata,keyAfter=afterFacts.owners['mobile-experience'].facts.keyConfigurationMetadata;assert(keyBefore.cipherVersion&&keyBefore.keyFileConfigured,'KEY_VERSION_UNPROVED');same(keyBefore,keyAfter,'KEY_VERSION_CHANGED');
  if(topologyOnly||bundle){
   const {snapshot,endpointPodUids}=waitTopologyEndpoints(
    remaining=>JSON.parse(run('kubectl',['--namespace=veyviz-staging','--request-timeout='+Math.min(25,Math.max(1,Math.floor(remaining/1000)))+'s','get','deployment,statefulset,daemonset,replicaset,pod,endpointslices.discovery.k8s.io','--output=json'],{timeout:remaining})),
    snapshot=>same(operatorControllers(snapshot,a,'toDigest'),beforeControllers,'ENDPOINT_WAIT_CONTROLLER_CHANGED'),a);
   const pod=snapshot.items.find(p=>p.kind==='Pod'&&!p.metadata.deletionTimestamp&&p.status.conditions?.some(c=>c.type==='Ready'&&c.status==='True')&&p.spec.containers.some(c=>c.name==='alerts-service'));assert(pod,'ALERTS_RPC_CALLER_REQUIRED');
   const result=JSON.parse(run('kubectl',['--namespace=veyviz-staging','--request-timeout=35s','exec','-i',pod.metadata.name,'-c','alerts-service','--','node','-'],{input:fs.readFileSync(path.join(__dirname,'drawing-capability.cjs'),'utf8'),timeout:45000}));
   same(result,{complete:true,typedEmptyReply:true,providerRequests:0,sendRequests:0},'DRAWING_CAPABILITY_UNPROVED');
   save('topology-drawing-capability-proof.json',{...result,endpointPodUids,callerPodUid:pod.metadata.uid,helmRevision:targetRevision,productAcceptance:false});
  }
  if(iam){const {endpointPodUids}=waitIamEndpoints(remaining=>JSON.parse(run('kubectl',['--namespace=veyviz-staging','--request-timeout='+Math.min(25,Math.max(1,Math.floor(remaining/1000)))+'s','get','deployment,statefulset,daemonset,replicaset,pod,endpointslices.discovery.k8s.io','--output=json'],{timeout:remaining})),snapshot=>same(operatorControllers(snapshot,a,'toDigest'),beforeControllers,'ENDPOINT_WAIT_CONTROLLER_CHANGED'),a);save('iam-readiness-proof.json',{complete:true,endpointPodUids,image:imageRepo('iam-service')+'@'+a.images['iam-service'].toDigest,helmRevision:targetRevision,providerRequests:0,sendRequests:0,productAcceptance:false});}
  if(peer)assert(helmUpgrades===1&&effectLedger.length===1&&effectLedger[0].phase==='peer','PEER_SINGLE_DISPATCH_REQUIRED');
  if(bundle)assert(helmUpgrades===1&&effectLedger.length===1&&effectLedger[0].phase==='bundle','SETUP_BUNDLE_SINGLE_DISPATCH_REQUIRED');
  if(operator){Object.assign(effectLedger.at(-1),{postproofPassed:true,actualRevision:Number(JSON.parse(after.metadata).revision),verifiedAt:new Date().toISOString()});save('effect-ledger.json',effectLedger);}
  const proof={status:peer?'peer-policy-update-proved':bundle?'setup-bundle-image-update-proved':iam?'iam-only-image-update-proved':topologyOnly?'topology-only-image-update-proved':alerts?'alerts-only-image-update-proved':web?'web-only-image-update-proved':gateway?'gateway-only-image-update-proved':operator?'operator-label-six-image-update-proved':'reports-only-image-update-proved',helmRevision:targetRevision,...(operator?{images:a.images,slots:a.slots,controllerUids:a.controllerUids,allCurrentControllersBound:true,...(threePhase?{topologyRevision:a.baselineRevision+1,ownerRevision:a.baselineRevision+2,consumerRevision:targetRevision,topologyCapabilityBeforeAlertsDispatch:true,ownersConvergedBeforeConsumerDispatch:true}:{}),helmUpgradesDispatched:helmUpgrades,effectLedger}:{reportsImage:REPO+'@'+a.toDigest,reportsSourceRevision:a.imageSourceRevision,qualifiedBuildId:a.qualifiedBuildId,reportsSlots:['Deployment/reports-service/reports-service','Deployment/reports-service/reports-printer'],currentEightWorkloadsBound:true}),fullCurrentRenderBound:true,protectedImagesAndHpaBound:true,chartSemanticContentPreserved:!peer,...(peer?{reviewedPolicyChartDeltaBound:true,policyUpdate:a.policyUpdate}:{}),meImage:afterMeImage,markerRetained:true,pushEnabled:true,providerMode:'no-send',providerRequests:0,sendRequests:0,providerDeliveryProved:false,productAcceptance:false};
  save('runtime-proof.json',proof);save('first-use-prerequisites.after.json',afterFacts);
  success=true;stage=peer?'PEER_POLICY_AND_NO_SEND_STATE_PROVED':bundle?'SETUP_BUNDLE_IMAGES_AND_NO_SEND_STATE_PROVED':iam?'IAM_IMAGE_AND_NO_SEND_STATE_PROVED':topologyOnly?'TOPOLOGY_IMAGE_AND_NO_SEND_STATE_PROVED':alerts?'ALERTS_IMAGE_AND_NO_SEND_STATE_PROVED':web?'WEB_IMAGE_AND_NO_SEND_STATE_PROVED':gateway?'GATEWAY_IMAGE_AND_NO_SEND_STATE_PROVED':operator?'OPERATOR_LABEL_IMAGES_AND_NO_SEND_STATE_PROVED':'REPORTS_IMAGE_AND_NO_SEND_STATE_PROVED';
 } catch(e) {save('error.private.txt',e.stack||String(e));receipt.failureCode=/^[A-Z0-9_]+$/.test(e.message)?e.message:'REPORTS_IMAGE_UPDATE_REFUSED';}
 finally {
  receipt={...receipt,complete:success,stage,mutationStarted:mutated,helmUpgradesDispatched:helmUpgrades,...(operator?{effectLedger}:{}),exitCode:success?0:2};save('outcome.json',receipt);
  try{assert(process.env.BUILD_ID&&/^[a-f0-9-]{36}$/.test(process.env.BUILD_ID),'BUILD_ID_REQUIRED_FOR_RETENTION');run('gcloud',['storage','cp','--recursive',out,'gs://veyviz-staging-release-evidence/release-evidence/'+(peer?'peer-policy-update':bundle?'setup-bundle-image-update':iam?'iam-image-update':topologyOnly?'topology-image-update':alerts?'alerts-image-update':web?'web-image-update':gateway?'gateway-image-update':operator?'operator-label-image-update':'reports-image-update')+'/'+process.env.BUILD_ID+'/','--project=veyviz-staging','--quiet']);}
  catch(e){success=false;receipt.complete=false;receipt.exitCode=2;receipt.retentionFailed=true;save('retention-error.private.txt',e.stack||String(e));save('outcome.json',receipt);}
  console.log(JSON.stringify(receipt));process.exitCode=success?0:2;
 }
}
module.exports={PEER_SERVICES,PEER_SLOTS,PEER_POLICY,PEER_TEMPLATE_PATHS,peerAdmission,peerNormalizeDocuments,peerNormalizeController,peerChart,peerCompareCharts,peerProtectedObjects,peerDispatchGate,SETUP_BUNDLE_SERVICES,SETUP_BUNDLE_IMAGES,SETUP_BUNDLE_SLOTS,bundleDispatchGate,admission,launchWindow,qualifiedBuild,candidate,compare,compareParts,normalize,documents,writeChart,ownerFacts,controllers,protectedObjects,workloads,canonical,slots,clock,chartContent,compareCharts,OPERATOR_SERVICES,operatorAdmission,operatorQualifiedBuild,operatorCandidate,operatorDocuments,operatorCompareParts,operatorControllers,operatorDigest,operatorLaunchWindow,operatorDispatchGate,topologyEndpoints,waitTopologyEndpoints,gatewayLaunchWindow,webLaunchWindow,alertsLaunchWindow,topologyLaunchWindow,iamLaunchWindow,iamEndpoints,waitIamEndpoints,releaseMode};
if(require.main===module){const mode=releaseMode(process.env);main(mode!=='reports',mode==='gateway',mode==='web',mode==='alerts',mode==='topology',mode==='iam',mode==='bundle',mode==='peer');}
