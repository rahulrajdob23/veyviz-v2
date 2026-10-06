'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const root=process.cwd(),base='artifacts/workflow-recovery-20261001/execution/baseline',manifest=base+'/preservation-checkpoint-20261005-manifest.json',paths=base+'/preservation-checkpoint-20261005-paths.nul';
const index=path.join(os.tmpdir(),'veyviz-preservation-'+crypto.randomUUID()+'.idx'),env={...process.env,GIT_INDEX_FILE:index};
const git=args=>execFileSync('git',['-c','core.longpaths=true',...args],{cwd:root,env,encoding:'utf8',maxBuffer:1024*1024}).trim();
const head=git(['rev-parse','HEAD']),primaryIndex=path.resolve(execFileSync('git',['rev-parse','--git-path','index'],{cwd:root,env:process.env,encoding:'utf8'}).trim()),indexBefore=crypto.createHash('sha256').update(fs.readFileSync(primaryIndex)).digest('hex');
try{
 const selection=JSON.parse(fs.readFileSync(manifest));assert(selection.selectedPaths>0);assert(fs.existsSync(paths));
 git(['read-tree',head]);git(['add','-f','--pathspec-from-file='+paths,'--pathspec-file-nul']);git(['add','-f',manifest]);
 const ref='refs/heads/codex/acceptance-evidence-checkpoint-20261005';let previous;try{previous=git(['rev-parse','--verify',ref]);}catch{}
 const tree=git(['write-tree']),parents=['-p',head,...(previous&&previous!==head?['-p',previous]:[])],commit=git(['commit-tree',tree,...parents,'-m','checkpoint: preserve secret-scanned workflow source and evidence']);
 git(['update-ref',ref,commit]);
 assert.equal(git(['rev-parse','HEAD']),head);assert.equal(crypto.createHash('sha256').update(fs.readFileSync(primaryIndex)).digest('hex'),indexBefore);
 const receipt={commit,ref,previousCheckpoint:previous||null,candidateHead:head,headAndPrimaryIndexUnchanged:true,selectedPaths:selection.selectedPaths,scannerHeld:selection.findings,excludedRuntimePaths:selection.excluded.length,pushed:false};
 fs.writeFileSync(base+'/preservation-checkpoint-20261005-receipt.json',JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify(receipt));
}finally{if(fs.existsSync(index))fs.unlinkSync(index);}
