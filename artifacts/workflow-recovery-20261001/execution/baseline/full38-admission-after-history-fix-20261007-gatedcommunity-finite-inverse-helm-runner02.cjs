'use strict';
// Conditional recovery-only Helm Job. Payload contains mapper bodies and full endpoint hashes,
// never existing client secret values. No standalone local admin mutation entry point.
require('/app/node_modules/reflect-metadata');
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{isDeepStrictEqual}=require('node:util');
const inverse=require('./inverse.cjs'),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
async function main(){
  assert(process.env.KUBERNETES_SERVICE_HOST);
  assert.equal(process.env.RECOVERY_EXECUTION_AUTHORIZED,'ROOT-sealed-finite-owner-inverse');
  const bytes=fs.readFileSync('/run/recovery/payload.json');assert(/^[a-f0-9]{64}$/.test(process.env.RECOVERY_PAYLOAD_SHA256??''));assert.equal(sha(bytes),process.env.RECOVERY_PAYLOAD_SHA256);
  const packet=JSON.parse(bytes);assert.equal(packet.kind,'ROOT-admitted-actual-gated-community-partial-owner-inverse');
  assert.equal(packet.actualEffectCaptured,true);assert.equal(packet.executionAuthorized,true);assert.equal(packet.simulatedOnly,false);
  assert.equal(packet.beforeCaptureSHA256,'c3f71f5a1fecd093efab17c07645c122838146a56e5f1f9d190c8b2c8593a880');assert(/^[a-f0-9]{64}$/.test(packet.effectReceiptSHA256));
  assert.equal(packet.nativeAdminSHA256,'a6a58865d4c31129a173bdfcc493ec8d0c8d6f0769d986f4981e3853ac6e051e');
  inverse.validatePayload(packet);
  const native='/app/dist/clients/keycloak-admin.service.js';assert.equal(sha(fs.readFileSync(native)),packet.nativeAdminSHA256);
  process.env.IAM_KEYCLOAK_RETRIES='0';
  const {KeycloakAdminService}=require(native),session=await new KeycloakAdminService().openAdminSession();
  async function get(path){const response=await session.request(path);assert.equal(response.status,200);return response.json();}
  async function snapshot(){const clients=[];
    for(const clientId of inverse.names){
      const lookup=await get('realms/gated-community/clients?clientId='+clientId);assert(Array.isArray(lookup)&&lookup.length<=1);
      if(!lookup.length){clients.push({clientId,absent:true,lookup:[]});continue;}
      const id=lookup[0].id;assert(/^[a-f0-9-]{36}$/.test(id));const path='realms/gated-community/clients/'+id;
      clients.push({clientId,id,representation:await get(path),mappers:await get(path+'/protocol-mappers/models'),defaultClientScopes:await get(path+'/default-client-scopes'),optionalClientScopes:await get(path+'/optional-client-scopes')});
    }
    // Hash complete actual endpoint DTOs in memory, including secret/unknown fields.
    return inverse.fingerprint({realm:'gated-community',clients});
  }
  for(let i=0;i<packet.operations.length;i++){
    assert(isDeepStrictEqual(await snapshot(),packet.expectedFingerprints[i]),'Actual owner drift: no further writes');
    const operation=packet.operations[i],request={method:operation.method};
    if(operation.body){request.body=JSON.stringify(operation.body);request.headers={'content-type':'application/json'};}
    const response=await session.request(operation.path,request);assert.equal(response.status,204);
  }
  assert(isDeepStrictEqual(await snapshot(),packet.beforeFingerprint),'Complete before-state restoration readback refused');
  console.log(JSON.stringify({kind:'finite-gated-community-owner-restoration',completed:true,mapperPUTs:packet.operations.filter(o=>o.method==='PUT').length,provenNewClientDELETEs:packet.operations.filter(o=>o.method==='DELETE').length,userOrGrantWrites:0,sharedScopeWrites:0,existingClientSecretsCopied:false}));
}
main().catch(()=>{console.error('Finite owner recovery refused or stopped. Preserve native Job evidence; qualify exact current partial state before any new recovery. No automatic retry.');process.exitCode=1;});
