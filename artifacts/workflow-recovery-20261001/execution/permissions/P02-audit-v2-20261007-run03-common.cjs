'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../../../..');
const packetFile=path.join(__dirname,'W06-admission-authorization-packet-26ad8a14-46c4-43b1-aafe-b17999870e63.json');
const packetSha='ca0dbe5686ff57f792ce97e5615d3c75e1cb3603c7ee74af94ca42f6c699f6f6';
const scopeProposalSha='7c199b563b1f424e9f3ecc913db79230f6020ae9ab380ca784a8b2df1edd8766';
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function packet(){const bytes=fs.readFileSync(packetFile);assert.equal(sha(bytes),packetSha,'approved_packet_bytes');return JSON.parse(bytes);}
function scopeProposal(){const bytes=fs.readFileSync(path.join(__dirname,'W06-admission-tenant-scope-proposal.json'));assert.equal(sha(bytes),scopeProposalSha,'pending_scope_proposal_bytes');const proposal=JSON.parse(bytes);assert.equal(proposal.planId,packet().planId);assert.equal(proposal.roles.length,6);return proposal;}
function pins(files){return Object.fromEntries(files.map(file=>[file,sha(fs.readFileSync(path.resolve(root,file)))]));}
function assertPins(expected){assert.deepEqual(pins(Object.keys(expected)),expected,'native_source_custody');}
function admit(freeze,{reportsRequired=false}={}){assert.equal(process.env.W06_RUNTIME_GATE,'ready','root_serialized_runtime_grant_required');assert.equal(freeze.planId,packet().planId);assert.equal(freeze.humanAuthorization,true);assert.equal(freeze.tenantSubsetAuthorization,true,'specific_tenant_subset_human_authorization_required');assert.equal(freeze.scopeProposalSha256,scopeProposalSha,'exact_six_role_split_authorization_required');scopeProposal();if(reportsRequired)assert.equal(freeze.reportsFinalFreeze,true);assert.equal(typeof freeze.webBuildId,'string','reviewed_web_build_id_required');assert(freeze.webBuildId.trim().length>0,'reviewed_web_build_id_required');assert.equal(fs.readFileSync(path.join(root,'apps/web/.next/BUILD_ID'),'utf8').trim(),freeze.webBuildId);assertPins(freeze.sourcePins);return true;}
async function whole(db){const out={};for(const{name}of(await db.listCollections().toArray()).sort((a,b)=>a.name.localeCompare(b.name))){const rows=(await db.collection(name).find({}).toArray()).map(row=>JSON.stringify(row)).sort();out[name]={count:rows.length,sha256:sha(JSON.stringify(rows))};}return out;}
function publicError(error){return{name:error?.name??'Error',code:error?.code??null,message:String(error?.message??'').split('\n')[0].replace(/Bearer\s+\S+/gi,'Bearer [redacted]').slice(0,180)};}
function save(label,value){const filename='W06-'+label+'-'+new Date().toISOString().replaceAll(':','-')+'.json';fs.writeFileSync(path.join(__dirname,filename),JSON.stringify(value,null,2)+'\n',{flag:'wx'});return filename;}
module.exports={root,packet,packetSha,scopeProposal,scopeProposalSha,sha,pins,assertPins,admit,whole,publicError,save};
