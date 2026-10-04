'use strict';
const fs = require('node:fs'), path = require('node:path');
const dir = __dirname;
function replaceOnce(text, from, to) { if (text.split(from).length !== 2) throw new Error('fixture_anchor_missing_or_ambiguous'); return text.replace(from,to); }
let main = fs.readFileSync(path.join(dir,'AI06-AI07-native-assignment-final.cjs'),'utf8');
main = replaceOnce(main, "if (process.argv.includes('--transport')) await require('./AI06-AI07-transport-final.cjs').run({", "await require('./AI06-AI07-transport-isolated-worker.cjs').run({");
main = replaceOnce(main,'AI06-AI07-assignment-native-final-${','AI06-AI07-isolated-worker-native-${');
// Original receipt exact214 source/dist records stay pinned. Newly loaded files get normal live custody.
main = replaceOnce(main, 'function custody() {', `const priorPairs = JSON.parse(r.fs.readFileSync(r.path.join(__dirname,
  'AI06-AI07-assignment-native-final-2026-10-03T04-10-22.415Z-4f1edb0b-98bc-4df4-95df-b816a0ad454c.json'), 'utf8')).sourceDistAfter;
function custody() {`);
main = replaceOnce(main, '  return pairs;\n}', `  for (const [source, pair] of Object.entries(pairs)) if (priorPairs[source]) assert.deepEqual(pair, priorPairs[source], 'original native pair changed '+source);
  return pairs;
}`);
fs.writeFileSync(path.join(dir,'AI06-AI07-native-isolated-worker.cjs'),main);
let helper = fs.readFileSync(path.join(dir,'AI06-AI07-transport-final.cjs'),'utf8');
const start = helper.indexOf("  let receivedCursor = '0';"), end = helper.indexOf("  const child = spawn('python.exe'", start);
if (start < 0 || end < 0) throw new Error('worker_block_anchor');
helper = helper.slice(0,start) + `  let receivedCursor = '0'; const pulls = [], relayKey = randomBytes(32), workerStatuses = [], pending = new Map();
  const workerEnvironment = Object.fromEntries(['SystemRoot','WINDIR','PATH','Path','TEMP','TMP'].filter(k => process.env[k]).map(k => [k,process.env[k]]));
  const workerChild = spawn(process.execPath, [r.path.join(__dirname,'AI06-AI07-isolated-worker.cjs')],
    { env:workerEnvironment,stdio:['pipe','pipe','pipe'],windowsHide:true });
  let workerBuffer = '', workerFailure;
  workerChild.stdout.on('data', bytes => { workerBuffer += bytes; let end;
    while ((end=workerBuffer.indexOf('\\n')) >= 0) { const line=workerBuffer.slice(0,end);workerBuffer=workerBuffer.slice(end+1);
      try { const message=JSON.parse(line);workerStatuses.push(message);
        if(message.kind==='pull'){receivedCursor=message.data.receivedCursor;pulls.push(message.data);if(receipt.transport)receipt.transport.receivedCursor=receivedCursor;}
        if(message.kind==='reply'){const job=pending.get(message.id);pending.delete(message.id);message.error?job?.reject(new Error(message.error)):job?.resolve(message.data);}
        if(message.kind==='fatal')workerFailure=message.error;
      }catch{workerFailure='invalid_worker_status';} }
  });
  workerChild.stderr.on('data', () => {workerFailure='worker_stderr';});
  workerChild.on('error',error=>{workerFailure=error.name;});
  cleanup.push(async()=>{if(workerChild.exitCode!==null)return;workerChild.stdin.write(JSON.stringify({operation:'stop'})+'\\n');
    await r.deadline(new Promise(resolve=>workerChild.once('exit',resolve)),'worker_child_stop',8000);});
  assert.notEqual(nativeCertificates.service_client.key,nativeCertificates.device.key);
  workerChild.stdin.write(JSON.stringify({operation:'start',httpsPort,workerCertificate:worker.cert,workerKey:worker.key,
    serverCa:pki.ca,relayKeyHex:relayKey.toString('hex'),association})+'\\n');
  const workerReadyEnd=Date.now()+10000;
  while(!workerStatuses.some(x=>x.kind==='ready')){if(workerFailure||Date.now()>workerReadyEnd)throw new Error(workerFailure||'worker_child_ready_timeout');await new Promise(resolve=>setTimeout(resolve,50));}
  const ready=workerStatuses.find(x=>x.kind==='ready'),relayPort=ready.relayPort;
  assert.equal(ready.connectorCredentialsAbsent,true);assert.equal(ready.secretEnvironmentAbsent,true);
  observe('separate child worker receives only its own certificate/key, server CA and relay key; connector private key is absent',true,
    {workerPid:ready.workerPid,provisionedFields:ready.provisionedFields,secretEnvironmentAbsent:true});
  async function pull(origin){const requestId=r.randomUUID();const answer=new Promise((resolve,reject)=>pending.set(requestId,{resolve,reject}));
    workerChild.stdin.write(JSON.stringify({operation:'poll',id:requestId,origin})+'\\n');return r.deadline(answer,'isolated_worker_poll',10000);}
` + helper.slice(end);
helper = replaceOnce(helper, "if (childFailure) throw new Error(childFailure);", "if (workerFailure || childFailure) throw new Error(workerFailure || childFailure);");
helper = replaceOnce(helper, "  child.stdin.write(JSON.stringify({ operation: 'rotate', association }) + '\\n');", "  workerChild.stdin.write(JSON.stringify({operation:'rotate',association})+'\\n');\n  child.stdin.write(JSON.stringify({ operation: 'rotate', association }) + '\\n');");
helper = replaceOnce(helper, "  const { handleAiWakePublish } = r.product('mqtt-bridge', 'ai-wake-publish.js');", `  const wireCaptures=[],nativeNoticeIds=[];
  const observer=mqtt.connect('mqtts://localhost:'+port,{ca:pki.ca,cert:nativeCertificates.device.certificatePem,
    key:nativeCertificates.device.key,rejectUnauthorized:true,protocolVersion:5,reconnectPeriod:1000,connectTimeout:5000,
    clientId:'owned-passive-'+id.slice(0,8),clean:true});
  observer.on('error',()=>undefined);
  observer.on('message',(receivedTopic,bytes)=>{wireCaptures.push({topic:receivedTopic,utf8:bytes.toString('utf8'),sha256:require('node:crypto').createHash('sha256').update(bytes).digest('hex')});});
  cleanup.push(()=>new Promise(resolve=>observer.end(true,{},resolve)));
  await r.deadline(new Promise(resolve=>observer.once('connect',resolve)),'passive_broker_connect',10000);
  await r.deadline(new Promise((resolve,reject)=>observer.subscribe(topic,{qos:1},(error,grants)=>{
    if(error||grants.some(x=>x.qos>1))reject(error||new Error('passive_subscription_refused'));else resolve();})),'passive_subscription',10000);
  const { handleAiWakePublish } = r.product('mqtt-bridge', 'ai-wake-publish.js');`);
helper = replaceOnce(helper,"await publish(...args); }", "await publish(...args); nativeNoticeIds.push(JSON.parse(args[1]).noticeId); }");
helper = replaceOnce(helper,"  receipt.transport = { receivedCursor, pulls, statuses, mqttErrors, appliedClaim: false };\n  const { createHash }", `  const {AiWakeNoticeSchema}=require('@veyviz/contracts');
  const nativeWire=wireCaptures.filter(row=>nativeNoticeIds.includes(JSON.parse(row.utf8).noticeId));
  assert(nativeWire.length>=2);
  for(const row of nativeWire){const body=AiWakeNoticeSchema.parse(JSON.parse(row.utf8));assert.equal(row.topic,topic);
    for(const secret of [nativeCertificates.device.key,nativeCertificates.service_client.key,relayKey.toString('hex'),bridgeToken])assert(!row.utf8.includes(secret));
    assert(!Object.keys(body).some(key=>/credential|rule|media|url|payload|certificate|private|secret/i.test(key)));}
  assert(workerStatuses.some(x=>x.kind==='relay_payload'&&x.credentialsAbsent));
  observe('passively captured real broker bytes for native publication are strict notice-only metadata; relay body carries no credentials',true,
    {nativeWireCount:nativeWire.length,relayPayloadCount:workerStatuses.filter(x=>x.kind==='relay_payload').length});
  receipt.transport = { receivedCursor, pulls, statuses, mqttErrors, workerStatuses, nativeWire, appliedClaim: false };
  receipt.proofLimits.push('Separate controlled child worker execution receives no connector private key or inherited secret environment. Provisioning coordinator holds both synthetic identities; OS ACL enforcement and installed worker implementation remain outside proof. Actual passive MQTT wire bytes are retained as notice metadata only.');
  const { createHash }`);
fs.writeFileSync(path.join(dir,'AI06-AI07-transport-isolated-worker.cjs'),helper);
