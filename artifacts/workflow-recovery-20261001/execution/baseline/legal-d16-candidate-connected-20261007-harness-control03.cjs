'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {auditRows,scalar,safeFailure}=require('./legal-d16-candidate-connected-20261007-check03.cjs');
const helperPath=path.join(path.dirname(require.resolve('mongoose/package.json')),'lib/helpers/update/applyTimestampsToUpdate.js'),applyTimestamps=require(helperPath);
const before={_id:'retained-owned-row',tenantId:'fixture',principalType:'user',principalId:'fixture-user',documentType:'terms_and_conditions',documentVersion:'current',documentHash:'fixture-hash',acceptedAt:new Date(1),createdAt:new Date(1),updatedAt:new Date(1)};
const update={$setOnInsert:{acceptedAt:new Date(2)}};applyTimestamps(new Date(2),'createdAt','updatedAt',update,{},false);assert.deepEqual(update.$set,{updatedAt:new Date(2)});
const after={...before,updatedAt:update.$set.updatedAt};assert.notDeepEqual([before],[after]);assert.deepEqual(auditRows([before]),auditRows([after]));
for(const field of ['_id','documentVersion','documentHash','acceptedAt','createdAt']){const changed={...after,[field]:field.endsWith('At')?new Date(3):'changed'};assert.throws(()=>assert.deepEqual(auditRows([before]),auditRows([changed])));}
const receipt={stage:'before-valid-accept'};let failure;try{scalar(receipt,'accepted-product-access',false,true);}catch(error){failure=safeFailure(error,receipt.stage);}assert.deepEqual(failure,{name:'AssertionError',stage:'accepted-product-access',assertion:{field:'accepted-product-access',actual:false,expected:true}});
console.log(JSON.stringify({passed:true,nativeTimestampHelper:{path:helperPath,sha256:crypto.createHash('sha256').update(fs.readFileSync(helperPath)).digest('hex')},nativeSetOnInsertStillUpdatesUpdatedAt:true,onlyUpdatedAtExcluded:true,changedIdVersionHashAcceptedAtCreatedAtRefused:true,preciseStageAndSafeScalarRetained:true,realDatabaseConnections:0,owners:0,scope:'source harness control; no candidate runtime proof'}));
