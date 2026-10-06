'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const runner=require('./Analytics-A02-ready-three-flow-main-20261005.cjs'),checkpoint=require('./Analytics-A02-ready-private-checkpoint-20261005.cjs');
const descriptor={candidateBinding:{finalized:true},readyThreeFlows:{authorized:true,previouslyConsumed:6,requested:3,used:0,attemptStarted:false},privateSessionCheckpoint:{authorized:true,path:checkpoint.FILE},borrowW06Budget:false,newIdentities:0,passwordResets:0};
const warm={owners:true,mainBrowser:true,coldBrowser:true,currentBson:true,permissionAdditions:42,nativeQueries:23,coldPid:1234,at:new Date().toISOString()};
runner.assertFreshAuthorization(descriptor);runner.assertWarmReady(warm);
let negatives=0;for(const mutate of [d=>d.candidateBinding.finalized=false,d=>d.readyThreeFlows.authorized=false,d=>d.readyThreeFlows.used=1,d=>d.readyThreeFlows.attemptStarted=true,d=>d.privateSessionCheckpoint.path='C:/secure/veyviz-A02-genuine-session-20261005.dpapi']){const d=structuredClone(descriptor);mutate(d);assert.throws(()=>runner.assertFreshAuthorization(d));negatives++;}
for(const mutate of [d=>d.coldBrowser=false,d=>d.nativeQueries=22,d=>d.permissionAdditions=43]){const d={...warm};mutate(d);assert.throws(()=>runner.assertWarmReady(d));negatives++;}
const now=Date.now();checkpoint.assertNativeLifecycle({createdAt:now-1800000,lastSeenAt:now-1800000},now);
// Redis can still retain this row during its 60-second grace; application idle must reject it.
assert.throws(()=>checkpoint.assertNativeLifecycle({createdAt:now-1815000,lastSeenAt:now-1815000},now),/native_application_idle_expired/);negatives++;
assert.throws(()=>checkpoint.assertNativeLifecycle({createdAt:now-9*3600000,lastSeenAt:now},now),/native_absolute_session_expired/);negatives++;
assert.throws(()=>require('./Analytics-A02-candidate-admission-20261005.cjs').admitPins({readyThreeFlows:{authorized:false}},{}),/candidate_three_flows_not_approved/);negatives++;
const code=fs.readFileSync(path.join(__dirname,'Analytics-A02-ready-three-flow-main-20261005.cjs'),'utf8'),stages=['receipt.nativeReadAdmission=','const warmPage=','const coldReady=','receipt.warmReady=','const session=await require(\'./Analytics-A02-ready-native-code-bridge','receipt.privateSessionCheckpoint=await privateOwner.seal','await browser.run({...input','await browser.pipeCold({child,input})'];
let prior=-1;for(const stage of stages){const index=code.indexOf(stage);assert(index>prior,'preparation_callback_checkpoint_browser_cold_order:'+stage);prior=index;}
const result={passed:true,negativeGuards:negatives,orderedStages:stages.length,applicationIdleGraceRegression:true,ownerStarts:0,nativeQueries:0,codeFlows:0,permissionEffects:0};
fs.writeFileSync(path.join(__dirname,'Analytics-A02-ready-flow-guard-test-20261005.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result));
