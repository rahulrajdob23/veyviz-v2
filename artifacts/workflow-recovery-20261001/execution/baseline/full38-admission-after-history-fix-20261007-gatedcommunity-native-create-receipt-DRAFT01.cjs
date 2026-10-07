'use strict';
// Proposal only: preload in the existing native reconcile Hook, not a replacement owner.
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
function wrapSession(session,job,emit){
  for(const key of ['jobUID','podUID'])assert(/^[a-f0-9-]{36}$/.test(job[key]));
  assert.equal(job.namespace,'veyviz-staging');assert.equal(job.jobName,'tenant-client-reconcile');
  const original=session.request;
  return{...session,request:async function(path,init={}){
    const response=await original.call(session,path,init);
    if(path==='realms/gated-community/clients'&&String(init.method??'GET').toUpperCase()==='POST'&&response.status===201){
      const body=typeof init.body==='string'?JSON.parse(init.body):null;
      if(body?.clientId==='hub-mobile-native-direct'){
        const location=response.headers.get('location'),match=location?/\/admin\/realms\/gated-community\/clients\/([a-f0-9-]{36})$/.exec(new URL(location,'http://unused.invalid').pathname):null;
        if(match)emit(JSON.stringify({event:'native_owner_client_POST201_receipt',realm:'gated-community',clientId:body.clientId,createdUUID:match[1],requestBodySHA256:sha(init.body),locationSHA256:sha(location),nativeStatus:201,observedUtc:new Date().toISOString(),...job}));
        else emit(JSON.stringify({event:'native_owner_client_POST201_custody_missing',realm:'gated-community',...job}));
      }
    }
    return response; // Preserve the actual native Response object and unchanged request bytes.
  }};
}
module.exports={wrapSession};
if(process.env.ROOT_OWNER_CREATION_RECEIPT==='reviewed-gated-community-hook'){
  const fs=require('node:fs'),native='/app/dist/clients/keycloak-admin.service.js';
  assert.equal(sha(fs.readFileSync(native)),'a6a58865d4c31129a173bdfcc493ec8d0c8d6f0769d986f4981e3853ac6e051e');
  assert.equal(sha(fs.readFileSync(__filename)),process.env.ROOT_OWNER_CREATION_RECEIPT_SHA256);
  const job={namespace:process.env.ROOT_OWNER_NAMESPACE,jobName:process.env.ROOT_OWNER_JOB_NAME,jobUID:process.env.ROOT_OWNER_JOB_UID,podUID:process.env.ROOT_OWNER_POD_UID};
  const {KeycloakAdminService}=require(native),original=KeycloakAdminService.prototype.openAdminSession;
  KeycloakAdminService.prototype.openAdminSession=async function(...args){return wrapSession(await original.apply(this,args),job,console.log);};
}
