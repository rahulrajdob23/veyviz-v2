import {assertComponentPrepared} from './component-selection.mjs';
import {readHistoricalPin,resolveHistoricalPath} from './resolve-historical-pin.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const repo=process.env.ROOT_CLOUD_REPOSITORY;
const expected=process.env.OWNER_EXECUTOR_COMMIT;assert.match(expected??'',/^[a-f0-9]{40}$/);
const git=args=>execFileSync('git',['-C',repo,...args],{timeout:10000,encoding:'utf8',windowsHide:true});
assert.equal(git(['rev-parse','HEAD']).trim(),expected);assert.equal(git(['status','--porcelain','--untracked-files=all']).trim(),'');
const sha=b=>createHash('sha256').update(b).digest('hex');const pin=p=>{const file=resolveHistoricalPath(p);return {path:file,sha256:sha(fs.readFileSync(file))};};
const pinned=p=>{const b=readHistoricalPin(p);return b;};
const prep=JSON.parse(fs.readFileSync(process.argv[2]));assert(['held-reports-follow-up-preparation-only','component-runtime-follow-up-preparation-only'].includes(prep.kind));assert.equal(prep.preparedOnly,true);
const packet=JSON.parse(pinned(prep.draft)),iteration=JSON.parse(pinned(prep.iteration));
assert.equal(packet.selectedImages.rootReviewed,false);assert.equal(iteration.rootReviewed,false);assert.equal(iteration.executorCommit,expected);
const checker=await import(pathToFileURL(repo+'/tools/deploy/assert-reviewed-runtime-custody.mjs'));
const {buildImageSigningManifest}=await import(pathToFileURL(repo+'/tools/deploy/generate-image-signing-manifest.mjs'));
const out=path.join(prep.privateDirectory,'source-review-'+randomUUID());fs.mkdirSync(out,{mode:0o700});
const write=(name,value)=>{const p=path.join(out,name);fs.writeFileSync(p,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});return pin(p);};
iteration.rootReviewed=true;const iterationPin=write('unsigned-iteration.source-reviewed.json',iteration);
packet.selectedImages.rootReviewed=true;packet.selectedImages.unsignedIteration=iterationPin;
await assertComponentPrepared(prep,packet,iteration);
checker.checkSelectedCustody(packet);checker.assertUnsignedIteration(packet,iteration);
const inputs=Object.fromEntries(Object.entries(iteration.runtimeInputs).map(([name,p])=>[name,JSON.parse(pinned(p))]));
const manifest=buildImageSigningManifest(inputs);assert.equal(manifest.valid,true);
const selected=checker.unsignedSelectedImageValues(packet,manifest,iteration);
const result={...prep,kind:prep.componentSelection?'component-runtime-source-admitted-native-render-pending':'held-reports-source-admitted-native-render-pending',atUtc:new Date().toISOString(),rootReviewed:true,originalPreparation:pin(process.argv[2]),
 draft:write('custody.source-reviewed-native-pending.json',packet),iteration:iterationPin,privateOut:out,
 selectedOverlay:write('canonical-selected-values.json',selected.values),selectedTailOverlay:write('canonical-retained-tail-values.json',selected.tailValues),
 candidateNativeRenderPending:true,runtimeExecuted:false,accepted:false,acceptedFamilies:0,
 historicalRenditionState:{established:false,runtimeAuthority:false,reason:'Original historical295 render bytes unavailable; original metadata retained. Current unsigned admission uses the complete fresh native baseline and candidate comparison.'}};
const publicOut=path.join(path.dirname(process.argv[2]),'source-admission.actual.json');fs.writeFileSync(publicOut,JSON.stringify(result,null,2)+'\n',{flag:'wx',mode:0o600});
console.log(JSON.stringify({path:publicOut,sourceAdmitted:true,candidateNativeRenderPending:true,runtimeEffects:0,acceptedFamilies:0}));
