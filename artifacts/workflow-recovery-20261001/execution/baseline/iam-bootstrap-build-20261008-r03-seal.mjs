import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
const base=path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/,'$1'));
const prefix='iam-bootstrap-build-20261008-r03';
const read=name=>JSON.parse(fs.readFileSync(path.join(base,name)));
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const ref=name=>({path:path.join(base,name).replaceAll('\\','/'),sha256:hash(path.join(base,name))});
const p=read(prefix+'-PREPARED.json'),check=read(prefix+'-check.actual.json');
const git=args=>execFileSync('git',['-C',p.repoRoot,...args],{encoding:'utf8'}).trim();
assert.equal(git(['rev-parse','HEAD']),p.sourceCommit);assert.equal(git(['status','--porcelain=v1','--untracked-files=all']),'');
const remote=git(['ls-remote','origin','refs/heads/'+p.publishedBranch]);assert.equal(remote.split(/\s+/)[0],p.sourceCommit);
assert.equal(check.pass,true);assert.equal(check.packetSHA256,hash(path.join(base,prefix+'-PREPARED.json')));assert.equal(check.helperSHA256,hash(path.join(base,prefix+'-command.ps1')));
const require=createRequire(path.join(p.repoRoot,'package.json')),yaml=require('js-yaml');
const {narrowCloudBuildConfig}=await import('file:///'+p.repoRoot+'/tools/deploy/compute-image-build-set.mjs');
const canonical=yaml.load(fs.readFileSync(p.committedCloudBuild.path,'utf8'));
const submitted=yaml.load(fs.readFileSync(p.config.path,'utf8'));
const selected=narrowCloudBuildConfig(canonical,{build:['iam-service']});assert.deepEqual(submitted,selected.config);
assert.deepEqual(submitted.steps.map(s=>s.id),['verify-release-provenance','buildx-init','iam-service']);
for(const step of submitted.steps)assert.deepEqual(step,canonical.steps.find(s=>s.id===step.id));
assert.equal(narrowCloudBuildConfig(canonical,{build:[]}).valid,false);
assert.equal(narrowCloudBuildConfig(canonical,{build:['missing-service']}).valid,false);
for(const gate of p.buildGateCustody)assert.equal(hash(gate.path),gate.sha256);
const handoff={sealedAt:new Date().toISOString(),kind:'one-IAM-build-prepared-only',source:p.sourceCommit,sourceTree:p.sourceTree,cleanSourceVerified:true,publishedExactRefVerified:true,
 packet:ref(prefix+'-PREPARED.json'),helper:ref(prefix+'-command.ps1'),collector:ref(prefix+'-collect.ps1'),cloudBuildConfig:ref(prefix+'-iam-only.yaml'),canonicalConfigSnapshot:ref(prefix+'-config.json'),checks:ref(prefix+'-check.actual.json'),releaseConfigDigest:p.releaseConfig.digest,
 canonicalSteps:submitted.steps.map(s=>s.id),canonicalStepsByteSemanticsUnchanged:true,canonicalNarrowEmptyAndUnknownSelectionRefused:true,controlsPassed:check.controls.length,sourcePins:p.sourcePins,oldImage:p.oldCandidate.imageRef,oldOriginBuild:p.oldCandidate.originBuildId,retainedSigning:p.retainedSigning,
 memoryCheck:check.freshActualRam,mandatoryLaunchGuards:['Reviewed admitted derivative and matching packet SHA256','Unchanged helper/config/evidence and release inventory hashes','Exact clean e26 source, tree, published remote ref','Authenticated staging project, release identity and source staging outputs','Fresh available RAM >=1536MiB before immutable attempt','Occupied or unknown attempt never retried; native job ID captured exactly once'],
 supersededPreparations:[{prefix:'iam-bootstrap-build-20261008',reason:'Parser refused helper due JavaScript replacement dollar expansion; no submission'},{prefix:'iam-bootstrap-build-20261008-r02',reason:'Missing native ID rejected by StrictMode instead of intended safe message; no submission'}],
 rootReviewPending:true,submissions:0,cloudCalls:0,signing:0,deployment:0,acceptance:false,limitations:p.limitations};
const out=path.join(base,prefix+'-handoff.json');fs.writeFileSync(out,JSON.stringify(handoff,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({readyForRootReview:true,handoff:ref(prefix+'-handoff.json'),packet:handoff.packet,helper:handoff.helper,collector:handoff.collector,config:handoff.cloudBuildConfig,checks:handoff.checks,source:p.sourceCommit,submissions:0}));
