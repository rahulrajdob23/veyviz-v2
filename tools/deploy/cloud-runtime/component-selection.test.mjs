import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {COMPONENT_LANES,assertComponentTemplate,cloneFreshRuntime,assertComponentPrepared,verifyComponentIssued,SAME_CAPTURE_FIELDS,currentNativeInventory,bindSameCaptureComponent,deriveSpecialMerge,deriveOrdinaryReportsMerge} from './component-selection.mjs';
import {issueCloud} from './issue-cloud-runtime.mjs';
import {mergeSelectedFirstPartyBuildEvidence,mergeFirstPartyBuildEvidence} from '../merge-first-party-build-evidence.mjs';
import {EXPECTED_IMAGES} from '../validate-cloudbuild-images.mjs';
import {EXTERNAL_IMAGES,EXPECTED_EXTERNAL_SOURCES} from '../generate-helm-image-values.mjs';
import {buildImageSigningManifest} from '../generate-image-signing-manifest.mjs';
import * as checker from '../assert-reviewed-runtime-custody.mjs';
import * as gateway from '../gateway-component-reuse.mjs';
import * as owner from '../topology-analytics-component-reuse.mjs';
import * as identity from '../identity-component-reuse.mjs';
import {CURRENT_APPLICATION_SLOTS} from '../current-application-image-reuse.mjs';
import {RELEASE_APPLICATION_SOURCE} from '../release-source-inventory.mjs';

const executorCommit='a'.repeat(40),now=1700000000000;
const ref={path:'/run/veyviz-private/inputs/evidence.json',sha256:'b'.repeat(64)};
function fixture(lane='ordinary19',at=now){
  const hardDeadlineUtc=new Date(at+3600000).toISOString(),lease={rootReviewed:true,attempt:'stg133-20261010-00000000-0000-4000-8000-000000000001',executorCommit,hardDeadlineUtc};
  const sourceControl={executorCommit,allowedFiles:['closed-control.mjs'],fileHashes:{'closed-control.mjs':'c'.repeat(64)}};
  const definition=COMPONENT_LANES[lane],runtimeInputs={externalBuild:ref,externalEvidence:ref,firstPartyBuild:ref};
  const selectedImages={schema:1,kind:definition.kind,rootReviewed:true,selectedKeys:structuredClone(definition.keys),expiresAt:hardDeadlineUtc,sourceControl,firstPartyBuild:ref,reviewedSourceIntegration:{rootReviewed:true},[definition.descriptor]:{rootReviewed:true,sourceControl,operationBudget:lease}};
  selectedImages[definition.descriptor].reviewedSourceIntegration=selectedImages.reviewedSourceIntegration;
  if(lane==='dashboardConfig')Object.assign(selectedImages.dashboardRuntimeActivation,{
    kind:'dashboard-runtime-activation-v1',mode:'retained-images',target:{tenantId:'gated-community',siteId:'aluva-ekm'},executorCommit,
    baseline:{revision:225,values:ref,manifest:ref,hooks:ref},settings:{streamEnabled:'1',trialScope:'gated-community:aluva-ekm',exactCrossingEnabled:'true'},
    exactConfig:ref,hookEffect:null});
  if(lane==='currentApplication5')Object.assign(selectedImages.currentApplicationImageReuse,{
    kind:'current-five-application-image-reuse-v1',sourceRevision:RELEASE_APPLICATION_SOURCE,slots:CURRENT_APPLICATION_SLOTS,nativeBuilds:[ref],mergeSelection:ref,
    imageOrigins:Object.fromEntries(definition.keys.map(key=>[key,{imageRef:'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/'+key+'@sha256:'+'b'.repeat(64),
      buildId:'00000000-0000-0000-0000-000000000002',sourceRevision:RELEASE_APPLICATION_SOURCE,releaseConfigDigest:'sha256:'+'c'.repeat(64)}]))});
  const input={executorCommit,hardDeadlineUtc,lease};
  const template={kind:'root-reviewed-cloud-component-selection-v1',rootReviewed:true,lane,executorCommit,hardDeadlineUtc,lease,selectedImages,runtimeInputs,originSets:[{inputs:structuredClone(runtimeInputs),nativeBuilds:[ref]}]};
  return {input,template};
}
test('adapter accepts only maintained exact lane sets, including fixed Home3',()=>{
  for(const lane of Object.keys(COMPONENT_LANES)){const {template,input}=fixture(lane);assert.deepEqual(assertComponentTemplate(template,input,{now}).keys,COMPONENT_LANES[lane].keys);}
});
test('Home3 rejects missing, extra, substituted, duplicated, reordered keys and mixed authority',()=>{
  for(const mutate of [t=>t.selectedImages.selectedKeys.pop(),t=>t.selectedImages.selectedKeys.push('watchlist-service'),t=>t.selectedImages.selectedKeys[1]='web',t=>t.selectedImages.selectedKeys[2]='alerts-service',t=>t.selectedImages.selectedKeys.reverse(),t=>t.selectedImages.gatewayComponentReuse={rootReviewed:true},t=>t.selectedImages.kind=COMPONENT_LANES.initial3.kind]){
    const {template,input}=fixture('home3');mutate(template);assert.throws(()=>assertComponentTemplate(template,input,{now}));
  }
});
test('arbitrary, duplicated, reordered and combined selected keys are refused',()=>{
  for(const mutate of [t=>t.lane='full27',t=>t.selectedImages.selectedKeys.push('iam-service'),t=>t.selectedImages.selectedKeys[0]='arbitrary-service',t=>t.selectedImages.selectedKeys.reverse(),t=>t.selectedImages.selectedKeys.push(t.selectedImages.selectedKeys[0])]){
    const {template,input}=fixture();mutate(template);assert.throws(()=>assertComponentTemplate(template,input,{now}));
  }
});
test('mixed descriptors and implicit extra effect authority are refused',()=>{
  for(const lane of Object.keys(COMPONENT_LANES))for(const mixed of Object.values(COMPONENT_LANES)){
    if(mixed.descriptor===COMPONENT_LANES[lane].descriptor)continue;
    const {template,input}=fixture(lane);template.selectedImages[mixed.descriptor]={rootReviewed:true};assert.throws(()=>assertComponentTemplate(template,input,{now}));
  }
  for(const name of ['operationsBootstrapAddition','bootstrapRetirement','reportsSeccompProvisioning']){const {template,input}=fixture();template.selectedImages[name]={rootReviewed:true};assert.throws(()=>assertComponentTemplate(template,input,{now}));}
});
test('Gateway Operations alternative requires exact separately pinned existing authority',()=>{
  const {template,input}=fixture('gateway1');
  template.selectedImages.kind='gateway-binary-operations-runtime-follow-up';
  const operations={kind:'gated-community-operations-bootstrap-addition-v1',rootReviewed:true,preimageReview:ref};
  template.selectedImages.operationsBootstrapAddition=operations;template.selectedImages.gatewayComponentReuse.operationsBootstrapAddition=operations;
  assert.equal(assertComponentTemplate(template,input,{now}).keys[0],'api-gateway');
  for(const mutate of [t=>t.selectedImages.kind=COMPONENT_LANES.gateway1.kind,t=>t.selectedImages.operationsBootstrapAddition.kind='arbitrary-bootstrap',t=>t.selectedImages.operationsBootstrapAddition.rootReviewed=false,t=>t.selectedImages.operationsBootstrapAddition.preimageReview=null,t=>t.selectedImages.gatewayComponentReuse.operationsBootstrapAddition={...operations,extraEffect:true}]){const changed=structuredClone(template);mutate(changed);assert.throws(()=>assertComponentTemplate(changed,input,{now}));}
});
test('root review, executor, finite deadline and exact source inventory cannot be rebound',()=>{
  for(const mutate of [t=>t.rootReviewed=false,t=>t.executorCommit='d'.repeat(40),t=>t.hardDeadlineUtc=new Date(now-1).toISOString(),t=>t.lease.attempt='other-attempt',t=>t.selectedImages.sourceControl.executorCommit='e'.repeat(40),t=>t.selectedImages.expiresAt=new Date(now+1).toISOString()]){
    const {template,input}=fixture();const independent=structuredClone(input);mutate(template);assert.throws(()=>assertComponentTemplate(template,independent,{now}));
  }
  const {template,input}=fixture();assert.throws(()=>assertComponentTemplate(template,input,{now,sourceControl:{...template.selectedImages.sourceControl,fileHashes:{'closed-control.mjs':'d'.repeat(64)}}}));
});
test('the complete fresh live overlay survives exactly without Alerts additions',()=>{
  const live={images:Object.fromEntries(Array.from({length:38},(_,index)=>['image-'+index,{repository:'registry/'+index,digest:'sha256:'+String(index).padStart(64,'0')}])),runtimeFeatures:{facadeIam:true},mongodbIndexMigrations:{authorities:[{name:'existing',secretPath:'EXISTING_URI'}]},alerts:{retained:true},runtimePlaceholders:{retained:'unchanged'},operationsLedger:{tenantConfigOverrides:{demo:{enabled:true}}},nested:{array:[1,{flag:false}]}};
  const output=cloneFreshRuntime(live);assert.deepEqual(output,live);assert.notEqual(output,live);assert.notEqual(output.images,live.images);
  assert.equal(output.mongodbIndexMigrations.authorities.some(row=>row.name==='alerts-incidents'),false);
  output.nested.array[1].flag=true;assert.equal(live.nested.array[1].flag,false);
  assert.throws(()=>cloneFreshRuntime({...live,images:{}}));
});
test('prepared and issued custody must retain exact pinned component authority and origins',async()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'component-custody-'));
  try{
    const {template,input}=fixture('identity2',Date.now());
    const bytes=Buffer.from(JSON.stringify(template)),file=path.join(directory,'template.json');fs.writeFileSync(file,bytes);
    const templatePin={path:file,sha256:createHash('sha256').update(bytes).digest('hex')};
    const packet={rootReviewed:true,selectedImages:structuredClone(template.selectedImages)};
    const iteration={rootReviewed:true,attempt:input.lease.attempt,executorCommit,expiresAt:input.hardDeadlineUtc,reviewedSourceIntegration:template.selectedImages.reviewedSourceIntegration,runtimeInputs:template.runtimeInputs,originSets:template.originSets,identityComponentReuse:template.selectedImages.identityComponentReuse};
    const prep={componentSelection:templatePin,componentLane:'identity2',componentInput:input};
    const issued={componentSelection:templatePin,componentLane:'identity2',executorCommit,attempt:input.lease.attempt,selectedImageKeys:COMPONENT_LANES.identity2.keys};
    input.issuanceInputs={componentSelection:templatePin};
    await assertComponentPrepared(prep,packet,iteration);await verifyComponentIssued(input,issued,packet,iteration);
    const altered=structuredClone(packet);altered.selectedImages.identityComponentReuse.extraEffect={allowed:true};await assert.rejects(()=>assertComponentPrepared(prep,altered,iteration));
    const badOrigins=structuredClone(iteration);badOrigins.originSets[0].nativeBuilds[0].sha256='f'.repeat(64);await assert.rejects(()=>assertComponentPrepared(prep,packet,badOrigins));
    const badReview=structuredClone(iteration);delete badReview.reviewedSourceIntegration;await assert.rejects(()=>assertComponentPrepared(prep,packet,badReview));
    await assert.rejects(()=>verifyComponentIssued(input,{...issued,selectedImageKeys:['iam-service']},packet,iteration));
  }finally{fs.rmSync(directory,{recursive:true,force:true});}
});

// Exercise the real public dispatcher and its post-issuance verifier. The runner retains synthetic
// stage receipts here; canonical origin/effect qualification is covered by each resolver's Cloud tests.
test('actual issueCloud dispatches each typed lane through all four canonical stages',async()=>{
  assert.equal(process.platform,'linux','This suite runs in Cloud Build only');
  const boundary='/run/veyviz-private';fs.mkdirSync(boundary,{recursive:true,mode:0o700});
  for(const variant of [...Object.keys(COMPONENT_LANES),'gateway1+Operations']){
    const lane=variant==='gateway1+Operations'?'gateway1':variant;
    const fixtureDirectory=fs.mkdtempSync(path.join(boundary,'component-dispatch-'));
    const output=path.join(boundary,'issued-'+randomUUID().replaceAll('-',''));
    const write=(name,value)=>{const file=path.join(fixtureDirectory,name),bytes=Buffer.from(JSON.stringify(value));fs.writeFileSync(file,bytes,{mode:0o600});return {path:file,sha256:createHash('sha256').update(bytes).digest('hex')};};
    try{
      const {input,template}=fixture(lane,Date.now());
      if(lane==='dashboardConfig')template.selectedImages.dashboardRuntimeActivation.exactConfig=write('exact.json',
        {contractVersion:2,assignments:[{tenantId:'gated-community',sourceStream:'tenant:gated-community:publisher:real:analytics:footfall'}]});
      if(variant==='gateway1+Operations'){template.selectedImages.kind='gateway-binary-operations-runtime-follow-up';const operations={kind:'gated-community-operations-bootstrap-addition-v1',rootReviewed:true,preimageReview:ref};template.selectedImages.operationsBootstrapAddition=operations;template.selectedImages.gatewayComponentReuse.operationsBootstrapAddition=operations;}
      const templatePin=write('template.json',template);
      input.rootReviewed=true;input.repositoryRoot='/workspace';input.issuanceInputs={componentSelection:templatePin,operationLease:write('lease.json',input.lease),tailTerminal:write('tail.json',{}),originalRun:write('run.json',{})};
      const inputPin=write('input.json',input),capturePin=write('capture.json',{executorCommit});
      const calls=[];
      const run=async(file,args,directory,name)=>{
        assert.equal(file,process.execPath);assert.equal(directory,output);calls.push({script:path.basename(args[0]),name,args});
        if(name==='native-render')fs.writeFileSync(path.join(output,'native-render-preparation-native-test.actual.json'),'{}',{mode:0o600});
        if(name==='issuance'){
          const packet={rootReviewed:true,selectedImages:structuredClone(template.selectedImages)};
          if(lane==='dashboardConfig'){
            packet.hub={values:write('live.json',{})};
            packet.runtimeValues=write('runtime.json',{dashboardRuntime:template.selectedImages.dashboardRuntimeActivation.settings,
              analyticsExactCrossing:{config:JSON.parse(fs.readFileSync(template.selectedImages.dashboardRuntimeActivation.exactConfig.path))}});
          }
          const iteration={rootReviewed:true,attempt:input.lease.attempt,executorCommit,expiresAt:input.hardDeadlineUtc,reviewedSourceIntegration:template.selectedImages.reviewedSourceIntegration,runtimeInputs:template.runtimeInputs,originSets:template.originSets,[COMPONENT_LANES[lane].descriptor]:template.selectedImages[COMPONENT_LANES[lane].descriptor]};
          if(template.selectedImages.operationsBootstrapAddition)iteration.operationsBootstrapAddition=template.selectedImages.operationsBootstrapAddition;
          const issued={kind:'focused-runtime-custody-issuance-only',componentSelection:templatePin,componentLane:lane,executorCommit,attempt:input.lease.attempt,selectedImageKeys:COMPONENT_LANES[lane].keys,custody:write('custody.json',packet),iteration:write('iteration.json',iteration),runtimeWrites:0,familyClosures:0,accepted:false};
          fs.writeFileSync(path.join(output,'issued.actual.json'),JSON.stringify(issued),{mode:0o600});
        }
      };
      const result=await issueCloud(inputPin.path,capturePin.path,output,{run});
      assert.equal(result.path,path.join(output,'issued.actual.json'));
      assert.deepEqual(calls.map(call=>call.script),['prepare-cloud-runtime.mjs','review-cloud-runtime.mjs','render-cloud-runtime.mjs','finalize-cloud-runtime.mjs']);
      assert.deepEqual(calls.map(call=>call.name),['prepare','source-review','native-render','issuance']);
      assert.equal(calls[0].args[1],inputPin.path);assert.equal(calls[0].args[2],capturePin.path);
      const bad=structuredClone(input),badTemplate=structuredClone(template);badTemplate.selectedImages.selectedKeys.push('arbitrary-key');bad.issuanceInputs.componentSelection=write('bad-template.json',badTemplate);const badInput=write('bad-input.json',bad);
      let dispatched=false;
      await assert.rejects(issueCloud(badInput.path,capturePin.path,path.join(boundary,'issued-'+randomUUID().replaceAll('-','')),{run:async()=>{dispatched=true;}}));assert.equal(dispatched,false,'Arbitrary selection must fail before any subprocess');
    }finally{fs.rmSync(fixtureDirectory,{recursive:true,force:true});fs.rmSync(output,{recursive:true,force:true});}
  }
});

// Append to existing component-selection.test.mjs and register with actual imported modules.
// No SDK, service stack, filesystem or process execution. Execute only in Cloud Build.
export function registerSpecialMergeCloudTests({test,assert,createHash,deriveSpecialMerge,
  mergeSelectedFirstPartyBuildEvidence,mergeFirstPartyBuildEvidence,EXPECTED_IMAGES,EXTERNAL_IMAGES,gateway,owner,identity}) {
  const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
  const registry='asia-south1-docker.pkg.dev/veyviz-staging/veyviz',digest='sha256:'+'4'.repeat(64),config='sha256:'+'2'.repeat(64);
  const fixture=lane=>{
    const pins=new Map();
    const write=(name,value)=>{assert(!pins.has(name));const bytes=Buffer.from(JSON.stringify(value));pins.set(name,bytes);return {path:name,sha256:hash(bytes)};};
    const readPin=ref=>{const bytes=pins.get(ref.path);assert(bytes);assert.equal(hash(bytes),ref.sha256);return bytes;};
    const source=lane==='owner2'?owner.OWNER_PRODUCT_SOURCE:lane==='identity2'?identity.IDENTITY_SOURCE:'7'.repeat(40);
    const sourceControl={imageSourceCommit:lane==='owner2'?owner.ANALYTICS_SOURCE:source,executorCommit:'a'.repeat(40),allowedFiles:[]};
    const stage={kind:'native-pre-effect-and-retained-tail-health-v1',rootReviewed:true};
    const keys=lane==='gateway1'?['api-gateway']:lane==='owner2'?owner.OWNER_KEYS:identity.IDENTITY_KEYS;
    const selection={schema:1,rootReviewed:true,selectedKeys:keys,sourceControl,runtimeStageAdmission:stage,unsignedIteration:{path:'fixture'}};
    const native=(id,revision,imageKeys,nativeConfig=config)=>({id,status:'SUCCESS',projectId:'veyviz-staging',
      source:{connectedRepository:{revision}},substitutions:{_SOURCE_REVISION:revision,_RELEASE_CONFIG_DIGEST:nativeConfig},
      results:{images:imageKeys.map(key=>({name:registry+'/'+key+':fixture',digest:lane==='identity2'?identity.IDENTITY_DIGESTS[key]:digest}))}});
    const primary=native(lane==='identity2'?identity.IDENTITY_BUILD:'new-native',source,lane==='owner2'?['topology-service']:keys,
      lane==='identity2'?identity.IDENTITY_CONFIG:config);
    const primaryPin=write('native',primary),expiresAt=new Date(Date.now()+60000).toISOString();
    const descriptor=lane==='gateway1'?'gatewayComponentReuse':lane==='owner2'?'topologyAnalyticsComponentReuse':'identityComponentReuse';
    const component={rootReviewed:true,expiresAt,sourceControl,runtimeStageAdmission:stage,executorCommit:sourceControl.executorCommit,
      nativeBuild:primaryPin,buildId:primary.id,releaseConfigDigest:primary.substitutions._RELEASE_CONFIG_DIGEST,mergeSelection:null};
    selection[descriptor]=component;
    let git,paths;
    if(lane==='gateway1'){
      selection.kind='gateway-binary-runtime-follow-up';
      Object.assign(component,{kind:'gateway-calibration-binary-component-reuse-v1',baseSourceCommit:gateway.GATEWAY_BASE_SOURCE,
        gatewaySourceCommit:source,digest});
      paths=['services/api-gateway/src/api/topology/camera-calibration-frames.controller.spec.ts',
        'services/api-gateway/src/api/topology/camera-calibration-frames.controller.ts'];
      sourceControl.allowedFiles=gateway.gatewayControlFilesFor(selection);
      git=args=>{if(args[0]==='merge-base')return Buffer.from('');
        if(args[0]==='diff')return Buffer.from(args[3]===gateway.GATEWAY_BASE_SOURCE+'..'+source?paths.join('\n'):'');
        assert.equal(args[0],'show');return Buffer.from(args[1].startsWith(gateway.GATEWAY_BASE_SOURCE+':')?'before':'published-patch');};
      component.sourceDeltaProof=write('proof',gateway.proveGatewaySourceDelta(source,git));
    }else if(lane==='owner2'){
      selection.kind='topology-analytics-measurement-v2-runtime-follow-up';
      const analytics=native('independent-analytics',owner.ANALYTICS_SOURCE,EXPECTED_IMAGES);
      Object.assign(component,{kind:'topology-analytics-owner-component-reuse-v1',baseSourceCommit:owner.OWNER_BASE,
        topologySourceCommit:source,measurementV2:owner.OWNER_FLAGS,
        topologyOrigin:{nativeBuild:primaryPin,buildId:primary.id,releaseConfigDigest:config,digest},
        analyticsOrigin:{nativeBuild:write('analytics',analytics),buildId:analytics.id,releaseConfigDigest:config,digest}});
      sourceControl.allowedFiles=owner.ownerControlFiles;
      git=args=>{if(args[0]==='merge-base')return Buffer.from('');
        if(args[0]==='diff')return Buffer.from(args[3]===owner.OWNER_BASE+'..'+source?owner.OWNER_PRODUCT_FILES.join('\n'):'');
        assert.equal(args[0],'show');return Buffer.from(args[1].startsWith(owner.OWNER_BASE+':')?'before':'after');};
      component.sourceDeltaProof=write('proof',owner.proveOwnerSourceDelta(source,git));
    }else{
      selection.kind='iam-tenancy-durable-native-runtime-follow-up';
      Object.assign(component,{kind:'iam-tenancy-durable-native-component-reuse-v1',identitySourceCommit:source,
        executorBase:identity.IDENTITY_EXECUTOR_BASE});
      sourceControl.allowedFiles=identity.identityControlFiles;
      git=args=>{if(args[0]==='merge-base')return Buffer.from('');assert.equal(args[0],'diff');return Buffer.from(identity.identityControlFiles[0]);};
    }
    const inventory={revision:143,images:Object.fromEntries([...EXPECTED_IMAGES,...EXTERNAL_IMAGES].map(key=>[key,
      {repository:registry+'/'+key,digest,originBuildId:'retained-native',sourceRevision:'b'.repeat(40),releaseConfigDigest:config}]))};
    const snapshot={capturedUtc:new Date().toISOString(),namespace:'veyviz-staging',
      context:'gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1',helm:{revision:143,status:'deployed'},
      workloads:Object.entries(inventory.images).map(([key,image])=>({name:key,kind:'Deployment',containers:[{name:key,image:image.repository+'@'+image.digest}]}))};
    const inventoryPin=write('inventory',inventory),snapshotPin=write('snapshot',snapshot);
    const args={lane,selection,inventoryPin,snapshotPin,inventoryBytes:readPin(inventoryPin),snapshotBytes:readPin(snapshotPin),
      readPin,write,mergeSelectedFirstPartyBuildEvidence,mergeFirstPartyBuildEvidence,EXPECTED_IMAGES};
    return {args,pins,component,descriptor,selection,write,readPin,git,inventory,snapshot};
  };
  for(const lane of ['gateway1','owner2','identity2']){
    test('same-capture '+lane+' generated evidence passes actual maintained resolver',()=>{
      const f=fixture(lane),original=structuredClone(f.selection),result=deriveSpecialMerge(f.args);
      assert.deepEqual(f.selection,original,'Merger must not change source/effect/lease authority');
      f.component.mergeSelection=result.mergeSelectionPin;f.selection.firstPartyBuild=f.write('merged',result.evidence);
      const actual=lane==='gateway1'?gateway.resolveGatewayComponentBuild(f.selection,f.readPin,f.git):
        lane==='owner2'?owner.resolveOwnerComponentBuild(f.selection,f.readPin,f.git).build:
          identity.resolveIdentityComponentBuild(f.selection,f.readPin,f.git);
      assert.deepEqual(actual,result.evidence);
      for(const key of EXPECTED_IMAGES)assert.equal(actual.imageOrigins[key].buildId,
        key==='analytics-service'&&lane==='owner2'?'independent-analytics':f.selection.selectedKeys.includes(key)?
          (lane==='identity2'?identity.IDENTITY_BUILD:'new-native'):'retained-native');
      const bad=structuredClone(result.evidence);bad.imageOrigins['web'].buildId='relabelled-native';
      f.selection.firstPartyBuild=f.write('bad-merged',bad);
      assert.throws(()=>lane==='gateway1'?gateway.resolveGatewayComponentBuild(f.selection,f.readPin,f.git):
        lane==='owner2'?owner.resolveOwnerComponentBuild(f.selection,f.readPin,f.git):identity.resolveIdentityComponentBuild(f.selection,f.readPin,f.git));
    });
    test('same-capture '+lane+' refuses retained digest drift and native relabel',()=>{
      for(const mutation of ['retained','relabel','source','review','revision']){
        const f=fixture(lane);
        if(mutation==='retained'){f.inventory.images.web.digest='sha256:'+'9'.repeat(64);
          f.args.inventoryPin=f.write('changed-inventory',f.inventory);f.args.inventoryBytes=f.readPin(f.args.inventoryPin);}
        if(mutation==='relabel'||mutation==='source'){
          const native=JSON.parse(f.readPin(f.args.selection[f.descriptor].nativeBuild));
          if(mutation==='relabel')native.evidenceType='merged-first-party-cloud-build';else native.source.connectedRepository.revision='9'.repeat(40);
          const ref=f.write('changed-native',native);f.component.nativeBuild=ref;
          if(lane==='owner2')f.component.topologyOrigin.nativeBuild=ref;
        }
        if(mutation==='review')f.component.rootReviewed=false;
        if(mutation==='revision'){f.snapshot.helm.revision++;
          f.args.snapshotPin=f.write('changed-snapshot',f.snapshot);f.args.snapshotBytes=f.readPin(f.args.snapshotPin);}
        assert.throws(()=>deriveSpecialMerge(f.args),mutation);
      }
    });
  }
}

// Append to existing component-selection.test.mjs; import deriveOrdinaryReportsMerge,
// EXPECTED_IMAGES, EXTERNAL_IMAGES, and both actual maintained merge functions.
function ordinaryMergeFixture(){
  const registry='asia-south1-docker.pkg.dev/veyviz-staging/veyviz',keys=COMPONENT_LANES.ordinary19.keys,files=new Map();
  const put=(name,value)=>{const bytes=Buffer.from(JSON.stringify(value));files.set(name,bytes);return {path:name,sha256:createHash('sha256').update(bytes).digest('hex')};};
  const native=(id,revision,selected)=>({id,status:'SUCCESS',projectId:'veyviz-staging',source:{connectedRepository:{revision}},substitutions:{_SOURCE_REVISION:revision,_RELEASE_CONFIG_DIGEST:'sha256:'+'c'.repeat(64)},results:{images:selected.map(key=>({name:registry+'/'+key+':native',digest:'sha256:'+'b'.repeat(64)}))}});
  const first=native('00000000-0000-0000-0000-000000000001','a'.repeat(40),EXPECTED_IMAGES),lpr=native('00000000-0000-0000-0000-000000000002','d'.repeat(40),['lpr-service']);
  const nativeBuilds=[put('original-native',first),put('lpr-native',lpr)];
  const imageOrigins=Object.fromEntries(keys.map(key=>{const n=key==='lpr-service'?lpr:first;return [key,{imageRef:registry+'/'+key+'@sha256:'+'b'.repeat(64),buildId:n.id,sourceRevision:n.substitutions._SOURCE_REVISION,releaseConfigDigest:n.substitutions._RELEASE_CONFIG_DIGEST}];}));
  const images=Object.fromEntries([...EXPECTED_IMAGES,...EXTERNAL_IMAGES].map(key=>[key,{repository:registry+'/'+key,digest:'sha256:'+'e'.repeat(64),sourceRevision:'f'.repeat(40),originBuildId:'00000000-0000-0000-0000-000000000003',releaseConfigDigest:'sha256:'+'c'.repeat(64)}]));
  const inventoryPin=put('inventory',{revision:143,images}),snapshotPin=put('snapshot',{capturedUtc:new Date().toISOString(),namespace:'veyviz-staging',context:'gke_veyviz-staging_asia-south1_veyviz-staging-gke-asia-south1',helm:{revision:143,status:'deployed'},workloads:[{containers:[{image:registry+'/api-gateway@'+images['api-gateway'].digest}]}]});
  const options={lane:'ordinary19',selection:{selectedKeys:[...keys],reviewedSourceIntegration:{rootReviewed:true},ordinaryComponentReuse:{rootReviewed:true,nativeBuilds,imageOrigins}},inventoryPin,snapshotPin,inventoryBytes:files.get('inventory'),snapshotBytes:files.get('snapshot'),readPin:ref=>files.get(ref.path),write:put,mergeSelectedFirstPartyBuildEvidence,mergeFirstPartyBuildEvidence,EXPECTED_IMAGES};
  return {options,files,images};
}
test('ordinary actual maintained mergers preserve current unselected images and exact two native origins',()=>{
  const f=ordinaryMergeFixture(),result=deriveOrdinaryReportsMerge(f.options);
  assert.equal(result.nativeBuildPins.length,2);
  for(const key of EXPECTED_IMAGES.filter(key=>!f.options.selection.selectedKeys.includes(key))){
    assert.equal(result.evidence.imageOrigins[key].buildId,f.images[key].originBuildId);
    assert.equal(result.evidence.results.images.find(row=>row.name.split(':')[0].endsWith('/'+key)).digest,f.images[key].digest);
  }
  assert.equal(result.evidence.imageOrigins['lpr-service'].buildId,'00000000-0000-0000-0000-000000000002');
});
for(const [name,mutate]of[
  ['missing LPR native',f=>f.options.selection.ordinaryComponentReuse.nativeBuilds.pop()],
  ['duplicate native ref',f=>f.options.selection.ordinaryComponentReuse.nativeBuilds.push(f.options.selection.ordinaryComponentReuse.nativeBuilds[0])],
  ['origin relabel',f=>f.options.selection.ordinaryComponentReuse.imageOrigins.web.sourceRevision='d'.repeat(40)],
  ['changed native bytes',f=>f.files.set('original-native',Buffer.from(JSON.stringify({...JSON.parse(f.files.get('original-native')),status:'FAILURE'})))],
  ['changed inventory',f=>f.options.inventoryBytes=Buffer.from('{}')],
  ['unreviewed source',f=>f.options.selection.reviewedSourceIntegration.rootReviewed=false],
])test('ordinary actual maintained merge refuses '+name,()=>{const f=ordinaryMergeFixture();mutate(f);assert.throws(()=>deriveOrdinaryReportsMerge(f.options));});

registerSpecialMergeCloudTests({test,assert,createHash,deriveSpecialMerge,mergeSelectedFirstPartyBuildEvidence,mergeFirstPartyBuildEvidence,EXPECTED_IMAGES,EXTERNAL_IMAGES,gateway,owner,identity});

test('same-capture contract admits only the exact declared derived fields',()=>{
  for(const lane of Object.keys(COMPONENT_LANES).filter(lane=>lane!=='dashboardConfig')){
    const {template,input}=fixture(lane);
    template.sameCaptureBinding={kind:'bounded-same-capture-component-data-binding-v1',rootReviewed:true,fields:SAME_CAPTURE_FIELDS[lane]};
    if(lane!=='initial3')template.selectedImages.firstPartyBuild=template.runtimeInputs.firstPartyBuild=null;
    if(lane==='ordinary19')template.selectedImages.ordinaryComponentReuse.hookImageAdmission={kind:'existing-admitted-ordinary-hook-image-inputs-v1',rootReviewed:true,existingMigrationProof:ref,executorCommit,attempt:input.lease.attempt};
    assertComponentTemplate(template,input,{now});
    for(const mutate of [t=>t.sameCaptureBinding.fields=[...t.sameCaptureBinding.fields,'operationsBootstrapAddition'],t=>t.sameCaptureBinding.rootReviewed=false,t=>t.selectedImages.selectedKeys.push('new-effect')]){
      const bad=structuredClone(template);mutate(bad);assert.throws(()=>assertComponentTemplate(bad,input,{now}));
    }
  }
});

function freshBindingFixture(){
  const files=new Map(),digest='sha256:'+'6'.repeat(64),source='b'.repeat(40),nativeId='00000000-0000-0000-0000-000000000003';
  const put=(name,value)=>{const bytes=Buffer.from(JSON.stringify(value));files.set(name,bytes);return {path:name,sha256:createHash('sha256').update(bytes).digest('hex')};};
  const readPin=ref=>{const bytes=files.get(ref.path);assert(bytes);assert.equal(createHash('sha256').update(bytes).digest('hex'),ref.sha256);return bytes;};
  const {template,input}=fixture('initial3',Date.now()),keys=[...EXPECTED_IMAGES,...EXTERNAL_IMAGES],registry='asia-south1-docker.pkg.dev/veyviz-staging/veyviz';
  assert.equal(keys.length,38);
  const live={images:Object.fromEntries(keys.map(key=>[key,{repository:registry+'/'+key,digest}]))};
  const native=put('native',{id:nativeId,status:'SUCCESS',projectId:'veyviz-staging',source:{connectedRepository:{revision:source}},substitutions:{_SOURCE_REVISION:source,_RELEASE_CONFIG_DIGEST:'sha256:'+'2'.repeat(64)},results:{images:keys.map(key=>({name:registry+'/'+key+':current',digest}))}});
  template.sameCaptureBinding={kind:'bounded-same-capture-component-data-binding-v1',rootReviewed:true,fields:SAME_CAPTURE_FIELDS.initial3};
  template.originSets[0].nativeBuilds=[native];
  const hub={release:'veyviz-staging',revision:145,pins:{values:put('live',live),manifest:put('manifest',{}),hooks:put('hooks',{})}};
  const context='gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1';
  const workloadBodies={items:keys.map(key=>({kind:'Deployment',metadata:{name:key,uid:'uid-'+key},spec:{template:{spec:{containers:[{name:key,image:registry+'/'+key+'@'+digest}],initContainers:[]}}}}))};
  const capture={kind:'fresh-helm-auth-hook-retirement-observation-v1',project:'veyviz-staging',namespace:'veyviz-staging',cluster:'veyviz-staging-gke-asia-south1',context,completed:true,leaseReleased:true,remainingOwnedChildren:[],atUtc:new Date().toISOString(),mutations:0,masterLogins:0,humanLoginFlows:0,captures:[hub],native:{workloads:put('workloads',workloadBodies)}};
  const captureBundle={kind:'cloud-native-custody-capture-bundle-v1',executorCommit,nativeObservation:put('capture',capture)};
  const qualified=new Map(keys.map(key=>[registry+'/'+key+'@'+digest,{key,originBuildId:nativeId,classification:'first-party'}]));
  const checker={unsignedNativeOrigins:()=>qualified};
  return {template,input,capture,captureBundle,checker,readPin,put,files,live};
}

test('actual capture binding generates current inventory and workload snapshot without changing authority',async()=>{
  const f=freshBindingFixture(),before=structuredClone(f.template.selectedImages),records={};
  const result=await bindSameCaptureComponent({...f,write:(name,value)=>{records[name]=value;return f.put(name,value);}});
  assert.deepEqual(result.selection,before);
  assert.equal(records['current-image-inventory.actual.json'].revision,145,'Fresh revision must replace rollback143');
  assert.equal(Object.keys(records['current-image-inventory.actual.json'].images).length,38);
  assert.equal(records['current-workload-snapshot.actual.json'].workloads.length,38);
  assert.equal(records['current-workload-snapshot.actual.json'].helm.revision,145);
  assert.deepEqual(result.runtimeInputs,f.template.runtimeInputs);
  assert.deepEqual(result.originSets,f.template.originSets);
});

for(const [label,mutate]of[
  ['expired capture',f=>f.capture.atUtc=new Date(Date.now()-900001).toISOString()],
  ['unclosed capture',f=>f.capture.remainingOwnedChildren=[{pid:17}]],
  ['cross-project capture',f=>f.capture.project='other'],
  ['mutating capture',f=>f.capture.mutations=1],
  ['unreviewed contract',f=>f.template.sameCaptureBinding.rootReviewed=false],
  ['source rebound',f=>f.captureBundle.executorCommit='f'.repeat(40)],
  ['current digest relabel',f=>{f.live.images.web.digest='sha256:'+'9'.repeat(64);f.capture.captures[0].pins.values=f.put('changed-live',f.live);}],
])test('actual capture binding refuses '+label,async()=>{
  const f=freshBindingFixture();mutate(f);f.captureBundle.nativeObservation=f.put('changed-capture',f.capture);
  await assert.rejects(()=>bindSameCaptureComponent({...f,write:f.put}));
});

// Embed in existing component-selection.test.mjs. Run only in Cloud Build.
// Pass the actual composed checker namespace, including its canonical Identity qualifier.
export function registerSpecialUnsignedOriginsCloudTests({test,assert,fs,path,os,createHash,checker,identity,
  EXPECTED_IMAGES,EXTERNAL_IMAGES,EXPECTED_EXTERNAL_SOURCES,buildImageSigningManifest}) {
  const registry='asia-south1-docker.pkg.dev/veyviz-staging/veyviz';
  const oldDigest='sha256:'+'1'.repeat(64),newDigest='sha256:'+'9'.repeat(64);
  const oldSource='b'.repeat(40),oldConfig='sha256:'+'2'.repeat(64);
  const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
  const fixture=(directory,lane)=>{
    let sequence=0;
    const write=value=>{const file=path.join(directory,String(sequence++)+'.json'),bytes=Buffer.from(JSON.stringify(value));
      fs.writeFileSync(file,bytes,{flag:'wx',mode:0o600});return {path:file,sha256:hash(bytes)};};
    const image=(key,digest=oldDigest)=>({name:registry+'/'+key+':fixture',digest});
    const baseline={id:'baseline-first-party',status:'SUCCESS',projectId:'veyviz-staging',
      source:{connectedRepository:{revision:oldSource}},substitutions:{_SOURCE_REVISION:oldSource,_RELEASE_CONFIG_DIGEST:oldConfig},
      results:{images:EXPECTED_IMAGES.map(key=>image(key))}};
    const mirror={id:'baseline-mirror',status:'SUCCESS',projectId:'veyviz-staging',
      substitutions:{_SOURCE_REVISION:oldSource},results:{images:EXTERNAL_IMAGES.map(key=>image(key))},
      images:EXTERNAL_IMAGES.map(key=>image(key).name),steps:EXTERNAL_IMAGES.flatMap(key=>[
        {id:'pull-'+key,args:['pull','--platform=linux/amd64',EXPECTED_EXTERNAL_SOURCES.get(key)]},
        {id:'tag-'+key,args:['tag',EXPECTED_EXTERNAL_SOURCES.get(key),image(key).name]}])};
    const baselineEvidence={id:baseline.id,results:baseline.results,imageOrigins:Object.fromEntries(EXPECTED_IMAGES.map(key=>
      [key,{buildId:baseline.id,sourceRevision:oldSource,releaseConfigDigest:oldConfig}]))};
    const externalEvidence={images:Object.fromEntries(EXTERNAL_IMAGES.map(key=>[key,{repository:registry+'/'+key,digest:oldDigest,
      originBuildId:mirror.id,sourceRevision:oldSource}]))};
    const externalBuildPin=write(mirror),externalEvidencePin=write(externalEvidence),baselineNativePin=write(baseline);
    const inputs={firstPartyBuild:write(baselineEvidence),externalBuild:externalBuildPin,externalEvidence:externalEvidencePin};
    const manifest=buildImageSigningManifest({firstPartyBuild:baselineEvidence,externalBuild:mirror,externalEvidence});
    assert(manifest.valid,manifest.issues.join('; '));assert.equal(manifest.records.length,38);
    const source=lane==='identity2'?identity.IDENTITY_SOURCE:'7'.repeat(40),config=lane==='identity2'?identity.IDENTITY_CONFIG:'sha256:'+'3'.repeat(64);
    const keys=lane==='identity2'?identity.IDENTITY_KEYS:['api-gateway'];
    const native={id:lane==='identity2'?identity.IDENTITY_BUILD:'new-gateway',status:'SUCCESS',projectId:'veyviz-staging',
      source:{connectedRepository:{revision:source}},substitutions:{_SOURCE_REVISION:source,_RELEASE_CONFIG_DIGEST:config},
      results:{images:keys.map(key=>image(key,lane==='identity2'?identity.IDENTITY_DIGESTS[key]:newDigest))}};
    const descriptor=lane==='identity2'?'identityComponentReuse':'gatewayComponentReuse';
    const component={kind:lane==='identity2'?'iam-tenancy-durable-native-component-reuse-v1':'gateway-calibration-binary-component-reuse-v1',
      rootReviewed:true,expiresAt:new Date(Date.now()+60000).toISOString(),buildId:native.id,releaseConfigDigest:config,nativeBuild:write(native),
      ...(lane==='identity2'?{identitySourceCommit:source}:{gatewaySourceCommit:source,digest:newDigest})};
    const candidateEvidence=structuredClone(baselineEvidence);
    for(const key of keys){candidateEvidence.results.images=candidateEvidence.results.images.map(row=>
      row.name.split(':')[0]===registry+'/'+key?native.results.images.find(entry=>entry.name.split(':')[0]===registry+'/'+key):row);
      candidateEvidence.imageOrigins[key]={buildId:native.id,sourceRevision:source,releaseConfigDigest:config};}
    const iteration={originSets:[{inputs,sourceRevision:oldSource,releaseConfigDigest:oldConfig,nativeBuilds:[baselineNativePin,externalBuildPin]}],
      runtimeInputs:{...inputs,firstPartyBuild:write(candidateEvidence)},[descriptor]:component};
    return {iteration,component,native,write,keys,descriptor,candidateEvidence,inputs,baselineNativePin,externalBuildPin,source,config};
  };
  for(const lane of ['gateway1','identity2']){
    test('canonical unsignedNativeOrigins '+lane+' keeps current38 baseline and adds only typed candidate native',()=>{
      assert.equal(process.platform,'linux','Cloud Build only');
      const directory=fs.mkdtempSync(path.join(os.tmpdir(),'veyviz-origins-'));
      try{
        const f=fixture(directory,lane),qualified=checker.unsignedNativeOrigins(f.iteration);
        assert.equal(qualified.size,38+f.keys.length);
        for(const key of [...EXPECTED_IMAGES,...EXTERNAL_IMAGES])assert(qualified.has(registry+'/'+key+'@'+oldDigest));
        for(const key of f.keys){const digest=f.native.results.images.find(row=>row.name.split(':')[0]===registry+'/'+key).digest;
          const record=qualified.get(registry+'/'+key+'@'+digest);assert(record);assert.equal(record.originBuildId,f.native.id);
          assert.equal(record.sourceRevision,f.source);assert.equal(record.releaseConfigDigest,f.config);}
      }finally{fs.rmSync(directory,{recursive:true,force:true});}
    });
    test('canonical unsignedNativeOrigins '+lane+' refuses already-qualified candidate digest and native/source relabel',()=>{
      assert.equal(process.platform,'linux','Cloud Build only');
      const directory=fs.mkdtempSync(path.join(os.tmpdir(),'veyviz-origins-negative-'));
      try{
        for(const mutation of ['existing-new','source','relabel','review']){
          const scenario=path.join(directory,mutation);fs.mkdirSync(scenario,{mode:0o700});
          const f=fixture(scenario,lane);
          if(mutation==='existing-new')f.iteration.originSets.push({inputs:{...f.inputs,firstPartyBuild:f.write(f.candidateEvidence)},
            sourceRevision:oldSource,releaseConfigDigest:oldConfig,nativeBuilds:[f.baselineNativePin,f.externalBuildPin,f.component.nativeBuild]});
          if(mutation==='source'){f.native.source.connectedRepository.revision='8'.repeat(40);f.component.nativeBuild=f.write(f.native);}
          if(mutation==='relabel'){f.native.evidenceType='merged-first-party-cloud-build';f.component.nativeBuild=f.write(f.native);}
          if(mutation==='review')f.component.rootReviewed=false;
          assert.throws(()=>checker.unsignedNativeOrigins(f.iteration),mutation);
        }
      }finally{fs.rmSync(directory,{recursive:true,force:true});}
    });
  }
}

registerSpecialUnsignedOriginsCloudTests({test,assert,fs,path,os,createHash,checker,identity,EXPECTED_IMAGES,EXTERNAL_IMAGES,EXPECTED_EXTERNAL_SOURCES,buildImageSigningManifest});
