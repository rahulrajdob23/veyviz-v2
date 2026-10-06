'use strict';
// Read-only Git inventory. Scratch files belong solely to this invocation.
const fs=require('fs'),path=require('path'),crypto=require('crypto'),cp=require('child_process');
const root=path.resolve(__dirname,'../../../..');
const out=path.join(__dirname,'source-integration-inventory-20261006.json');
const env={...process.env,GIT_OPTIONAL_LOCKS:'0'};
const git=(args)=>cp.execFileSync('git',args,{cwd:root,env,encoding:'utf8',windowsHide:true,maxBuffer:16*1024*1024}).trim();
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
const head=git(['rev-parse','HEAD']);
const gitDir=git(['rev-parse','--absolute-git-dir']);
const index=path.join(gitDir,'index'),indexBefore=digest(fs.readFileSync(index));
const checkpoint=git(['rev-parse','32c6fa203']),customer=git(['rev-parse','3193425e4']);
const base=git(['merge-base',head,customer]);
const rows=(left,right)=>git(['diff','--name-status','--no-renames',left,right]).split('\n').filter(Boolean).map(l=>{const [status,...parts]=l.split('\t');return{status,path:parts.join('\t')};});
const product=p=>/^(apps|services|libs|tools|deploy|docker|packages)\//.test(p)||/^(cloudbuild[^/]*\.(yaml|yml)|package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|tsconfig[^/]*\.json|\.github\/)/.test(p);
const test=p=>/\.(spec|test)\.[^.]+$/.test(p)||p.includes('/tests/');
const checkpointAll=rows(head,checkpoint),checkpointProduct=checkpointAll.filter(r=>product(r.path));
const customerAll=rows(base,customer),customerProduct=customerAll.filter(r=>product(r.path));
const mainPaths=new Set(rows(base,head).map(r=>r.path));
const overlap=customerProduct.filter(r=>mainPaths.has(r.path)).map(r=>r.path);
const scratch=fs.mkdtempSync(path.join(__dirname,'integration-overlap-scratch-'));
const mergeResults=[];
try{for(let i=0;i<overlap.length;i++){
  const p=overlap[i],refs=[head,base,customer],files=[];
  const blobs=refs.map(ref=>{try{return git(['rev-parse',ref+':'+p]);}catch{return null;}});
  if(blobs[0]===blobs[2]){mergeResults.push({path:p,blobs,classification:'identical_both_tips'});continue;}
  if(blobs.includes(null)){mergeResults.push({path:p,blobs,classification:'manual_review_add_delete'});continue;}
  refs.forEach((ref,j)=>{const f=path.join(scratch,i+'-'+j);fs.writeFileSync(f,cp.execFileSync('git',['show',ref+':'+p],{cwd:root,env,windowsHide:true,maxBuffer:2*1024*1024}));files.push(f);});
  const m=cp.spawnSync('git',['merge-file','-p',...files],{cwd:root,env,windowsHide:true,maxBuffer:4*1024*1024});
  mergeResults.push({path:p,blobs,classification:m.status===0?'three_way_text_merge_clean':'three_way_text_conflict',conflictExit:m.status,mergedOutputSha256:digest(m.stdout||Buffer.alloc(0))});
  for(const f of files)fs.unlinkSync(f);
}}finally{for(const f of fs.readdirSync(scratch))fs.unlinkSync(path.join(scratch,f));fs.rmdirSync(scratch);}
const branches=git(['for-each-ref','--format=%(refname:short) %(objectname)','refs/heads']).split('\n').filter(Boolean).map(l=>{
  const [name,commit]=l.split(' ');const a=cp.spawnSync('git',['merge-base','--is-ancestor',commit,head],{cwd:root,env,windowsHide:true});
  return{name,commit,containedInMain:a.status===0,uniqueCommitsVsMain:Number(git(['rev-list','--count',commit,'--not',head]))};
});
const recent=git(['log','--all','--since=2026-09-29T00:00:00+05:30','--format=%H%x09%cI%x09%s','--not',head]).split('\n').filter(Boolean).map(l=>{const [commit,date,...subject]=l.split('\t');return{commit,date,subject:subject.join('\t')};});
const workingFiles=checkpointProduct.map(r=>{let workBlob=null;try{workBlob=git(['hash-object','--',r.path]);}catch{}return{...r,checkpointBlob:git(['rev-parse',checkpoint+':'+r.path]),workingBlob:workBlob};});
const privateHeld=['dashboard-alerts/DA06-clone-copy-2026-10-05T20-13-21.316Z.json','dashboard-alerts/DA06-clone-copy.cjs','drawing/editor-browser-after.json','drawing/editor-browser-full.json','drawing/editor-browser-rerun.log','drawing/history-pointer-after.json'].map(p=>'artifacts/workflow-recovery-20261001/execution/'+p);
const result={schema:'veyviz.source-integration-inventory.v1',generatedAt:new Date().toISOString(),readOnly:true,head,checkpoint,checkpointParents:git(['show','-s','--format=%P',checkpoint]).split(' '),customer,customerMergeBase:base,checkpoint:{commit:checkpoint,totalChangedPaths:checkpointAll.length,productChangedPaths:checkpointProduct.length,tests:checkpointProduct.filter(r=>test(r.path)).length,paths:workingFiles,workingFilesMatchCheckpoint:workingFiles.every(r=>r.checkpointBlob===r.workingBlob)},customer:{commit:customer,uniqueCommitsVsMain:Number(git(['rev-list','--count',customer,'--not',head])),totalChangedPaths:customerAll.length,productChangedPaths:customerProduct.length,paths:customerProduct},overlapWithMain:mergeResults,checkpointCustomerProductPathOverlap:checkpointProduct.filter(r=>customerProduct.some(c=>c.path===r.path)).map(r=>r.path),localBranches:branches,recentUniqueCommits:{since:'2026-09-29T00:00:00+05:30',count:recent.length,commits:recent},privateHeld:{paths:privateHeld,contentsRead:false,rule:'Do not add, commit, merge or publish these six files; retain private original custody.'},headPinCompatibility:{headMustRemainUntilRuntimeLeaseCloses:true,explicitLiveHeadAssertion:'artifacts/workflow-recovery-20261001/execution/recordings/V05-actual-native-parent-20261006.cjs:15',frozenBindingAssertions:['artifacts/workflow-recovery-20261001/execution/analytics/Analytics-A02-ca3e0df5d-candidate-gate-20261005.cjs:10','artifacts/workflow-recovery-20261001/execution/lpr-watchlist/LP09-LP10-native-postA09-tail13-admission-20261006.cjs:34'],newIntegrationReceiptRequired:true,historicalEvidenceMustRetainOriginalCommitAndPins:true,equivalenceRule:'Compare exact tested source/build/config blob or byte pins against integration tree; report every changed path. Preserve prior qualified claims only within unchanged relevant bytes/config/auth scope. Do not blindly repin frozen gates.'},recommendedMechanism:['After root closes live runtime lease, use a separate integration checkout or isolated temporary index; preserve current worktree and primary index.','Start from checkpoint first-parent ancestry: current main -> preservation checkpoint is a fast-forward in history, but do not reset the dirty primary checkout. Preserve newer uncommitted work in another secret-scanned checkpoint excluding held files.','Merge customer-native-signin from actual common base; retain main improvements, resolve identified overlapping paths, and inspect merged source/config deltas.','Create integration provenance mapping original tested source/build/config identities to final tree; run focused verification only where integration changes relevant behavior. Historical execution results retain their original commit identity.'],primaryIndexSha256Before:indexBefore,primaryIndexSha256After:digest(fs.readFileSync(index)),headAfter:git(['rev-parse','HEAD'])};
fs.writeFileSync(out,JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({artifact:path.relative(root,out).replace(/\\/g,'/'),sha256:digest(fs.readFileSync(out)),checkpointPaths:checkpointProduct.length,checkpointTests:result.checkpoint.tests,workingFilesMatchCheckpoint:result.checkpoint.workingFilesMatchCheckpoint,customerPaths:customerProduct.length,overlaps:mergeResults.length,conflicts:mergeResults.filter(r=>r.classification==='three_way_text_conflict').map(r=>r.path),identicalOverlaps:mergeResults.filter(r=>r.classification==='identical_both_tips').length,recentUniqueCommits:recent.length,indexUnchanged:result.primaryIndexSha256Before===result.primaryIndexSha256After,headUnchanged:head===result.headAfter},null,2));
