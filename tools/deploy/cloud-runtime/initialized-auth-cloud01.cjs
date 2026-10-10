'use strict';
// Narrow derivative of final-current-GDC-realm04-readonly.cjs. No credential retrieval or SDK here.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), assert = require('node:assert/strict');
const { createRequire } = require('node:module'); const {pathToFileURL}=require('node:url'); let readHistoricalPin,resolveHistoricalPath;
const primary = process.env.ROOT_CLOUD_REPOSITORY; assert(primary && path.isAbsolute(primary));
let original;
let nativeAdmin;
const nativeHash = 'a6a58865d4c31129a173bdfcc493ec8d0c8d6f0769d986f4981e3853ac6e051e';
const realms = ['bhive-workspace','kgf-studio','pukalakkatt-builders','sparemate'];
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const readPin = pin => { assert(pin && /^[a-f0-9]{64}$/.test(pin.sha256)); const bytes=readHistoricalPin(pin); return bytes; };
const newJSON = (file,value) => fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});
const resolve = createRequire(primary + '/package.json');
// Load the actual owner parser during Cloud module qualification, before native reads.
const yaml = resolve('yaml');
assert.equal(typeof yaml.parseAllDocuments,'function');assert.equal(typeof yaml.parse,'function');
const saved = Object.fromEntries(['KEYCLOAK_BASE_URL','KEYCLOAK_ADMIN_REALM','IAM_KEYCLOAK_TIMEOUT_MS','IAM_KEYCLOAK_RETRIES'].map(k=>[k,process.env[k]]));
let result, output, privateRoot, phase='admission', fetchBefore=global.fetch, deadline;
function validateOwnerURL(url,method,base,allowedUsers){
  assert.equal(url.origin,new URL(base).origin);assert(!url.username && !url.password && !url.hash);
  if(method==='POST'){assert.equal(url.href,base+'/realms/master/protocol/openid-connect/token');return 'one-master-token';}
  assert.equal(method,'GET','non_get_owner_request_refused');
  const match=/^\/keycloak\/admin\/realms\/(bhive-workspace|kgf-studio|pukalakkatt-builders|sparemate)(?:$|\/(clients|roles\/(?:admin|viewer)|users|users\/[A-Za-z0-9-]{1,128}\/role-mappings\/realm)$)/.exec(url.pathname);assert(match,'exact_owner_get_surface_required');
  if(match[2]==='clients'){assert.deepEqual([...url.searchParams.keys()],['clientId']);assert(['hub-api','hub-bridge','hub-web','hub-mobile','hub-e2e','hub-mobile-native-direct'].includes(url.searchParams.get('clientId')));}
  else if(match[2]==='users'){const field=url.searchParams.has('username')?'username':'email';assert.deepEqual([...url.searchParams.keys()],[field,'exact','max']);assert.equal(url.searchParams.get('exact'),'true');assert.equal(url.searchParams.get('max'),'2');assert(allowedUsers.get(match[1])?.has(url.searchParams.get(field)),'configured_user_only');}
  else assert.equal(url.search,'');
  return 'owner-get';
}
function validateTransport(transport,base){
  assert.equal(transport.kind,'owned-keycloak-service-loopback-transport-v1'); assert.equal(transport.platform,'linux-cloud-build');
  assert.equal(transport.project,'veyviz-staging');assert.equal(transport.context,'gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1');assert.equal(transport.namespace,'veyviz-staging');
  assert.equal(transport.logicalOrigin,new URL(base).origin);assert.equal(transport.actualOrigin,'http://127.0.0.1:18080');assert.equal(transport.privateTlsRouteQualified,false);
  assert.equal(transport.service.name,'keycloak');assert.equal(transport.service.namespace,'veyviz-staging');assert.equal(transport.service.port,8080);assert(/^[a-f0-9-]{16,64}$/.test(transport.service.uid));
  assert.equal(transport.kubeconfigOrigin,'current-cloud-build-adc-gke-credentials');readPin(transport.kubeconfig);readPin(transport.launcher);
  const native=JSON.parse(readPin(transport.service.native));assert.equal(native.metadata.uid,transport.service.uid);assert.equal(native.metadata.name,'keycloak');assert.equal(native.metadata.namespace,'veyviz-staging');assert.equal(native.spec.ports.filter(p=>p.port===8080).length,1);
  const startup=JSON.parse(readPin(transport.startup));assert.equal(startup.kind,'owned-keycloak-loopback-startup-v1');assert.equal(startup.preexistingListener,false);assert.equal(startup.ready,true);assert.equal(startup.resourceMutations,0);assert.equal(startup.actualOrigin,transport.actualOrigin);assert.deepEqual(startup.service,transport.service);assert.deepEqual(startup.launcher,transport.launcher);assert.deepEqual(startup.kubeconfig,transport.kubeconfig);assert(Number.isInteger(startup.bridge.pid)&&startup.bridge.pid>0&&Number.isFinite(Date.parse(startup.bridge.birthUtc)));assert(Date.now()-Date.parse(startup.readyUtc)>=0&&Date.now()-Date.parse(startup.readyUtc)<900000);
  return transport;
}
function transportURL(input,base,transport){assert.equal(transport.actualOrigin,'http://127.0.0.1:18080');const url=new URL(String(input));assert.equal(url.origin,new URL(base).origin);assert(!url.username&&!url.password&&!url.hash);const actual=new URL(transport.actualOrigin+url.pathname+url.search);assert.equal(actual.origin,'http://127.0.0.1:18080');assert.equal(actual.pathname,url.pathname);assert.equal(actual.search,url.search);return actual.href;}
async function readBounded(response,cap){
  assert(response.body,'native_body_missing');const reader=response.body.getReader(),chunks=[];let length=0;
  try{while(true){const next=await reader.read();if(next.done)break;length+=next.value.length;assert(length<=cap,'native_body_bound');chunks.push(Buffer.from(next.value));}}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  return Buffer.concat(chunks);
}
async function run(){ ({readHistoricalPin,resolveHistoricalPath}=await import(pathToFileURL(path.join(__dirname,'resolve-historical-pin.mjs'))));
  assert.equal(process.argv.length,4,'exact_admission_path_and_hash_required');
  const admissionPin={path:process.argv[2],sha256:process.argv[3]}, admission=JSON.parse(readPin(admissionPin));
  assert.equal(admission.kind,'purpose-bounded-current-keycloak-owner-observation-admission-v1');
  assert.equal(admission.rootReviewed,true,'new_purpose_admission_unissued');
  assert.equal(admission.maxAdminTokenExchangeAttempts,1); assert.equal(admission.maxGets,96);
  assert.equal(admission.numericRemainingAuthority,'unknown');
  assert.deepEqual(admission.realms,realms); assert.equal(admission.observerQualification,'retained-read-observer-only');
  readPin(admission.accountingReview); readPin(admission.originalReader); assert.equal(admission.originalReader.sha256,'80b56cf5d6149f4a4e3df8958afa4f8bac5b9488fa0b8830ea956a5f1c3a8f33'); original=admission.originalReader.path; nativeAdmin=resolveHistoricalPath(admission.observerModule.path); readPin(admission.observerModule);
  const capture=JSON.parse(readPin(admission.capture)), closure=JSON.parse(readPin(admission.independentClosure));
  assert.equal(capture.kind,'fresh-helm-auth-hook-retirement-observation-v1'); assert.equal(capture.completed,true); assert.equal(capture.leaseReleased,true);
  assert.equal(capture.project,'veyviz-staging');assert.equal(capture.context,'gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1');
  assert.equal(closure.kind,'independent-auth-hook-readonly-child-closure');assert.equal(closure.originalChildrenAbsent,true);assert.equal(closure.mutexIndependentlyUnheld,true);
  assert.deepEqual(closure.source,admission.capture);
  assert(Date.now()-Date.parse(capture.finishedUtc)>=0 && Date.now()-Date.parse(capture.finishedUtc)<15*60*1000,'fresh_metadata_required');
  assert.equal(process.env.ROOT_AUTH_OWNER_EXCLUSIVE_LEASE,'ready');
  // Cloud owner holds the Linux directory lease and records exact kernel births for independent closure.
  assert.equal(admission.privateDirectory,capture.privateAcl.directory);assert.equal(capture.privateAcl.protected,true);
  privateRoot=path.resolve(admission.privateDirectory);assert(process.platform==='linux' && /^\/run\/veyviz-private\/capture-[a-f0-9]{32}$/.test(privateRoot)); const privateStat=fs.lstatSync(privateRoot); assert(privateStat.isDirectory()&&!privateStat.isSymbolicLink()&&(privateStat.mode&0o077)===0);
  output=path.join(privateRoot,'initialized-auth-cloud01-'+path.basename(privateRoot).slice(-32)+'.actual.json'); assert(!fs.existsSync(output));
  assert.equal(hash(fs.readFileSync(nativeAdmin)),nativeHash,'retained_native_admin_bytes_changed');
  const hub=capture.captures.find(x=>x.release==='veyviz-staging' && x.namespace==='veyviz-staging');assert(hub);
  const manifestDocs=yaml.parseAllDocuments(readPin(hub.pins.manifest).toString()).map(d=>d.toJSON());
  const hooks=yaml.parseAllDocuments(readPin(hub.pins.hooks).toString()).map(d=>d.toJSON()).filter(Boolean);
  const ingress=manifestDocs.filter(d=>d?.kind==='Ingress' && d.metadata.name==='keycloak-admin-tailscale');assert.equal(ingress.length,1);
  const host=ingress[0].spec.rules[0].host;assert(/^[a-z0-9.-]+\.ts\.net$/.test(host));const base='https://'+host+'/keycloak';
  assert.equal(process.env.KEYCLOAK_BASE_URL,base,'fresh_native_admin_origin_mismatch');
  const transport=validateTransport(admission.transport,base);
  assert(process.env.KEYCLOAK_ADMIN && process.env.KEYCLOAK_ADMIN_PASSWORD,'existing_private_master_channel_required');
  const bindings=manifestDocs.filter(d=>d?.kind==='SecretProviderClass').flatMap(d=>yaml.parse(d.spec.parameters.secrets)||[]);
  const resourceFor=key=>{const names=[...new Set(bindings.filter(x=>x.path===key).map(x=>x.resourceName))];assert.equal(names.length,1);assert(/^projects\/veyviz-staging\/secrets\/veyviz-staging-premium-cell-[A-Za-z0-9_-]+\/versions\/latest$/.test(names[0]));return names[0];};
  assert.equal(admission.credentialSource.kind,'native-staging-secret-manager-bindings');
  assert.equal(admission.credentialSource.usernameResource,resourceFor('KEYCLOAK_ADMIN'));
  assert.equal(admission.credentialSource.passwordResource,resourceFor('KEYCLOAK_ADMIN_PASSWORD'));
  const jobs=hooks.filter(d=>d.kind==='Job' && /^keycloak-prod-bootstrap(?:-(?:bhive-workspace|pukalakkatt-builders|sparemate))?$/.test(d.metadata.name));assert.equal(jobs.length,4);
  const plans=jobs.map(job=>{const containers=job.spec.template.spec.containers;assert.equal(containers.length,1);const env=Object.fromEntries(containers[0].env.filter(v=>typeof v.value==='string').map(v=>[v.name,v.value]));assert(realms.includes(env.KEYCLOAK_REALM));const users=[{name:env.KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME,role:'admin'},{name:env.KEYCLOAK_BOOTSTRAP_VIEWER_USERNAME,role:'viewer'},...String(env.KEYCLOAK_BOOTSTRAP_SHARED_VIEWER_USERNAMES||'').split(',').filter(Boolean).map(name=>({name,role:'viewer'}))];if(env.KEYCLOAK_BOOTSTRAP_LNPR_DENIED_USERNAME)users.push({name:env.KEYCLOAK_BOOTSTRAP_LNPR_DENIED_USERNAME,role:'viewer'});assert(users.length<=6 && users.every(u=>u.name && u.name.length<=256));return {realm:env.KEYCLOAK_REALM,users,mobile:env.MOBILE_API_V1_ENABLED==='true'};});assert.deepEqual(plans.map(x=>x.realm).sort(),realms);
  result={kind:'current-keycloak-initialized-owner-presence-observation-v1',atUtc:new Date().toISOString(),admission:admissionPin,capture:admission.capture,observer:{path:nativeAdmin,sha256:nativeHash,qualification:'retained-read-observer-only',releaseRuntimeEquivalenceClaimed:false},priorAccounting:admission.accountingReview,numericRemainingAuthority:'unknown',adminTokenExchangeAttempts:0,adminTokenExchangesSucceeded:0,tokenExchangeIsGenuineAuthEffect:true,adminSessionCleanup:'No token persisted or revocation write; ordinary expiry requires root admission',gets:0,readOnlyGets:[],ownerConfigurationWrites:0,retries:0,secretReads:0,humanSignIns:0,tokenPayloadPersisted:false,secretsPrinted:false,configuredRealms:realms,configuredStatePresent:false,humanCredentialsValidated:false,completed:false,accepted:false};
  result.transport=transport;result.platform='linux-cloud-build';result.privateTlsRouteQualified=false;
  Object.assign(process.env,{KEYCLOAK_ADMIN_REALM:'master',IAM_KEYCLOAK_TIMEOUT_MS:'10000',IAM_KEYCLOAK_RETRIES:'0'});
  const attemptPath=path.join(privateRoot,'initialized-auth-cloud01-'+path.basename(privateRoot).slice(-32)+'.attempt.json');
  const allowedUsers=new Map(plans.map(plan=>[plan.realm,new Set(plan.users.flatMap(user=>[user.name,user.name.includes('@')?user.name:user.name+'@veyviz.com']))]));
  deadline=Date.now()+300000;
  global.fetch=async (input,init={})=>{
    assert(Date.now()<deadline,'total_observation_deadline');
    const url=new URL(String(input)),method=String(init.method||'GET').toUpperCase();validateOwnerURL(url,method,base,allowedUsers);
    if(method==='POST'){
      assert.equal(url.href,base+'/realms/master/protocol/openid-connect/token');assert.equal(result.adminTokenExchangeAttempts,0,'second_master_exchange_refused');
      const form=new URLSearchParams(init.body);assert.equal(form.get('grant_type'),'password');assert.equal(form.get('client_id'),'admin-cli');assert.equal(form.get('username'),process.env.KEYCLOAK_ADMIN);assert.equal(form.get('password'),process.env.KEYCLOAK_ADMIN_PASSWORD);
      result.adminTokenExchangeAttempts++;
      // Append-only attempt is durable before dispatch, including ambiguous timeout consumption.
      newJSON(attemptPath,{kind:'one-new-purpose-master-exchange-attempt',atUtc:new Date().toISOString(),admission:admissionPin,priorAccounting:admission.accountingReview,attempt:1,numericRemainingAuthority:'unknown',noUnusedBudgetClaim:true});
      const response=await fetchBefore(transportURL(input,base,transport),{...init,redirect:'error'});const bytes=await readBounded(response,65536);if(response.ok){result.adminTokenExchangesSucceeded++;const metadata=JSON.parse(bytes.toString());result.tokenLifetimeSeconds=typeof metadata.expires_in==='number'?metadata.expires_in:null;}
      return new Response(bytes,{status:response.status,headers:{'content-type':'application/json'}});
    }
    assert.equal(method,'GET','non_get_owner_request_refused');assert.equal(result.adminTokenExchangeAttempts,1);
    assert(url.pathname.startsWith('/keycloak/admin/realms/'));assert(result.gets<96,'get_cap');
    result.gets++;
    const response=await fetchBefore(transportURL(input,base,transport),{...init,redirect:'error'});assert.equal(response.status,200,'native_get_not_200');
    const bytes=await readBounded(response,262144),file=path.join(privateRoot,'initialized-auth-cloud01-'+String(result.gets).padStart(3,'0')+'.json');fs.writeFileSync(file,bytes,{flag:'wx',mode:0o600});
    result.readOnlyGets.push({ordinal:result.gets,pathHash:hash(url.pathname+url.search),status:response.status,body:{path:file,sha256:hash(bytes),bytes:bytes.length}});
    return new Response(bytes,{status:response.status,headers:{'content-type':'application/json'}});
  };
  resolve('reflect-metadata');phase='one-master-token-exchange';const {KeycloakAdminService}=require(nativeAdmin),session=await new KeycloakAdminService().openAdminSession();
  const get=async route=>{assert(/^realms\/(bhive-workspace|kgf-studio|pukalakkatt-builders|sparemate)(?:$|\/)/.test(route));return (await session.request(route,{method:'GET'})).json();};
  result.realms=[];
  for(const plan of plans){phase='configured-realm-read';const realm=await get('realms/'+encodeURIComponent(plan.realm));assert.equal(realm.realm,plan.realm);assert.equal(realm.enabled,true);const row={realm:plan.realm,enabled:true,clients:[],roles:[],configuredUsers:0};
    for(const id of ['hub-api','hub-bridge','hub-web',...(plan.mobile?['hub-mobile']:[]),'hub-e2e','hub-mobile-native-direct']){const clients=await get('realms/'+encodeURIComponent(plan.realm)+'/clients?'+new URLSearchParams({clientId:id}));assert(Array.isArray(clients)&&clients.length===1);assert.equal(clients[0].clientId,id);assert.equal(clients[0].enabled,true);row.clients.push({clientId:id,present:true,enabled:true});}
    for(const id of ['admin','viewer']){const role=await get('realms/'+encodeURIComponent(plan.realm)+'/roles/'+id);assert.equal(role.name,id);row.roles.push({name:id,present:true});}
    for(const user of plan.users){let list=await get('realms/'+encodeURIComponent(plan.realm)+'/users?'+new URLSearchParams({username:user.name,exact:'true',max:'2'}));assert(Array.isArray(list)&&list.length<=1,'ambiguous_configured_username');if(!list.length){const email=user.name.includes('@')?user.name:user.name+'@veyviz.com';list=await get('realms/'+encodeURIComponent(plan.realm)+'/users?'+new URLSearchParams({email,exact:'true',max:'2'}));assert(Array.isArray(list)&&list.length===1,'exact_configured_email_missing_or_ambiguous');assert.equal(list[0].email,email);}else assert.equal(list[0].username,user.name);assert.equal(list[0].enabled,true);assert(/^[A-Za-z0-9-]{1,128}$/.test(list[0].id));const roles=await get('realms/'+encodeURIComponent(plan.realm)+'/users/'+encodeURIComponent(list[0].id)+'/role-mappings/realm');assert(Array.isArray(roles)&&roles.some(r=>r.name===user.role));row.configuredUsers++;}
    result.realms.push(row);
  }
  assert.equal(result.adminTokenExchangeAttempts,1);assert.equal(result.adminTokenExchangesSucceeded,1);result.configuredStatePresent=true;result.completed=true;
}
module.exports={validateOwnerURL,validateTransport,transportURL};
if(require.main===module)run().catch(error=>{if(result){result.failure={phase,messageHash:hash(String(error.message))};}else{console.error('AUTH_OWNER_READ_ADMISSION_REFUSED');}process.exitCode=1;}).finally(()=>{global.fetch=fetchBefore;for(const [k,v]of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}if(result){result.finishedUtc=new Date().toISOString();result.credentialEnvironmentRestored=true;newJSON(output,result);console.log(JSON.stringify({path:output,sha256:hash(fs.readFileSync(output)),completed:result.completed,configuredStatePresent:result.configuredStatePresent,adminTokenExchangeAttempts:result.adminTokenExchangeAttempts,gets:result.gets,accepted:false}));}});
