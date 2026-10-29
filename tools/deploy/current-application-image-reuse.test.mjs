import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import yaml from 'js-yaml';
import {CURRENT_APPLICATION_KIND, CURRENT_APPLICATION_KEYS, CURRENT_APPLICATION_SLOTS, CURRENT_APPLICATION_WORKLOADS,
  assertCurrentApplicationDescriptor, currentApplicationNativeOrigins, assertCurrentApplicationResourceCopies,
  assertCurrentApplicationPods} from './current-application-image-reuse.mjs';
import {RELEASE_APPLICATION_SOURCE} from './release-source-inventory.mjs';
import {EXPECTED_IMAGES} from './validate-cloudbuild-images.mjs';
import {EXTERNAL_IMAGES} from './generate-helm-image-values.mjs';
import {mergeSelectedFirstPartyBuildEvidence, mergeFirstPartyBuildEvidence} from './merge-first-party-build-evidence.mjs';
import {deriveOrdinaryReportsMerge} from './cloud-runtime/component-selection.mjs';
import {resources, selectedWorkloadsFor} from './assert-reviewed-runtime-custody.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const dump = rows => rows.map(row => yaml.dump(row, {lineWidth: -1, noRefs: true})).join('---\n');
function fixture() {
  const registry = 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz', files = new Map();
  const write = (name, value) => {const bytes = Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
    assert(!files.has(name)); files.set(name, bytes); return {path: name, sha256: sha(bytes)};};
  const readPin = pin => {const bytes = files.get(pin.path); assert(bytes); assert.equal(sha(bytes), pin.sha256, 'Pinned bytes changed'); return bytes;};
  const oldDigest = 'sha256:' + 'e'.repeat(64), digest = 'sha256:' + 'b'.repeat(64), config = 'sha256:' + 'c'.repeat(64);
  const native = {id: '00000000-0000-0000-0000-000000000002', status: 'SUCCESS', projectId: 'veyviz-staging',
    source: {connectedRepository: {revision: RELEASE_APPLICATION_SOURCE}}, substitutions: {_SOURCE_REVISION: RELEASE_APPLICATION_SOURCE, _RELEASE_CONFIG_DIGEST: config},
    results: {images: CURRENT_APPLICATION_KEYS.map(key => ({name: registry + '/' + key + ':native', digest}))}};
  const nativePin = write('native', native);
  const images = Object.fromEntries([...EXPECTED_IMAGES, ...EXTERNAL_IMAGES].map(key => [key, {repository: registry + '/' + key,
    digest: oldDigest, sourceRevision: 'f'.repeat(40), originBuildId: '00000000-0000-0000-0000-000000000003', releaseConfigDigest: config}]));
  const live = {images: Object.fromEntries(Object.entries(images).map(([key, image]) => [key, {repository: image.repository, digest: image.digest}])),
    measurementV2: {ingestEnabled: true, ruleEngineMode: 'active', tenantAllowlist: ['gated-community']}, runtimePlaceholders: {stream: '0'},
    mongodb: {resources: {limits: {memory: '2Gi'}}}};
  const sourceControl = {executorCommit: 'a'.repeat(40)}, reviewedSourceIntegration = {rootReviewed: true};
  const component = {kind: 'current-five-application-image-reuse-v1', rootReviewed: true, sourceRevision: RELEASE_APPLICATION_SOURCE,
    sourceControl, reviewedSourceIntegration, operationBudget: {}, slots: CURRENT_APPLICATION_SLOTS, nativeBuilds: [nativePin], mergeSelection: null,
    imageOrigins: Object.fromEntries(CURRENT_APPLICATION_KEYS.map(key => [key, {imageRef: registry + '/' + key + '@' + digest,
      buildId: native.id, sourceRevision: RELEASE_APPLICATION_SOURCE, releaseConfigDigest: config}]))};
  const selection = {kind: CURRENT_APPLICATION_KIND, selectedKeys: [...CURRENT_APPLICATION_KEYS], sourceControl, reviewedSourceIntegration,
    currentApplicationImageReuse: component};
  const inventoryPin = write('inventory', {revision: 225, images});
  const snapshotPin = write('snapshot', {capturedUtc: new Date().toISOString(), namespace: 'veyviz-staging',
    context: 'gke_veyviz-staging_asia-south1_veyviz-staging-gke-asia-south1', helm: {revision: 225, status: 'deployed'},
    workloads: [{containers: [{image: registry + '/api-gateway@' + oldDigest}]}]});
  const mergeOptions = {lane: 'currentApplication5', selection, inventoryPin, snapshotPin, inventoryBytes: readPin(inventoryPin),
    snapshotBytes: readPin(snapshotPin), readPin, write, mergeSelectedFirstPartyBuildEvidence, mergeFirstPartyBuildEvidence, EXPECTED_IMAGES};
  const merge = deriveOrdinaryReportsMerge(mergeOptions); component.mergeSelection = merge.mergeSelectionPin;
  const before = CURRENT_APPLICATION_WORKLOADS.map(name => ({apiVersion: 'apps/v1', kind: 'Deployment', metadata: {name}, spec: {template: {
    metadata: {labels: {'app.kubernetes.io/name': name}, annotations: {'checksum/held': 'unchanged'}}, spec: {containers: CURRENT_APPLICATION_SLOTS.filter(slot => slot.name === name)
      .map(slot => ({name: slot.container, image: registry + '/' + slot.key + '@' + oldDigest, env: [{name: 'KEEP', value: 'unchanged'}]}))}}}}));
  before.push({apiVersion: 'v1', kind: 'ConfigMap', metadata: {name: 'analytics-service-config'}, data: {MEASUREMENT_V2_RULE_ENGINE_MODE: 'active'}});
  before.push({apiVersion: 'batch/v1', kind: 'Job', metadata: {name: 'held-hook', annotations: {'helm.sh/hook': 'pre-upgrade'}},
    spec: {template: {spec: {containers: [{name: 'held', image: registry + '/reports-service@' + oldDigest, args: ['unchanged']}]}}}});
  before.push({apiVersion: 'apps/v1', kind: 'StatefulSet', metadata: {name: 'mongodb'}, spec: {template: {spec: {containers: [{name: 'mongodb', image: registry + '/mongodb@' + oldDigest}]}}}});
  const after = structuredClone(before);
  for (const row of after.filter(row => row.kind === 'Deployment')) for (const container of row.spec.template.spec.containers)
    container.image = container.image.replace(oldDigest, digest);
  const values = structuredClone(live);
  for (const key of CURRENT_APPLICATION_KEYS) values.images[key].digest = digest;
  const packet = {hub: {revision: 225, values: write('values', live)}, runtimeValues: write('runtime', live), selectedImages: selection};
  const options = {packet, beforeText: dump(before), afterText: dump(after), values, qualifiedImages: [...Object.values(images).map(image => image.repository + '@' + oldDigest),
    ...CURRENT_APPLICATION_KEYS.map(key => registry + '/' + key + '@' + digest)], resources, readPin};
  return {files, write, readPin, native, nativePin, component, selection, mergeOptions, merge, live, before, after, options};
}

test('current five-image authority reuses maintained native mergers and retains every unselected origin', () => {
  const f = fixture(); assertCurrentApplicationDescriptor(f.selection, {requireMerge: true});
  assert.equal(currentApplicationNativeOrigins(f.selection, f.readPin).length, 5);
  assert.equal(CURRENT_APPLICATION_SLOTS.length, 7); assert.equal(CURRENT_APPLICATION_WORKLOADS.length, 6);
  assert.deepEqual(selectedWorkloadsFor(f.options.packet), CURRENT_APPLICATION_WORKLOADS);
  for (const key of EXPECTED_IMAGES.filter(key => !CURRENT_APPLICATION_KEYS.includes(key))) {
    assert.equal(f.merge.evidence.imageOrigins[key].buildId, '00000000-0000-0000-0000-000000000003');
    assert.equal(f.merge.evidence.results.images.find(row => row.name.split(':')[0].endsWith('/' + key)).digest, f.live.images[key].digest);
  }
  const result = assertCurrentApplicationResourceCopies(f.options);
  assert.deepEqual(result.changed, CURRENT_APPLICATION_WORKLOADS.map(name => 'Deployment/' + name).sort());
  assert.equal(result.effectKind, 'image-only'); assert.deepEqual(result.changedHookImages, []);
});

test('current application rejects other source, forged native, missing origin, extra keys and mixed configuration', () => {
  for (const mutate of [f => f.component.sourceRevision = '0'.repeat(40), f => f.selection.selectedKeys.pop(),
    f => f.selection.dashboardRuntimeActivation = {}, f => f.component.imageOrigins.web.sourceRevision = '0'.repeat(40),
    f => f.component.slots = CURRENT_APPLICATION_SLOTS.slice(0, -1), f => f.component.nativeBuilds = [],
    f => f.component.nativeBuilds.push(f.nativePin), f => f.component.imageOrigins.web.buildId = '00000000-0000-0000-0000-000000000099',
    f => f.files.set('native', Buffer.from(JSON.stringify({...f.native, status: 'FAILURE'})))]) {
    const f = fixture(); mutate(f); assert.throws(() => currentApplicationNativeOrigins(f.selection, f.readPin));
  }
  for (const mutate of [native => native.evidenceType = 'merged', native => native.status = 'FAILURE',
    native => native.source.connectedRepository.revision = '0'.repeat(40), native => native.results.images.pop(),
    native => native.results.images.push(native.results.images[0])]) {
    const f = fixture(), native = structuredClone(f.native); mutate(native);
    const changedPin = f.write('bad-native', native); f.component.nativeBuilds = [changedPin];
    const merge = JSON.parse(f.readPin(f.component.mergeSelection)); merge.selections[0].nativeBuild = changedPin;
    f.component.mergeSelection = f.write('changed-native-merge', merge);
    assert.throws(() => currentApplicationNativeOrigins(f.selection, f.readPin));
  }
});

test('full image-slot comparator rejects settings, hooks, Mongo, checksum, extra resource and printer drift', () => {
  for (const mutate of [f => f.after.find(row => row.kind === 'ConfigMap').data.MEASUREMENT_V2_RULE_ENGINE_MODE = 'off',
    f => f.after.find(row => row.kind === 'Job').spec.template.spec.containers[0].args = ['changed'],
    f => f.after.find(row => row.kind === 'StatefulSet').spec.template.spec.containers[0].image = 'changed',
    f => f.after[0].spec.template.metadata.annotations['checksum/held'] = 'changed',
    f => f.after.push(structuredClone(f.after[0])), f => f.after.pop(),
    f => f.after.find(row => row.metadata.name === 'reports-service').spec.template.spec.containers.find(row => row.name === 'reports-printer').image = 'changed']) {
    const f = fixture(); mutate(f); assert.throws(() => assertCurrentApplicationResourceCopies({...f.options, afterText: dump(f.after)}));
  }
  const f = fixture(); f.options.packet.runtimeValues = f.write('changed-runtime', {...f.live, measurementV2: {ingestEnabled: false}});
  assert.throws(() => assertCurrentApplicationResourceCopies(f.options));
});

test('deployed proof checks all seven containers, including Reports printer', () => {
  const f = fixture();
  const pods = {items: f.after.filter(row => row.kind === 'Deployment').map(row => ({metadata: row.spec.template.metadata,
    spec: row.spec.template.spec, status: {phase: 'Running', containerStatuses: row.spec.template.spec.containers.map(container =>
      ({name: container.name, ready: true, imageID: container.image}))}}))};
  assertCurrentApplicationPods({packet: f.options.packet, pods, values: f.options.values});
  pods.items.find(row => row.metadata.labels['app.kubernetes.io/name'] === 'reports-service').status.containerStatuses.find(row => row.name === 'reports-printer').ready = false;
  assert.throws(() => assertCurrentApplicationPods({packet: f.options.packet, pods, values: f.options.values}));
});
