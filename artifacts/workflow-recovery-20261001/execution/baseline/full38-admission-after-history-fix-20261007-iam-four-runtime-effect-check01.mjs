import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { resources,resourceHash } from 'file:///C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2/tools/deploy/assert-reviewed-runtime-custody.mjs';
const base=path.dirname(fileURLToPath(import.meta.url)),prefix='full38-admission-after-history-fix-20261007-';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8')),hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'),pin=p=>({path:p,sha256:hash(p)}),verify=p=>{assert.equal(hash(p.path),p.sha256);return fs.readFileSync(p.path,'utf8');};
const renderPath=path.join(base,prefix+'iam-four-runtime-native-render-result01.json'),render=read(renderPath),baselinePath=path.join(base,prefix+'runtime-fresh-private-baseline04.json'),baseline=read(baselinePath),priorPath=path.join(base,prefix+'runtime-final-effect-review-DRAFT.json'),prior=read(priorPath);
assert.equal(render.completed,true);assert.equal(render.remoteWrites,0);assert.equal(render.helmMutation,false);assert.equal(render.executorCommit,'70d5675f630d469864e5c4d6fda52b9bd7b2423e');
const group=entries=>{const m=new Map();for(const [k,v] of entries)m.set(k,[...(m.get(k)??[]),v]);return m;};
function fields(a,b,p='',out=[]){if(JSON.stringify(a)===JSON.stringify(b))return out;if(a===null||b===null||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b)){out.push(p);return out;}for(const k of new Set([...Object.keys(a),...Object.keys(b)]))fields(a[k],b[k],p?p+'.'+k:k,out);return out;}
const scopes=[];
for(const scope of ['hub','tailscale']){
 const capture=baseline.captures.find(x=>x.release===(scope==='hub'?'veyviz-staging':'tailscale-operator')),oldScope=prior.scopes.find(x=>x.release===capture.release),candidatePin=render.outputs.find(x=>x.scope===scope).candidate;
 const beforeText=verify(capture.pins.manifest)+'\n---\n'+verify(capture.pins.hooks),afterText=verify(candidatePin),before=group(resources(beforeText)),after=group(resources(afterText)),changes=[],removed=[];
 for(const key of new Set([...before.keys(),...after.keys()])){
  const a=before.get(key)??[],b=after.get(key)??[];
  if(JSON.stringify(a)===JSON.stringify(b))continue;
  if(!b.length){removed.push(key);continue;}
  const kind=b[0]?.kind,templates=a.map(x=>x.spec?.template??x.spec?.jobTemplate?.spec?.template),nextTemplates=b.map(x=>x.spec?.template??x.spec?.jobTemplate?.spec?.template),podTemplateChanged=JSON.stringify(templates)!==JSON.stringify(nextTemplates);
  changes.push({resource:key,change:a.length?'update':'create',beforeCopies:a.length,afterCopies:b.length,kind,hook:b[0]?.metadata?.annotations?.['helm.sh/hook']??null,podTemplateChanged,changedFieldPaths:fields(a,b),changedTemplateFieldPaths:fields(templates,nextTemplates)});
 }
 const permitted=new Set(oldScope.changes.map(x=>x.resource)),changedTemplates=changes.filter(x=>x.podTemplateChanged),hooks=resources(afterText).filter(([,v])=>v.metadata?.annotations?.['helm.sh/hook']);
 assert(changes.every(x=>permitted.has(x.resource)),'effect_identity_widened');assert(changes.length<=oldScope.changes.length,'effect_resource_count_widened');assert(changedTemplates.length<=oldScope.changedPodTemplates.length,'effect_pod_template_count_widened');assert.deepEqual([...removed].sort(),[...oldScope.removedResources].sort(),'removed_resource_scope_changed');assert.equal(hooks.length,oldScope.renderedHooks.length,'hook_count_changed');
 scopes.push({scope,release:capture.release,namespace:capture.namespace,observedRevision:capture.revision,beforeResourceCount:resources(beforeText).length,candidateResourceCount:resources(afterText).length,candidate:candidatePin,candidateResourcesSha256:resourceHash(afterText),changes,changedPodTemplates:changedTemplates.map(x=>x.resource),removedResources:removed,renderedHooks:hooks.map(([key,v])=>({resource:key,kind:v.kind,event:v.metadata.annotations['helm.sh/hook']})),boundedIdentityAndCountCheckPassed:true,exactFieldEffectsStillRequireRootReview:true});
}
const out=path.join(base,prefix+'iam-four-runtime-effect-review-DRAFT01.json'),result={schema:1,kind:'actual-final-native-four-key-runtime-effect-review-DRAFT',rootReviewed:false,executorCommit:render.executorCommit,actualNativeRender:pin(renderPath),baseline:pin(baselinePath),priorEffectBoundary:pin(priorPath),scopes,preserveAdminRuntime:false,separateTailscaleResourceHashBound:true,privateValuesPublished:false,helmMutationAuthorized:false,rollbackAndUserContinuityStillRequireRootReview:true,newJobs:0,newScans:0,remoteWrites:0};
fs.writeFileSync(out,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({receipt:pin(out),scopes:scopes.map(x=>({scope:x.scope,changedResources:x.changes.length,changedPodTemplates:x.changedPodTemplates.length,removed:x.removedResources.length,resourceHash:x.candidateResourcesSha256})),rootReviewed:false,helmEffects:0}));
