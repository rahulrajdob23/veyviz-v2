'use strict';
const assert = require('node:assert/strict');
const {verifyObservation, canonical, hash} = require('./runtime-owner-comparison.cjs');
const clone = value => JSON.parse(JSON.stringify(value));
const OWNER_HASH = 'sha256:<validated-owner-output>';
const PROCESSOR_HASH = 'runtime.veyviz.com/processor-manifest-hash';
const ACL_HASH = 'runtime.veyviz.com/expected-acl-hash';
const TRANSCODER_HASH = 'runtime.veyviz.com/expected-transcoder-manifest-hash';
const REVISION = 'deployment.kubernetes.io/revision';
const key = item => [item.kind, item.metadata.namespace || 'veyviz-staging', item.metadata.name].join('/');
const owner = item => {
  const refs = item.metadata.ownerReferences;
  assert(Array.isArray(refs) && refs.length === 1 && refs[0].controller === true, 'OWNER_REFERENCE_CHANGED');
  return refs[0];
};
function stable(item) {
  const metadata = item.metadata;
  assert(typeof metadata.uid === 'string' && metadata.uid, 'RUNTIME_IDENTITY_REQUIRED');
  const row = {kind:item.kind, metadata:clone(metadata)};
  if (item.apiVersion !== undefined) row.apiVersion = item.apiVersion;
  for (const field of ['creationTimestamp','generation','resourceVersion','managedFields','selfLink']) delete row.metadata[field];
  for (const field of ['spec','data','binaryData','immutable','type','secrets','imagePullSecrets','automountServiceAccountToken']) {
    if (item[field] !== undefined) row[field] = clone(item[field]);
  }
  if (item.kind === 'Pod') {
    row.containerImages = {};
    for (const group of ['containerStatuses','initContainerStatuses']) {
      row.containerImages[group] = (item.status?.[group] || []).map(x => {
        const value = {name:x.name};
        if (x.imageID !== undefined) value.imageID = x.imageID;
        return value;
      }).sort((a,b) => a.name.localeCompare(b.name));
    }
  }
  return row;
}
function requireHash(value) { assert(/^sha256:[a-f0-9]{64}$/.test(value), 'OWNER_HASH_INVALID'); }
function requireRevision(value) { assert(typeof value === 'string' && /^[1-9][0-9]*$/.test(value), 'OWNER_REVISION_INVALID'); }
function normalizedTemplate(value) {
  const result = clone(value);
  requireHash(result.metadata.annotations[PROCESSOR_HASH]);
  result.metadata.annotations[PROCESSOR_HASH] = OWNER_HASH;
  if (result.metadata.labels?.['pod-template-hash'] !== undefined) delete result.metadata.labels['pod-template-hash'];
  return result;
}

// This projection is available only after the complete observation proof passes.
// It retains full Pod specs and all unrelated resource fields. It is not a
// general Kubernetes defaulting normalizer and does not grant release approval.
function invariant(input) {
  assert.deepEqual(Object.keys(input).sort(), ['native','observation']);
  const {observation, native} = input;
  const proof = verifyObservation(observation);
  const items = observation.runtime.items;
  assert(items.some(x => x.kind === 'Deployment'), 'WORKLOAD_DEPLOYMENTS_REQUIRED');
  for (const item of items.filter(x => ['Deployment','StatefulSet'].includes(x.kind))) {
    const wanted = item.spec?.replicas ?? 1;
    assert(Number.isSafeInteger(wanted) && wanted >= 0 && item.metadata.deletionTimestamp === undefined, 'WORKLOAD_NOT_READY');
    assert((item.status?.observedGeneration ?? 0) >= (item.metadata.generation ?? 1) && (item.status?.readyReplicas ?? 0) >= wanted, 'WORKLOAD_NOT_READY');
    if (item.kind === 'Deployment') assert((item.status?.availableReplicas ?? 0) >= wanted, 'WORKLOAD_NOT_AVAILABLE');
  }
  const byKey = new Map();
  for (const item of items) {
    assert(!byKey.has(key(item)), 'RUNTIME_DUPLICATE_IDENTITY');
    byKey.set(key(item), item);
  }
  const one = (kind,name) => {
    const value = byKey.get(`${kind}/veyviz-staging/${name}`);
    assert(value, 'OWNER_RESOURCE_MISSING');
    return value;
  };
  const processor = one('Deployment','cloud-processor');
  const vernemq = one('StatefulSet','vernemq');
  const processorHash = processor.spec.template.metadata.annotations[PROCESSOR_HASH];
  const aclHash = vernemq.spec.template.metadata.annotations[ACL_HASH];
  requireHash(processorHash); requireHash(aclHash);
  requireRevision(processor.metadata.annotations[REVISION]);
  const sets = items.filter(x => x.kind === 'ReplicaSet' &&
    x.metadata.ownerReferences?.some(r => r.controller === true && r.kind === 'Deployment' && r.uid === processor.metadata.uid));
  const setsByUid = new Map();
  for (const set of sets) {
    const ref = owner(set);
    assert.equal(ref.name, processor.metadata.name);
    assert.equal(set.metadata.deletionTimestamp, undefined, 'OWNER_REPLICASET_DELETING');
    assert(set.status?.observedGeneration >= set.metadata.generation, 'OWNER_REPLICASET_UNOBSERVED');
    const label = set.metadata.labels['pod-template-hash'];
    assert(typeof label === 'string' && /^[a-z0-9]+$/.test(label), 'OWNER_TEMPLATE_LABEL_INVALID');
    assert.equal(set.metadata.name, processor.metadata.name + '-' + label);
    assert.equal(set.spec.selector.matchLabels['pod-template-hash'], label);
    assert.equal(set.spec.template.metadata.labels['pod-template-hash'], label);
    assert.deepEqual(normalizedTemplate(set.spec.template), normalizedTemplate(processor.spec.template), 'OWNER_TEMPLATE_BASE_CHANGED');
    requireRevision(set.metadata.annotations[REVISION]);
    assert(set.spec.replicas === 0 || set.spec.replicas === (processor.spec.replicas ?? 1), 'OWNER_REPLICA_COUNT_CHANGED');
    if (set.spec.replicas > 0) {
      assert.equal(set.metadata.annotations[REVISION], processor.metadata.annotations[REVISION]);
    } else {
      // Inert history is not evidence that this old hash was ever authorized.
      // It cannot execute in this observation: desired/observed counts are zero
      // and no Pod of any phase may still reference it. Future scaling/rollback
      // is outside this proof and requires a new observation and admission.
      for (const field of ['replicas','fullyLabeledReplicas','readyReplicas','availableReplicas','terminatingReplicas']) {
        assert.equal(set.status?.[field] ?? 0, 0, 'OWNER_INACTIVE_REPLICAS_PRESENT');
      }
      assert(!set.status?.conditions?.some(x => x.type === 'ReplicaFailure' && x.status === 'True'), 'OWNER_INACTIVE_STATE_AMBIGUOUS');
      assert(!items.some(x => x.kind === 'Pod' && x.metadata.ownerReferences?.some(r => r.kind === 'ReplicaSet' && r.uid === set.metadata.uid)), 'OWNER_INACTIVE_POD_PRESENT');
    }
    assert(!setsByUid.has(set.metadata.uid), 'OWNER_REPLICASET_DUPLICATE');
    setsByUid.set(set.metadata.uid, set);
  }
  const generated = new Map(observation.before.generatedConfigMaps.map(x => [x.configMap.name,x]));
  assert.equal(generated.size, 3);
  const transform = item => {
    const row = stable(item);
    if (item.metadata.namespace !== 'veyviz-staging') return row;
    if (item.kind === 'ConfigMap' && generated.has(item.metadata.name)) {
      row.data = Object.fromEntries(Object.keys(row.data).map(name => [name,'<validated-current-render>']));
      row.metadata.annotations['runtime.veyviz.com/generated-generation'] = '<validated-generation>';
      row.metadata.annotations['runtime.veyviz.com/config-hash'] = OWNER_HASH;
    } else if (item.kind === 'ConfigMap' && ['runtime-config-request','runtime-config-status'].includes(item.metadata.name)) {
      // Original data is verified against both owner observations before this projection.
      const field = item.metadata.name === 'runtime-config-request' ? 'request.json' : 'status.json';
      row.data[field] = '<validated-current-converged-state>';
    } else if (item.kind === 'Deployment' && item.metadata.uid === processor.metadata.uid) {
      row.spec.template.metadata.annotations[PROCESSOR_HASH] = OWNER_HASH;
      row.metadata.annotations[REVISION] = '<validated-deployment-revision>';
    } else if (item.kind === 'StatefulSet' && item.metadata.uid === vernemq.metadata.uid) {
      row.spec.template.metadata.annotations[ACL_HASH] = OWNER_HASH;
    } else if (item.kind === 'Deployment' && item.metadata.name === 'live-transcoder') {
      requireHash(row.metadata.annotations[TRANSCODER_HASH]);
      row.metadata.annotations[TRANSCODER_HASH] = OWNER_HASH;
    } else if (item.kind === 'ReplicaSet' && setsByUid.has(item.metadata.uid)) {
      row.metadata.name = '<cloud-processor-replicaset>';
      row.metadata.uid = '<validated-parent-owned-replicaset>';
      row.metadata.labels['pod-template-hash'] = '<validated-template-label>';
      row.metadata.annotations[REVISION] = '<validated-deployment-revision>';
      row.spec.selector.matchLabels['pod-template-hash'] = '<validated-template-label>';
      row.spec.template.metadata.labels['pod-template-hash'] = '<validated-template-label>';
      row.spec.template.metadata.annotations[PROCESSOR_HASH] = OWNER_HASH;
    } else if (item.kind === 'Pod') {
      const refs = item.metadata.ownerReferences || [];
      const processorRef = refs.find(r => r.kind === 'ReplicaSet' && setsByUid.has(r.uid));
      const vernemqRef = refs.find(r => r.kind === 'StatefulSet' && r.uid === vernemq.metadata.uid);
      if (processorRef) {
        const ref = owner(item), set = setsByUid.get(ref.uid);
        assert(set && set.spec.replicas > 0 && ref.name === set.metadata.name, 'OWNER_POD_PARENT_CHANGED');
        assert(item.metadata.name.startsWith(set.metadata.name + '-') && item.metadata.generateName === set.metadata.name + '-', 'OWNER_POD_NAME_CHANGED');
        assert.equal(item.metadata.labels['pod-template-hash'], set.metadata.labels['pod-template-hash']);
        assert.equal(item.metadata.annotations[PROCESSOR_HASH], processorHash);
        row.metadata.name = '<cloud-processor-pod>';
        row.metadata.uid = '<validated-parent-owned-pod>';
        row.metadata.generateName = '<cloud-processor-pod-prefix>';
        row.metadata.ownerReferences = [{...ref, kind:'Deployment', name:processor.metadata.name, uid:processor.metadata.uid}];
        row.metadata.labels['pod-template-hash'] = '<validated-template-label>';
        row.metadata.annotations[PROCESSOR_HASH] = OWNER_HASH;
      } else if (vernemqRef) {
        const ref = owner(item);
        assert.equal(ref.name, vernemq.metadata.name);
        assert(/^vernemq-[0-9]+$/.test(item.metadata.name), 'OWNER_POD_NAME_CHANGED');
        assert.equal(item.metadata.labels['controller-revision-hash'], vernemq.status.currentRevision);
        assert.equal(item.metadata.annotations[ACL_HASH], aclHash);
        row.metadata.uid = '<validated-parent-owned-pod>';
        row.metadata.labels['controller-revision-hash'] = '<validated-controller-revision>';
        row.metadata.annotations[ACL_HASH] = OWNER_HASH;
      }
    }
    return row;
  };
  const project = rows => rows.map(transform).sort((a,b) => Buffer.compare(Buffer.from(canonical(a)),Buffer.from(canonical(b))));
  assert(native && Array.isArray(native.items), 'NATIVE_INVENTORY_REQUIRED');
  const nativeKinds = new Set(['Deployment','StatefulSet','DaemonSet','CronJob','Pod','ReplicaSet','Job','NetworkPolicy']);
  assert.deepEqual(native.items.map(key).sort(), items.filter(x => nativeKinds.has(x.kind)).map(key).sort(), 'NATIVE_INVENTORY_SET_CHANGED');
  const nativeKeys = new Set();
  for (const item of native.items) {
    assert(!nativeKeys.has(key(item)), 'NATIVE_DUPLICATE_IDENTITY'); nativeKeys.add(key(item));
    assert.deepEqual(stable(item), stable(byKey.get(key(item))), 'NATIVE_PROTECTED_OBSERVATION_CHANGED');
  }
  // Only these two fixed hooks are deliberately replaced by the already-scoped
  // ON operation. Their actual run/build/UID/spec/image evidence remains subject
  // to the separate original inflight/final producer verifier, never this hash.
  const hookNames = new Set(['mongodb-backup-restore-proof','mongodb-index-migrations']);
  const hookJobs = new Map(items.filter(x => x.kind === 'Job' && x.metadata.namespace === 'veyviz-staging' && hookNames.has(x.metadata.name))
    .map(x => [x.metadata.name,x]));
  const hookMembers = new Set([...hookJobs.values()].map(key));
  for (const pod of items.filter(x => x.kind === 'Pod' && x.metadata.namespace === 'veyviz-staging')) {
    const refs = pod.metadata.ownerReferences || [];
    const labels = pod.metadata.labels || {};
    const suspect = refs.some(r => r.kind === 'Job' && hookNames.has(r.name)) ||
      ['job-name','batch.kubernetes.io/job-name'].some(name => hookNames.has(labels[name]));
    if (!suspect) continue;
    const ref = owner(pod), job = hookJobs.get(ref.name);
    assert(ref.kind === 'Job' && job && ref.uid === job.metadata.uid, 'HOOK_POD_PARENT_CHANGED');
    for (const name of ['job-name','batch.kubernetes.io/job-name']) {
      if (labels[name] !== undefined) assert.equal(labels[name], ref.name, 'HOOK_POD_LABEL_CHANGED');
    }
    hookMembers.add(key(pod));
  }
  return {kind:'runtime-owner-invariant-v1',runtimeAcceptance:false,
    referenceSha256:proof.referenceSha256,
    workloadsInvariantSha256:hash(canonical(project(native.items))),
    runtimeInvariantSha256:hash(canonical(project(items))),
    effectInvariantSha256:hash(canonical(project(items.filter(item => !hookMembers.has(key(item))))))};
}
module.exports = {invariant};
