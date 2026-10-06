'use strict';
require('reflect-metadata');
const c=require('./keycloak-upgrade-common-20261007.cjs'),{assert,fs,path,sha}=c;
const phase=process.env.KEYCLOAK_UPGRADE_PHASE,baseline=c.read(process.env.KEYCLOAK_UPGRADE_BASELINE_CIPHER),output=process.env.KEYCLOAK_UPGRADE_CHECK_RECEIPT;
assert(['candidate','cold','rollback'].includes(phase));assert.equal(baseline.runId,process.env.KEYCLOAK_FIXTURE_ID);assert.equal(new URL(baseline.base).hostname,'127.0.0.1');
Object.assign(process.env,baseline.secrets,{KEYCLOAK_BASE_URL:baseline.base,KEYCLOAK_ADMIN_USERNAME:baseline.secrets.KEYCLOAK_ADMIN});
for(const key of Object.keys(process.env))if(/^(SMTP_|KEYCLOAK_SMTP_|MAIL_|EMAIL_)/.test(key))delete process.env[key];
const proof={kind:'keycloak-persisted-upgrade-'+phase,status:'pending',phase,runId:baseline.runId,checks:[],retainedRefreshBeforeFreshLogin:false,privateBaselineSHA256:sha(fs.readFileSync(process.env.KEYCLOAK_UPGRADE_BASELINE_CIPHER)),writes:0};
async function request(params){return fetch(baseline.base+'/realms/'+baseline.realm+'/protocol/openid-connect/token',{method:'POST',body:new URLSearchParams({client_id:'hub-mobile-native-direct',client_secret:baseline.secrets.MOBILE_OIDC_NATIVE_CLIENT_SECRET,...params}),signal:AbortSignal.timeout(10000)});}
function check(name){proof.checks.push({name,passed:true});}
(async()=>{try{
 if(phase!=='cold'){
  const response=await request({grant_type:'refresh_token',refresh_token:baseline.refreshToken});assert.equal(response.status,200,'retained_session_refresh');const renewed=await response.json();assert(renewed.refresh_token);assert.deepEqual(await c.signed(renewed.access_token,baseline.base,baseline.realm),baseline.identity,'same_signed_issuer_subject_SID_client');proof.retainedRefreshBeforeFreshLogin=true;check('old genuine signed session refreshes with same issuer/subject/SID/client before any fresh login or provisioning');
 }
 const {KeycloakAdminService}=require(path.join(c.root,'services/iam/dist/clients/keycloak-admin.service.js')),session=await new KeycloakAdminService().openAdminSession();proof.keycloakVersion=await c.version(session,phase==='rollback'?'26.7.4':'26.7.5');const before=await c.snapshot(session,baseline.realm);assert.deepEqual(before,baseline.snapshot,'persisted_realm_clients_roles_keys_count');proof.snapshotSHA256=sha(JSON.stringify(before));check('persisted realm/client/role/signing-key/user-count snapshot equals old image baseline');
 if(phase==='candidate'){
  const response=await request({grant_type:'password',username:baseline.username,password:baseline.password});assert.equal(response.status,200,'fresh_password_login');const token=await response.json();const identity=await c.signed(token.access_token,baseline.base,baseline.realm);assert.equal(identity.sub,baseline.identity.sub);assert.equal(identity.iss,baseline.identity.iss);assert(token.refresh_token);check('fresh signed password login remains compatible after retained session proof');
  const refresh=await request({grant_type:'refresh_token',refresh_token:token.refresh_token});assert.equal(refresh.status,200);const renewed=await refresh.json();assert(renewed.refresh_token);
  const logout=await fetch(baseline.base+'/realms/'+baseline.realm+'/protocol/openid-connect/logout',{method:'POST',body:new URLSearchParams({client_id:'hub-mobile-native-direct',client_secret:baseline.secrets.MOBILE_OIDC_NATIVE_CLIENT_SECRET,refresh_token:renewed.refresh_token}),signal:AbortSignal.timeout(10000)});assert.equal(logout.status,204);const rejected=await request({grant_type:'refresh_token',refresh_token:renewed.refresh_token});assert.equal(rejected.status,400);assert.equal((await rejected.json()).error,'invalid_grant');check('fresh login refresh/logout rejects the exact revoked refresh token');
 }
 assert.deepEqual(await c.snapshot(session,baseline.realm),before,'stable_snapshot_after_auth');proof.status='pass';
}catch(e){proof.status='fail';proof.error={name:e.name,code:'upgrade_'+phase+'_failed'};process.exitCode=1;}finally{fs.writeFileSync(output,JSON.stringify(proof,null,2),{flag:'wx'});console.log(JSON.stringify({status:proof.status,phase,checks:proof.checks.length,receipt:path.basename(output)}));}})();
