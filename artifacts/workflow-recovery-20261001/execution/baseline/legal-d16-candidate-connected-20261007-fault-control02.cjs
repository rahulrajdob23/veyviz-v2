'use strict';
const assert=require('node:assert/strict'),{createClone,cleanupClone,assertOwnedDatabase}=require('./legal-d16-candidate-connected-20261007-check02.cjs');
const collections=['legal_documents','legal_acceptances'],database='legal_d16_connected_'+'a'.repeat(32),originals=['protected-original'],original={legal_documents:[{_id:'doc',value:'before'}],legal_acceptances:[{_id:'acceptance',value:'before'}]};
async function control(failSecondCreate){
 const events=[],rows={},state={creationAttempted:false,cloneComplete:false,cloneBefore:null,businessStarted:false},receipt={};let drops=0,wholeCalls=0;
 const source={db:{collection:name=>({find:()=>({toArray:async()=>{events.push('read:'+name);return structuredClone(original[name]);}})})}};
 const connection={name:database,db:{createCollection:async name=>{events.push('create:'+name);if(failSecondCreate&&name===collections[1])throw Error('injected_after_first_create');rows[name]=[];},collection:name=>({insertMany:async values=>{events.push('insert:'+name);rows[name].push(...structuredClone(values));},deleteMany:async()=>{events.push('clear:'+name);rows[name]=[];}}),listCollections:()=>({toArray:async()=>Object.keys(rows).map(name=>({name}))})},dropDatabase:async()=>{events.push('drop:'+connection.name);drops++;for(const name of Object.keys(rows))delete rows[name];}};
 const owned=()=>assertOwnedDatabase(connection,database,originals),whole=async()=>{wholeCalls++;return JSON.stringify(rows);};
 if(failSecondCreate)await assert.rejects(createClone({source,connection,collections,owned,whole,state}),/injected_after_first_create/);else await createClone({source,connection,collections,owned,whole,state});
 assert.deepEqual(events.slice(0,3),['read:legal_documents','read:legal_acceptances','create:legal_documents'],'all preimages before any create');
 if(failSecondCreate){assert.equal(state.cloneBefore,null);assert.equal(state.cloneComplete,false);assert.equal(wholeCalls,0);assert.deepEqual(rows.legal_documents,original.legal_documents);}
 else {assert.equal(state.cloneComplete,true);state.businessStarted=true;rows.legal_acceptances.push({_id:'owned-business-effect'});}
 const common={connection,collections,owned,whole,state,receipt};
 await assert.rejects(cleanupClone({...common,nativeClosed:false}),/native owners closed/);assert.equal(drops,0);
 connection.name=originals[0];await assert.rejects(cleanupClone({...common,nativeClosed:true}));assert.equal(drops,0);connection.name=database;
 await cleanupClone({...common,nativeClosed:true});assert.equal(drops,1);assert.deepEqual(rows,{});assert.equal(receipt.ownedCloneDropped,true);
 if(failSecondCreate){assert.equal(receipt.partialCloneCleanup,true);assert.equal(receipt.cloneRestored,false);assert.equal(events.filter(x=>x.startsWith('clear:')).length,0);}
 else {assert.equal(receipt.cloneRestored,true);assert.equal(events.filter(x=>x.startsWith('clear:')).length,2);assert.equal(wholeCalls,2);}
 assert.deepEqual(original,{legal_documents:[{_id:'doc',value:'before'}],legal_acceptances:[{_id:'acceptance',value:'before'}]});
 return{partial:failSecondCreate,ownedDrops:drops,originalsUntouched:true,wholeCalls};
}
(async()=>{const partial=await control(true),complete=await control(false);console.log(JSON.stringify({passed:true,allPreimagesBeforeWrites:true,firstCreateFaultCleanup:partial,ordinaryExactInverse:complete,nativeOpenAndWrongDatabaseRefused:true,realDatabaseConnections:0,owners:0}));})().catch(error=>{console.error(error);process.exitCode=1;});
