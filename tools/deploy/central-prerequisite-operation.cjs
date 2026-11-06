'use strict';
// Private precursor: authorizes only the fixed reviewed IAM or index producer.
const assert=require('node:assert/strict');
const profile=require('./central-connected-profile.cjs');
const exact=(v,names,reason)=>{assert(v&&typeof v==='object'&&!Array.isArray(v),reason);assert.deepEqual(Object.keys(v).sort(),names.slice().sort(),reason)};
const hash=x=>assert(typeof x==='string'&&/^[a-f0-9]{64}$/.test(x),'CENTRAL_OPERATION_HASH_REQUIRED');
function validateOperation(op,policy,role,now=Date.now()){
 exact(op,['kind','role','policySha256','source','baseline','lease','savedPlanSha256'],'CENTRAL_OPERATION_FIELDS');
 assert.equal(op.kind,'central-prerequisite-operation-v1','CENTRAL_OPERATION_KIND');assert(['iam','indexes','recovery'].includes(role)&&op.role===role,'CENTRAL_OPERATION_ROLE');
 hash(op.policySha256);profile.validatePolicy(policy,op.policySha256);exact(op.source,['revision','tree'],'CENTRAL_OPERATION_SOURCE');assert.deepEqual(op.source,policy.applicationSource,'CENTRAL_OPERATION_SOURCE_CHANGED');
 exact(op.baseline,['revision','valuesSha256','manifestSha256','hooksSha256','chartSha256'],'CENTRAL_OPERATION_BASELINE');assert.deepEqual(op.baseline,policy.baseline,'CENTRAL_OPERATION_BASELINE_CHANGED');
 exact(op.lease,['owner','leaseId','exclusive','issuedAt','expiresAt'],'CENTRAL_OPERATION_LEASE');assert.equal(op.lease.owner,'Root','CENTRAL_OPERATION_OWNER');assert.equal(op.lease.exclusive,true,'CENTRAL_OPERATION_EXCLUSIVE');assert(/^[A-Za-z0-9][A-Za-z0-9._:-]{7,199}$/.test(op.lease.leaseId),'CENTRAL_OPERATION_LEASE_ID');const issued=Date.parse(op.lease.issuedAt),expires=Date.parse(op.lease.expiresAt);assert(Number.isFinite(issued)&&issued<=now&&Number.isFinite(expires)&&expires-issued<=7200000&&expires-now>=(role==='indexes'?6270000:role==='iam'?5070000:4290000),'CENTRAL_OPERATION_RESERVE');
 if(role==='iam')hash(op.savedPlanSha256);else assert.equal(op.savedPlanSha256,null,'CENTRAL_OPERATION_NON_IAM_PLAN_REFUSED');return op;
}
module.exports={validateOperation};
