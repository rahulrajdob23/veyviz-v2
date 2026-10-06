'use strict';
const assert=require('node:assert/strict'),privateOwner=require('../analytics/Analytics-A02-ca3e0df5d-session-resume-labels-private-20261005.cjs');
async function sealMain(state,lease,receipt){
 const previous=receipt.privateSessionCheckpoint??lease.currentCheckpoint;for(const{human,session}of state.sessions){const saved=state.input.coldSessions[human.key];assert(saved);saved.storageState=await session.context.storageState();saved.callbackProof=receipt.auth.find(row=>row.human===human.key&&row.codeFlows===1)??saved.callbackProof;assert(saved.callbackProof);}receipt.privateSessionCheckpoint=await privateOwner.seal(state.input,{checkpointReference:previous,actualCodeFlows:receipt.retainedHumanCodeFlows??0});return receipt.privateSessionCheckpoint;
}
async function sealCold({input,sessions,receipt}){
 if(!input.retainedCheckpointInput||!input.currentCheckpoint)return;const retained=input.retainedCheckpointInput;for(const{human,session}of sessions){const saved=retained.coldSessions[human.key];assert(saved);saved.storageState=await session.context.storageState();saved.callbackProof=receipt.auth.find(row=>row.human===human.key&&row.codeFlows===1)??saved.callbackProof;assert(saved.callbackProof);}receipt.privateSessionCheckpoint=await privateOwner.seal(retained,{checkpointReference:input.currentCheckpoint,actualCodeFlows:0});
}
module.exports={sealMain,sealCold};
