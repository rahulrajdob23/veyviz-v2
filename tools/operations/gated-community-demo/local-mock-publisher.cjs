'use strict';

// External, explicitly simulated publisher. Admin credentials never enter this process.
const crypto = require('node:crypto');
const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

const LABEL = 'SIMULATED LOCAL FEED';
const POSITIVE_DEMO_TICKS = 6;
const TARGET = Object.freeze({tenantId:'gated-community',siteId:'aluva-ekm',registryId:'kgf-studio-cam-05',cameraId:'cam-05',agentId:'kgf-studio',zoneId:'kgf-studio-entrance'});
const sha = value => crypto.createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
class PublisherError extends Error {
  constructor(code, retryable = false) { super(code); this.code = code; this.retryable = retryable; }
}
const fail = code => { throw new PublisherError(code); };
const instant = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const identifier = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);

function validateConfig(config) {
  if (!config || typeof config !== 'object') fail('config_invalid');
  for (const [name,value] of Object.entries(TARGET)) if (config[name] !== value) fail('scope_changed');
  for (const name of ['publisherId','publisherGeneration','doorId']) if (!identifier(config[name])) fail('source_identity_invalid');
  if (config.sourceStream !== `tenant:${config.tenantId}:publisher:${config.redis?.username}:analytics:footfall`) fail('source_stream_invalid');
  if (!config.redis || !identifier(config.redis.username) || config.redis.db !== 0 ||
      !Number.isInteger(config.redis.port) || config.redis.port < 1 || config.redis.port > 65535 ||
      config.redis.host !== 'veyviz-staging-redis-publisher.tail4507f4.ts.net') fail('redis_target_invalid');
  let endpoint; try { endpoint = new URL(config.httpsEndpoint); } catch { fail('https_target_invalid'); }
  if (endpoint.protocol !== 'https:' || endpoint.hostname !== 'ingest-staging.veyviz.com' || endpoint.port ||
      endpoint.pathname !== '/ingest-api/api/topology/measurement-frames/v2' || endpoint.search || endpoint.hash || endpoint.username || endpoint.password) fail('https_target_invalid');
  for (const file of [config.certificatePath,config.encryptedKeyPath,config.keyPassphraseDpapiPath,
    config.redis.passwordDpapiPath,config.redis.caCertificatePath,config.projectionPath,config.statePath]) {
    if (typeof file !== 'string' || !path.win32.isAbsolute(file) || !/^C:[\\/]secure[\\/]/i.test(file) || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(file)) fail('protected_path_required');
  }
  if (!instant(config.startAt) || !Number.isSafeInteger(config.openingBalance) || config.openingBalance < 0 ||
      (config.intervalSeconds !== undefined && config.intervalSeconds !== 10) ||
      (config.expiresAt !== undefined && !instant(config.expiresAt))) fail('time_policy_invalid');
  return config;
}

function validateProjection(config, projection) {
  for (const name of ['tenantId','siteId','registryId','cameraId']) if (projection?.[name] !== config[name]) fail('projection_scope_changed');
  if (!Number.isSafeInteger(projection.calibrationVersion) || projection.calibrationVersion < 1 ||
      !Number.isSafeInteger(projection.projectionSeq) || projection.projectionSeq < 1 ||
      !Array.isArray(projection.bindings) || !Array.isArray(projection.rules) || projection.rules.some(rule => rule.enabled)) fail('projection_not_count_only');
  const matches = projection.bindings.filter(binding => binding.enabled && binding.currentAnalyticsEnabled && binding.historyAnalyticsEnabled &&
    binding.measurementKind === 'occupancy' && binding.objectClass === 'person' && binding.intent === 'count_zone');
  if (matches.length !== 1) fail('occupancy_binding_ambiguous');
  const binding = matches[0];
  for (const name of ['tenantId','siteId','registryId','cameraId']) if (binding[name] !== config[name]) fail('binding_scope_changed');
  if (binding.calibrationVersion !== projection.calibrationVersion || !identifier(binding.geometryId) ||
      !identifier(binding.measurementBindingId) || !identifier(binding.bindingRevisionId) ||
      !/^sha256:[a-f0-9]{64}$/.test(binding.bindingHash || '')) fail('binding_revision_invalid');
  return binding;
}

function identity(config) {
  return sha([config.tenantId,config.siteId,config.registryId,config.publisherId,config.publisherGeneration,config.sourceStream,config.doorId,config.startAt,config.openingBalance]);
}
function initialState(config, projection, now = Date.now()) {
  if (Date.parse(config.startAt) > now) fail('baseline_in_future');
  return {schemaVersion:1,identity:identity(config),projectionHash:sha(projection),sequence:0,measurementSequence:0,balance:config.openingBalance,
    processedFrom:config.startAt,lastCompleteThrough:config.startAt,unknownIntervals:[],pending:null,
    expiresAt:new Date(Math.min(Date.parse(config.startAt) + 24 * 60 * 60 * 1000,config.expiresAt ? Date.parse(config.expiresAt) : Infinity)).toISOString()};
}
function validateState(config, projection, state) {
  if (state?.schemaVersion !== 1 || state.identity !== identity(config) || state.projectionHash !== sha(projection) ||
      state.processedFrom !== config.startAt || !Number.isSafeInteger(state.sequence) || state.sequence < 0 ||
      !Number.isSafeInteger(state.balance) || state.balance < 0 || !instant(state.lastCompleteThrough) ||
      !instant(state.expiresAt) || !Array.isArray(state.unknownIntervals)) fail('durable_state_changed');
  if (state.measurementSequence !== undefined && (!Number.isSafeInteger(state.measurementSequence) || state.measurementSequence < state.sequence)) fail('measurement_sequence_invalid');
  if (state.recoveryHistory !== undefined && (!Array.isArray(state.recoveryHistory) || state.recoveryHistory.length > 32)) fail('recovery_history_invalid');
  if (state.pending && (state.pending.sequence !== state.sequence + 1 || !Number.isSafeInteger(state.pending.frame?.sequence) ||
      state.pending.frame?.eventId !== `${sourceInstance(config)}:occupancy:${state.pending.frame?.sequence}` ||
      state.pending.footfall?.data?.[0]?.observationSequence !== state.pending.sequence ||
      state.pending.footfall?.data?.[0]?.sourceEventId !== `${sourceInstance(config)}:crossing:${state.pending.sequence}` ||
      state.pending.payloadHash !== sha([state.pending.frame,state.pending.footfall]))) fail('pending_state_changed');
  if (state.pending?.recoveryFrames) {
    if (!Array.isArray(state.pending.recoveryFrames) || state.pending.recoveryFrames.length > 8) fail('recovery_state_changed');
    let prior=state.pending.frame.sequence;
    for (const recovery of state.pending.recoveryFrames) {
      if (!recovery.frame || recovery.payloadHash !== sha(recovery.frame) || recovery.frame.sequence <= prior ||
          recovery.frame.eventId !== `${sourceInstance(config)}:occupancy:${recovery.frame.sequence}` ||
          recovery.frame.sourceInstanceId !== state.pending.frame.sourceInstanceId ||
          recovery.frame.observations?.[0]?.occupancy !== state.pending.value ||
          recovery.frame.projectionSeq !== state.pending.frame.projectionSeq ||
          !Number.isSafeInteger(state.measurementSequence) || state.measurementSequence < recovery.frame.sequence) fail('recovery_state_changed');
      prior=recovery.frame.sequence;
    }
  }
  return state;
}
function sourceInstance(config) { return `simulated-${sha([config.publisherId,config.publisherGeneration]).slice(0,32)}`; }
function addGap(state, from, to) {
  if (Date.parse(from) >= Date.parse(to)) return;
  const last = state.unknownIntervals.at(-1);
  if (last && Date.parse(last.toExclusive) >= Date.parse(from)) last.toExclusive = to;
  else state.unknownIntervals.push({fromInclusive:from,toExclusive:to});
  if (state.unknownIntervals.length > 64) fail('source_gaps_require_new_approved_generation');
}
function prepareTick(config, projection, state, now = Date.now(), draws) {
  validateState(config,projection,state);
  if (state.pending) return state.pending;
  if (now >= Date.parse(state.expiresAt)) fail('publisher_expired');
  if (now <= Date.parse(state.lastCompleteThrough)) fail('clock_not_advanced');
  const binding = validateProjection(config,projection);
  const sequence = state.sequence + 1;
  const measurementSequence = (state.measurementSequence ?? state.sequence) + 1;
  if (!Number.isSafeInteger(measurementSequence)) fail('measurement_sequence_invalid');
  const entries = draws?.entries ?? crypto.randomInt(0,5);
  const exits = draws?.exits ?? crypto.randomInt(0,Math.min(state.balance + entries,4) + 1);
  if (!Number.isSafeInteger(entries) || entries < 0 || !Number.isSafeInteger(exits) || exits < 0 || exits > state.balance + entries) fail('mock_sample_invalid');
  const value = state.balance + entries - exits;
  const through = new Date(now).toISOString();
  const observedAt = new Date(now - 1).toISOString();
  // Virtual events exist only when generated; delayed delivery loses no input. main records restart gaps.
  const eventId = `${sourceInstance(config)}:crossing:${sequence}`;
  const frame = {schemaVersion:2,eventId:`${sourceInstance(config)}:occupancy:${measurementSequence}`,sourceInstanceId:sourceInstance(config),
    sequence:measurementSequence,occurredAt:observedAt,emittedAt:through,tenantId:config.tenantId,registryId:config.registryId,
    calibrationVersion:projection.calibrationVersion,projectionSeq:projection.projectionSeq,ruleTargets:[],deliveryMode:'replay',
    observations:[{geometryId:binding.geometryId,measurementBindingId:binding.measurementBindingId,bindingRevisionId:binding.bindingRevisionId,
      bindingHash:binding.bindingHash,objectClass:'person',measurementKind:'occupancy',occupancy:value}]};
  const footfall = {kind:'footfall_data',tenant_id:config.tenantId,camera_id:config.cameraId,agent_id:config.agentId,
    ...(config.zoneId ? {zone_id:config.zoneId} : {}),ts:now - 1,timestamp:observedAt,sourceSystem:LABEL,physicalCameraMeasurements:false,
    data:[{line_entrance_id:config.doorId,name:LABEL,in:entries,out:exits,is_mall_entry:true,is_floor_entry:false,is_passage:false,is_stall_entry:false,
      sourceEventId:eventId,observationSequence:sequence,progress:{processedFrom:state.processedFrom,completeThrough:through,
        unknownIntervals:structuredClone(state.unknownIntervals)}}]};
  state.pending = {sequence,value,entries,exits,through,frame,footfall,payloadHash:sha([frame,footfall]),frameAcknowledged:false,redisAcknowledged:false};
  state.measurementSequence=measurementSequence;
  return state.pending;
}
function preparePositiveZeroHoldTick(config,projection,state,now,positiveAcknowledgements) {
  const positive = positiveAcknowledgements < POSITIVE_DEMO_TICKS;
  return prepareTick(config,projection,state,now,{entries:positive && state.balance===0?1:0,exits:positive?0:state.balance});
}
function publishingIntervalMs(config,binding) {
  const freshness=binding.freshnessThresholdSeconds;
  if(!Number.isSafeInteger(freshness) || freshness<1 || freshness>86400) fail('binding_freshness_invalid');
  return Math.min((config.intervalSeconds ?? 10)*1000,freshness*500);
}
const staleMeasurement = error => ['measurement_stale_replay','measurement_replay_too_old'].includes(error?.code);
function prepareRecoveryFrame(config,projection,state,now=Date.now()) {
  validateState(config,projection,state);
  const pending=state.pending;
  if (!pending || pending.frameAcknowledged) fail('recovery_not_required');
  if (now >= Date.parse(state.expiresAt)) fail('publisher_expired');
  const frames=pending.recoveryFrames ?? [];
  if (frames.length >= 8 || (state.recoveryHistory?.length ?? 0) >= 32) fail('recovery_review_required');
  const previous=frames.at(-1)?.frame ?? pending.frame;
  if (now <= Date.parse(previous.emittedAt)) fail('clock_not_advanced');
  const sequence=Math.max(state.measurementSequence ?? state.sequence,previous.sequence)+1;
  if (!Number.isSafeInteger(sequence)) fail('measurement_sequence_invalid');
  const frame={...structuredClone(pending.frame),eventId:`${sourceInstance(config)}:occupancy:${sequence}`,sequence,
    occurredAt:new Date(now-1).toISOString(),emittedAt:new Date(now).toISOString()};
  // The original frame/crossing and their hash remain immutable. This is a new simulated
  // gauge, not another crossing or an assertion that the unobserved interval was complete.
  frames.push({frame,payloadHash:sha(frame)});
  pending.recoveryFrames=frames;state.measurementSequence=sequence;
  return frame;
}
async function deliverPending(state, persist, transports, recoveryOptions) {
  const pending = state.pending;
  if (!pending) fail('pending_event_missing');
  while (!pending.frameAcknowledged) {
    const replacement=pending.recoveryFrames?.at(-1);
    // A persisted terminal stale outcome must never be retried unchanged forever.
    if (replacement?.rejectedAsStale || (!replacement && pending.originalFrameRejectedAsStale)) {
      if (!recoveryOptions) fail('recovery_context_required');
      prepareRecoveryFrame(recoveryOptions.config,recoveryOptions.projection,state,recoveryOptions.now?.() ?? Date.now());
      persist(state);
      continue;
    }
    const frame=replacement?.frame ?? pending.frame;
    try { await transports.measurement(frame); }
    catch (error) {
      if (!staleMeasurement(error) || !recoveryOptions) throw error;
      if (replacement) replacement.rejectedAsStale=error.code;
      else pending.originalFrameRejectedAsStale=error.code;
      persist(state);continue;
    }
    pending.frameAcknowledged=true;pending.acknowledgedFrameEventId=frame.eventId;
    state.measurementSequence=Math.max(state.measurementSequence ?? state.sequence,frame.sequence);
    persist(state);
  }
  if (!pending.redisAcknowledged) { await transports.crossing(pending.footfall); pending.redisAcknowledged = true; persist(state); }
  if (pending.recoveryFrames?.length) {
    if ((state.recoveryHistory?.length ?? 0) >= 32) fail('recovery_review_required');
    state.recoveryHistory ??= [];
    state.recoveryHistory.push(structuredClone(pending));
  }
  state.sequence = pending.sequence; state.balance = pending.value; state.lastCompleteThrough = pending.through; state.pending = null;
  persist(state);
  return pending;
}
async function deliverWithRetryCycles(state,persist,transports,recoveryOptions,control) {
  let cycle=0;
  while (!control.stopped() && control.now()<Date.parse(state.expiresAt)) {
    cycle++;
    for (let attempt=0;attempt<5;attempt++) {
      if (control.stopped() || control.now()>=Date.parse(state.expiresAt)) return null;
      try { return await deliverPending(state,persist,transports,recoveryOptions); }
      catch(error) {
        const safe=classifyFailure(error);
        if (!safe.retryable) throw safe;
        if (attempt===0 || attempt===4) control.log?.('local-mock-retry',{
          sequence:state.pending.sequence,cycle,attempt:attempt+1,reason:safe.code,pendingRetained:true});
        const delay=attempt===4?30000:Math.min(1000*2**attempt,10000);
        if (attempt===4) control.log?.('local-mock-wait',{sequence:state.pending.sequence,cycle,delayMs:delay,pendingRetained:true});
        await control.sleep(Math.max(0,Math.min(delay,Date.parse(state.expiresAt)-control.now())));
      }
    }
  }
  return null;
}
function crossingAssignment(config) {
  return {tenantId:config.tenantId,publisherId:config.publisherId,publisherGeneration:config.publisherGeneration,sourceStream:config.sourceStream,
    canonicalCameraId:config.registryId,itemKey:config.doorId,boundaryId:config.doorId,allowedContractVersions:[2]};
}

function readDpapi(file) {
  if (process.platform !== 'win32') fail('windows_dpapi_required');
  const literal = file.replaceAll("'","''");
  const script = `$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$b=[IO.File]::ReadAllBytes('${literal}');$c=[Security.Cryptography.ProtectedData]::Unprotect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);[Console]::OpenStandardOutput().Write($c,0,$c.Length)`;
  try { return execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,stdio:['ignore','pipe','pipe'],timeout:10000}); }
  catch { return fail('protected_secret_unavailable'); }
}
function persistenceFailure(stage,error) {
  const codes=['EACCES','EBUSY','EPERM','ENOSPC','EDQUOT','EROFS','ENOENT','EIO','EMFILE','ENFILE'];
  return new PublisherError(`state_${stage}_${codes.includes(error?.code)?error.code.toLowerCase():'failed'}`);
}
function writeState(file,state,options={}) {
  const io=options.fs ?? fs,platform=options.platform ?? process.platform;
  const sleep=options.sleep ?? (milliseconds=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,milliseconds));
  try { io.mkdirSync(path.dirname(file),{recursive:true}); }
  catch(error) { throw persistenceFailure('directory',error); }
  const temporary = `${file}.tmp`;
  try { io.writeFileSync(temporary,JSON.stringify(state,null,2),{mode:0o600}); }
  catch(error) { throw persistenceFailure('write',error); }
  // Windows readers/security scanners can temporarily deny replacement. Retain the
  // exact prepared WAL and retry only rename; never delete the committed state first.
  for(let attempt=0;attempt<8;attempt++) {
    try { io.renameSync(temporary,file);return; }
    catch(error) {
      if(platform!=='win32' || !['EPERM','EACCES','EBUSY'].includes(error?.code) || attempt===7) throw persistenceFailure('rename',error);
      sleep(Math.min(25*2**attempt,250));
    }
  }
}
function classifyFailure(error) {
  if (error instanceof PublisherError) return error;
  if (/WRONGPASS|NOAUTH|NOPERM/i.test(String(error?.message || ''))) return new PublisherError('publisher_authorization_rejected');
  if (['ETIMEDOUT','ECONNRESET','ECONNREFUSED','EPIPE','EAI_AGAIN','ENOTFOUND'].includes(error?.code)) return new PublisherError('transport_interrupted',true);
  if (['Command timed out','Connection is closed.'].includes(error?.message)) return new PublisherError('redis_transport_interrupted',true);
  return new PublisherError('publisher_transport_failed');
}
function validateMeasurementReply(frame,reply) {
  const reasons=['schema_invalid','tenant_mismatch','calibration_unknown','clock_skew_too_large','replay_too_old','configuration_unavailable',
    'configuration_stale','execution_correlation_missing','binding_revision_mismatch','binding_unknown','binding_disabled',
    'capability_disabled','stale_replay','source_handover_required','unsupported_evidence'];
  if (reply?.data?.eventId !== frame.eventId) fail('measurement_owner_rejected');
  if (reply?.data?.reason) fail(reasons.includes(reply.data.reason)?`measurement_${reply.data.reason}`:'measurement_owner_rejected');
  if (!['accepted','duplicate'].includes(reply?.data?.result)) fail('measurement_owner_rejected');
}
function measurementRequest(config, credentials, frame) {
  const body = Buffer.from(JSON.stringify(frame));
  return new Promise((resolve,reject) => {
    const request = https.request(config.httpsEndpoint,{method:'POST',cert:credentials.cert,key:credentials.key,passphrase:credentials.passphrase,
      rejectUnauthorized:true,minVersion:'TLSv1.2',headers:{'content-type':'application/json','content-length':body.length}},response => {
      const chunks=[]; let length=0;
      response.on('data',chunk=>{length+=chunk.length;if(length>65536){response.destroy();reject(new PublisherError('measurement_response_invalid'));}else chunks.push(chunk);});
      response.on('error',reject);
      response.on('end',()=>{
        const status=response.statusCode;
        if ([401,403].includes(status)) return reject(new PublisherError('measurement_authorization_rejected'));
        if (status>=500 || status===429) return reject(new PublisherError('measurement_temporarily_unavailable',true));
        if (status<200 || status>=300) return reject(new PublisherError('measurement_http_rejected'));
        let reply; try { reply=JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return reject(new PublisherError('measurement_response_invalid')); }
        try { validateMeasurementReply(frame,reply); } catch(error) { return reject(error); }
        resolve();
      });
    });
    request.setTimeout(20000,()=>request.destroy(new PublisherError('measurement_timeout',true)));
    request.on('error',reject);request.end(body);
  });
}
function acquireLock(file) {
  try { const fd=fs.openSync(file,'wx',0o600);fs.writeFileSync(fd,String(process.pid));fs.closeSync(fd); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const pid=Number(fs.readFileSync(file,'utf8'));
    if (!Number.isInteger(pid) || pid<1) fail('publisher_lock_invalid');
    try { process.kill(pid,0); fail('publisher_already_running'); }
    catch (probe) { if (probe.code !== 'ESRCH') throw probe; }
    fs.unlinkSync(file); return acquireLock(file);
  }
  return ()=>{if(fs.existsSync(file)&&fs.readFileSync(file,'utf8')===String(process.pid))fs.unlinkSync(file);};
}

async function main() {
  const index=process.argv.indexOf('--config');
  if(index<0 || !process.argv[index+1]) fail('config_argument_required');
  const config=validateConfig(JSON.parse(fs.readFileSync(process.argv[index+1],'utf8')));
  const projection=JSON.parse(fs.readFileSync(config.projectionPath,'utf8')); const binding=validateProjection(config,projection);
  if(process.argv.includes('--print-crossing-assignment')) { console.log(JSON.stringify(crossingAssignment(config),null,2));return; }
  const zeroAndStop=process.argv.includes('--zero-and-stop');
  const positiveZeroHold=process.argv.includes('--positive-zero-hold');
  if(zeroAndStop && positiveZeroHold) fail('scenario_arguments_invalid');
  const intervalMs=publishingIntervalMs(config,binding);
  const cert=fs.readFileSync(config.certificatePath),key=fs.readFileSync(config.encryptedKeyPath);
  if(!key.toString('utf8').includes('BEGIN ENCRYPTED PRIVATE KEY')) fail('encrypted_private_key_required');
  const certificate=new crypto.X509Certificate(cert);
  const passphrase=readDpapi(config.keyPassphraseDpapiPath).toString('utf8');
  const password=readDpapi(config.redis.passwordDpapiPath).toString('utf8');
  const credentials={cert,key,passphrase};
  const Redis=require(process.env.VEYVIZ_MOCK_IOREDIS_MODULE || 'ioredis');
  const redis=new Redis({host:config.redis.host,port:config.redis.port,username:config.redis.username,password,db:config.redis.db,
    tls:{servername:config.redis.host,ca:fs.readFileSync(config.redis.caCertificatePath),rejectUnauthorized:true,minVersion:'TLSv1.2'},
    lazyConnect:true,enableOfflineQueue:false,retryStrategy:null,maxRetriesPerRequest:1,connectTimeout:15000,commandTimeout:20000});
  redis.on('error',()=>{});
  fs.mkdirSync(path.dirname(config.statePath),{recursive:true});
  const release=acquireLock(config.statePath+'.lock');
  const resumed=fs.existsSync(config.statePath);
  let state=resumed?validateState(config,projection,JSON.parse(fs.readFileSync(config.statePath,'utf8'))):initialState(config,projection);
  state.expiresAt=new Date(Math.min(Date.parse(state.expiresAt),Date.parse(certificate.validTo))).toISOString();
  if(resumed) addGap(state,state.pending?.through || state.lastCompleteThrough,new Date().toISOString());
  writeState(config.statePath,state);
  let stopped=false,zeroComplete=false,positiveAcknowledgements=0;process.on('SIGINT',()=>{stopped=true;});process.on('SIGTERM',()=>{stopped=true;});
  const log=(kind,detail={})=>console.log(JSON.stringify({kind,label:LABEL,tenantId:config.tenantId,siteId:config.siteId,registryId:config.registryId,physicalCameraMeasurements:false,...detail}));
  try {
    log('local-mock-started',{sequence:state.sequence,resumed,expiresAt:state.expiresAt,intervalMs,
      scenario:positiveZeroHold?'positive-zero-hold':zeroAndStop?'zero-and-stop':'normal'});
    while(!stopped && Date.now()<Date.parse(state.expiresAt)) {
      if(sha(JSON.parse(fs.readFileSync(config.projectionPath,'utf8')))!==state.projectionHash) fail('issued_configuration_changed');
      if(positiveZeroHold) preparePositiveZeroHoldTick(config,projection,state,Date.now(),positiveAcknowledgements);
      else prepareTick(config,projection,state,Date.now(),zeroAndStop?{entries:0,exits:state.balance}:undefined);
      writeState(config.statePath,state);
      const delivered=await deliverWithRetryCycles(state,next=>writeState(config.statePath,next),{
            measurement:frame=>measurementRequest(config,credentials,frame),
            crossing:async body=>{if(redis.status==='wait'||redis.status==='end')await redis.connect();await redis.xadd(config.sourceStream,'*','json',JSON.stringify(body));},
          },{config,projection},{stopped:()=>stopped,now:Date.now,log,sleep:async milliseconds=>{
            const deadline=Math.min(Date.now()+milliseconds,Date.parse(state.expiresAt));
            while(!stopped && Date.now()<deadline) await new Promise(resolve=>setTimeout(resolve,Math.min(250,deadline-Date.now())));
          }});
      if(delivered) log('local-mock-tick',{sequence:delivered.sequence,measurementSequence:state.measurementSequence,
        recoveredFrames:delivered.recoveryFrames?.length ?? 0,value:delivered.value,entries:delivered.entries,exits:delivered.exits,at:delivered.through});
      if(positiveZeroHold && delivered?.value>0 && positiveAcknowledgements<POSITIVE_DEMO_TICKS) positiveAcknowledgements++;
      if(zeroAndStop && delivered?.value===0){zeroComplete=true;break;}
      const until=Math.min(Date.parse(delivered?.through ?? state.lastCompleteThrough)+intervalMs,Date.parse(state.expiresAt));
      while(!stopped && Date.now()<until) await new Promise(resolve=>setTimeout(resolve,Math.min(250,until-Date.now())));
    }
    log('local-mock-stopped',{sequence:state.sequence,reason:zeroComplete?'zero_scenario_complete':stopped?'operator_signal':'publisher_or_certificate_expired',pendingRetained:!!state.pending});
  } finally {redis.disconnect();release();}
}
module.exports={PublisherError,validateConfig,validateProjection,initialState,validateState,prepareTick,preparePositiveZeroHoldTick,publishingIntervalMs,prepareRecoveryFrame,deliverPending,deliverWithRetryCycles,writeState,crossingAssignment,classifyFailure,validateMeasurementReply,addGap,sourceInstance};
if(require.main===module) main().catch(error=>{const safe=classifyFailure(error);console.error(JSON.stringify({kind:'local-mock-failed',reason:safe.code,requiresOperatorReview:true,physicalCameraMeasurements:false}));process.exitCode=1;});
