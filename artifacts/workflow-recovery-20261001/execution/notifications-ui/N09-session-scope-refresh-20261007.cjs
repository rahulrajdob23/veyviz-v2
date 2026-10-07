'use strict';
// Reuse a genuine CurrentUser checkpoint for bounded GETs; no login, policy mutation or send.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../../../..'),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
async function main(){
 assert.equal(process.env.N09_READONLY_CHECKPOINT_GATE,'root-reviewed');
 assert(require('node:os').freemem()>=512*1048576,'readonly_minimum_512MiB');
 const out=path.join(__dirname,'N09-session-scope-refresh-actual-20261007.json');assert(!fs.existsSync(out));
 const cipher=fs.readFileSync('C:/secure/veyviz-N09-staging-human-readonly-20261006-02.dpapi');assert.equal(sha(cipher),'3ca30bb891be023793b0dd813417d3ed100001c55328436ce49b091732ed7cb4');
 const clear=require('../lpr-watchlist/W06-recover-human-auth.cjs').protect(cipher,true);let saved;try{saved=JSON.parse(clear);}finally{clear.fill(0);}
 assert.equal(saved.origin,'https://staging.veyviz.com');assert.equal(saved.tenantId,'gated-community');
 const fixture=JSON.parse(fs.readFileSync(path.join(root,'artifacts/workflow-recovery-20261001/execution/owners/staging-machine-recording.json')));assert(fixture.completed&&fixture.tenantId===saved.tenantId);
 const scope=fixture.fixture,p={kind:'N09-genuine-checkpoint-readonly-scope-refresh',at:new Date().toISOString(),tenantId:saved.tenantId,checkpointSHA:sha(cipher),completed:false,loginAttempts:0,policyWrites:0,providerRequests:0,providerSends:0,reads:[],familyAccepted:false};let api;
 const rows=x=>{const d=x?.data??x,v=Array.isArray(d)?d:d?.items??d?.data??d?.cameras??d?.sites??d?.alertTypes;assert(Array.isArray(v)&&v.length<=200);return v;};
 try{
  api=await require(path.join(root,'apps/web/node_modules/@playwright/test')).request.newContext({storageState:saved.storageState,baseURL:saved.origin,ignoreHTTPSErrors:true});
  const get=async endpoint=>{const r=await api.get(endpoint,{timeout:15000,maxRedirects:0}),b=await r.body();p.reads.push({path:new URL(endpoint,saved.origin).pathname,status:r.status(),bytes:b.length,sha256:sha(b)});assert(r.ok()&&b.length<=262144,'bounded_authenticated_GET');return JSON.parse(b);};
  const session=await get('/api/auth/session');assert(session.user,'genuine_session_expired');
  const raw=await get('/web-api/iam/me'),iam=raw.data??raw;assert.equal(iam.principalType,'user');const sub=session.user.sub??session.user.id;assert(iam.principalIds.includes(sub),'genuine_actor_binding');p.actorId=sub;
  const cameras=rows(await get('/web-api/cameras?cameraId='+encodeURIComponent(scope.cameraId)+'&siteId='+encodeURIComponent(scope.siteId)+'&limit=50')),camera=cameras.filter(x=>x.id===scope.cameraId);assert.equal(camera.length,1);assert.equal(camera[0].siteId,scope.siteId);
  const sites=rows(await get('/web-api/sites'));assert.equal(sites.filter(x=>x.id===scope.siteId).length,1);
  const types=rows(await get('/web-api/alert-types'));p.ownedScope={siteId:scope.siteId,cameraId:scope.cameraId,registeredCamera:true,site:true};p.existingTestTypePresent=types.some(x=>x.key==='n09_delivery_test_fde507d6');p.completed=true;
 }catch(e){p.failure={name:e.name,code:e.code??null,lastRead:p.reads.at(-1)?.path??null};process.exitCode=1;}
 finally{try{await api?.dispose();p.contextClosed=true;}catch{p.contextClosed=false;process.exitCode=1;}fs.writeFileSync(out,JSON.stringify(p,null,2),{flag:'wx'});console.log(JSON.stringify({completed:p.completed,contextClosed:p.contextClosed,reads:p.reads.map(x=>({path:x.path,status:x.status})),providerSends:0,artifact:out,sha256:sha(fs.readFileSync(out)),failure:p.failure}));}
}
if(require.main===module)main().catch(()=>{console.error(JSON.stringify({completed:false,error:'readonly_pre_admission_refused',providerSends:0}));process.exitCode=1;});
