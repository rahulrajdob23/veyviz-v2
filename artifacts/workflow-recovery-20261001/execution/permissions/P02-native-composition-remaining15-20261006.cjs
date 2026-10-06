'use strict';
// Root supplies its retained private checkpoint/native graph starter and reviewed nine-write
// inverse executor. All native classes and twelve payloads are checked before either can act.
const assert=require('node:assert/strict'),entry=require('./P02-native-contract-entry-20261006.cjs'),controls=require('./P02-native-scoped-controls-20261006.cjs'),checks=require('./P02-native-attached-checks-20261006.cjs');
function modules(){return{topology:require('./P02-native-topology-composition-20261006.cjs'),http:require('./P02-native-http-composition-20261006.cjs'),business:require('./P02-native-business-composition-20261006.cjs')};}
async function run({lease,startRetainedNativeGraph,completeRemainingPositiveWrites,cleanup,receipt,onState=()=>{},updateObservedCheckpoint}){
 assert.equal(typeof startRetainedNativeGraph,'function');assert.equal(typeof completeRemainingPositiveWrites,'function');assert.equal(typeof updateObservedCheckpoint,'function');assert(Array.isArray(cleanup));
 // Hash-bound callback source is part of the root-reviewed lease, never an anonymous product mock.
 for(const key of ['graphStarterPath','positiveExecutorPath'])assert(lease.pins[lease[key]],'P02 missing reviewed root callback source:'+key);
 receipt.p02Preeffects=entry.gate(lease);assert.equal(lease.effects.nativeGeneratedSearches,2);assert.equal(lease.effects.dispatchWorkers,0);assert.equal(lease.fixture.searchIdSource,'actual-native-start-response');assert(lease.pins[lease.fixtureReadPath]);const pinnedFixture=JSON.parse(require('node:fs').readFileSync(require('node:path').resolve(__dirname,'../../../..',lease.fixtureReadPath)));receipt.p02Preeffects.nativeRows=await require('./P02-native-fixture-read-20261006.cjs').verifyPinnedRows(pinnedFixture);require('./P02-native-forensics-bindings-20261006.cjs').processorAdmission(lease.processorLease);onState();
 const nativeModules=modules();lease.used=true;
 const state=await startRetainedNativeGraph({lease,modules:nativeModules,cleanup,receipt,onState});assert.equal(state.connection.name,'workflow_w06_26ad8a1446c443b1aafeb17999870e63');assert.equal(state.actorId,'2bf7da32-babe-461f-970d-a3a1bd31148c');assert.equal(state.standingAuthorization?.kind,'direct-human-standing-task-authorization');state.receipt=receipt;
 const scoped=await controls.provision({lease:{...lease,used:false},state,cleanup,receipt,onState}),plan=controls.declarations(lease.fixturePrefix);assert.equal(scoped.positiveHuman,plan.humans[0].key);
 const attached={kind:'P02-retained-attached-continuation',authorizedBy:'root',authorized:true,used:false,newCodeFlows:0,newFixtureRows:0,externalMessages:0,fullFamilyReady:false,scope:{tenantId:'f06-8c48a3cf',siteId:'owned-site',database:state.connection.name},fixture:lease.fixture,pins:lease.pins,parentEntryCustody:lease.parentEntryCustody,positiveHuman:scoped.positiveHuman,negativeHumans:scoped.negativeHumans,requiredPermissions:scoped.requiredPermissions,sensitiveTokens:lease.sensitiveTokens,readDenials:lease.readDenials,writeDenials:lease.writeDenials,observedCallbacks:receipt.auth,effects:lease.effects};
 await require('./P02-native-invalid-face-HTTP15-20261006.cjs').run({state,lease:attached,cleanup,receipt,onState});
 const forensic=await require('./P02-native-forensics-positive-20261006.cjs').run({state,lease:{...attached,effects:lease.effects},cleanup,receipt,onState}),remaining=checks.cases(attached.fixture).writes.filter(spec=>!spec.id.startsWith('job-'));
 assert.equal(remaining.length,9);const supplied=await completeRemainingPositiveWrites({state,lease:attached,specs:remaining,cleanup,receipt,onState});assert.equal(supplied.length,9);assert.deepEqual(supplied.map(row=>row.id).sort(),remaining.map(row=>row.id).sort());attached.positiveWriteEvidence=[...forensic,...supplied];assert.equal(attached.positiveWriteEvidence.length,12);
 // Criteria and the new native queued/cancelled jobs must remain available through main/cold.
 // Recording DELETE's exact registered inverse must restore that same original row before reads.
 attached.fullFamilyReady=true;return require('./P02-native-attached-caller15-20261006.cjs').run({state,lease:attached,onState,updateObservedCheckpoint});
}
module.exports={run,modules};
if(require.main===module){assert.throws(()=>entry.gate({}));console.log(JSON.stringify({selfCheck:true,rootOnly:true,nativeEffects:0,acceptance:false}));}
