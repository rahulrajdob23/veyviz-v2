'use strict';
// Reuse the verified MR01 native graph; replace its four readings with one crash/reclaim.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const base = path.join(__dirname, 'MR01-existing-client-native.cjs');
const lines = fs.readFileSync(base, 'utf8').split(/\r?\n/);
const replace = (text, old, next) => { assert(text.includes(old), 'exact retained helper seam: ' + old.slice(0, 70)); return text.replace(old, next); };
let prefix = lines.slice(0, 7).join('\n');
prefix = prefix.replaceAll('workflow_mr01_authority_clone_', 'workflow_mr07_replay_');
prefix = prefix.replaceAll('MR01-existing-client-', 'MR07-owned-native-');
prefix = replace(prefix, "['main','cold'].includes(mode)", "mode==='main'");
prefix = replace(prefix, "const resumePath=process.argv[3];", "const resumePath=undefined;");
prefix = replace(prefix, "const mode=process.argv[2]||'main';", "assert.equal(process.argv[2],'--execute');const mode='main';");
prefix = replace(prefix, "originalDB:original.dbName,", "originalDB:original.dbName,originalIdentityDatabase:retained.identityDatabase,identityDatabase:'workflow_mr07_identity_'+crypto.randomUUID().replaceAll('-',''),MR07HumanUiHeld:true,externalSends:0,");
prefix = replace(prefix, 'let runtime,sender,', 'let pgAdmin,pgSeal,runtime,sender,');
prefix = prefix.replace("'Actual native Alerts workflow outbox is persisted; its dispatcher is not started. Native notifications/storage disabled explicitly; no physical AI inference, MQTT or provider delivery claim.'",
  "'One actual native Alert notification delivery intent/attempt uses explicit AiSensy dry-run; no external sends. Human UI remains held.'");
let setup = lines[7] + '\n' + lines[8] + '\n' + lines[9];
setup = setup.replaceAll('retained.identityDatabase', 'receipt.identityDatabase');
setup = replace(setup, "step('retained-native-client-purpose');", `
step('new-disjoint-identity-database');
assert(secure.FORENSICS_DB_PASSWORD,'existing_isolated_pg_credential_required');process.env.PGPASSWORD=secure.FORENSICS_DB_PASSWORD;process.env.POLICY_AUDIT_DB_PASSWORD=secure.FORENSICS_DB_PASSWORD;
const {Pool}=require('pg');pgAdmin=new Pool({host:'127.0.0.1',port:51470,user:'workflow_forensics',database:'workflow_forensics_root',max:1,connectionTimeoutMillis:4000});
assert.match(receipt.originalIdentityDatabase,/^workflow_[a-z0-9_]+$/);assert.match(receipt.identityDatabase,/^workflow_mr07_identity_[a-f0-9]{32}$/);
pgSeal=async database=>{const pool=new Pool({host:'127.0.0.1',port:51470,user:'workflow_forensics',database,max:1,options:'-c default_transaction_read_only=on'});try{const result={};for(const{tablename}of(await pool.query("select tablename from pg_tables where schemaname='public' order by tablename")).rows){assert.match(tablename,/^[a-z_]+$/);result[tablename]=(await pool.query('select to_jsonb(t) as row from '+tablename+' t order by to_jsonb(t)::text')).rows;}return sha(JSON.stringify(result));}finally{await pool.end();}};
receipt.originalIdentityBeforeSHA=await pgSeal(receipt.originalIdentityDatabase);
await pgAdmin.query('CREATE DATABASE '+receipt.identityDatabase+' TEMPLATE '+receipt.originalIdentityDatabase);receipt.newIdentityDatabaseCreated=true;
step('retained-native-client-purpose');`);
setup = replace(setup, "DEVICE_IDENTITY_DB_USER:'workflow_forensics',", "DEVICE_IDENTITY_DB_USER:'workflow_forensics',DEVICE_IDENTITY_DB_PASSWORD:secure.FORENSICS_DB_PASSWORD,");
setup = replace(setup, "const taxonomy=new c.AlertTypesService(m.types),", `
const Delivery=p('alerts','services/delivery-outbox.service').DeliveryOutboxService;
const jobs=conn.model('MR07DeliveryJob',p('alerts','models/delivery-job.model').DeliveryJobSchema),attempts=conn.model('MR07DeliveryAttempt',p('alerts','models/delivery-attempt.model').DeliveryAttemptSchema);
await Promise.all([jobs.init(),attempts.init()]);const delivery=new Delivery(jobs,attempts);cleanup.push(()=>delivery.onModuleDestroy());
const nativeNotifier=new c.NotificationService(new ConfigService({ALERTS_WHATSAPP_PROVIDER:'aisensy',AISENSY_DRY_RUN:'true',AISENSY_API_CAMPAIGN_KEY:'mr07-local-dry-run-placeholder',AISENSY_API_BASE_URL:'http://127.0.0.1:9',ALERTS_EMAIL_ENABLED:'false',ATTACH_IMAGE:'false'}),delivery);
await m.types.updateMany({tenantId:receipt.tenantId,key:{$in:sourceConfig.rules.map(rule=>rule.alertTypeKey)}},{$set:{notifications:{whatsapp:['+10000000000'],email:[]}}});
const taxonomy=new c.AlertTypesService(m.types),`);
setup = replace(setup, "new c.NotificationService(new ConfigService({ALERTS_EMAIL_ENABLED:'false',ALERTS_TWILIO_ENABLED:'false',WHATSAPP_PROVIDER:'disabled'}))", 'nativeNotifier');
let phase = `
step('MR07-native-crash-before-ack');
const sameIds=await require('./MR07-crash-phase-20261006.cjs').run({conn,m,config,receipt,r,server,worker,httpPort,alertsPort,cleanup,save});
check('actual-native-durable-crash-reclaim-duplicate-and-one-notification',receipt.replay);
step('MR07-independent-native-cold');
const cold=require('node:child_process').fork(path.join(__dirname,'MR07-independent-cold-20261006.cjs'),['--execute'],{windowsHide:true,execArgv:['--max-old-space-size=96'],stdio:['ignore','pipe','pipe','ipc']});let coldOut='',coldErr='';cold.stdout.on('data',bytes=>coldOut+=bytes);cold.stderr.on('data',bytes=>coldErr+=bytes);cold.send(sameIds);const coldExit=await new Promise((resolve,reject)=>{cold.once('error',reject);cold.once('close',(code,signal)=>resolve({code,signal}));});receipt.independentCold={...coldExit,stdoutBytes:Buffer.byteLength(coldOut),stderrBytes:Buffer.byteLength(coldErr),stdoutSHA256:sha(coldOut),stderrSHA256:sha(coldErr),sameIds};for(const line of coldOut.split('\\n'))try{const row=JSON.parse(line);if(row.artifact)receipt.independentCold.receipt=path.basename(row.artifact);}catch{}assert.equal(coldExit.code,0);assert.equal(coldExit.signal,null);check('independent-process-same-owner-api-notification-ids',receipt.independentCold);
step('native-scope-and-capability-restoration');await iam.deleteBinding(binding.id,receipt.tenantId,'owned-MR07-fixture-operator');bindingRemoved=true;await iam.deleteRole(role.id,receipt.tenantId,'owned-MR07-fixture-operator');roleRemoved=true;await authority.serviceClientUpdate(receipt.tenantId,worker.clientId,{requestedPurposes:registryBefore[0].requestedPurposes},'owned-MR07-fixture-operator');purposeApplied=false;
`;
phase = replace(phase, "let coldOut='',coldErr='';", "cleanup.push(()=>{if(cold.exitCode===null&&cold.signalCode===null)cold.kill('SIGKILL');});let coldOut='',coldErr='';");
phase = replace(phase, "const coldExit=await new Promise((resolve,reject)=>{cold.once('error',reject);cold.once('close',(code,signal)=>resolve({code,signal}));});", "const coldExit=await r.deadline(new Promise((resolve,reject)=>{cold.once('error',reject);cold.once('close',(code,signal)=>resolve({code,signal}));}),'MR07-independent-cold',25000);");
let suffix = lines[11].slice(lines[11].indexOf("step('final-whole-and-custody')"));
assert(suffix.startsWith("step('final-whole-and-custody')"));
suffix = suffix.replaceAll('MR01-existing-client-', 'MR07-owned-native-');
suffix = suffix.replaceAll('message:e.message', "message:String(e.message).split('\\n')[0].slice(0,400)");
suffix = replace(suffix, "firstLine:String(e.stack??'').split('\\n')[0]", "firstLine:String(e.stack??'').split('\\n')[0],location:String(e.stack??'').split('\\n').find(line=>line.includes('MR07-')&&line.includes(' at '))?.trim().slice(0,400)");
suffix = replace(suffix, "for(const conn of conns)await conn.close();", "if(conns[0]){receipt.originalAfterSHA=sha(raw(await snapshot(conns[0])));assert.equal(receipt.originalAfterSHA,receipt.originalBeforeSHA);}for(const conn of conns)await conn.close();");
suffix = replace(suffix, "await identityDb?.onModuleDestroy();", `await identityDb?.onModuleDestroy();
try{if(pgSeal){receipt.originalIdentityAfterSHA=await pgSeal(receipt.originalIdentityDatabase);assert.equal(receipt.originalIdentityAfterSHA,receipt.originalIdentityBeforeSHA);}if(receipt.newIdentityDatabaseCreated){await pgAdmin.query('DROP DATABASE '+receipt.identityDatabase);receipt.newIdentityDatabaseDropped=true;}}catch(error){receipt.originalIdentityOrCleanupError={name:error.name,code:error.code};receipt.completed=false;process.exitCode=1;}finally{await pgAdmin?.end();}
receipt.retainedOwnedMongoForHumanTail=true;receipt.familyAccepted=false;receipt.MR07HumanUiHeld=true;`);
const admission = `
const freshFreeMiB=Number(require('node:child_process').execFileSync('powershell.exe',['-NoProfile','-Command','[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)'],{encoding:'utf8',windowsHide:true,timeout:10000}).trim());assert(freshFreeMiB>=1536,'MR07_fresh_1536MiB_admission_required');receipt.hostFreeMiB=freshFreeMiB;
`;
prefix = replace(prefix, "try{assert(old.status", 'try{' + admission + 'assert(old.status');
const target = path.join(__dirname, 'MR07-owned-native-main-20261006.cjs');
fs.writeFileSync(target, prefix + '\n' + setup + '\n' + phase + '\n' + suffix);
console.log(JSON.stringify({ prepared: true, target, retainedGraphSource: base, nativeRuntimeCalls: 0 }));
