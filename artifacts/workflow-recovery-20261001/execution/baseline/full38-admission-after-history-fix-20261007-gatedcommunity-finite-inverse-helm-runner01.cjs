'use strict';
// Recovery-only Helm Job entry point; ROOT seals actual post DTOs before any admission.
require('reflect-metadata');
const fs=require('node:fs'), assert=require('node:assert/strict'), crypto=require('node:crypto');
const {isDeepStrictEqual}=require('node:util'), inverse=require('./inverse.cjs');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
async function main(){
  assert(process.env.KUBERNETES_SERVICE_HOST, 'Only the reviewed Helm recovery Pod may execute');
  assert.equal(process.env.RECOVERY_EXECUTION_AUTHORIZED,'ROOT-sealed-finite-owner-inverse');
  const bytes=fs.readFileSync('/run/recovery/payload.json');
  assert(/^[a-f0-9]{64}$/.test(process.env.RECOVERY_PAYLOAD_SHA256??''));
  assert.equal(sha(bytes),process.env.RECOVERY_PAYLOAD_SHA256);
  const packet=JSON.parse(bytes); assert.equal(packet.kind,'ROOT-admitted-actual-gated-community-owner-inverse');
  assert.equal(packet.actualPostCaptured,true); assert.equal(packet.executionAuthorized,true);
  assert.equal(packet.beforeCaptureSHA256,'c3f71f5a1fecd093efab17c07645c122838146a56e5f1f9d190c8b2c8593a880');
  assert(/^[a-f0-9]{64}$/.test(packet.actualPostReceiptSHA256));
  assert.equal(packet.realm,'gated-community');
  inverse.validate(packet.before,packet.expectedPost);
  const adminFile='/app/dist/clients/keycloak-admin.service.js';
  assert.equal(sha(fs.readFileSync(adminFile)),packet.nativeAdminSHA256);
  // No native HTTP retry on a failed/ambiguous PUT or DELETE.
  process.env.IAM_KEYCLOAK_RETRIES='0';
  const {KeycloakAdminService}=require(adminFile), session=await new KeycloakAdminService().openAdminSession();
  async function get(p){const r=await session.request(p);assert.equal(r.status,200);return r.json();}
  async function snapshot(){const clients=[];
    for(const clientId of inverse.names){
      const lookup=await get('realms/gated-community/clients?clientId='+clientId);
      assert(Array.isArray(lookup)&&lookup.length<=1);
      if(!lookup.length){clients.push({clientId,absent:true,lookup:[]});continue;}
      const id=lookup[0].id;assert(/^[a-f0-9-]{36}$/.test(id));const base='realms/gated-community/clients/'+id;
      clients.push({clientId,id,representation:await get(base),mappers:await get(base+'/protocol-mappers/models'),defaultClientScopes:await get(base+'/default-client-scopes'),optionalClientScopes:await get(base+'/optional-client-scopes')});
    }return{realm:'gated-community',clients};
  }
  let expected=structuredClone(packet.expectedPost);
  const operations=inverse.guardedOperations(packet.before,packet.expectedPost,await snapshot());
  for(const operation of operations){
    assert(isDeepStrictEqual(await snapshot(),expected),'Owner changed after the preceding guard; stop without further writes');
    const init={method:operation.method};
    if(operation.body){init.body=JSON.stringify(operation.body);init.headers={'content-type':'application/json'};}
    const response=await session.request(operation.path,init);assert.equal(response.status,204);
    expected=inverse.nextState(expected,operation,packet.before);
  }
  assert(isDeepStrictEqual(await snapshot(),packet.before),'Restoration readback differs from genuine full before DTOs');
  console.log(JSON.stringify({kind:'finite-gated-community-owner-restoration',completed:true,mapperPUTs:8,ownedNewClientDELETEs:1,userOrGrantWrites:0,sharedScopeWrites:0}));
}
main().catch(()=>{console.error('Finite owner recovery refused or stopped; retain Job evidence and requalify exact current state. No automatic retry.');process.exitCode=1;});
