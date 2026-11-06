// Prepare a reviewable exact reservation scope from the captured native hooks. No API calls.
'use strict';
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const migration=require('./ledger-migration.cjs');
function deriveScope(c,hooks,raw,leaseId,phaseRaw=null,verifyMember,imageBinding=null){
const sha=x=>crypto.createHash('sha256').update(x).digest('hex'),canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
if(imageBinding!==null){assert(imageBinding&&typeof imageBinding==='object'&&!Array.isArray(imageBinding),'I5_IMAGE_BINDING_REQUIRED');assert.equal(sha(canonical(imageBinding)),'7c84ad49bb2eeb43ec37638d02699a32366eeb22a4677562d60d32a759af66eb','I5_IMAGE_BINDING_CHANGED');assert.equal(imageBinding.kind,'i5-ledger-image-binding-v1');assert.equal(imageBinding.variant,'qualified_successor');}const floor=imageBinding?.floorDigest??'sha256:d6ad9294ab1c1f93c1cf8d78c9ff188ae0c17d8e8e54a9dd1bf99858e32602ee';
assert.equal(sha(raw),'233f080e38e18686550a85cd420a299cfdba7d22773d3af4905eceef50a83aa3');assert(c.baselineRevision>257&&c.ledgerJobLeaseId===leaseId);
let phaseResult=null,phaseCandidate=null;
if(phaseRaw!==null){
 const packet=JSON.parse(phaseRaw),baseline=packet.baseline;
 assert.equal(baseline?.revision,c.baselineRevision,'I5_CURRENT_BASELINE_CHANGED');
 for(const [field,part] of [['valuesSha256','values'],['manifestSha256','manifest'],['hooksSha256','hooks'],['chartSha256','chart']])assert.equal(baseline?.[part]?.sha256,c[field],'I5_CURRENT_BASELINE_HASH_CHANGED');
 assert.equal(baseline?.alertsDigest,c.alertsDigest,'I5_CURRENT_ALERTS_DIGEST_CHANGED');
 phaseResult=require('./ledger-phase-scope.cjs').validatePhase(packet.phase,baseline,Date.now(),verifyMember,imageBinding);
 const chart=JSON.parse(baseline.chart.raw),templates=chart.templates;assert(Array.isArray(templates),'I5_PHASE_CHART_TEMPLATES_REQUIRED');const matches=templates.filter(x=>x.name==='templates/runtime-bundle-cost-cell.yaml');assert.equal(matches.length,1,'I5_PHASE_CHART_TEMPLATE_REQUIRED');assert(typeof matches[0].data==='string'&&/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(matches[0].data),'I5_PHASE_CHART_TEMPLATE_ENCODING');const template=Buffer.from(matches[0].data,'base64').toString('utf8'),anchor='        identity.veyviz.com/service-account-ref: alerts-service\n',fragment='{{- with .Values.i5LedgerDrain }}\n        rollout.veyviz.com/i5-drain: {{ .alertsNonce | quote }}\n{{- end }}\n';assert.equal(template.split(anchor).length,2,'I5_ALERTS_TEMPLATE_ANCHOR_CHANGED');
 if(phaseResult.phase==='drain'){assert(!template.includes('rollout.veyviz.com/i5-drain'),'I5_DRAIN_TEMPLATE_ALREADY_PRESENT');phaseResult.templatePatch={oldSha256:sha(Buffer.from(template)),newSha256:sha(Buffer.from(template.replace(anchor,anchor+fragment))),fragmentSha256:sha(Buffer.from(fragment))};}
 else{assert.equal(template.split(fragment).length,2,'I5_ACTIVE_TEMPLATE_FRAGMENT_REQUIRED');phaseResult.templatePatch={oldSha256:sha(Buffer.from(template)),newSha256:sha(Buffer.from(template)),fragmentSha256:sha(Buffer.from(fragment))};}
 phaseResult.phaseInputSha256=sha(phaseRaw);phaseCandidate=packet.phase.retained.indexJob;
}

const env=JSON.parse(raw).steps[7].env;function value(k){const a=env.filter(x=>x.startsWith(k+'='));assert.equal(a.length,1);return a[0].slice(k.length+1)}
const dir=__dirname,authority=fs.readFileSync(dir+'/ledger-index-authority.json'),owner=fs.readFileSync(dir+(phaseResult?'/i5-owner-read-post-floor.cjs':'/i5-owner-read-floor.cjs'));const old=JSON.parse(raw).steps[2].env;const disable=old.find(x=>x.startsWith('DISABLE_PROOF_OVERLAY_B64='));assert(disable);const disableBytes=Buffer.from(disable.split('=')[1],'base64');
const candidate=phaseResult?phaseCandidate:migration.workspaceMigrationJob({hooks},{lease:{leaseId}},authority);assert(candidate?.name&&candidate?.job,'I5_RETAINED_JOB_PLAN_REQUIRED');
const overlay=Buffer.from(JSON.stringify(phaseResult?phaseResult.overlay:{images:{'operations-ledger-service':{digest:floor}}}));
const s={project:'veyviz-staging',namespace:'veyviz-staging',release:'veyviz-staging',baselineRevision:c.baselineRevision,selectedImages:{'operations-ledger-service':{old:'sha256:36c2abb483b283d5c0cf82d2c50139572ec48ba0eca76878229242ac2bee8794',next:floor}},ledgerJobName:candidate.name,ledgerJobSpecSha256:sha(canonical(candidate.job)),checkpointJobUid:value('CHECKPOINT_JOB_UID'),checkpointProofGeneration:value('CHECKPOINT_PROOF_GENERATION'),checkpointProofSha256:value('CHECKPOINT_PROOF_SHA256'),checkpointJobSpecSha256:value('CHECKPOINT_JOB_SPEC_SHA256'),checkpointPodUidsB64:value('CHECKPOINT_POD_UIDS_B64'),checkpointPodSpecHashesB64:value('CHECKPOINT_POD_SPEC_HASHES_B64'),retainedIndexJobUid:value('RETAINED_INDEX_JOB_UID'),retainedIndexJobSpecSha256:value('RETAINED_INDEX_JOB_SPEC_SHA256'),retainedIndexPodUidsB64:value('RETAINED_INDEX_POD_UIDS_B64'),retainedIndexPodSpecHashesB64:value('RETAINED_INDEX_POD_SPEC_HASHES_B64'),pairOverlaySha256:sha(overlay),disableProofOverlaySha256:sha(disableBytes),i5OwnerReadSha256:sha(owner),ledgerAuthoritySha256:sha(authority),archiveObject:'ops-backups/mongodb/i1-precompat-20261102-r01/mongodb.archive.gz',archiveGeneration:'1793637705288975',checkpointProofObject:'ops-backups/mongodb/i1-restore-20261102-r01/restore-proof.json',migrationTemplateSha256:'187647668a6b0a28c69b47414b4913928fa11f1f189ada300204323588718edc',ledgerProviderSha256:'5dbee77f8a3c9dffa65ac61706ef6a3c7d229477635a8c20d0683ad4d427795e',ledgerArchiveSha256:'938f0c6e838cff5e29f76bda89265670bd6ed2d262d1b5be0702fafa3aa5e4d5',ledgerConfigSha256:'d0f4922f18db91f0b1a6111b6abd0437684d70359cdac17619ab94529bd169e5',regularJobNoHooks:true};if(phaseResult)Object.assign(s,phaseResult,{pairOverlaySha256:sha(overlay),retainedPlan:phaseCandidate,runtimeAcceptance:false});if(imageBinding){s.imageBinding=imageBinding;s.imageBindingSha256=sha(canonical(imageBinding));}
return {scope:s,indexJob:candidate};
}
function derive(verifyMember){
assert([7,8].includes(process.argv.length),'usage: derive-ledger-scope.cjs BASELINE.json HOOKS.yaml ORIGINAL_REQUEST.json LEASE_ID OUTPUT.json [PHASE_INPUT.json]');
const [input,hooksFile,requestFile,leaseId,out]=process.argv.slice(2),c=JSON.parse(fs.readFileSync(input)),raw=fs.readFileSync(requestFile),hooks=require('js-yaml').loadAll(fs.readFileSync(hooksFile,'utf8')).filter(Boolean);
let imageBinding=null;if(process.env.I5_SUCCESSOR_SELECTED_BINDING){const file=process.env.I5_SUCCESSOR_SELECTED_BINDING,st=fs.lstatSync(file);assert(st.isFile()&&!st.isSymbolicLink(),'I5_IMAGE_BINDING_FILE_REFUSED');imageBinding=JSON.parse(fs.readFileSync(file));}
const result=deriveScope(c,hooks,raw,leaseId,process.argv.length===8?fs.readFileSync(process.argv[7]):null,verifyMember,imageBinding);
fs.writeFileSync(out,JSON.stringify(result.scope)+'\n',{flag:'wx',mode:0o600});
if(process.env.I5_JOB_FIXTURE_OUTPUT)fs.writeFileSync(process.env.I5_JOB_FIXTURE_OUTPUT,JSON.stringify({name:result.indexJob.name,job:result.indexJob.job})+'\n',{flag:'wx',mode:0o600});
}
if(require.main===module)derive();
module.exports={derive,deriveScope};
