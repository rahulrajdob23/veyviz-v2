'use strict';
// LP19-only adapter. Original graph/checkpoint helpers and their cleanup oracles stay immutable.
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const graph=require('./LP09-LP10-native-postA09-wire09-graph-20261006.cjs');
const checkpoint=require('./LP09-LP10-native-postA09-oracle03-checkpoint-20261006.cjs');
const digest=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
function guardFallback(cleanup,receipt){
 const matches=cleanup.map((close,index)=>({close,index})).filter(row=>row.close.toString().includes('if(!receipt.independentColdCheckpoint)'));
 assert.equal(matches.length,1,'LP19_exact_original_checkpoint_fallback_required');
 const {close,index}=matches[0];cleanup[index]=async()=>{
  if(receipt.preColdHumanSessionHandoff?.sealSucceeded===true)return;
  return close(); // Original branch still handles the independent-cold checkpoint and early failures.
 };
}
async function start(input){const state=await graph.start(input);guardFallback(input.cleanup,input.receipt);return state;}
async function sealAndCloseMainHumans({state,lease,receipt,coldHumans,adminContext,onState=()=>{}}){
 assert.equal(state.sessions.length,3);assert.equal(coldHumans.length,3);assert(!receipt.preColdHumanSessionHandoff,'LP19_handoff_once');
 for(const row of state.sessions){const captured=coldHumans.find(value=>value.human.key===row.human.key);assert(captured&&captured.callbackProof);assert(Array.isArray(captured.storageState?.cookies)&&Array.isArray(captured.storageState?.origins),'LP19_genuine_storage_capture_before_seal');}
 assert(adminContext&&!state.sessions.some(row=>row.session.context===adminContext),'LP19_admin_context_must_remain_distinct');assert(state.browser.contexts().includes(adminContext),'LP19_live_admin_context_required_for_original_signout');
 const proof={storageCaptured:true,humans:coldHumans.map(row=>({human:row.human.key,storageSHA256:digest(row.storageState)})),sealSucceeded:false,closedHumans:[],mainContextsBefore:state.browser.contexts().length,adminContextRetainedForOriginalSignout:true,maximumMainColdContextOverlap:5};receipt.preColdHumanSessionHandoff=proof;onState();
 const sealed=await checkpoint.sealMain(state,lease,receipt);assert(sealed&&receipt.privateSessionCheckpoint,'LP19_actual_seal_required_before_closure');assert.equal(sealed,receipt.privateSessionCheckpoint,'LP19_current_seal_result_must_be_recorded');
 proof.sealSucceeded=true;proof.checkpoint={sha256:sealed.sha256,bytes:sealed.bytes};proof.sealedAt=new Date().toISOString();onState();
 for(const row of state.sessions){await row.session.context.close();proof.closedHumans.push(row.human.key);onState();}
 assert.equal(proof.closedHumans.length,3);assert(state.browser.contexts().includes(adminContext));assert(!state.sessions.some(row=>state.browser.contexts().includes(row.session.context)));proof.mainContextsAfter=state.browser.contexts().length;assert.equal(proof.mainContextsAfter,1,'LP19_only_live_main_admin_context_before_cold');proof.closedBeforeChildCold=true;onState();return sealed;
}
module.exports={...graph,start,guardFallback,sealAndCloseMainHumans};
