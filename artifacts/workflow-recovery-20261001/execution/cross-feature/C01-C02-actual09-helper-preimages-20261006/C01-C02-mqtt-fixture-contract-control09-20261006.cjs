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
if(require.main===module){const state=JSON.parse(fs.readFileSync(path.join(__dirname,'C01-C02-root-actual08.state.json'),'utf8'));const fixture={scope:{tenantId:state.d21Fixture.scope.tenantId},agent:{id:state.d21Fixture.scope.agentId}};const result=check({association:state.machine.initialAssociation,fixture});const file=require.resolve('@veyviz/contracts');result.compiledContracts={path:file,sha256:crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')};console.log(JSON.stringify(result));}
module.exports={check};
