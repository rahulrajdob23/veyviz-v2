'use strict';
// Fixture TCP request only: use the same owner-scoped credential as the native IAM guard.
const assert=require('node:assert/strict');
function envelope(body,tenantId,actorId,env=process.env){
 const internalToken=env.IAM_INTERNAL_SERVICE_TOKEN;
 assert(typeof internalToken==='string'&&internalToken.trim(),'LP_cold_existing_IAM_scoped_token_required');
 return{tenantId,actorId,body,internalToken};
}
module.exports={envelope};
