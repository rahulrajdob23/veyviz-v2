const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const base='artifacts/workflow-recovery-20261001/execution/',name='AI06-AI07-isolated-worker-native-2026-10-03T04-29-27.220Z-bf46a98d-871b-4953-adf8-bc6d7ff794bc.json';
const sha=x=>crypto.createHash('sha256').update(x).digest('hex'),read=f=>JSON.parse(fs.readFileSync(base+f));
const native=read('ai-sync/'+name),cold=read('ai-sync/AI06-AI07-isolated-worker-independent-cold-2026-10-03T04-34-19.649Z-bf46a98d-871b-4953-adf8-bc6d7ff794bc.json');
assert.equal(native.status,'passed');assert.equal(native.checks.length,23);assert(native.checks.every(x=>x.passed));assert(native.closedAt);assert.deepEqual(native.cleanupErrors,[]);
assert.deepEqual(native.sourceDistBefore,native.sourceDistAfter);assert.equal(Object.keys(native.sourceDistAfter).length,214);
for(const [source,pair]of Object.entries(native.sourceDistAfter)) {assert.equal(sha(fs.readFileSync(source)),pair.sourceSha256,source);assert.equal(sha(fs.readFileSync(pair.dist)),pair.distSha256,pair.dist);}
assert.deepEqual(native.brokerPreservationBefore,native.brokerPreservationAfter);
assert.equal(cold.status,'passed');assert.equal(cold.priorReceipt,name);assert.equal(cold.priorSha256,sha(fs.readFileSync(base+'ai-sync/'+name)));assert.equal(cold.checks.length,10);assert(cold.checks.every(x=>x.passed));
const {AiWakeNoticeSchema,buildAiWakeTopic}=require(path.resolve('libs/contracts/dist/ai-wakeup-v1.js'));
assert.equal(native.transport.receivedCursor,'4');assert.equal(native.transport.appliedClaim,false);assert.equal(native.transport.nativeWire.length,2);
for(const wire of native.transport.nativeWire) {
 assert.equal(sha(wire.utf8),wire.sha256);const notice=AiWakeNoticeSchema.parse(JSON.parse(wire.utf8));
 assert.deepEqual(Object.keys(notice).sort(),['associationVersion','connectorAgentId','createdAt','expiresAt','family','kind','noticeId','schemaVersion','serviceClientId','tenantId'].sort());
 assert.equal(notice.tenantId,native.tenantId);assert.equal(wire.topic,buildAiWakeTopic({tenantId:notice.tenantId,connectorAgentId:notice.connectorAgentId,serviceClientId:notice.serviceClientId}));
}
assert.deepEqual(native.transport.nativeWire.map(x=>JSON.parse(x.utf8).associationVersion),[1,2]);
const child=native.checks.find(x=>x.name.startsWith('separate child worker'));assert(child?.passed);assert.equal(child.data.secretEnvironmentAbsent,true);
assert.deepEqual(child.data.provisionedFields.sort(),['association','httpsPort','relayKeyHex','serverCa','workerCertificate','workerKey'].sort());
const relay=native.transport.workerStatuses.filter(x=>x.kind==='relay_payload');assert.equal(relay.length,9);
for(const row of relay){assert.equal(row.credentialsAbsent,true);assert.deepEqual(row.fields.sort(),['association','createdAt','mqttReady','nonce','schemaVersion'].sort());}
const proof={capturedAt:new Date().toISOString(),status:'passed',receipt:name,receiptSha256:sha(fs.readFileSync(base+'ai-sync/'+name)),checks:23,sourcePairs:214,rootFreshColdChecks:10,coldReceipt:path.basename('AI06-AI07-isolated-worker-independent-cold-2026-10-03T04-34-19.649Z-bf46a98d-871b-4953-adf8-bc6d7ff794bc.json'),capturedNativeNotices:2,distinctChildWorker:true,receivedCursor:'4',qualification:'Literal AI06/AI07 local broker/connector/worker transport sequences only. Actual native owner and installed connector transport with separate synthetic worker child. Initial provisioning/ACL inputs controlled; installed lifecycle/OS ACL, Applied/model inference and deployment unclaimed. Root independently reran cold reader against four whole Mongo/five whole PostgreSQL datasets. Early inherited No MQTT sentence is superseded only by later explicit actual transport proof; original receipts remain immutable.'};
fs.writeFileSync(base+'baseline/AI06-AI07-final-independent-verification.json',JSON.stringify(proof,null,2)+'\n');console.log('AI06/AI07 root audit:23 native,214 pairs,10 fresh cold,2 actual wire notices,9 credential-free relay envelopes');
