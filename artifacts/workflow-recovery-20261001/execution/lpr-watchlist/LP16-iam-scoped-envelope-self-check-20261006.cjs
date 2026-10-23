'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),root=path.resolve(__dirname,'../../../..');
const helper=require('./LP16-iam-scoped-envelope-20261006.cjs'),guard=require(path.join(root,'services/iam/dist/internal-auth.js')).requireInternalServiceToken;
const generic='fixture-generic-sentinel-only',scoped='fixture-iam-scoped-sentinel-only',before=process.env.IAM_INTERNAL_SERVICE_TOKEN,body={id:'fixture-role',name:'fixture-role',permissionIds:['recording.files.read']};
try{
 process.env.IAM_INTERNAL_SERVICE_TOKEN=scoped;
 assert.throws(()=>guard({internalToken:generic}),/invalid internal token for iam service/);
 const packet=helper.envelope(body,'fixture-tenant','fixture-actor',{INTERNAL_SERVICE_TOKEN:generic,IAM_INTERNAL_SERVICE_TOKEN:scoped});
 assert.doesNotThrow(()=>guard(packet));assert.equal(packet.body,body);assert.equal(packet.tenantId,'fixture-tenant');assert.equal(packet.actorId,'fixture-actor');assert.equal(packet.internalToken,scoped);
 assert.throws(()=>helper.envelope(body,'fixture-tenant','fixture-actor',{INTERNAL_SERVICE_TOKEN:generic}),/LP_cold_existing_IAM_scoped_token_required/);
 const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(path.join(root,p))).digest('hex');
 const receipt={completed:true,actualExportedFixtureEnvelopeInvoked:true,actualCompiledIamGuardInvoked:true,oldGenericSentinelRejected:true,scopedSentinelAccepted:true,missingScopedCredentialRejected:true,tenantActorAndBodyPreserved:true,humanCredentialUsed:false,credentialsPrinted:false,owners:0,auth:0,writes:0,networkCalls:0,sourcePins:Object.fromEntries(['services/iam/src/internal-auth.ts','services/iam/dist/internal-auth.js','artifacts/workflow-recovery-20261001/execution/lpr-watchlist/LP16-iam-scoped-envelope-20261006.cjs'].map(p=>[p,hash(p)]))};
 fs.writeFileSync(path.join(__dirname,'LP16-iam-scoped-envelope-actual-self-check-20261006.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(receipt));
}finally{if(before===undefined)delete process.env.IAM_INTERNAL_SERVICE_TOKEN;else process.env.IAM_INTERNAL_SERVICE_TOKEN=before;}
