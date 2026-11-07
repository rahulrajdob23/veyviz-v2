'use strict';
const {test}=require('node:test'), a=require('node:assert/strict'), {createHash}=require('node:crypto');
const {verify,verifyObservation}=require('./runtime-owner-comparison.cjs');
const namespace='veyviz-staging', clock='2026-11-07T00:00:00.000Z';
const img='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/runtime-config-controller@sha256:4336ff4c0d6af7af38f527790297af236f9865c008b064a0df179cbce2646792';
const refs={acl:['StatefulSet','vernemq',true,'runtime.veyviz.com/expected-acl-hash'],processor:['Deployment','cloud-processor',true,'runtime.veyviz.com/processor-manifest-hash'],transcoder:['Deployment','live-transcoder',false,'runtime.veyviz.com/expected-transcoder-manifest-hash']};
function fixture(){
 const data=[], generated=[], workloads={}, targetStatus={};
 for(const [t,[kind,name,podTemplate,annotationKey]] of Object.entries(refs)){
  const text=t+'\n', hash='sha256:'+createHash('sha256').update(text).digest('hex'), map='map-'+t;
  const annotations={'runtime.veyviz.com/generated-generation':'4','runtime.veyviz.com/config-hash':hash,'runtime.veyviz.com/target':t,'runtime.veyviz.com/controller-version':'1'};
  const model={name:map,data:{[t]:text},annotations}; generated.push({target:t,configMap:model,hash}); data.push({kind:'ConfigMap',metadata:{namespace,name:map,annotations:structuredClone(annotations)},data:structuredClone(model.data)});
  workloads[t]={kind,name,podTemplate,annotationKey}; targetStatus[t]={state:'Applied',hash,lastAppliedAt:clock};
  const meta={namespace,name,uid:'uid-'+name,generation:1,annotations:podTemplate?{}:{[annotationKey]:hash}};
  const template={metadata:{annotations:podTemplate?{[annotationKey]:hash}:{}},spec:{containers:[{name:'main',image:'image-'+name+'@sha256:'+('a'.repeat(64))}]}};
  const x={kind,metadata:meta,spec:{replicas:1,template},status:kind==='StatefulSet'?{observedGeneration:1,readyReplicas:1,currentRevision:'rev',updateRevision:'rev'}:{observedGeneration:1,readyReplicas:1,updatedReplicas:1,availableReplicas:1}};data.push(x);
  if(t==='processor')graph(data,x);
  if(t==='acl')data.push(pod('vernemq-0','StatefulSet',meta.uid,template,'rev'));
 }
 const request={generation:4,mode:'enforce',targets:['acl','processor','transcoder']}, status={mode:'enforce',observedGeneration:4,appliedGeneration:4,lastReconcileAt:clock,targets:targetStatus,conditions:[{type:'Ready',status:'True',reason:'AllTargetsApplied'}]};
 data.push({kind:'ConfigMap',metadata:{namespace,name:'runtime-config-request'},data:{'request.json':JSON.stringify(request)}},{kind:'ConfigMap',metadata:{namespace,name:'runtime-config-status'},data:{'status.json':JSON.stringify(status)}});
 const controller={kind:'Deployment',metadata:{namespace,name:'runtime-config-controller',uid:'controller-uid',generation:1},spec:{replicas:1,template:{metadata:{annotations:{}},spec:{containers:[{name:'main',image:img}]}}},status:{observedGeneration:1,readyReplicas:1,updatedReplicas:1,availableReplicas:1}}; data.push(controller); const cp=graph(data,controller);
 const read={kind:'runtime-owner-readonly-observation-v1',writesPerformed:false,request,authorityDatabase:'test-db',authorityUriSha256:'a'.repeat(64),authorityInputs:{snapshots:[],streamPolicies:[]},topology:{},config:{namespace,workloads},generatedConfigMaps:generated,status};
 const revisions={items:[{kind:'ControllerRevision',metadata:{namespace,name:'rev',ownerReferences:[{kind:'StatefulSet',name:'vernemq',uid:'uid-vernemq',controller:true}]},data:{spec:{template:{...structuredClone(data.find(x=>x.kind==='StatefulSet').spec.template),$patch:'replace'}}}}]};
 return [read,structuredClone(read),{items:data},revisions,structuredClone(cp),structuredClone(cp)];
}
function pod(name,kind,uid,template,rev){return {kind:'Pod',metadata:{namespace,name,uid:'pod-'+name,labels:rev?{'controller-revision-hash':rev}:{},ownerReferences:[{kind,name:kind==='StatefulSet'?'vernemq':name.replace(/-pod$/,'-rs'),uid,controller:true}]},spec:structuredClone(template.spec),status:{phase:'Running',conditions:[{type:'Ready',status:'True'}],containerStatuses:template.spec.containers.map(c=>({name:c.name,ready:true,imageID:c.image.slice(c.image.lastIndexOf('@')+1)}))}};}
function graph(data,d){const rs={kind:'ReplicaSet',metadata:{namespace,name:d.metadata.name+'-rs',uid:d.metadata.name+'-rsuid',ownerReferences:[{kind:'Deployment',name:d.metadata.name,uid:d.metadata.uid,controller:true}]},spec:{replicas:1,template:structuredClone(d.spec.template)}};const p=pod(d.metadata.name+'-pod','ReplicaSet',rs.metadata.uid,d.spec.template);data.push(rs,p);return p;}
test('valid first and changed policy rejected',()=>{const f=fixture();a.equal(verify(...f).passed,true);f[1].authorityInputs.streamPolicies.push({version:2});a.throws(()=>verify(...f),/RUNTIME_OWNER_INPUTS_CHANGED/);});
test('changed text rejected even with matching advertised hash',()=>{const f=fixture();verify(...f);const m=f[2].items.find(x=>x.metadata.name==='map-acl');m.data.acl='changed\n';m.metadata.annotations['runtime.veyviz.com/config-hash']='sha256:'+createHash('sha256').update(m.data.acl).digest('hex');a.throws(()=>verify(...f),/GENERATED_BYTES_CHANGED/);});
test('stale status generation rejected',()=>{const f=fixture();verify(...f);f[0].status.appliedGeneration=3;f[1].status.appliedGeneration=3;a.throws(()=>verify(...f),/STALE_GENERATION/);});
test('foreign owner and changed controller image rejected',()=>{const f=fixture();verify(...f);f[2].items.find(x=>x.kind==='ReplicaSet'&&x.metadata.name==='runtime-config-controller-rs').metadata.ownerReferences[0].uid='foreign';a.throws(()=>verify(...f),/OWNER_GRAPH_CHANGED/);const g=fixture();verify(...g);g[5].spec.containers[0].image='foreign';a.throws(()=>verify(...g),/POD_IMAGE_CHANGED/);});
test('missing owned ControllerRevision and invalid patch rejected',()=>{const f=fixture();verify(...f);f[3].items=[];a.throws(()=>verify(...f),/CONTROLLER_REVISION_MISSING/);for(const marker of [undefined,'merge']){const g=fixture();verify(...g);g[3].items[0].data.spec.template.$patch=marker;a.throws(()=>verify(...g),/CONTROLLER_REVISION_PATCH_INVALID/);}});


function observationFixture() {
 const [before,after,runtime,revisions,podBefore,podAfter]=fixture();
 before.authorityInputs.snapshots=[{_id:'tenant-a',tenantId:'tenant-a',snapshot:{cameras:[]}}];
 before.authorityInputs.streamPolicies=[{tenantId:'tenant-a',cameraRecordId:'orphan'}];
 after.authorityInputs=structuredClone(before.authorityInputs);
 const hash=x=>createHash('sha256').update(x).digest('hex'),canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
 const admitted={tenantIdsSha256:hash(canonical(['tenant-a'])),authorityDatabaseSha256:hash(before.authorityDatabase),authorityUriSha256:before.authorityUriSha256,configSha256:hash(canonical(before.config)),controllerImage:img,rendererSourceRevision:'b'.repeat(40)};
 return {before,after,runtime,revisions,podBefore,podAfter,admitted,renderer:{image:img,sourceRevision:'b'.repeat(40)}};
}
test('valid observation retains legacy orphans without asserting acceptance',()=>{const f=observationFixture(), proof=verifyObservation(f);a.equal(proof.kind,'runtime-owner-validated-observation-v1');a.equal(proof.runtimeAcceptance,false);a.match(proof.referenceSha256,/^[a-f0-9]{64}$/);a.equal('passed' in proof,false);});
test('coherent foreign render and foreign tenant are refused from valid observations',()=>{
 const f=observationFixture();verifyObservation(f);
 const foreign='foreign\n', hash='sha256:'+createHash('sha256').update(foreign).digest('hex');
 const map=f.runtime.items.find(x=>x.metadata.name==='map-acl');map.data.acl=foreign;map.metadata.annotations['runtime.veyviz.com/config-hash']=hash;
 for(const o of [f.before,f.after])o.status.targets.acl.hash=hash;
 f.runtime.items.find(x=>x.metadata.name==='runtime-config-status').data['status.json']=JSON.stringify(f.before.status);
 f.runtime.items.find(x=>x.kind==='StatefulSet').spec.template.metadata.annotations['runtime.veyviz.com/expected-acl-hash']=hash;
 a.throws(()=>verifyObservation(f),/GENERATED_BYTES_CHANGED/);
 const g=observationFixture();verifyObservation(g);for(const o of [g.before,g.after])o.authorityInputs.snapshots.push({_id:'foreign',tenantId:'foreign',snapshot:{cameras:[]}});a.throws(()=>verifyObservation(g),/OWNER_TENANT_SET_CHANGED/);
 const h=observationFixture();verifyObservation(h);for(const o of [h.before,h.after])o.authorityInputs.streamPolicies.push({tenantId:'foreign'});a.throws(()=>verifyObservation(h),/OWNER_POLICY_TENANT_CHANGED/);
});
test('changed immutable source, config and bracket are refused from valid observations',()=>{
 for(const mutate of [f=>{f.renderer.sourceRevision='c'.repeat(40)},f=>{f.before.config.namespace='other'},f=>{f.after.authorityInputs.streamPolicies.push({tenantId:'tenant-a'})}]){const f=observationFixture();verifyObservation(f);mutate(f);a.throws(()=>verifyObservation(f));}
});
