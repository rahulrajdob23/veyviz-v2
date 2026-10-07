'use strict';
// Reuse only the genuine, recent DPAPI human-session checkpoint for one bounded policy GET.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module');
const root=path.resolve(__dirname,'../../../..'),dir=__dirname,sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const scopePath=path.join(dir,'N09-review03-staging-human-scope-readonly-20261007.json'),previewPath=path.join(dir,'N09-review03-actor-and-preview-20261007.json'),cipherPath='C:/secure/veyviz-N09-review03-staging-human-readonly-20261007.dpapi',out=path.join(dir,'N09-review04-policy-readonly-20261007.json');
const recipientEmail='oarlanzeraz@gmail.com',recipientPhone='+917012136977',MAX_AGE_MS=30*60*1000;
function rows(value){const v=value?.data??value;return Array.isArray(v)?v:Array.isArray(v?.items)?v.items:Array.isArray(v?.rows)?v.rows:[];}
function claimsFrom(token){const p=String(token||'').split('.');assert.equal(p.length,3,'checkpoint_id_token_shape');return JSON.parse(Buffer.from(p[1],'base64url').toString('utf8'));}
async function main(){
 assert(!fs.existsSync(out),'immutable_receipt_exists');
 const scope=JSON.parse(fs.readFileSync(scopePath)),prior=JSON.parse(fs.readFileSync(previewPath)),cipher=fs.readFileSync(cipherPath);let clear,api;
 try{
  assert(scope.completed&&scope.callbackObserved&&scope.contextClosed&&scope.browserClosed,'genuine_callback_scope_not_closed');
  assert.equal(scope.target,'https://staging.veyviz.com');assert.equal(scope.tenantId,'gated-community');
  assert.equal(prior.actor.qualification,'qualified-for-read-only-preview','prior_identity_binding_missing');
  assert.equal(sha(cipher),scope.privateSession.sha256,'checkpoint_hash_mismatch');assert(scope.privateSession.currentUserDPAPI);
  clear=require('../lpr-watchlist/W06-recover-human-auth.cjs').protect(cipher,true);assert(clear.length<65536);
  const saved=JSON.parse(clear.toString('utf8')),session=saved.session,iam=saved.privateReads.iam,camera=saved.privateReads.camera,site=saved.privateReads.site;
  assert.equal(saved.origin,scope.target);assert.equal(saved.tenantId,scope.tenantId);assert.equal(session.authMode,'oidc');assert.equal(iam.principalType,'user');
  const now=Date.now(),captured=Date.parse(saved.capturedAt),age=now-captured;assert(Number.isFinite(captured)&&age>=0&&age<=MAX_AGE_MS,'checkpoint_not_fresh');
  const claims=claimsFrom(session.idToken),ids=new Set(iam.principalIds.map(v=>String(v).toLowerCase())),aud=typeof claims.aud==='string'?[claims.aud]:Array.isArray(claims.aud)?claims.aud:[];
  const actor={callbackObserved:true,canonicalSubjectMatchedIAM:/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(claims.sub||'')&&ids.has(String(claims.sub).toLowerCase()),idTokenEmailMatchedIAM:typeof claims.email==='string'&&ids.has(claims.email.trim().toLowerCase()),tenantMatched:claims.iss==='https://staging.veyviz.com/keycloak/realms/gated-community'&&session.tenant==='gated-community',webAudienceMatched:aud.includes('hub-web')};
  assert(Object.values(actor).every(Boolean),'fresh_actor_binding_failed');assert.equal(camera.id,scope.ownedScope.cameraId);assert.equal(camera.siteId,site.id);assert.equal(site.id,scope.ownedScope.siteId);
  const {request}=createRequire(path.join(root,'apps/web/package.json'))('playwright');api=await request.newContext({baseURL:scope.target,storageState:saved.storageState,timeout:10000});
  const response=await api.get('/web-api/alert-types',{maxRedirects:0});
  const proof={kind:'N09-review04-fresh-checkpoint-effective-policy-read',sourceOnly:true,checkpoint:{sha256:scope.privateSession.sha256,capturedAt:saved.capturedAt,ageMs:age,maxAgeMs:MAX_AGE_MS,actor},request:{path:'/web-api/alert-types',status:response.status(),providerRequests:0,policyWrites:0,identityChanges:0,loginAttempts:0}};
  if(response.status()===401){proof.disposition='stopped-on-401';proof.exactPolicyAvailable=false;proof.sendReady=false;proof.sendAuthorized=false;fs.writeFileSync(out,JSON.stringify(proof,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({artifact:path.basename(out),sha256:sha(fs.readFileSync(out)),status:401,stopped:true,privateValuesPrinted:false}));return;}
  assert.equal(response.status(),200,'policy_read_not_authorized');const payload=await response.json();assert(JSON.stringify(payload).length<262144,'policy_response_bound');
  const select=require(path.join(root,'libs/shared/dist/domain/alert-type-scope')).selectAlertTypeForScope,normalize=require(path.join(root,'libs/shared/dist/domain/notification-recipient')).normalizeRecipientContact;
  const context={cameraId:camera.id,siteId:camera.siteId,agentId:camera.agentId,zoneId:camera.zoneId,floorId:camera.floorId??camera.floorLabel??camera.agentId};
  const typeRows=rows(payload).filter(r=>r.enabled!==false),selected=[...new Set(typeRows.map(r=>r.key))].map(key=>select(typeRows.filter(r=>r.key===key),context)).filter(Boolean),matches=selected.filter(r=>r.key==='n09_delivery_test_fde507d6');
  const mapped=matches.map(row=>{const n=row.notifications??{},emails=(n.email??[]).map(v=>normalize('email',v)),phones=(n.whatsapp??[]).map(v=>normalize('whatsapp',v).replace(/^\+/,''));return{id:row.id??null,key:row.key,category:row.category,defaultSeverity:row.defaultSeverity??'medium',severityEligible:!n.notifyOnSeverities||n.notifyOnSeverities.includes('critical'),recipientCounts:{email:emails.length,whatsapp:phones.length},designatedPairMatches:emails.length===1&&phones.length===1&&emails[0]===normalize('email',recipientEmail)&&phones[0]===normalize('whatsapp',recipientPhone).replace(/^\+/,''),schedulePresent:row.schedule!==undefined&&row.schedule!==null};});
  proof.disposition='read-only-policy-retrieved';proof.selectedPolicyCount=selected.length;proof.eventTypeMatches=mapped;proof.exactPolicyAvailable=mapped.some(p=>p.designatedPairMatches&&p.severityEligible);proof.sendReady=false;proof.sendAuthorized=false;proof.note='No policy or recipient values are changed or emitted; schedule semantics, provider template/header/media, runtime version, retry disposition and human approval remain pending.';
  fs.writeFileSync(out,JSON.stringify(proof,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({artifact:path.basename(out),sha256:sha(fs.readFileSync(out)),status:200,selectedPolicyCount:selected.length,eventTypeMatches:mapped.length,exactPolicyAvailable:proof.exactPolicyAvailable,privateValuesPrinted:false}));
 }finally{await api?.dispose();cipher.fill(0);if(clear)clear.fill(0);}
}
main().catch(e=>{console.error(JSON.stringify({kind:'N09-review04-policy-readonly-refused',name:e.name,code:e.code??'fresh_policy_read_failed',privateValuesPrinted:false}));process.exitCode=1;});
