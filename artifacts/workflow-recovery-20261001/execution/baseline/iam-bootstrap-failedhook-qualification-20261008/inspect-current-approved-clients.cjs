'use strict';
require('reflect-metadata');
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),assert=require('node:assert/strict'),crypto=require('node:crypto'),yaml=require('yaml');
const root=path.resolve(__dirname,'../../../../..'),baseline=path.dirname(__dirname),output=path.join(__dirname,'current-approved-clients.actual.json');
const beforePath=path.join(baseline,'full38-admission-after-history-fix-20261007-gatedcommunity-client-before04.json'),before=JSON.parse(fs.readFileSync(beforePath,'utf8'));
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().filter(key=>!/^(secret|clientSecret|password|token)$/i.test(key)).map(key=>[key,canonical(value[key])])):value;
const fingerprint=value=>sha(JSON.stringify(canonical(value)));
const keys=['KEYCLOAK_BASE_URL','KEYCLOAK_ADMIN','KEYCLOAK_ADMIN_PASSWORD','KEYCLOAK_ADMIN_REALM','IAM_KEYCLOAK_TIMEOUT_MS','IAM_KEYCLOAK_RETRIES','GOOGLE_APPLICATION_CREDENTIALS','CLOUDSDK_CONTAINER_USE_APPLICATION_DEFAULT_CREDENTIALS','CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE'];
const saved=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
const result={kind:'authorized-current-five-client-readonly-posthook-comparison',startedAt:new Date().toISOString(),realm:'gated-community',failedJobUid:'2de3fa4e-72b2-49a0-bb00-6ff8d406aefb',before:{path:beforePath,sha256:sha(fs.readFileSync(beforePath)),capturedAt:before.finishedUtc},completed:false,adminTokenExchanges:0,secretReads:0,clientGets:0,clientWrites:0,mapperWrites:0,scopeWrites:0,humanSignIns:0,userReads:0,userWrites:0,bindingReads:0,bindingWrites:0,clients:[],rawPayloadsPersisted:false,secretsOrTokensPrinted:false};
let phase='preconditions';
(async()=>{
 assert(!fs.existsSync(output));assert.equal(process.env.ROOT_IAM_FAILEDHOOK_READONLY,'approved');assert.equal(before.completed,true);
 const manifestPath=before.baselineManifest.path,manifest=fs.readFileSync(manifestPath);assert.equal(sha(manifest),before.baselineManifest.sha256);
 const docs=yaml.parseAllDocuments(manifest.toString()).map(d=>d.toJSON()),ingress=docs.find(d=>d?.kind==='Ingress'&&d.metadata.name==='keycloak-admin-tailscale');
 const host=ingress?.spec.rules[0].host;assert(host?.endsWith('.ts.net'));const base='https://'+host+'/keycloak';
 const bindings=docs.filter(d=>d?.kind==='SecretProviderClass').flatMap(d=>yaml.parse(d.spec.parameters.secrets)||[]);
 process.env.GOOGLE_APPLICATION_CREDENTIALS='C:/secure/veyviz-staging-terraform-sa.json';process.env.CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=process.env.GOOGLE_APPLICATION_CREDENTIALS;process.env.CLOUDSDK_CONTAINER_USE_APPLICATION_DEFAULT_CREDENTIALS='true';
 for(const key of ['KEYCLOAK_ADMIN','KEYCLOAK_ADMIN_PASSWORD']){
  const resources=[...new Set(bindings.filter(b=>b.path===key).map(b=>b.resourceName))];assert.equal(resources.length,1);const match=/^projects\/veyviz-staging\/secrets\/(veyviz-staging-premium-cell-[A-Za-z0-9_-]+)\/versions\/latest$/.exec(resources[0]);assert(match);
  phase='private-secret-read';const read=cp.spawnSync('C:/Users/rahul/.cache/codex-runtimes/codex-primary-runtime/dependencies/native/powershell/pwsh.exe',['-NoProfile','-NonInteractive','-File',path.join(baseline,'full38-admission-after-history-fix-20261007-native-private-secret-read01.ps1'),'-SecretName',match[1]],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe'],timeout:30000,maxBuffer:65536});assert.equal(read.status,0,'approved_private_secret_read_failed');const value=read.stdout.trim();assert(value);process.env[key]=value;result.secretReads++;
 }
 Object.assign(process.env,{KEYCLOAK_BASE_URL:base,KEYCLOAK_ADMIN_REALM:'master',IAM_KEYCLOAK_TIMEOUT_MS:'10000',IAM_KEYCLOAK_RETRIES:'0'});
 const adminPath=path.join(root,'services/iam/dist/clients/keycloak-admin.service.js');assert.equal(sha(fs.readFileSync(adminPath)),before.loadedNativePrograms.admin.sha256);result.loadedAdminSHA256=before.loadedNativePrograms.admin.sha256;
 const custody=require(path.join(root,'artifacts/workflow-recovery-20261001/execution/permissions/P02-native-graph-inverse-custody20-20261006.cjs'));
 const cipherBytes=fs.readFileSync(before.privateBefore.path);assert.equal(sha(cipherBytes),before.privateBefore.sha256);const sealed=JSON.parse(cipherBytes.toString()),clear=custody.protect(Buffer.from(sealed.protectedBase64,'base64'),true);let previous;try{previous=JSON.parse(clear.toString());}finally{clear.fill(0);cipherBytes.fill(0);}
 phase='one-approved-admin-token-exchange';result.adminTokenExchanges++;const {KeycloakAdminService}=require(adminPath),session=await new KeycloakAdminService().openAdminSession();
 const get=async route=>{assert(/^realms\/gated-community\/clients(?:\?clientId=[A-Za-z0-9_-]+|\/[a-f0-9-]{36}(?:\/(?:protocol-mappers\/models|default-client-scopes|optional-client-scopes))?)$/.test(route));const response=await session.request(route,{method:'GET'});result.clientGets++;assert.equal(response.status,200);const raw=await response.text();assert(Buffer.byteLength(raw)<262144);return JSON.parse(raw);};
 phase='approved-five-client-GETs';
 for(const clientId of before.plannedClientIds){
  const list=await get('realms/gated-community/clients?clientId='+clientId);assert(Array.isArray(list));const matches=list.filter(c=>c.clientId===clientId);assert(matches.length<=1);const prior=previous.clients.find(c=>c.clientId===clientId);assert(prior);
  const row={clientId,beforeExists:!prior.absent,currentExists:matches.length===1};
  if(matches.length){
   const id=matches[0].id;assert(/^[a-f0-9-]{36}$/.test(id));const prefix='realms/gated-community/clients/'+id,representation=await get(prefix),mappers=await get(prefix+'/protocol-mappers/models'),defaults=await get(prefix+'/default-client-scopes'),optional=await get(prefix+'/optional-client-scopes');
   row.clientUuid=id;row.fields=Object.fromEntries(['enabled','publicClient','directAccessGrantsEnabled','serviceAccountsEnabled','standardFlowEnabled'].map(key=>[key,representation[key]]));
   row.mapperCount=mappers.length;row.defaultScopeCount=defaults.length;row.optionalScopeCount=optional.length;
   row.currentFingerprints={representation:fingerprint(representation),mappers:fingerprint(mappers),defaultScopes:fingerprint(defaults),optionalScopes:fingerprint(optional)};
   if(!prior.absent){row.sameUuid=prior.id===id;row.equivalentToBefore={representation:fingerprint(prior.representation)===row.currentFingerprints.representation,mappers:fingerprint(prior.mappers)===row.currentFingerprints.mappers,defaultScopes:fingerprint(prior.defaultClientScopes)===row.currentFingerprints.defaultScopes,optionalScopes:fingerprint(prior.optionalClientScopes)===row.currentFingerprints.optionalScopes};}
  }
  result.clients.push(row);
 }
 result.completed=true;result.clientStateComparedToPreHook=true;result.bindingState='unknown_not_read';result.ownerEquivalentState='not_evaluated_no_owner_invocation';
})().catch(error=>{result.failure={phase,name:error.name,messageSHA256:sha(String(error.message))};process.exitCode=1;}).finally(()=>{
 for(const [key,value]of Object.entries(saved)){if(value===undefined)delete process.env[key];else process.env[key]=value;}result.credentialEnvironmentRestored=true;result.finishedAt=new Date().toISOString();
 fs.writeFileSync(output,JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({path:output,sha256:sha(fs.readFileSync(output)),completed:result.completed,adminTokenExchanges:result.adminTokenExchanges,secretReads:result.secretReads,clientGets:result.clientGets,clients:result.clients,failure:result.failure}));
});
