'use strict';
// Actual installed schema preparation; no native owners, networking or authentication.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const contracts=require('@veyviz/contracts'),mqtt=require('./C01-C02-full-mqtt-20261006.cjs');
function check({association,fixture}) {
 const planned=mqtt.fixtureContracts({association,fixture});
 assert.deepEqual(Object.keys(planned.route).sort(),['connectorAgentId','serviceClientId','tenantId']);
 const original=contracts.AiWakeRouteSchema.safeParse(association);assert.equal(original.success,false);assert(original.error.issues.some(x=>x.path[0]==='connectorAgentId'));assert(original.error.issues.some(x=>x.code==='unrecognized_keys'&&x.keys.includes('associationVersion')));
 assert.deepEqual(contracts.parseAiWakeTopic(planned.topic),planned.route);
 const now=Date.now(),notice=contracts.AiWakeNoticeSchema.parse({schemaVersion:'veyviz.ai-wake.v1',noticeId:'C09-schema-control',...planned.route,associationVersion:association.associationVersion,createdAt:new Date(now).toISOString(),expiresAt:new Date(now+1000).toISOString(),kind:'ai.sync.changed',family:'topology'});
 assert.deepEqual(contracts.validateAiWakeNotice({topic:planned.topic,payload:JSON.stringify(notice),currentAssociation:planned.association,nowMs:now}),notice);
 const applied=contracts.AiConfigurationAppliedRequestSchema.parse({...planned.route,associationVersion:association.associationVersion,family:'topology',revision:'config_1',cursor:'C09-schema-control-only',status:'applied'});
 for(const key of ['tenantId','connectorAgentId','serviceClientId','associationVersion'])assert.equal(applied[key],planned.association[key]);
 assert.throws(()=>contracts.validateAiWakeNotice({topic:planned.topic,payload:JSON.stringify({...notice,associationVersion:association.associationVersion+1}),currentAssociation:planned.association,nowMs:now}));
 assert.throws(()=>contracts.validateAiWakeNotice({topic:planned.topic,payload:JSON.stringify({...notice,connectorAgentId:'different-owned-agent'}),currentAssociation:planned.association,nowMs:now}));
 return{actualInstalledSchemas:['AiWakeRoute','AiConnectorAssociation','AiWakeNotice','AiConfigurationAppliedRequest'],originalPayloadRejected:true,routeRoundTrip:true,wrongVersionAndWrongAgentRejected:true,owners:0,auth:0,network:0,familyAccepted:false};
}
async function subscriptionControl(){
 const receipt={cMqtt:{}},saved=[],save=()=>saved.push(JSON.parse(JSON.stringify(receipt.cMqtt))),topic='control/native-topic';
 assert.deepEqual(mqtt.subscriptionOwner().BRIDGE_SUBSCRIPTION_OPTIONS,{resubscribe:false});
 for(const granted of [undefined,[],[{topic,qos:128}],[{topic:'wrong',qos:1}],[{topic,qos:0}]])assert.throws(()=>mqtt.validateGranted(topic,granted));
 await mqtt.subscribe({subscribe(actual,options,callback){assert.equal(actual,topic);assert.deepEqual(options,{qos:1});assert.equal(saved.at(-1).phase,'subscriber-SUBSCRIBE-before');callback(null,[{topic,qos:1}]);}},topic,{receipt,save,timeoutMs:20});assert.equal(saved.at(-1).phase,'subscriber-SUBACK-validated');
 await assert.rejects(mqtt.subscribe({subscribe(){}},topic,{receipt,save,timeoutMs:20}),/C01-native-MQTT-SUBACK/);assert.equal(saved.at(-1).phase,'subscriber-SUBACK-failed');
 const graph=fs.readFileSync(path.join(__dirname,'C01-C02-full-graph-20261006.cjs'),'utf8'),main=fs.readFileSync(path.join(__dirname,'C01-C02-full-main4-20261006.cjs'),'utf8');
 assert(graph.includes('Array.prototype.push.apply(cleanup, inverses); receipt.registeredInverseCount = count; save();'));const cleanup=[];Object.defineProperty(cleanup,'push',{value:(...inverses)=>{const count=Array.prototype.push.apply(cleanup,inverses);save();return count;}});const inverse=()=>{};assert.equal(cleanup.push(inverse),1);assert(Array.isArray(cleanup));assert.equal(cleanup[0],inverse);
 assert(graph.indexOf("phase('native-scope-seed-before')")<graph.indexOf(".seedScope({"));assert(graph.indexOf("phase('owned-Redis-create-before')")<graph.indexOf("assert(docker(['run'"));assert(main.includes('fs.fsyncSync(fd)'));assert(main.includes('prepare({receipt,cleanup,guard,privateState,save})'));
 return{nativeBridgeOptionsReused:true,exactQoS1Required:true,callbackDeadlineAndSavedFailure:true,preEffectFlushControl:true,owners:0,network:0,auth:0,runtimeProof:false};
}
if(require.main===module){const state=JSON.parse(fs.readFileSync(path.join(__dirname,'C01-C02-root-actual08.state.json'),'utf8'));const fixture={scope:{tenantId:state.d21Fixture.scope.tenantId},agent:{id:state.d21Fixture.scope.agentId}};const result=check({association:state.machine.initialAssociation,fixture});const file=require.resolve('@veyviz/contracts');result.compiledContracts={path:file,sha256:crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')};subscriptionControl().then(control=>{result.subscriptionControl=control;const root=path.resolve(__dirname,'../../../../');result.nativeSubscriptionPins=Object.fromEntries(['services/mqtt-bridge/src/mqtt-subscription.ts','services/mqtt-bridge/dist/mqtt-subscription.js'].map(relative=>[relative,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,relative))).digest('hex')]));console.log(JSON.stringify(result));}).catch(error=>{console.error(error.message);process.exitCode=1;});}
module.exports={check,subscriptionControl};
