'use strict';
const assert=require('node:assert/strict');
function begin(descriptor,humans){
 const fallback=descriptor.sessionResume.expiredNativeFallback,keys=humans.map(row=>row.key).sort();assert.deepEqual(keys,['foreign','operator','viewer']);assert.equal(fallback.standingAuthorized,true);assert.equal(fallback.onlyAfterActualNativeMissingOrExpiry,true);
 for(const value of [fallback.used,fallback.actualCumulative,descriptor.a09Extension.priorActualRetainedCodeFlows])assert(Number.isSafeInteger(value)&&value>=0,'actual_auth_history_required');
 return{priorFallbackFlows:fallback.used,priorCumulative:Math.max(fallback.actualCumulative,descriptor.a09Extension.priorActualRetainedCodeFlows),humans:keys,callbackHumans:[]};
}
function callback(accounting,human,descriptor,receipt){
 assert(accounting.humans.includes(human));assert(!accounting.callbackHumans.includes(human),'duplicate_native_callback');accounting.callbackHumans.push(human);receipt.codeFlows=accounting.callbackHumans.length;
 descriptor.sessionResume.expiredNativeFallback.used=accounting.priorFallbackFlows+receipt.codeFlows;descriptor.sessionResume.expiredNativeFallback.actualCumulative=accounting.priorCumulative+receipt.codeFlows;descriptor.sessionResume.actualNewCodeFlows=receipt.codeFlows;
 receipt.authAccounting={priorCumulative:accounting.priorCumulative,newNativeCallbacks:receipt.codeFlows,actualCumulative:descriptor.sessionResume.expiredNativeFallback.actualCumulative,boundHumansOnly:true};
}
function verify(accounting,receipt,freshRequired){
 assert.deepEqual(receipt.auth.map(row=>row.human).sort(),accounting.humans);assert(receipt.auth.every(row=>row.sessionFromNativeCallback&&(freshRequired?row.codeFlows===1:row.reusedGenuineAuth&&row.codeFlows===0)));assert.equal(receipt.codeFlows,freshRequired?accounting.humans.length:0);assert.equal(accounting.callbackHumans.length,receipt.codeFlows);
 receipt.authAccounting={priorCumulative:accounting.priorCumulative,newNativeCallbacks:receipt.codeFlows,actualCumulative:accounting.priorCumulative+receipt.codeFlows,boundHumansOnly:true};
}
function selfCheck(){
 const descriptor={sessionResume:{expiredNativeFallback:{standingAuthorized:true,onlyAfterActualNativeMissingOrExpiry:true,used:3,actualCumulative:15}},a09Extension:{priorActualRetainedCodeFlows:15}},humans=['operator','viewer','foreign'].map(key=>({key})),receipt={codeFlows:0,auth:[]},accounting=begin(descriptor,humans);
 for(const {key}of humans){callback(accounting,key,descriptor,receipt);receipt.auth.push({human:key,sessionFromNativeCallback:true,codeFlows:1});}verify(accounting,receipt,true);assert.equal(descriptor.sessionResume.expiredNativeFallback.used,6);assert.equal(receipt.authAccounting.actualCumulative,18);assert.throws(()=>callback(accounting,'operator',descriptor,receipt));assert.throws(()=>callback(accounting,'unbound',descriptor,receipt));
 const reuse=begin(descriptor,humans),reused={codeFlows:0,auth:humans.map(({key})=>({human:key,sessionFromNativeCallback:true,reusedGenuineAuth:true,codeFlows:0}))};verify(reuse,reused,false);assert.equal(reused.authAccounting.actualCumulative,18);assert.throws(()=>verify(reuse,reused,true));assert.throws(()=>begin(descriptor,[...humans,humans[0]]));
 const zero=structuredClone(descriptor);zero.sessionResume.expiredNativeFallback.used=0;zero.sessionResume.expiredNativeFallback.actualCumulative=15;const partial=begin(zero,humans),partialReceipt={codeFlows:0};callback(partial,'operator',zero,partialReceipt);assert.equal(partialReceipt.authAccounting.actualCumulative,16);assert.equal(zero.sessionResume.expiredNativeFallback.used,1);const retry=begin(zero,humans),retryReceipt={codeFlows:0};for(const {key}of humans)callback(retry,key,zero,retryReceipt);assert.equal(retryReceipt.authAccounting.actualCumulative,19);assert.equal(zero.sessionResume.expiredNativeFallback.used,4);
 return{passed:true,priorUsedPreserved:true,cumulativeCountNotDoubled:true,reuseAddsZero:true,partialCallbacksRetainedAcrossRetries:true,duplicateAndUnboundCallbacksDenied:true};
}
module.exports={begin,callback,verify,selfCheck};
if(require.main===module)console.log(JSON.stringify(selfCheck()));
