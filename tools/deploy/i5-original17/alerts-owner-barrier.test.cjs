// Source-only assertions; actual Mongo authority and connectivity remain Cloud/runtime proof.
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{assertAfter}=require('./alerts-owner-barrier.cjs');
const before={kind:'alerts-owner-boundary-observation-v1',phase:'before',mappedOldIpCount:2,principalHash:'principal',primaryHash:'primary',ipHashes:['ip-a','ip-b']};
test('after observation binds the positively mapped old IP inventory and both owner identities',()=>{
 assert.doesNotThrow(()=>assertAfter(before,'principal','primary',['ip-b','ip-a'],[{count:0},{count:0}],0));
 assert.throws(()=>assertAfter(before,'other','primary',['ip-a','ip-b'],[{count:0},{count:0}],0),/PRINCIPAL_CHANGED/);
 assert.throws(()=>assertAfter(before,'principal','other',['ip-a','ip-b'],[{count:0},{count:0}],0),/ELECTION_CHANGED/);
 assert.throws(()=>assertAfter(before,'principal','primary',['ip-a'],[{count:0}],0),/INVENTORY_CHANGED/);
 assert.throws(()=>assertAfter(before,'principal','primary',['ip-a','ip-b'],[{count:1},{count:0}],0),/CONNECTION_REMAINS/);
 assert.throws(()=>assertAfter(before,'principal','primary',['ip-a','ip-b'],[{count:0},{count:0}],1),/TRANSACTION_OR_COMMIT_REMAINS/);
});
