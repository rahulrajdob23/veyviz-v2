import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {ORDINARY_KEYS,ORDINARY_SLOTS,ORDINARY_KIND,ORDINARY_ORIGINS,ordinaryMixedAuthorities,
  assertOrdinaryDescriptor,assertOrdinaryOrigin,assertOrdinaryResourceCopies,assertOrdinaryHookImageAdmission,
  assertOrdinaryOperationBudget,assertOrdinaryPods} from './ordinary-component-reuse.mjs';
import {HELD_OPERATION_BUDGET} from './topology-analytics-component-reuse.mjs';
const image=key=>({repository:'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/'+key,digest:'sha256:'+'0'.repeat(64)});
const ref=row=>row.repository+'@'+row.digest;
function fixture(){
  const images=Object.fromEntries(ORDINARY_KEYS.map(key=>[key,image(key)]));
  const values={images:Object.fromEntries(ORDINARY_KEYS.map(key=>{const [repository,digest]=ORDINARY_ORIGINS[key].imageRef.split('@');return [key,{repository,digest}];}))};
  const selection={kind:ORDINARY_KIND,selectedKeys:ORDINARY_KEYS,rootReviewed:true,unsignedIteration:{path:'iteration'},reviewedSourceIntegration:{kind:'audited-release-maintenance-source-v1'},sourceControl:{executorCommit:'a'.repeat(40)},ordinaryComponentReuse:{kind:'closed-ordinary-application-image-reuse-v1',rootReviewed:true,slots:ORDINARY_SLOTS,imageOrigins:ORDINARY_ORIGINS,sourceControl:{executorCommit:'a'.repeat(40)}}};
  const bodies=new Map();
  for(const slot of ORDINARY_SLOTS){
    const id=slot.kind+'/'+slot.name;
    if(!bodies.has(id))bodies.set(id,{apiVersion:slot.kind==='Job'?'batch/v1':'apps/v1',kind:slot.kind,metadata:{name:slot.name,namespace:'veyviz-staging'},spec:{template:{metadata:{labels:{'app.kubernetes.io/name':slot.name}},spec:{containers:[]}}}});
    const spec=bodies.get(id).spec.template.spec;spec[slot.containerGroup]??=[];
    spec[slot.containerGroup].push({name:slot.container,image:ref(images[slot.key]),command:['existing-command'],env:[{name:'EXISTING_VALUE',value:'retained'}]});
  }
  bodies.set('ConfigMap/keycloak-config',{apiVersion:'v1',kind:'ConfigMap',metadata:{name:'keycloak-config'},data:{KC_DB_POOL_MAX_SIZE:'10'}});
  bodies.set('Secret/retained',{apiVersion:'v1',kind:'Secret',metadata:{name:'retained'},data:{sentinel:'private-test-fixture'}});
  const resource=body=>[body.apiVersion+'/'+body.kind+'/'+(body.metadata.namespace??'')+'/'+body.metadata.name,body];
  const before=[...bodies.values()].map(resource),after=structuredClone(before);
  for(const [,body] of after)for(const slot of ORDINARY_SLOTS.filter(s=>s.kind===body.kind&&s.name===body.metadata.name))body.spec.template.spec[slot.containerGroup].find(c=>c.name===slot.container).image=ref(values.images[slot.key]);
  const packet={selectedImages:selection,hub:{manifest:{path:'manifest'},hooks:{path:'hooks'},values:{path:'values'},candidateResourcesSha256:'b'.repeat(64)}};
  const readPin=pin=>pin.path==='values'?JSON.stringify({images}):pin.path==='manifest'?JSON.stringify(before):JSON.stringify({attempt:'stg133-20261010-'+'c'.repeat(36)});
  const options={packet,beforeText:JSON.stringify(before),afterText:JSON.stringify(after),values,qualifiedImages:[...Object.values(images).map(ref),...Object.values(values.images).map(ref)],resources:JSON.parse,readPin};
  return {packet,before,after,options,readPin};
}
test('exact ordinary images cover aliased Deployments, migration containers and StatefulSet init',()=>{
  const {options}=fixture(),result=assertOrdinaryResourceCopies(options);
  assert(result.changed.includes('Deployment/forensics-dependency-facade'));
  assert(result.changed.includes('Deployment/media-proof-publisher'));
  assert(result.changed.includes('StatefulSet/vernemq'));
  assert.equal(result.changedHookImages.length,4);assert.equal(result.copiesBefore,result.copiesAfter);
});
test('ordinary selection rejects every mixed effect and arbitrary key/slot/origin',()=>{
  for(const authority of ordinaryMixedAuthorities){const {packet}=fixture();packet.selectedImages[authority]={};assert.throws(()=>assertOrdinaryDescriptor(packet.selectedImages));}
  for(const mutate of [s=>s.selectedKeys=[...ORDINARY_KEYS,'iam-service'],s=>s.ordinaryComponentReuse.slots=[...ORDINARY_SLOTS,{key:'iam-service'}],s=>s.ordinaryComponentReuse.imageOrigins={...ORDINARY_ORIGINS,keycloak:{...ORDINARY_ORIGINS.keycloak,buildId:'f'.repeat(36)}}]){const {packet}=fixture();mutate(packet.selectedImages);assert.throws(()=>assertOrdinaryDescriptor(packet.selectedImages));}
});
test('complete comparator refuses config, Secret, command, environment and extra image edits',()=>{
  const mutations=[rows=>rows.find(([,b])=>b.kind==='ConfigMap')[1].data.KC_DB_POOL_MAX_SIZE='11',rows=>rows.find(([,b])=>b.kind==='Secret')[1].data.sentinel='changed',rows=>rows.find(([,b])=>b.metadata.name==='keycloak')[1].spec.template.spec.containers[0].command=['changed'],rows=>rows.find(([,b])=>b.metadata.name==='keycloak')[1].spec.template.spec.containers[0].env[0].value='changed',rows=>rows.find(([,b])=>b.metadata.name==='vernemq')[1].spec.template.spec.initContainers[0].image='unqualified'];
  for(const mutate of mutations){const {options,after}=fixture();mutate(after);assert.throws(()=>assertOrdinaryResourceCopies({...options,afterText:JSON.stringify(after)}));}
});
test('resource duplicates are compared as a complete multiset',()=>{
  const {options,before,after}=fixture();before.push(structuredClone(before[0]));after.push(structuredClone(after[0]));
  assertOrdinaryResourceCopies({...options,beforeText:JSON.stringify(before),afterText:JSON.stringify(after)});
  after.at(-1)[1].spec.template.spec.containers[0].env=[];
  assert.throws(()=>assertOrdinaryResourceCopies({...options,beforeText:JSON.stringify(before),afterText:JSON.stringify(after)}));
});
test('held CronJob and Pod image provenance remains enforced',()=>{
  for(const kind of ['CronJob','Pod']){
    const {options,before,after}=fixture(),pod={containers:[{name:'held',image:'unqualified'}]};
    const body={apiVersion:'batch/v1',kind,metadata:{name:'held-extra'},spec:kind==='Pod'?pod:{jobTemplate:{spec:{template:{spec:pod}}}}};
    before.push(['held-extra',body]);after.push(['held-extra',structuredClone(body)]);
    assert.throws(()=>assertOrdinaryResourceCopies({...options,beforeText:JSON.stringify(before),afterText:JSON.stringify(after)}));
  }
});
test('changed hook executable image requires separate exact migration proof',()=>{
  const {packet,options,readPin}=fixture(),comparison=assertOrdinaryResourceCopies(options);
  assert.throws(()=>assertOrdinaryHookImageAdmission(packet,comparison,readPin));
  packet.selectedImages.ordinaryComponentReuse.hookImageAdmission={kind:'existing-admitted-ordinary-hook-image-inputs-v1',rootReviewed:true,changedHookImages:[],executorCommit:packet.selectedImages.sourceControl.executorCommit};
  assert.throws(()=>assertOrdinaryHookImageAdmission(packet,comparison,readPin));
});
test('native origin cannot relabel source, build, digest or config',()=>{
  const {packet}=fixture(),key='keycloak',expected=ORDINARY_ORIGINS[key],record={classification:'first-party',imageRef:expected.imageRef};
  assertOrdinaryOrigin(packet.selectedImages,key,record,expected);
  for(const field of ['buildId','sourceRevision','releaseConfigDigest'])assert.throws(()=>assertOrdinaryOrigin(packet.selectedImages,key,record,{...expected,[field]:'changed'}));
  assert.throws(()=>assertOrdinaryOrigin(packet.selectedImages,key,{...record,imageRef:ORDINARY_ORIGINS.web.imageRef},expected));
});
test('ordinary reserve stays finite and refuses short first-effect deadline',()=>{
  const {packet}=fixture(),now=Date.parse('2026-10-10T15:00:00.000Z'),attempt='stg133-20261010-'+'c'.repeat(36);
  const lease={...HELD_OPERATION_BUDGET,attempt,executorCommit:packet.selectedImages.sourceControl.executorCommit,issuedAtUtc:new Date(now).toISOString(),hardDeadlineUtc:new Date(now+1900000).toISOString()};
  packet.selectedImages.ordinaryComponentReuse.operationBudget=lease;
  const iteration={attempt,executorCommit:lease.executorCommit,ordinaryComponentReuse:structuredClone(packet.selectedImages.ordinaryComponentReuse)};
  assertOrdinaryOperationBudget(packet.selectedImages,{now,atFirstEffect:true,iteration});
  assert.throws(()=>assertOrdinaryOperationBudget(packet.selectedImages,{now:now+20000,atFirstEffect:true,iteration}));
});
test('pod readback uses exact alias/container map and successful init imageID',()=>{
  const {packet,before,options,readPin}=fixture();
  const pods={items:before.filter(([,body])=>body.kind==='Deployment'||body.kind==='StatefulSet').map(([,body])=>{
    const spec=structuredClone(body.spec.template.spec);
    for(const slot of ORDINARY_SLOTS.filter(s=>s.kind===body.kind&&s.name===body.metadata.name))spec[slot.containerGroup].find(c=>c.name===slot.container).image=ref(options.values.images[slot.key]);
    return {metadata:{labels:body.spec.template.metadata.labels},spec,status:{phase:'Running',containerStatuses:spec.containers.map(c=>({name:c.name,ready:true,imageID:c.image})),initContainerStatuses:(spec.initContainers??[]).map(c=>({name:c.name,imageID:c.image,state:{terminated:{exitCode:0}}}))}};
  })};
  assertOrdinaryPods({packet,pods,...options,readPin});
  pods.items.find(p=>p.spec.initContainers?.length).status.initContainerStatuses[0].state.terminated.exitCode=1;
  assert.throws(()=>assertOrdinaryPods({packet,pods,...options,readPin}));
});

test('actual canonical checker dispatch preserves ordinary scope and rejects mixed authority',async()=>{
  const checker=await import('./assert-reviewed-runtime-custody.mjs');
  for(const authority of ordinaryMixedAuthorities){
    const {packet}=fixture();packet.selectedImages[authority]={};
    packet.selectedImages.schema=1;packet.selectedImages.expiresAt=new Date(Date.now()+60000).toISOString();
    packet.selectedImages.sourceRevision='400a92a6420b3aa30bbd863b5aca9210836048e7';packet.preserveAdminRuntime=true;
    assert.throws(()=>checker.checkSelectedCustody(packet));
  }
  const {packet,before,after,options}=fixture(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'ordinary-canonical-'));
  try{
    const write=(name,text)=>{const file=path.join(dir,name);fs.writeFileSync(file,text);return {path:file,sha256:createHash('sha256').update(text).digest('hex')};};
    const bodyText=rows=>rows.map(([,body])=>JSON.stringify(body)).join('\n---\n');
    const beforeText=bodyText(before),afterText=bodyText(after);
    packet.hub.manifest=write('manifest.yaml',beforeText);packet.hub.hooks=write('hooks.yaml','');
    packet.hub.values=write('values.json',options.readPin({path:'values'}));
    packet.selectedImages.baselineCopies={manifest:before.length,hooks:0,total:before.length,identities:before.length,resourcesSHA256:checker.resourceHash(beforeText+'\n---\n')};
    const comparison=checker.assertSelectedResourceCopies({...options,packet,beforeText,afterText});
    assert.equal(comparison.changedHookImages.length,4);
    assert(checker.selectedWorkloadsFor(packet).includes('forensics-dependency-facade'));
    after.find(([,body])=>body.kind==='Secret')[1].data.sentinel='changed';
    assert.throws(()=>checker.assertSelectedResourceCopies({...options,packet,beforeText,afterText:bodyText(after)}));
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
