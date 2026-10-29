import assert from 'node:assert/strict';
import {homeNativeOrigins} from '../home-component-reuse.mjs';
import {DASHBOARD_ACTIVATION_KIND, assertDashboardActivationDescriptor, dashboardRuntimeValues} from '../dashboard-runtime-activation.mjs';
import {CURRENT_APPLICATION_KIND, CURRENT_APPLICATION_KEYS, assertCurrentApplicationDescriptor} from '../current-application-image-reuse.mjs';
import {assertRetainedBaselineDescriptor} from '../retained-baseline-origins.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {readHistoricalPin,resolveHistoricalPath} from './resolve-historical-pin.mjs';

// This adapter transports existing typed authorities. Canonical resolvers still admit every effect.
export const COMPONENT_LANES = Object.freeze({
  currentApplication5:{keys:CURRENT_APPLICATION_KEYS,kind:CURRENT_APPLICATION_KIND,descriptor:'currentApplicationImageReuse'},
  dashboardConfig:{keys:[],kind:DASHBOARD_ACTIVATION_KIND,descriptor:'dashboardRuntimeActivation'},
  home3:{keys:['alerts-service','mobile-experience-service','api-gateway'],kind:'home-alerts-mobile-gateway-image-only-runtime-follow-up',descriptor:'homeComponentReuse'},
  ordinary19:{keys:['cloud-processor','device-identity-service','forensics-service','integration-dispatcher','keycloak','legal-service','live-transcoder','lpr-service','mobile-experience-service','mqtt-bridge','operations-ledger-service','policy-audit-service','recordings-service','redis-publisher-bridge','redis-publisher-lifecycle-service','runtime-config-controller','signaling','vernemq','web'],kind:'ordinary-application-image-only-runtime-follow-up',descriptor:'ordinaryComponentReuse'},
  initial3:{keys:['alerts-service','watchlist-service','api-gateway'],kind:'alerts-watchlist-gateway-held-reports-runtime-selection',descriptor:'reportsContainmentHold'},
  owner2:{keys:['topology-service','analytics-service'],kind:'topology-analytics-measurement-v2-runtime-follow-up',descriptor:'topologyAnalyticsComponentReuse'},
  gateway1:{keys:['api-gateway'],kind:'gateway-binary-runtime-follow-up',descriptor:'gatewayComponentReuse'},
  identity2:{keys:['iam-service','tenancy-service'],kind:'iam-tenancy-durable-native-runtime-follow-up',descriptor:'identityComponentReuse'},
  Reports1:{keys:['reports-service'],kind:'alerts-watchlist-runtime-selection',descriptor:'reportsComponentReuse'},
});
const descriptorNames=Object.values(COMPONENT_LANES).map(row=>row.descriptor);
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const equal=(a,b,message)=>assert.deepEqual(canonical(a),canonical(b),message);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const json=ref=>JSON.parse(readHistoricalPin(ref));
const pin=file=>({path:resolveHistoricalPath(file),sha256:sha(fs.readFileSync(resolveHistoricalPath(file)))});
const assertPin=ref=>assert(ref&&typeof ref.path==='string'&&/^[a-f0-9]{64}$/.test(ref.sha256??''),'Exact component input pin required');
export const SAME_CAPTURE_FIELDS=Object.freeze({
  dashboardConfig:['retainedBaselineOrigins.baseline','dashboardRuntimeActivation.baseline'],
  currentApplication5:['currentImageInventory','currentWorkloadSnapshot','selectedFirstPartyBuild','selectedOriginSet','component.mergeSelection'],
  home3:['currentImageInventory','currentWorkloadSnapshot','selectedFirstPartyBuild','selectedOriginSet','component.mergeSelection','component.baselineObservation','component.independentClosure','component.unchangedHookExecution'],
  initial3:['currentImageInventory','currentWorkloadSnapshot'],
  ordinary19:['currentImageInventory','currentWorkloadSnapshot','selectedFirstPartyBuild','selectedOriginSet','component.mergeSelection','ordinary.hookBaselineAndImages','ordinary.nativeCandidateHash'],
  gateway1:['currentImageInventory','currentWorkloadSnapshot','selectedFirstPartyBuild','selectedOriginSet','component.mergeSelection','component.baselineObservation','component.independentClosure','component.unchangedHookExecution'],
  owner2:['currentImageInventory','currentWorkloadSnapshot','selectedFirstPartyBuild','selectedOriginSet','component.mergeSelection','component.baselineObservation','component.independentClosure','component.unchangedHookExecution'],
  identity2:['currentImageInventory','currentWorkloadSnapshot','selectedFirstPartyBuild','selectedOriginSet','component.mergeSelection'],
  Reports1:['currentImageInventory','currentWorkloadSnapshot','selectedFirstPartyBuild','selectedOriginSet','component.mergeSelection'],
});
const sameCaptureMode=template=>{
  if(!template.sameCaptureBinding)return false;
  assert(template.sameCaptureBinding.kind==='bounded-same-capture-component-data-binding-v1'&&template.sameCaptureBinding.rootReviewed===true,'Explicit root-approved same-capture data contract required');
  const fields=[...SAME_CAPTURE_FIELDS[template.lane]];
  if(template.lane!=='dashboardConfig'&&template.selectedImages?.retainedBaselineOrigins)fields.push('retainedBaselineOrigins.baseline');
  equal(template.sameCaptureBinding.fields,fields,'Same-capture binding fields cannot expand');
  return true;
};

export function assertComponentTemplate(template,input,{now=Date.now(),sourceControl}={}) {
  assert(template?.kind==='root-reviewed-cloud-component-selection-v1'&&template.rootReviewed===true,'Root-reviewed typed component template required');
  const lane=COMPONENT_LANES[template.lane];assert(lane,'Unknown Cloud component lane');
  const derived=sameCaptureMode(template),deriveBuild=derived&&!['initial3','dashboardConfig'].includes(template.lane);
  assert(/^[a-f0-9]{40}$/.test(input.executorCommit??'')&&template.executorCommit===input.executorCommit,'Component executor changed');
  assert(template.hardDeadlineUtc===input.hardDeadlineUtc&&Date.parse(template.hardDeadlineUtc)>now,'Component original deadline changed or elapsed');
  equal(template.lease,input.lease,'Component immutable lease changed');
  const selection=template.selectedImages;
  assertRetainedBaselineDescriptor(selection, readHistoricalPin, {deferPrivateBaseline:derived});
  const operations=selection?.operationsBootstrapAddition;
  const selectionKind=template.lane==='gateway1'&&operations?'gateway-binary-operations-runtime-follow-up':lane.kind;
  assert(selection?.schema===1&&selection.rootReviewed===true&&selection.kind===selectionKind,'Exact component selection kind required');
  equal(selection.selectedKeys,lane.keys,'Component selected image keys changed');
  assert(selection.expiresAt===input.hardDeadlineUtc,'Component expiry differs from original lease');
  assert(descriptorNames.filter(name=>Object.hasOwn(selection,name)).join('|')===lane.descriptor,'Mixed component descriptors refused');
  if(operations){assert(template.lane==='gateway1'&&operations.kind==='gated-community-operations-bootstrap-addition-v1'&&operations.rootReviewed===true,'Only existing separately reviewed Gateway Operations authority is admitted');assertPin(operations.preimageReview);if(selection.gatewayComponentReuse.operationsBootstrapAddition)equal(selection.gatewayComponentReuse.operationsBootstrapAddition,operations,'Nested Operations authority changed');}
  assert(template.lane==='initial3'||!Object.hasOwn(selection,'bootstrapRetirement'),'Component adapter cannot add bootstrap retirement');
  assert(template.lane==='Reports1'||!Object.hasOwn(selection,'reportsSeccompProvisioning'),'Profile authority cannot cross component lanes');
  assert(selection[lane.descriptor]?.rootReviewed===true,'Reviewed existing typed component authority required');
  if (template.lane === 'currentApplication5') assertCurrentApplicationDescriptor(selection);
  if (template.lane === 'dashboardConfig') {
    assert(!derived || selection.retainedBaselineOrigins, 'Dashboard capture binding requires exact retained-baseline authority');
    assertDashboardActivationDescriptor(selection, {now});
  }
  if(selection[lane.descriptor].operationBudget)equal(selection[lane.descriptor].operationBudget,input.lease,'Typed component lease changed');
  assert(selection.reviewedSourceIntegration?.rootReviewed===true,'Separate closed maintenance source review required');
  equal(selection[lane.descriptor].reviewedSourceIntegration,selection.reviewedSourceIntegration,'Nested component maintenance review changed');
  assert(selection.sourceControl?.executorCommit===input.executorCommit,'Component source executor changed');
  if(sourceControl)equal(selection.sourceControl,sourceControl,'Template must name actual fresh source control; rebinding refused');
  if(selection[lane.descriptor].sourceControl)equal(selection[lane.descriptor].sourceControl,selection.sourceControl,'Typed component source binding changed');
  equal(Object.keys(template.runtimeInputs??{}).sort(),['externalBuild','externalEvidence','firstPartyBuild'],'Exact component runtime inputs required');
  for(const [name,ref] of Object.entries(template.runtimeInputs))if(name!=='firstPartyBuild'||!deriveBuild)assertPin(ref);
  if(deriveBuild)assert(selection.firstPartyBuild===null&&template.runtimeInputs.firstPartyBuild===null,'Declared fresh merger cannot use a preassembled stale build');
  equal(selection.firstPartyBuild,template.runtimeInputs.firstPartyBuild,'Selected maintained merged evidence changed');
  assert(Array.isArray(template.originSets)&&template.originSets.length>0,'Maintained native origin sets required');
  if(!deriveBuild)assert(template.originSets.some(set=>JSON.stringify(canonical(set.inputs))===JSON.stringify(canonical(template.runtimeInputs))),'Selected merged inputs must occur in maintained origin sets');
  for(const set of template.originSets){for(const ref of Object.values(set.inputs??{}))assertPin(ref);assert(Array.isArray(set.nativeBuilds)&&set.nativeBuilds.length>0,'Actual native build pins required');for(const ref of set.nativeBuilds)assertPin(ref);}
  if(derived&&template.lane==='ordinary19'){const admission=selection.ordinaryComponentReuse.hookImageAdmission;assert(admission?.kind==='existing-admitted-ordinary-hook-image-inputs-v1'&&admission.rootReviewed===true,'Existing explicit ordinary hook image authority required');assertPin(admission.existingMigrationProof);assert(admission.executorCommit===input.executorCommit&&admission.attempt===input.lease.attempt,'Ordinary hook image authority source/attempt changed');}
  return lane;
}

export function currentNativeInventory(live,qualified,nativeMap,readPin=readHistoricalPin) {
  assert(Object.keys(live.images??{}).length===38,'Complete current live38 inventory required');
  return Object.fromEntries(Object.entries(live.images).map(([key,image])=>{
    const ref=image.repository+'@'+image.digest,record=qualified.get(ref);
    assert(record?.key===key,'Current image lacks exact retained native proof');
    const nativeRef=nativeMap.get(record.originBuildId);assert(nativeRef,'Current native origin pin missing');
    const native=JSON.parse(readPin(nativeRef));assert(native.status==='SUCCESS'&&native.id===record.originBuildId&&native.projectId==='veyviz-staging','Actual current native origin refused');
    const matches=(native.results?.images??[]).filter(row=>row.name.split(':')[0]===image.repository&&row.digest===image.digest);assert(matches.length===1,'Current image absent or duplicated in native origin');
    return [key,{...image,originBuildId:native.id,...(record.classification==='first-party'
      ? record.historicalProvenance ? {sourceRevision:record.sourceRevision,releaseConfigDigest:record.releaseConfigDigest,historicalProvenance:record.historicalProvenance}
        : {sourceRevision:native.source?.connectedRepository?.revision,releaseConfigDigest:native.substitutions?._RELEASE_CONFIG_DIGEST}:{})}];
  }));
}

export async function bindSameCaptureComponent({template,input,captureBundle,checker,write,readPin=readHistoricalPin}) {
  assertComponentTemplate(template,input);assert(sameCaptureMode(template),'Explicit same-capture contract required');
  const selection=structuredClone(template.selectedImages),lane=template.lane,descriptor=selection[COMPONENT_LANES[lane].descriptor];
  const capture=JSON.parse(readPin(captureBundle.nativeObservation));
  assert(capture.kind==='fresh-helm-auth-hook-retirement-observation-v1'&&capture.project==='veyviz-staging'&&capture.namespace==='veyviz-staging'&&capture.cluster==='veyviz-staging-gke-asia-south1'&&capture.context==='gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1'&&capture.mutations===0&&capture.masterLogins===0&&capture.humanLoginFlows===0&&capture.completed&&capture.leaseReleased&&Array.isArray(capture.remainingOwnedChildren)&&capture.remainingOwnedChildren.length===0&&Date.parse(capture.atUtc)<=Date.now()&&Date.parse(capture.atUtc)>Date.now()-900000,'Fresh complete closed same-job capture required');
  assert(captureBundle.kind==='cloud-native-custody-capture-bundle-v1'&&captureBundle.executorCommit===input.executorCommit,'Same-job capture source changed');
  const hub=capture.captures.find(row=>row.release==='veyviz-staging');assert(hub,'Current Hub capture missing');
  const live=JSON.parse(readPin(hub.pins.values));
  if(selection.retainedBaselineOrigins){
    assert(hub.revision===selection.retainedBaselineOrigins.baseline.revision,'Fresh retained baseline revision changed');
    selection.retainedBaselineOrigins.baseline={revision:hub.revision,values:hub.pins.values,manifest:hub.pins.manifest,hooks:hub.pins.hooks};
    if(selection.dashboardRuntimeActivation)selection.dashboardRuntimeActivation.baseline=structuredClone(selection.retainedBaselineOrigins.baseline);
    assertRetainedBaselineDescriptor(selection,readPin);
  }
  if(lane==='dashboardConfig')return {selection,runtimeInputs:structuredClone(template.runtimeInputs),originSets:structuredClone(template.originSets)};
  const nativeMap=new Map(template.originSets.flatMap(set=>set.nativeBuilds).map(ref=>[JSON.parse(readPin(ref)).id,ref]));
  const qualified=checker.unsignedNativeOrigins({originSets:template.originSets,
    ...(selection.retainedBaselineOrigins ? {retainedBaselineOrigins:selection.retainedBaselineOrigins,
      currentApplicationImageReuse:template.selectedImages.currentApplicationImageReuse,
      dashboardRuntimeActivation:template.selectedImages.dashboardRuntimeActivation} : {})});
  const inventory={revision:hub.revision,images:currentNativeInventory(live,qualified,nativeMap,readPin)};
  const inventoryPin=write('current-image-inventory.actual.json',inventory);
  const workloadList=JSON.parse(readPin(capture.native.workloads));assert(Array.isArray(workloadList.items),'Actual complete workload list required');
  const workloads=workloadList.items.filter(body=>['Deployment','StatefulSet','DaemonSet','CronJob'].includes(body.kind)).map(body=>{const spec=body.spec?.template?.spec??body.spec?.jobTemplate?.spec?.template?.spec;return {name:body.metadata.name,kind:body.kind,uid:body.metadata.uid,containers:[...(spec?.containers??[]),...(spec?.initContainers??[])].map(({name,image})=>({name,image}))};}).filter(row=>row.containers.length).sort((a,b)=>(a.kind+'/'+a.name).localeCompare(b.kind+'/'+b.name));
  const snapshot={capturedUtc:capture.atUtc,namespace:'veyviz-staging',context:capture.context,helm:{revision:hub.revision,status:'deployed'},workloads};
  const snapshotPin=write('current-workload-snapshot.actual.json',snapshot);
  const runtimeInputs=structuredClone(template.runtimeInputs),originSets=structuredClone(template.originSets);
  if(lane!=='initial3'){
    const repo=input.repositoryRoot;
    const mergeTools=await import(pathToFileURL(repo+'/tools/deploy/merge-first-party-build-evidence.mjs'));
    const {EXPECTED_IMAGES}=await import(pathToFileURL(repo+'/tools/deploy/validate-cloudbuild-images.mjs'));
    const args={lane,selection,inventoryPin,snapshotPin,inventoryBytes:Buffer.from(readPin(inventoryPin)),snapshotBytes:Buffer.from(readPin(snapshotPin)),readPin,write,...mergeTools,EXPECTED_IMAGES};
    const merged=['home3','gateway1','owner2','identity2'].includes(lane)?deriveSpecialMerge(args):deriveOrdinaryReportsMerge(args);
    descriptor.mergeSelection=merged.mergeSelectionPin;
    selection.firstPartyBuild=write('merged-first-party.actual.json',merged.evidence);runtimeInputs.firstPartyBuild=selection.firstPartyBuild;
    const nativePins=new Map([...template.originSets.flatMap(set=>set.nativeBuilds),...merged.nativeBuildPins].map(ref=>[JSON.parse(readPin(ref)).id,ref]));
    // Gateway/Identity canonical qualifiers add the exact new native separately and require it
    // to be absent from retained origins. Preserve that genuinely-new-digest validator.
    if(!['home3','gateway1','identity2'].includes(lane))originSets.push({sourceRevision:selection.sourceRevision,releaseConfigDigest:JSON.parse(readPin(input.issuanceInputs.originalRun)).config.digest,inputs:runtimeInputs,nativeBuilds:[...nativePins.values()]});
  }
  if(['home3','gateway1','owner2'].includes(lane)){
    descriptor.baselineObservation=captureBundle.nativeObservation;descriptor.independentClosure=captureBundle.metadataClosure;
    const before=readPin(hub.pins.manifest).toString()+'\n---\n'+readPin(hub.pins.hooks).toString();
    const jobs=checker.resources(before).filter(([,body])=>body.kind==='Job'&&body.metadata.annotations?.['helm.sh/hook']?.split(',').some(event=>['pre-upgrade','post-upgrade'].includes(event))).map(([key,body])=>({key,bodySHA256:sha(JSON.stringify(body))})).sort((a,b)=>a.key.localeCompare(b.key)||a.bodySHA256.localeCompare(b.bodySHA256));
    descriptor.hookExecution={kind:'unchanged-hook-jobs-will-execute-v1',rootReviewed:true,hooks:hub.pins.hooks,jobs};
  }
  if(lane==='ordinary19'){
    const ordinary=await import(pathToFileURL(input.repositoryRoot+'/tools/deploy/ordinary-component-reuse.mjs'));
    const merge=JSON.parse(readPin(selection.firstPartyBuild));
    const images=Object.fromEntries(merge.results.images.map(row=>[row.name.split(':')[0].split('/').at(-1),row.name.split(':')[0]+'@'+row.digest]));
    const bodies=checker.resources(readPin(hub.pins.manifest).toString()+'\n---\n'+readPin(hub.pins.hooks).toString());
    const changed=[];
    for(const [resource,body] of bodies){if(body.kind!=='Job')continue;for(const slot of ordinary.ordinarySlotsFor(body)){const spec=body.spec?.template?.spec;const containers=spec?.[slot.containerGroup]?.filter(row=>row.name===slot.container)??[];assert(containers.length===1,'Admitted ordinary hook container missing');const from=containers[0].image,to=images[slot.key];assert(from===live.images[slot.key].repository+'@'+live.images[slot.key].digest,'Ordinary hook baseline image changed');if(from!==to)changed.push({resource,containerGroup:slot.containerGroup,container:slot.container,from,to,executableInputsSHA256:sha(JSON.stringify(canonical({...spec,[slot.containerGroup]:spec[slot.containerGroup].map(row=>({...row,image:row.name===slot.container?to:row.image}))})))});}}
    descriptor.hookImageAdmission={...descriptor.hookImageAdmission,baselineHooks:hub.pins.hooks,changedHookImages:changed.sort((a,b)=>(a.resource+a.container).localeCompare(b.resource+b.container)),candidateResourcesSHA256:null};
    const evidence=JSON.parse(readPin(descriptor.hookImageAdmission.existingMigrationProof));assert(evidence.rootReviewed===true&&evidence.existingAdmittedMigrations===true&&evidence.newDataBackfillOrFixtureWrites===false,'Existing admitted image-only migration proof required');equal(evidence.changedHookImages,descriptor.hookImageAdmission.changedHookImages,'Same-capture hook image changes exceed root-pinned migration scope');
  }
  return {selection,runtimeInputs,originSets};
}

// Embed in maintained component-selection.mjs; uses its assert/equal/sha bindings.
export function deriveSpecialMerge({lane,selection,inventoryPin,snapshotPin,inventoryBytes,snapshotBytes,
  readPin,write,mergeSelectedFirstPartyBuildEvidence,mergeFirstPartyBuildEvidence,EXPECTED_IMAGES}) {
  const lanes={home3:COMPONENT_LANES.home3,gateway1:{keys:['api-gateway'],descriptor:'gatewayComponentReuse'},
    owner2:{keys:['topology-service','analytics-service'],descriptor:'topologyAnalyticsComponentReuse'},
    identity2:{keys:['iam-service','tenancy-service'],descriptor:'identityComponentReuse'}};
  const scope=lanes[lane];assert(scope,'Special merger only admits Gateway, Owner or Identity');
  equal(selection.selectedKeys,scope.keys,'Special merge selected keys changed');
  const component=selection[scope.descriptor];assert(component?.rootReviewed===true,'Root-reviewed typed component required');
  const registry='asia-south1-docker.pkg.dev/veyviz-staging/veyviz';
  const readNative=(ref,origin,source,keys,{oneImage=false}={})=>{
    const bytes=Buffer.from(readPin(ref));assert.equal(sha(bytes),ref.sha256,'Native original pin changed');
    const native=JSON.parse(bytes);
    assert(native.status==='SUCCESS'&&native.projectId==='veyviz-staging'&&native.id===origin.buildId&&
      !native.evidenceType&&!native.imageOrigins&&!native.sourceControlOnly&&
      (lane==='home3'||native.source?.connectedRepository?.revision===source)&&native.substitutions?._SOURCE_REVISION===source&&
      (lane==='home3'?'sha256:'+native.substitutions?._RELEASE_CONFIG_DIGEST:native.substitutions?._RELEASE_CONFIG_DIGEST)===origin.releaseConfigDigest,'Actual source-bound native build required');
    assert(Array.isArray(native.results?.images),'Native image results required');
    if(oneImage)assert.equal(native.results.images.length,keys.length,'Narrow native image scope changed');
    for(const key of keys){const matches=native.results.images.filter(row=>row.name.split(':')[0]===registry+'/'+key);
      assert.equal(matches.length,1,'Native selected image missing or duplicated');
      if(origin.digest)assert.equal(matches[0].digest,origin.digest,'Typed native digest changed');}
    return {bytes,native};
  };
  const nativeBuild=lane==='owner2'?component.topologyOrigin.nativeBuild:component.nativeBuild;
  const primary=readNative(nativeBuild,lane==='owner2'?component.topologyOrigin:component,
    lane==='owner2'?component.topologySourceCommit:lane==='home3'?component.homeSourceCommit:lane==='gateway1'?component.gatewaySourceCommit:component.identitySourceCommit,
    lane==='owner2'?['topology-service']:scope.keys,{oneImage:true});
  const selectedKeys=lane==='owner2'?['topology-service']:scope.keys;
  if(lane==='home3')homeNativeOrigins(component,primary.native,readPin);
  let mergeSelection;
  if(component.mergeSelection){
    mergeSelection=JSON.parse(readPin(component.mergeSelection));
    equal(mergeSelection.selectedKeys,selectedKeys,'Original reviewed merger selected keys changed');
    equal(mergeSelection.nativeBuild,nativeBuild,'Original reviewed merger native pin changed');
    assert(mergeSelection.schemaVersion===1&&mergeSelection.rootReviewed===true&&mergeSelection.authorizedBy==='root'&&
      mergeSelection.project==='veyviz-staging','Existing reviewed merger authority required');
    mergeSelection={...mergeSelection,liveInventory:inventoryPin,liveSnapshot:snapshotPin};
  }else mergeSelection={schemaVersion:1,rootReviewed:true,authorizedBy:'root',project:'veyviz-staging',
    selectedKeys,nativeBuild,liveInventory:inventoryPin,liveSnapshot:snapshotPin};
  const floor=mergeSelectedFirstPartyBuildEvidence({selection:mergeSelection,nativeBytes:primary.bytes,inventoryBytes,snapshotBytes,...(lane==='home3'?{homeComponent:component,readPin}:{})});
  assert(floor.valid,'Maintained same-capture selected merger refused: '+(floor.issues??[]).join('; '));
  const nativeBuildPins=[nativeBuild];
  let evidence=floor.evidence;
  if(lane==='owner2'){
    const analyticsPin=component.analyticsOrigin.nativeBuild;
    const analytics=readNative(analyticsPin,component.analyticsOrigin,selection.sourceControl.imageSourceCommit,['analytics-service']);
    const analyticsImage=analytics.native.results.images.find(row=>row.name.split(':')[0]===registry+'/analytics-service');
    const inventory=JSON.parse(inventoryBytes);
    const merged=mergeFirstPartyBuildEvidence({registry,
      narrowBuilds:[primary.native,{...analytics.native,results:{...analytics.native.results,images:[analyticsImage]}}],
      reuse:EXPECTED_IMAGES.filter(key=>!scope.keys.includes(key)).map(key=>({image:key,...inventory.images[key],from:inventory.images[key].sourceRevision}))});
    assert(merged.valid,'Maintained independent Owner merger refused: '+(merged.issues??[]).join('; '));
    evidence=merged.evidence;nativeBuildPins.push(analyticsPin);
  }
  const mergeSelectionPin=write(lane==='owner2'?'topology-native-merge-selection.prepared.json':'native-merge-selection.prepared.json',mergeSelection);
  if(lane==='owner2')evidence.reviewedOwnerSelection={topologyMergeSelection:mergeSelectionPin,
    topologyNativeBuild:nativeBuild,analyticsNativeBuild:component.analyticsOrigin.nativeBuild};
  return {evidence,mergeSelectionPin,nativeBuildPins};
}

// Embed in existing cloud-runtime/component-selection.mjs; uses its assert/equal helpers.
export function deriveOrdinaryReportsMerge({lane,selection,inventoryPin,snapshotPin,inventoryBytes,snapshotBytes,readPin,write,mergeSelectedFirstPartyBuildEvidence,mergeFirstPartyBuildEvidence,EXPECTED_IMAGES}) {
  assert(lane==='ordinary19'||lane==='Reports1'||lane==='currentApplication5','Reviewed multi-native/Reports merger lane required');
  const ordinary=lane==='ordinary19',currentApplication=lane==='currentApplication5',multiNative=ordinary||currentApplication;
  const component=selection[currentApplication?'currentApplicationImageReuse':ordinary?'ordinaryComponentReuse':'reportsComponentReuse'];
  if(currentApplication)assertCurrentApplicationDescriptor(selection);
  assert(component?.rootReviewed===true&&selection.reviewedSourceIntegration?.rootReviewed===true,'Reviewed component and source integration required');
  const keys=selection.selectedKeys;
  equal(keys,COMPONENT_LANES[lane].keys,'Exact ordinary/Reports selected keys required');
  const nativeBuildPins=multiNative?component.nativeBuilds:[component.reportsNative];
  assert(Array.isArray(nativeBuildPins)&&nativeBuildPins.length>0,'Immutable actual native build pins required');
  const groups=[],seen=new Set(),buildIds=new Set();
  for(const nativeBuild of nativeBuildPins){
    assertPin(nativeBuild);
    const nativeBytes=readPin(nativeBuild),native=JSON.parse(nativeBytes);
    assert(native.projectId==='veyviz-staging'&&!native.sourceControlOnly,'Actual staging native required');
    assert(native.source?.connectedRepository?.revision===native.substitutions?._SOURCE_REVISION,'Native connected source mismatch');
    assert(!buildIds.has(native.id),'Duplicate native build pin refused');buildIds.add(native.id);
    const selectedKeys=multiNative?keys.filter(key=>component.imageOrigins?.[key]?.buildId===native.id):keys;
    assert(selectedKeys.length>0,'Unrelated native build pin refused');
    for(const key of selectedKeys){
      assert(!seen.has(key),'Duplicate selected native origin refused');seen.add(key);
      const images=(native.results?.images??[]).filter(row=>String(row.name??row.tag).split('@')[0].split(':')[0].split('/').at(-1)===key);
      assert(images.length===1,'Exact selected native image required');
      if(multiNative){const origin=component.imageOrigins[key];assert(images[0].name.split(':')[0]+'@'+images[0].digest===origin.imageRef&&native.substitutions._SOURCE_REVISION===origin.sourceRevision&&native.substitutions._RELEASE_CONFIG_DIGEST===origin.releaseConfigDigest,'Reviewed multi-native origin changed');}
    }
    const mergeSelection={schemaVersion:1,rootReviewed:true,authorizedBy:'root',project:'veyviz-staging',nativeBuild,liveInventory:inventoryPin,liveSnapshot:snapshotPin,selectedKeys};
    const merged=mergeSelectedFirstPartyBuildEvidence({selection:mergeSelection,nativeBytes,inventoryBytes,snapshotBytes});
    assert(merged.valid,merged.issues?.join('\n')||'Maintained selected native merge refused');
    groups.push({mergeSelection,native,selectedKeys,evidence:merged.evidence});
  }
  equal([...seen].sort(),[...keys].sort(),'Every selected key needs one immutable native origin');
  let evidence=groups[0].evidence,mergeSelection=groups[0].mergeSelection;
  if(multiNative){
    const inventory=JSON.parse(inventoryBytes);
    const reuse=EXPECTED_IMAGES.filter(key=>!seen.has(key)).map(key=>({image:key,...inventory.images[key],from:inventory.images[key].sourceRevision}));
    const result=mergeFirstPartyBuildEvidence({narrowBuilds:groups.map(({native,selectedKeys})=>({...native,results:{...native.results,images:native.results.images.filter(row=>selectedKeys.includes(row.name.split(':')[0].split('/').at(-1)))}})),reuse,registry:'asia-south1-docker.pkg.dev/veyviz-staging/veyviz'});
    assert(result.valid,result.issues?.join('\n')||'Maintained ordinary native merge refused');
    evidence=result.evidence;
    mergeSelection={kind:currentApplication?'same-capture-current-application-native-selection-set-v1':'same-capture-ordinary-native-selection-set-v1',rootReviewed:true,selectedKeys:keys,liveInventory:inventoryPin,liveSnapshot:snapshotPin,selections:groups.map(group=>group.mergeSelection)};
  }
  return {evidence,mergeSelectionPin:write(currentApplication?'current-application-merge-selection.actual.json':ordinary?'ordinary-merge-selection.actual.json':'reports-merge-selection.actual.json',mergeSelection),nativeBuildPins};
}

export function cloneFreshRuntime(live) {
  assert(live&&typeof live==='object'&&live.images&&Object.keys(live.images).length===38,'Complete fresh live38 values required');
  return structuredClone(live);
}

export async function prepareComponentCloudRuntime(input,captureBundle,rootOut) {
  assert(process.platform==='linux'&&rootOut.startsWith('/run/veyviz-private/'),'Component preparation requires protected Cloud directory');
  const repo=input.repositoryRoot,templateRef=input.issuanceInputs.componentSelection;
  const template=json(templateRef),lease=json(input.issuanceInputs.operationLease);
  equal(lease,input.lease,'Single immutable component operation lease required');
  assertComponentTemplate(template,input);
  const git=args=>execFileSync('git',['-C',repo,...args],{encoding:'utf8'});
  assert(git(['rev-parse','HEAD']).trim()===input.executorCommit&&git(['status','--porcelain','--untracked-files=all']).trim()==='','Actual clean component executor required');
  const inventory=await import(pathToFileURL(repo+'/tools/deploy/release-source-inventory.mjs'));
  const actualControl={...template.selectedImages.sourceControl,allowedFiles:inventory.releaseIntegrationControlFiles,fileHashes:Object.fromEntries(inventory.releaseIntegrationControlFiles.map(file=>[file,sha(fs.readFileSync(repo+'/'+file))]))};
  assertComponentTemplate(template,input,{sourceControl:actualControl});
  inventory.assertReviewedReleaseSource(template.selectedImages,git);
  const checker=await import(pathToFileURL(repo+'/tools/deploy/assert-reviewed-runtime-custody.mjs'));
  const capture=json(captureBundle.nativeObservation),owner=json(captureBundle.initializedAuthObservation.result);
  assert(capture.completed&&capture.leaseReleased&&capture.remainingOwnedChildren.length===0,'Complete fresh native capture required');
  assert(owner.completed&&owner.configuredStatePresent&&owner.capture.sha256===captureBundle.nativeObservation.sha256,'Fresh initialized-auth capture binding required');
  const scopes=Object.fromEntries(capture.captures.map(row=>[row.release,{revision:row.revision,...Object.fromEntries(['values','manifest','hooks'].map(name=>[name,row.pins[name]]))}]));
  const hub=scopes['veyviz-staging'],tail=scopes['tailscale-operator'];assert(hub&&tail,'Complete hub and Tail capture required');
  const live=json(hub.values),before=readHistoricalPin(hub.manifest).toString()+'\n---\n'+readHistoricalPin(hub.hooks).toString();
  const rows=checker.resources(before),keycloak=checker.resources(readHistoricalPin(hub.manifest).toString());
  const tailTerminal=json(input.issuanceInputs.tailTerminal);
  assert(tailTerminal.kind==='current-maintained-tail-health-terminal'&&tailTerminal.completed&&tailTerminal.exitCode===0,'Actual retained Tail terminal required');
  const stage={kind:'native-pre-effect-and-retained-tail-health-v1',rootReviewed:true,retainedTailHealth:{receipt:tailTerminal.receipt,reader:tailTerminal.reader}};
  readHistoricalPin(stage.retainedTailHealth.receipt);readHistoricalPin(stage.retainedTailHealth.reader);
  equal(template.selectedImages.runtimeStageAdmission,stage,'Root-pinned component Tail stage changed');
  const privateOut=path.join(rootOut,'private');fs.mkdirSync(privateOut,{mode:0o700});
  const write=(file,value)=>{fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});return pin(file);};
  const publicValues={},set=(object,field,value)=>{const keys=field.split('.');let current=object;for(const key of keys.slice(0,-1))current=current[key]??={};current[keys.at(-1)]=value;};
  for(const field of checker.preservedPublicFields){const prior=field.split('.').reduce((item,key)=>item?.[key],live);if(prior===undefined)assert(field==='tenantClientReconcile.enabled'||field.startsWith('runtimeFeatures.'),'Live bootstrap preservation field missing');const value=field==='keycloakBootstrap.enabled'&&template.selectedImages.bootstrapRetirement?false:prior??false;set(publicValues,field,value);}
  const keycloakHash=kind=>{const found=keycloak.filter(([,body])=>body.kind===kind&&body.metadata.name===(kind==='ConfigMap'?'keycloak-config':'keycloak'));assert(found.length===1);return sha(JSON.stringify(found[0][1]));};
  const derivedRecords={};
  const binding=sameCaptureMode(template)?await bindSameCaptureComponent({template,input,captureBundle,checker,write:(name,value)=>{const ref=write(privateOut+'/'+name,value);derivedRecords[name]=ref;return ref;}}):{selection:structuredClone(template.selectedImages),runtimeInputs:template.runtimeInputs,originSets:template.originSets};
  const selection=binding.selection;
  selection.rootReviewed=false;
  selection.baselineCopies={manifest:checker.resources(readHistoricalPin(hub.manifest).toString()).length,hooks:checker.resources(readHistoricalPin(hub.hooks).toString()).length,total:rows.length,identities:new Set(rows.map(([key])=>key)).size,resourcesSHA256:checker.resourceHash(before)};
  selection.preservation={kind:'exact-live-public-configuration',rootReviewed:true,baselineValues:hub.values,fields:checker.preservedPublicFields,values:write(privateOut+'/preserved-public-values.json',publicValues),keycloakResources:{configMapSHA256:keycloakHash('ConfigMap'),deploymentSHA256:keycloakHash('Deployment')}};
  const runtimeValues=write(privateOut+'/component-complete-live-overlay.json',selection.dashboardRuntimeActivation
    ? dashboardRuntimeValues(cloneFreshRuntime(live),selection.dashboardRuntimeActivation,readHistoricalPin) : cloneFreshRuntime(live));
  const originalRun=input.issuanceInputs.originalRun,original=json(originalRun);
  const iteration={schema:1,kind:'unsigned-staging-runtime-iteration-v1',rootReviewed:false,attempt:lease.attempt,expiresAt:lease.hardDeadlineUtc,runId:original.runId,project:'veyviz-staging',originalSourceCommit:original.source.commit,originalConfigDigest:original.config.digest,originalRun,executorCommit:input.executorCommit,reviewedSourceIntegration:structuredClone(selection.reviewedSourceIntegration),runtimeStageAdmission:stage,runtimeInputs:structuredClone(binding.runtimeInputs),originSets:structuredClone(binding.originSets),dependencyScanning:'deferred-until-all-133',imageSigning:'deferred-until-all-133'};
  for(const name of [...descriptorNames,'operationsBootstrapAddition','reportsSeccompProvisioning','retainedBaselineOrigins'])if(Object.hasOwn(selection,name))iteration[name]=structuredClone(selection[name]);
  checker.unsignedNativeOrigins(iteration);
  selection.unsignedIteration=write(rootOut+'/unsigned-iteration.actual.json',iteration);
  const packet={schema:1,kind:'focused-runtime-custody-draft-awaiting-native-render',preparedOnly:true,rootReviewed:false,runId:original.runId,project:'veyviz-staging',region:'asia-south1',cluster:'veyviz-staging-gke-asia-south1',namespace:'veyviz-staging',release:'veyviz-staging',preserveAdminRuntime:true,runtimeValues,chart:{path:repo+'/deploy/helm/veyviz-hub',files:checker.chartFiles(repo+'/deploy/helm/veyviz-hub')},originalRun,originalSourceCommit:original.source.commit,originalConfigDigest:original.config.digest,hub:{...hub,candidateResourcesSha256:'0'.repeat(64)},tailscale:tail,turnReconcileNonce:live.machineIngress.turnTcpProxy.reconcileNonce,mongoRolloutNonce:live.mongodb.auth.rolloutNonce,selectedImages:selection};
  const result={kind:'component-runtime-follow-up-preparation-only',atUtc:new Date().toISOString(),componentSelection:templateRef,componentLane:template.lane,componentInput:input,...(sameCaptureMode(template)?{sameCaptureDerivation:{kind:'mechanical-same-job-capture-data-binding-v1',captureBundle:pin(process.argv[3]),records:derivedRecords}}:{}),draft:write(rootOut+'/custody.draft.json',packet),iteration:selection.unsignedIteration,runtimeValues,privateOut,privateDirectory:privateOut,executor:input.executorCommit,preparedOnly:true,rootReviewed:false,selectedKeys:selection.selectedKeys,baseline:selection.baselineCopies,capture:owner.capture,source:input.executorCommit,imageBuilds:0,runtimeWrites:0,familyClosures:0,accepted:false};
  write(rootOut+'/preparation.actual.json',result);
  console.log(JSON.stringify({path:rootOut+'/preparation.actual.json',source:input.executorCommit,componentLane:template.lane,selectedKeys:selection.selectedKeys,candidateNotYetQualified:true}));
}

export async function assertComponentPrepared(preparation,packet,iteration) {
  if(!preparation.componentSelection)return;
  const template=json(preparation.componentSelection);
  assertComponentTemplate(template,preparation.componentInput);
  assert(preparation.componentLane===template.lane,'Prepared component lane changed');
  let binding={selection:structuredClone(template.selectedImages),runtimeInputs:template.runtimeInputs,originSets:template.originSets};
  if(sameCaptureMode(template)){
    const receipt=preparation.sameCaptureDerivation;
    assert(receipt?.kind==='mechanical-same-job-capture-data-binding-v1','Actual same-job derivation receipt required');
    const checker=await import(pathToFileURL(preparation.componentInput.repositoryRoot+'/tools/deploy/assert-reviewed-runtime-custody.mjs'));
    const used=new Set();
    binding=await bindSameCaptureComponent({template,input:preparation.componentInput,captureBundle:json(receipt.captureBundle),checker,write:(name,value)=>{
      const ref=receipt.records[name];assertPin(ref);assert(!used.has(name),'Duplicate generated capture pin');used.add(name);
      equal(json(ref),value,'Generated capture bytes differ from actual maintained derivation');return ref;
    }});
    equal([...used].sort(),Object.keys(receipt.records).sort(),'Same-capture generated record inventory changed');
  }
  const original=structuredClone(binding.selection),actual=structuredClone(packet.selectedImages);
  if(sameCaptureMode(template)&&template.lane==='ordinary19'){
    const admission=actual.ordinaryComponentReuse.hookImageAdmission;
    if(admission.candidateResourcesSHA256!==null){
      assert(admission.candidateResourcesSHA256===packet.hub.candidateResourcesSha256,'Native candidate admission changed');
      admission.candidateResourcesSHA256=null;
    }
  }
  for(const object of [original,actual])for(const name of ['rootReviewed','baselineCopies','preservation','unsignedIteration'])delete object[name];
  equal(actual,original,'Prepared component authority changed');
  equal(iteration.runtimeInputs,binding.runtimeInputs,'Prepared component runtime inputs changed');
  equal(iteration.originSets,binding.originSets,'Prepared maintained native origins changed');
  equal(iteration.reviewedSourceIntegration,packet.selectedImages.reviewedSourceIntegration,'Iteration maintenance source review changed');
  equal(iteration.retainedBaselineOrigins,packet.selectedImages.retainedBaselineOrigins,'Iteration retained baseline authority changed');
  for(const name of descriptorNames)equal(iteration[name],packet.selectedImages[name],'Iteration typed component authority changed');
  if (packet.selectedImages.dashboardRuntimeActivation) {
    const live=json(packet.hub.values);
    equal(json(packet.runtimeValues),dashboardRuntimeValues(live,packet.selectedImages.dashboardRuntimeActivation,readHistoricalPin),
      'Prepared Dashboard runtime values changed beyond closed configuration');
  }
  equal(iteration.operationsBootstrapAddition,packet.selectedImages.operationsBootstrapAddition,'Iteration Operations authority changed');
}

// The actual native render supplies only the hash named in the closed mechanical contract.
export function bindComponentNativeRender(preparation,packet,iteration,native) {
  if(!preparation.componentSelection)return false;
  const template=json(preparation.componentSelection);
  if(!sameCaptureMode(template)||template.lane!=='ordinary19')return false;
  assert(/^[a-f0-9]{64}$/.test(native.hubResourceSHA256),'Verified native candidate hash required');
  const component=packet.selectedImages.ordinaryComponentReuse;
  assert(component.hookImageAdmission.rootReviewed===true&&component.hookImageAdmission.candidateResourcesSHA256===null,'Native binding cannot replace authority');
  component.hookImageAdmission.candidateResourcesSHA256=native.hubResourceSHA256;
  packet.hub.candidateResourcesSha256=native.hubResourceSHA256;
  iteration.ordinaryComponentReuse=structuredClone(component);
  return true;
}

export async function verifyComponentIssued(input,issued,custody,iteration) {
  const template=json(input.issuanceInputs.componentSelection),lane=assertComponentTemplate(template,input);
  equal(issued.selectedImageKeys,lane.keys,'Issued component lane changed');
  assert(issued.componentLane===template.lane&&issued.executorCommit===input.executorCommit&&issued.attempt===input.lease.attempt,'Issued component identity changed');
  equal(issued.componentSelection,input.issuanceInputs.componentSelection,'Issued component template pin changed');
  await assertComponentPrepared({componentSelection:issued.componentSelection,componentLane:issued.componentLane,componentInput:input,sameCaptureDerivation:issued.sameCaptureDerivation},custody,iteration);
  assert(custody.rootReviewed===true&&custody.selectedImages.rootReviewed===true&&iteration.rootReviewed===true,'Final canonical component root review missing');
  assert(iteration.attempt===input.lease.attempt&&iteration.executorCommit===input.executorCommit&&iteration.expiresAt===input.hardDeadlineUtc,'Issued component immutable lease changed');
}
if(process.argv[2]==='--verify-issued') {
  try {assert(process.argv.length===5);const input=JSON.parse(fs.readFileSync(process.argv[3])),issued=JSON.parse(fs.readFileSync(process.argv[4]));await verifyComponentIssued(input,issued,json(issued.custody),json(issued.iteration));}
  catch {console.error('CLOUD_COMPONENT_ISSUANCE_REFUSED');process.exitCode=1;}
}
