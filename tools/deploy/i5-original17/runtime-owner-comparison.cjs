'use strict';
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const clone = value => JSON.parse(JSON.stringify(value));
const targets = ['acl', 'processor', 'transcoder'];
function normalizedStatus(value) {
  const s = clone(value);
  for (const [o, k] of [[s, 'lastReconcileAt'], ...targets.map(t => [s.targets[t], 'lastAppliedAt'])]) {
    assert.equal(typeof o[k], 'string');
    assert(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(o[k]) && new Date(o[k]).toISOString() === o[k]);
    o[k] = '<validated-clock>';
  }
  return s;
}
function one(items, kind, name) {
  const matches = items.filter(x => x.kind === kind && x.metadata?.name === name && x.metadata?.namespace === 'veyviz-staging');
  assert.equal(matches.length, 1); return matches[0];
}
function ownedBy(object, kind, uid, name) {
  const refs=(object.metadata?.ownerReferences || []).filter(r=>r.controller === true);
  return refs.length===1 && refs[0].kind===kind && refs[0].uid===uid && refs[0].name===name;
}
function images(object) {
  return (object.spec?.containers || []).map(c => [c.name, c.image]).sort((a,b) => a[0].localeCompare(b[0]));
}
function readyPod(pod, template) {
  assert.equal(pod.metadata.deletionTimestamp,undefined);
  assert.equal(pod.status?.phase, 'Running'); assert(pod.status.conditions?.some(c => c.type === 'Ready' && c.status === 'True'));
  assert.deepEqual(images(pod), images(template));
  const statuses=pod.status.containerStatuses || []; assert.equal(statuses.length,template.spec.containers.length);
  for (const c of template.spec.containers) {
    assert(/@sha256:[a-f0-9]{64}$/.test(c.image)); const digest=c.image.slice(c.image.lastIndexOf('@')+1);
    assert(statuses.some(s => s.name === c.name && s.ready === true && typeof s.imageID === 'string' && s.imageID.endsWith(digest)));
  }
}
function deploymentGraph(items, deployment) {
  assert.equal(deployment.metadata.deletionTimestamp,undefined); assert(deployment.status.observedGeneration>=deployment.metadata.generation);
  const wanted=deployment.spec.replicas ?? 1; assert.equal(deployment.status?.readyReplicas,wanted); assert.equal(deployment.status?.updatedReplicas,wanted); assert.equal(deployment.status?.availableReplicas,wanted);
  const sets=items.filter(x=>x.kind==='ReplicaSet' && ownedBy(x,'Deployment',deployment.metadata.uid,deployment.metadata.name));
  const active=sets.filter(x=>(x.spec?.replicas ?? 0)>0); assert.equal(active.length,1,'OWNER_GRAPH_CHANGED'); const rs=active[0]; assert.equal(rs.spec.replicas,wanted);
  const normalize=t=>{const v=clone(t); delete v.metadata?.labels?.['pod-template-hash']; return v;};
  assert.deepEqual(normalize(rs.spec.template),normalize(deployment.spec.template));
  const pods=items.filter(x=>x.kind==='Pod' && ownedBy(x,'ReplicaSet',rs.metadata.uid,rs.metadata.name)); assert.equal(pods.length,wanted);
  for (const pod of pods) readyPod(pod,deployment.spec.template);
}
function verify(before, after, runtime, revisions, podBefore, podAfter) {
  for (const o of [before, after]) {
    assert.equal(o.kind, 'runtime-owner-readonly-observation-v1'); assert.equal(o.writesPerformed, false);
  }
  for (const key of ['request','authorityDatabase','authorityUriSha256','authorityInputs','topology','config','generatedConfigMaps']) assert.deepEqual(before[key], after[key],'RUNTIME_OWNER_INPUTS_CHANGED');
  assert(/^[a-f0-9]{64}$/.test(before.authorityUriSha256));
  assert.deepEqual(normalizedStatus(before.status), normalizedStatus(after.status));
  const req = before.request, status = before.status;
  assert.equal(req.mode, 'enforce'); assert.deepEqual([...req.targets].sort(), [...targets].sort());
  assert.equal(status.mode, 'enforce'); assert.equal(status.observedGeneration, req.generation,'STALE_GENERATION'); assert.equal(status.appliedGeneration, req.generation,'STALE_GENERATION');
  assert(status.conditions.some(c => c.type === 'Ready' && c.status === 'True' && c.reason === 'AllTargetsApplied'));
  const items = runtime.items; assert(Array.isArray(items));
  const controller=one(items,'Deployment','runtime-config-controller');
  for (const pod of [podBefore,podAfter]) {
    assert.equal(pod.kind,'Pod'); assert.equal(pod.metadata.namespace,'veyviz-staging');
    assert.equal(pod.metadata.uid,podBefore.metadata.uid); assert.equal(pod.metadata.name,podBefore.metadata.name);
    const captured=one(items,'Pod',pod.metadata.name); assert.equal(captured.metadata.uid,pod.metadata.uid);
    assert.deepEqual(captured.spec,pod.spec,'POD_IMAGE_CHANGED'); assert.deepEqual(captured.status.containerStatuses.map(x=>[x.name,x.imageID]),pod.status.containerStatuses.map(x=>[x.name,x.imageID]),'POD_IMAGE_CHANGED');
    assert.deepEqual(images(pod),images(controller.spec.template));
    assert.equal(pod.spec.containers.length,1);
    assert.equal(pod.spec.containers[0].image,'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/runtime-config-controller@sha256:4336ff4c0d6af7af38f527790297af236f9865c008b064a0df179cbce2646792');
    readyPod(pod,controller.spec.template);
  }
  assert.deepEqual(JSON.parse(one(items,'ConfigMap','runtime-config-request').data['request.json']), req);
  assert.deepEqual(normalizedStatus(JSON.parse(one(items,'ConfigMap','runtime-config-status').data['status.json'])), normalizedStatus(status));
  assert.equal(before.config.namespace, 'veyviz-staging');
  const fixed = {acl:['StatefulSet','vernemq',true,'runtime.veyviz.com/expected-acl-hash'],processor:['Deployment','cloud-processor',true,'runtime.veyviz.com/processor-manifest-hash'],transcoder:['Deployment','live-transcoder',false,'runtime.veyviz.com/expected-transcoder-manifest-hash']};
  assert.equal(before.generatedConfigMaps.length, 3);
  for (const target of targets) {
    const found = before.generatedConfigMaps.filter(x => x.target === target); assert.equal(found.length, 1); const entry=found[0], model=entry.configMap;
    const actual=one(items,'ConfigMap',model.name); assert.deepEqual(actual.data,model.data,'GENERATED_BYTES_CHANGED');
    assert.equal(Object.keys(model.data).length,1); const text=Object.values(model.data)[0]; assert.equal(typeof text,'string');
    const hash='sha256:'+createHash('sha256').update(text,'utf8').digest('hex'); assert.equal(entry.hash,hash); assert.equal(status.targets[target].hash,hash); assert.equal(status.targets[target].state,'Applied');
    for (const k of ['runtime.veyviz.com/generated-generation','runtime.veyviz.com/config-hash','runtime.veyviz.com/target','runtime.veyviz.com/controller-version']) assert.equal(actual.metadata.annotations[k],model.annotations[k]);
    assert.equal(model.annotations['runtime.veyviz.com/generated-generation'],String(req.generation)); assert.equal(model.annotations['runtime.veyviz.com/config-hash'],hash); assert.equal(model.annotations['runtime.veyviz.com/target'],target);
    const [kind,name,podTemplate,key]=fixed[target], ref=before.config.workloads[target];
    assert.deepEqual([ref.kind,ref.name,ref.podTemplate,ref.annotationKey],[kind,name,podTemplate,key]);
    const workload=one(items,kind,name); const annotations=podTemplate?workload.spec.template.metadata.annotations:workload.metadata.annotations;
    assert.equal(annotations[key],hash);
  }
  const ss=one(items,'StatefulSet','vernemq'); assert(Array.isArray(revisions.items));
  const owned=revisions.items.filter(x=>x.kind==='ControllerRevision' && x.metadata?.namespace==='veyviz-staging' && ownedBy(x,'StatefulSet',ss.metadata.uid,ss.metadata.name));
  assert(owned.some(x=>x.metadata.name===ss.status.currentRevision),'CONTROLLER_REVISION_MISSING'); assert(owned.some(x=>x.metadata.name===ss.status.updateRevision),'CONTROLLER_REVISION_MISSING');
  for (const revision of owned.filter(x=>[ss.status.currentRevision,ss.status.updateRevision].includes(x.metadata.name))) {
    const template=clone(revision.data?.spec?.template); assert.equal(template.$patch,'replace','CONTROLLER_REVISION_PATCH_INVALID');
    delete template.$patch; assert.deepEqual(template,ss.spec.template);
  }
  assert.equal(ss.metadata.deletionTimestamp,undefined); assert(ss.status.observedGeneration>=ss.metadata.generation);
  assert.equal(ss.status.currentRevision,ss.status.updateRevision); assert.equal(ss.status.readyReplicas,ss.spec.replicas);
  const pods=items.filter(x=>x.kind==='Pod' && ownedBy(x,'StatefulSet',ss.metadata.uid,ss.metadata.name)); assert.equal(pods.length,ss.spec.replicas);
  for (const pod of pods) { readyPod(pod,ss.spec.template); assert.equal(pod.metadata.labels['controller-revision-hash'],ss.status.currentRevision); }
  deploymentGraph(items,one(items,'Deployment','cloud-processor'));
  deploymentGraph(items,one(items,'Deployment','runtime-config-controller'));
  return {kind:'runtime-owner-bracket-proof-v1', passed:true, ownerObservations:2, runtimeAcceptance:false};
}
const sortText = (a,b) => Buffer.compare(Buffer.from(a,'utf8'),Buffer.from(b,'utf8'));
const validText = value => { assert(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(value)); return value; };
const canonical = value => {
  if (typeof value === 'string') return JSON.stringify(validText(value));
  if (value === null || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') { assert(Number.isSafeInteger(value) && !Object.is(value,-0)); return JSON.stringify(value); }
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  assert(value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype);
  return '{' + Object.keys(value).sort(sortText).map(key => JSON.stringify(validText(key)) + ':' + canonical(value[key])).join(',') + '}';
};
const hash = value => createHash('sha256').update(value,'utf8').digest('hex');
// This checks supplied evidence for consistency. The caller must authenticate the
// admitted baseline and renderer metadata and establish capture ordering.
function verifyObservation(input) {
  const keys = value => Object.keys(value).sort();
  assert.deepEqual(keys(input), ['admitted','after','before','podAfter','podBefore','renderer','revisions','runtime'].sort());
  const {before,after,runtime,revisions,podBefore,podAfter,admitted,renderer} = input;
  assert.deepEqual(keys(admitted), ['authorityDatabaseSha256','authorityUriSha256','configSha256','controllerImage','rendererSourceRevision','tenantIdsSha256'].sort());
  assert.deepEqual(keys(renderer), ['image','sourceRevision'].sort());
  for (const key of ['tenantIdsSha256','authorityDatabaseSha256','authorityUriSha256','configSha256']) assert.match(admitted[key], /^[a-f0-9]{64}$/);
  assert.equal(hash(before.authorityDatabase), admitted.authorityDatabaseSha256, 'OWNER_DATABASE_CHANGED');
  assert.equal(before.authorityUriSha256, admitted.authorityUriSha256, 'OWNER_URI_CHANGED');
  assert.equal(hash(canonical(before.config)), admitted.configSha256, 'OWNER_CONFIG_CHANGED');
  assert.match(admitted.rendererSourceRevision, /^[a-f0-9]{40}$/);
  assert.equal(renderer.sourceRevision, admitted.rendererSourceRevision, 'OWNER_RENDERER_SOURCE_CHANGED');
  assert.equal(renderer.image, admitted.controllerImage, 'OWNER_RENDERER_IMAGE_CHANGED');
  assert.equal(podBefore.spec.containers[0].image, admitted.controllerImage, 'OWNER_CONTROLLER_IMAGE_CHANGED');
  const {snapshots,streamPolicies} = before.authorityInputs;
  assert(Array.isArray(snapshots) && snapshots.length > 0 && Array.isArray(streamPolicies));
  const tenants = snapshots.map(row => {
    assert(typeof row.tenantId === 'string' && row.tenantId.length > 0 && row.tenantId.trim() === row.tenantId);
    assert.equal(row._id, row.tenantId, 'OWNER_TENANT_KEY_CHANGED');
    return row.tenantId;
  });
  const allowed = new Set(tenants);
  assert.equal(allowed.size, tenants.length, 'OWNER_TENANT_DUPLICATE');
  assert.equal(hash(canonical([...tenants].sort(sortText))), admitted.tenantIdsSha256, 'OWNER_TENANT_SET_CHANGED');
  assert(streamPolicies.every(row => allowed.has(row.tenantId)), 'OWNER_POLICY_TENANT_CHANGED');
  verify(before,after,runtime,revisions,podBefore,podAfter);
  return {kind:'runtime-owner-validated-observation-v1',runtimeAcceptance:false,
    referenceSha256:hash(canonical({admitted,renderer}))};
}
module.exports={verify,verifyObservation,canonical,hash,sortText};
