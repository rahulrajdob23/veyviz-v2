'use strict';
// Exercise the actual embedded reservation guard. This is not full carrier qualification.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto');
const scope=JSON.parse(fs.readFileSync(process.env.I5_SCOPE_FIXTURE,'utf8')),job=JSON.parse(fs.readFileSync(process.env.I5_JOB_FIXTURE,'utf8'));
const source=fs.readFileSync(__dirname+'/original17-runtime-ledger.mjs','utf8');
const extractReservation=text=>{const line=text.split(/\r?\n/).find(x=>x.startsWith('function validateReservation('));assert(line&&line.endsWith('}'),'ACTUAL_RESERVATION_GUARD_REQUIRED');return line;};const line=extractReservation(source);
const env={BASELINE_REVISION:String(scope.baselineRevision),CHECKPOINT_JOB_UID:scope.checkpointJobUid,RETAINED_INDEX_JOB_UID:scope.retainedIndexJobUid,CHECKPOINT_PROOF_GENERATION:scope.checkpointProofGeneration,CHECKPOINT_PROOF_SHA256:scope.checkpointProofSha256,CHECKPOINT_JOB_SPEC_SHA256:scope.checkpointJobSpecSha256,CHECKPOINT_POD_UIDS_B64:scope.checkpointPodUidsB64,CHECKPOINT_POD_SPEC_HASHES_B64:scope.checkpointPodSpecHashesB64,RETAINED_INDEX_JOB_SPEC_SHA256:scope.retainedIndexJobSpecSha256,RETAINED_INDEX_POD_UIDS_B64:scope.retainedIndexPodUidsB64,RETAINED_INDEX_POD_SPEC_HASHES_B64:scope.retainedIndexPodSpecHashesB64,LEDGER_OVERLAY_SHA256:scope.pairOverlaySha256,DISABLE_PROOF_OVERLAY_SHA256:scope.disableProofOverlaySha256,I5_OWNER_READ_SHA256:scope.i5OwnerReadSha256,LEDGER_AUTHORITY_SHA256:scope.ledgerAuthoritySha256};
const canon=x=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canon(x[k])])):Array.isArray(x)?x.map(canon):x;
const bindingLine=source.split('\n').find(x=>x.startsWith('const successor=ledgerScope.imageBinding?'));assert(bindingLine&&bindingLine.includes('const boundFloor='),'ACTUAL_IMAGE_BINDING_INITIALIZER_REQUIRED');
function selectedBinding(){return JSON.parse(Buffer.from(process.env.I5_SELECTED_BINDING_B64,'base64').toString('utf8'));}
function context(ledgerScope){const ctx={assert,ledgerScope,ledgerJob:job,process:{env},createHash:crypto.createHash,canon,runtimeRequire:require,p:name=>__dirname+'/'+name,json:file=>{assert.equal(file,__dirname+'/i5-successor-image-binding.json');return selectedBinding();},eq:(a,b)=>assert.equal(JSON.stringify(canon(a)),JSON.stringify(canon(b)))};
 vm.createContext(ctx);vm.runInContext(bindingLine+'\n'+line+'\nthis.guard=validateReservation;',ctx);return ctx;}
const ctx=context(scope);
const expected={kind:'i1-backup-coordinated-release-reservation-v1',jobId:'fixture-job',nonce:'A'.repeat(32),sourceRevision:'b'.repeat(40),scope,allowedNonReleaseJobs:[]};
test('actual reservation guard accepts bound scope and refuses nonce and source drift',()=>{const lf=source.replace(/\r\n/g,'\n');assert.equal(extractReservation(lf),line);assert.equal(extractReservation(lf.replace(/\n/g,'\r\n')),line);ctx.guard(expected,'fixture-job','A'.repeat(32),'b'.repeat(40));assert.throws(()=>ctx.guard(expected,'fixture-job','B'.repeat(32),'b'.repeat(40)));assert.throws(()=>ctx.guard(expected,'fixture-job','A'.repeat(32),'c'.repeat(40)));});
test('actual reservation guard refuses changes to scope or retained Job identity',()=>{for(const change of [r=>r.scope.baselineRevision++,r=>r.scope.retainedIndexJobUid='replacement']){const r=structuredClone(expected);change(r);assert.throws(()=>ctx.guard(r,'fixture-job','A'.repeat(32),'b'.repeat(40)));}});

if(process.env.I5_SELECTED_BINDING_B64!==undefined)test('actual initializer binds the reviewed successor before validating its reservation',()=>{
 const binding=selectedBinding(),selected=structuredClone(scope);
 selected.imageBinding=binding;selected.imageBindingSha256=require('./i5-ledger-image-binding.cjs').digest(binding);selected.phase='floor';selected.selectedImages['operations-ledger-service'].next=binding.floorDigest;
 const actual=context(selected),reservation={...expected,scope:selected};actual.guard(reservation,'fixture-job','A'.repeat(32),'b'.repeat(40));
 selected.selectedImages['operations-ledger-service'].next=binding.activeDigest;
 assert.throws(()=>actual.guard(reservation,'fixture-job','A'.repeat(32),'b'.repeat(40)),{code:'ERR_ASSERTION'});
});
