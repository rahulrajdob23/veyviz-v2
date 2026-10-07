import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {resources} from 'file:///C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2/tools/deploy/assert-reviewed-runtime-custody.mjs';
const base=path.dirname(fileURLToPath(import.meta.url)),prefix='full38-admission-after-history-fix-20261007-',hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'),pin=p=>({path:p,sha256:hash(p)});
const baselinePath=path.join(base,prefix+'runtime-fresh-private-baseline04.json');assert.equal(hash(baselinePath),'1c93f8f617ebc8fe71aa4b8a492819615e8fa659e8948cbe556b47c6be05406a');
const baseline=JSON.parse(fs.readFileSync(baselinePath,'utf8')),images=new Map(),controllers=[];
for(const scope of baseline.captures){
 for(const p of Object.values(scope.pins))assert.equal(hash(p.path),p.sha256);
 const docs=resources(fs.readFileSync(scope.pins.manifest.path,'utf8')+'\n---\n'+fs.readFileSync(scope.pins.hooks.path,'utf8'));
 function walk(x,resource){if(!x||typeof x!=='object')return;if(typeof x.image==='string'){assert(/^asia-south1-docker\.pkg\.dev\/veyviz-staging\/veyviz\/[^@]+@sha256:[a-f0-9]{64}$/.test(x.image),'before_image_immutable_staging_ref_required');images.set(x.image,[...(images.get(x.image)??[]),{release:scope.release,namespace:scope.namespace,resource}]);}for(const v of Object.values(x))walk(v,resource);}
 for(const [key,doc] of docs){walk(doc,key);if(['Deployment','StatefulSet','DaemonSet'].includes(doc.kind))controllers.push({release:scope.release,namespace:scope.namespace,resource:key,kind:doc.kind,name:doc.metadata.name,desired:doc.spec.replicas??null,images:[...(doc.spec.template.spec.initContainers??[]),...(doc.spec.template.spec.containers??[])].map(x=>({container:x.name,image:x.image,init:(doc.spec.template.spec.initContainers??[]).some(i=>i.name===x.name)}))});}
}
const value={kind:'exact-beforestate-139-98-immutable-image-and-controller-inventory',baseline:pin(baselinePath),context:baseline.kubeContext,privateKubeConfig:baseline.privateNativeAdcKubeConfig,targets:baseline.captures.map(x=>({release:x.release,namespace:x.namespace,revision:x.revision})),images:[...images].sort(([a],[b])=>a.localeCompare(b)).map(([imageRef,uses],i)=>({ordinal:i+1,imageRef,digest:imageRef.split('@')[1],uses})),controllers,uniqueImages:images.size,newJobs:0,newScans:0,registryAvailabilityNotYetClaimed:true};
const out=path.join(base,prefix+'rollback-beforestate-inventory01.json');fs.writeFileSync(out,JSON.stringify(value,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({inventory:pin(out),uniqueImages:images.size,controllers:controllers.length,cloudCalls:0}));
