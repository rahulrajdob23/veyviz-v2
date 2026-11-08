'use strict';
const {test}=require('node:test'), a=require('node:assert/strict'), {createHash}=require('node:crypto');
const {invariant}=require('./runtime-owner-invariant.cjs');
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
function observationFixture() {
 const [before,after,runtime,revisions,podBefore,podAfter]=fixture();
 before.authorityInputs.snapshots=[{_id:'tenant-a',tenantId:'tenant-a',snapshot:{cameras:[]}}];
 before.authorityInputs.streamPolicies=[{tenantId:'tenant-a',cameraRecordId:'orphan'}];
 after.authorityInputs=structuredClone(before.authorityInputs);
 const hash=x=>createHash('sha256').update(x).digest('hex'),canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
 const admitted={tenantIdsSha256:hash(canonical(['tenant-a'])),authorityDatabaseSha256:hash(before.authorityDatabase),authorityUriSha256:before.authorityUriSha256,configSha256:hash(canonical(before.config)),controllerImage:img,rendererSourceRevision:'b'.repeat(40)};
 return {before,after,runtime,revisions,podBefore,podAfter,admitted,renderer:{image:img,sourceRevision:'b'.repeat(40)}};
}

const nativeKinds=new Set(['Deployment','StatefulSet','DaemonSet','CronJob','Pod','ReplicaSet','Job','NetworkPolicy']);
function nativeFrom(items){return {items:structuredClone(items.filter(x=>nativeKinds.has(x.kind)))};}
function prepared() {
 const observation=observationFixture(), items=observation.runtime.items;
 const deployment=items.find(x=>x.kind==='Deployment'&&x.metadata.name==='cloud-processor');
 deployment.metadata.annotations={'deployment.kubernetes.io/revision':'1'};deployment.spec.template.metadata.labels={app:'processor'};
 const rs=items.find(x=>x.kind==='ReplicaSet'&&x.metadata.name==='cloud-processor-rs');
 rs.metadata.name='cloud-processor-abc';rs.metadata.generation=1;rs.status={observedGeneration:1,replicas:1,readyReplicas:1,availableReplicas:1};rs.metadata.labels={'pod-template-hash':'abc'};rs.metadata.annotations={'deployment.kubernetes.io/revision':'1'};
 rs.spec.selector={matchLabels:{'pod-template-hash':'abc'}};rs.spec.template.metadata.labels={app:'processor','pod-template-hash':'abc'};
 const inactive=structuredClone(rs);inactive.metadata.name='cloud-processor-def';inactive.metadata.uid='inactive-uid';inactive.metadata.labels['pod-template-hash']='def';inactive.metadata.annotations['deployment.kubernetes.io/revision']='2';inactive.spec.replicas=0;inactive.status={observedGeneration:1,replicas:0,readyReplicas:0,availableReplicas:0};inactive.spec.selector.matchLabels['pod-template-hash']='def';inactive.spec.template.metadata.labels['pod-template-hash']='def';items.push(inactive);
 const pod=items.find(x=>x.kind==='Pod'&&x.metadata.name==='cloud-processor-pod');pod.metadata.name='cloud-processor-abc-pod';pod.metadata.generateName='cloud-processor-abc-';pod.metadata.ownerReferences[0].name=rs.metadata.name;pod.metadata.labels={'pod-template-hash':'abc'};pod.metadata.annotations={'runtime.veyviz.com/processor-manifest-hash':deployment.spec.template.metadata.annotations['runtime.veyviz.com/processor-manifest-hash']};
 const v=items.find(x=>x.kind==='StatefulSet'&&x.metadata.name==='vernemq'),vp=items.find(x=>x.kind==='Pod'&&x.metadata.name==='vernemq-0');vp.metadata.annotations={'runtime.veyviz.com/expected-acl-hash':v.spec.template.metadata.annotations['runtime.veyviz.com/expected-acl-hash']};
 for(const item of items)if(!item.metadata.uid)item.metadata.uid='uid-'+item.kind+'-'+item.metadata.name;
 const native=nativeFrom(items);return {observation,native};
}
function evolve(input){
 const f=structuredClone(input),o=f.observation,items=o.runtime.items,req=o.before.request,status=o.before.status;
 req.generation++;o.after.request.generation=req.generation;status.observedGeneration=req.generation;status.appliedGeneration=req.generation;o.after.status=structuredClone(status);
 for(const target of ['acl','processor','transcoder']){
  const entry=o.before.generatedConfigMaps.find(x=>x.target===target),text=target+' evolved\n',hash='sha256:'+createHash('sha256').update(text).digest('hex');entry.configMap.data[target]=text;entry.hash=hash;entry.configMap.annotations['runtime.veyviz.com/generated-generation']=String(req.generation);entry.configMap.annotations['runtime.veyviz.com/config-hash']=hash;status.targets[target].hash=hash;
  const cm=items.find(x=>x.kind==='ConfigMap'&&x.metadata.name===entry.configMap.name);cm.data=structuredClone(entry.configMap.data);cm.metadata.annotations=structuredClone(entry.configMap.annotations);
  const [kind,name,isTemplate,key]=refs[target],work=items.find(x=>x.kind===kind&&x.metadata.name===name);(isTemplate?work.spec.template.metadata.annotations:work.metadata.annotations)[key]=hash;
  if(target==='processor'){
   const rs=items.find(x=>x.kind==='ReplicaSet'&&x.metadata.name==='cloud-processor-abc'),pod=items.find(x=>x.kind==='Pod'&&x.metadata.name==='cloud-processor-abc-pod');
   rs.spec.template.metadata.annotations[key]=hash;pod.metadata.annotations[key]=hash;
  }
  if(target==='acl'){const pod=items.find(x=>x.kind==='Pod'&&x.metadata.name==='vernemq-0');pod.metadata.annotations[key]=hash;const rev=o.revisions.items[0];rev.data.spec.template.metadata.annotations[key]=hash;}
 }
 const processor=items.find(x=>x.kind==='Deployment'&&x.metadata.name==='cloud-processor');processor.metadata.annotations['deployment.kubernetes.io/revision']='3';
 const rs=items.find(x=>x.kind==='ReplicaSet'&&x.metadata.name==='cloud-processor-abc');rs.metadata.name='cloud-processor-xyz';rs.metadata.uid='new-active-rs';rs.metadata.labels['pod-template-hash']='xyz';rs.metadata.annotations['deployment.kubernetes.io/revision']='3';rs.spec.selector.matchLabels['pod-template-hash']='xyz';rs.spec.template.metadata.labels['pod-template-hash']='xyz';
 const pod=items.find(x=>x.kind==='Pod'&&x.metadata.name==='cloud-processor-abc-pod');pod.metadata.name='cloud-processor-xyz-pod';pod.metadata.uid='new-processor-pod';pod.metadata.generateName='cloud-processor-xyz-';pod.metadata.labels['pod-template-hash']='xyz';pod.metadata.ownerReferences[0].uid=rs.metadata.uid;pod.metadata.ownerReferences[0].name=rs.metadata.name;
 const stateful=items.find(x=>x.kind==='StatefulSet'&&x.metadata.name==='vernemq');stateful.status.currentRevision='rev2';stateful.status.updateRevision='rev2';o.revisions.items[0].metadata.name='rev2';const vp=items.find(x=>x.kind==='Pod'&&x.metadata.name==='vernemq-0');vp.metadata.uid='new-vernemq-pod';vp.metadata.labels['controller-revision-hash']='rev2';
 o.after.generatedConfigMaps=structuredClone(o.before.generatedConfigMaps);o.after.status=structuredClone(status);
 items.find(x=>x.metadata.name==='runtime-config-request').data['request.json']=JSON.stringify(req);
 items.find(x=>x.metadata.name==='runtime-config-status').data['status.json']=JSON.stringify(status);
 f.native=nativeFrom(items);return f;
}
function differs(mutator){const baseline=prepared(),x=invariant(baseline),changed=structuredClone(baseline);mutator(changed);let y;try{y=invariant(changed);}catch{return;}a.notDeepEqual(x,y);}
test('legitimate owner hash evolution preserves the invariant',()=>{const baseline=prepared(),changed=evolve(baseline),x=invariant(baseline),y=invariant(changed);a.equal(x.workloadsInvariantSha256,y.workloadsInvariantSha256);a.equal(x.runtimeInvariantSha256,y.runtimeInvariantSha256);});
test('extra pod specification and unrelated changes cannot disappear',()=>{
 for(const change of [p=>{p.spec.volumes=[{name:'foreign'}]},p=>{p.spec.containers[0].env=[{name:'X',value:'x'}]},p=>{p.spec.securityContext={runAsUser:0}},p=>{p.spec.initContainers=[{name:'extra',image:'foreign'}]}]) differs(f=>{change(f.observation.runtime.items.find(x=>x.kind==='Pod'&&x.metadata.name==='cloud-processor-abc-pod'));f.native=nativeFrom(f.observation.runtime.items);});
});

test('ReplicaSet, parent and inventory changes cannot disappear',()=>{
 const mutateBoth=(f,fn)=>{fn(f.observation.runtime.items);f.native=nativeFrom(f.observation.runtime.items);};
 for(const change of [
  items=>{items.find(x=>x.kind==='ReplicaSet'&&x.metadata.name==='cloud-processor-abc').spec.selector.matchLabels.extra='x'},
  items=>{items.find(x=>x.kind==='ReplicaSet'&&x.metadata.name==='cloud-processor-abc').spec.template.spec.volumes=[{name:'foreign'}]},
  items=>{items.find(x=>x.kind==='ReplicaSet'&&x.metadata.name==='cloud-processor-abc').metadata.labels.extra='x'},
  items=>{items.find(x=>x.kind==='ReplicaSet'&&x.metadata.name==='cloud-processor-abc').metadata.ownerReferences[0].uid='foreign'},
  items=>{items.find(x=>x.kind==='ReplicaSet'&&x.metadata.name==='cloud-processor-def').status.replicas=1},
  items=>{const active=items.find(x=>x.kind==='Pod'&&x.metadata.name==='cloud-processor-abc-pod'),p=structuredClone(active);p.metadata.name='cloud-processor-def-old';p.metadata.uid='inactive-pod';p.metadata.ownerReferences[0].uid='inactive-uid';p.metadata.ownerReferences[0].name='cloud-processor-def';p.status.phase='Succeeded';items.push(p)},
  items=>{items.splice(items.findIndex(x=>x.kind==='ReplicaSet'&&x.metadata.name==='cloud-processor-def'),1)},
  items=>{const r=structuredClone(items.find(x=>x.kind==='ReplicaSet'&&x.metadata.name==='cloud-processor-def'));r.metadata.name='cloud-processor-ghi';r.metadata.uid='new-rs';r.metadata.labels['pod-template-hash']='ghi';r.spec.selector.matchLabels['pod-template-hash']='ghi';r.spec.template.metadata.labels['pod-template-hash']='ghi';items.push(r)},
  items=>{items.find(x=>x.kind==='ConfigMap'&&x.metadata.name==='runtime-config-request').data.extra='foreign'},
  items=>{items.find(x=>x.kind==='ConfigMap'&&x.metadata.name==='runtime-config-status').metadata.ownerReferences=[{kind:'Deployment',name:'foreign',uid:'foreign',controller:true}]},
  items=>{items.find(x=>x.kind==='ConfigMap'&&x.metadata.name==='runtime-config-status').metadata.finalizers=['foreign']},
  items=>{items.push({kind:'Service',metadata:{namespace,name:'unrelated',uid:'unrelated-uid'},spec:{type:'ClusterIP'}})},
 ]) differs(f=>mutateBoth(f,change));
});

test('native common object must exactly match protected observation',()=>{
 const f=prepared();invariant(f);f.native.items.find(x=>x.kind==='Deployment'&&x.metadata.name==='cloud-processor').spec.replicas=2;
 a.throws(()=>invariant(f),/NATIVE_PROTECTED_OBSERVATION_CHANGED/);
});
test('only the two exact owned hooks leave effect invariant',()=>{
 const original=prepared(),items=original.observation.runtime.items;
 for(const [i,name] of ['mongodb-backup-restore-proof','mongodb-index-migrations'].entries()){
  const uid='hook-'+i;items.push({kind:'Job',metadata:{namespace,name,uid},spec:{fixture:'first'}});
  items.push({kind:'Pod',metadata:{namespace,name:name+'-pod',uid:uid+'-pod',labels:{'job-name':name},ownerReferences:[{kind:'Job',name,uid,controller:true}]},spec:{containers:[]},status:{containerStatuses:[]}});
 }
 original.native=nativeFrom(items);const first=invariant(original),changed=structuredClone(original);
 for(const x of changed.observation.runtime.items.filter(x=>x.kind==='Job'&&x.metadata.name.startsWith('mongodb-'))){
  const old=x.metadata.uid;x.metadata.uid+='-new';x.spec.fixture='second';
  const pod=changed.observation.runtime.items.find(y=>y.kind==='Pod'&&y.metadata.ownerReferences?.some(r=>r.uid===old));pod.metadata.uid+='-new';pod.metadata.ownerReferences[0].uid=x.metadata.uid;
 }
 changed.native=nativeFrom(changed.observation.runtime.items);const second=invariant(changed);
 a.notEqual(first.runtimeInvariantSha256,second.runtimeInvariantSha256);a.equal(first.effectInvariantSha256,second.effectInvariantSha256);
 const foreign=structuredClone(original);foreign.observation.runtime.items.find(x=>x.kind==='Pod'&&x.metadata.name==='mongodb-index-migrations-pod').metadata.ownerReferences[0].uid='foreign';foreign.native=nativeFrom(foreign.observation.runtime.items);a.throws(()=>invariant(foreign),/HOOK_POD_PARENT_CHANGED/);
 const labels=structuredClone(original);labels.observation.runtime.items.find(x=>x.kind==='Pod'&&x.metadata.name==='mongodb-index-migrations-pod').metadata.labels['job-name']='mongodb-backup-restore-proof';labels.native=nativeFrom(labels.observation.runtime.items);a.throws(()=>invariant(labels),/HOOK_POD_LABEL_CHANGED/);
});

test('native inventory must contain exactly the protected native-kind subset',()=>{
 const valid=prepared();invariant(valid);
 const missing=structuredClone(valid);missing.native.items=missing.native.items.filter(x=>!(x.kind==='Deployment'&&x.metadata.name==='cloud-processor'));a.throws(()=>invariant(missing));
 const extra=structuredClone(valid);extra.native.items.push(structuredClone(extra.observation.runtime.items.find(x=>x.kind==='ConfigMap'&&x.metadata.name==='runtime-config-request')));a.throws(()=>invariant(extra));
 const foreign=structuredClone(valid);foreign.native.items.push({kind:'Job',metadata:{namespace,name:'not-in-protected',uid:'foreign-job'},spec:{}});a.throws(()=>invariant(foreign));
});

test('unrelated workload readiness is required before either boundary can pass',()=>{
 const good=prepared();invariant(good);
 for(const field of ['readyReplicas','observedGeneration','availableReplicas']){
  const bad=structuredClone(good),work=bad.observation.runtime.items.find(x=>x.kind==='Deployment'&&x.metadata.name==='live-transcoder');
  work.status[field]=0;bad.native=nativeFrom(bad.observation.runtime.items);
  a.throws(()=>invariant(bad),/WORKLOAD_NOT_READY|WORKLOAD_NOT_AVAILABLE/);
 }
});
