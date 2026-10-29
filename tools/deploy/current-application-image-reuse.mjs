import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {RELEASE_APPLICATION_SOURCE} from './release-source-inventory.mjs';
import {assertNarrowRuntimeOperationBudget} from './narrow-runtime-operation-budget.mjs';

export const CURRENT_APPLICATION_KIND = 'current-five-application-image-only-runtime-follow-up';
export const CURRENT_APPLICATION_KEYS = ['topology-service', 'analytics-service', 'api-gateway', 'web', 'reports-service'];
export const CURRENT_APPLICATION_SLOTS = [
  ...['topology-service', 'analytics-service', 'web', 'reports-service'].map(key => ({key, name: key, container: key})),
  {key: 'api-gateway', name: 'api-gateway-core', container: 'api-gateway-core'},
  {key: 'api-gateway', name: 'api-gateway-alerts', container: 'api-gateway-alerts'},
  {key: 'reports-service', name: 'reports-service', container: 'reports-printer'},
];
export const CURRENT_APPLICATION_WORKLOADS = [...new Set(CURRENT_APPLICATION_SLOTS.map(slot => slot.name))];
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const equal = (actual, expected, message) => assert.deepEqual(canonical(actual), canonical(expected), message);
const ref = image => image.repository + '@' + image.digest;
const hash = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const assertPin = pin => assert(pin && typeof pin.path === 'string' && /^[a-f0-9]{64}$/.test(pin.sha256 ?? ''), 'Current application SHA-pinned native evidence required');

export function assertCurrentApplicationDescriptor(selection, {requireMerge = false} = {}) {
  const component = selection.currentApplicationImageReuse;
  assert(selection.kind === CURRENT_APPLICATION_KIND && component?.kind === 'current-five-application-image-reuse-v1' &&
    component.rootReviewed === true && component.sourceRevision === RELEASE_APPLICATION_SOURCE, 'Exact current application image-only authority required');
  equal(Object.keys(component).sort(), ['kind', 'rootReviewed', 'sourceRevision', 'sourceControl', 'reviewedSourceIntegration',
    'operationBudget', 'slots', 'nativeBuilds', 'imageOrigins', 'mergeSelection'].sort(), 'Unknown current application authority');
  equal(selection.selectedKeys, CURRENT_APPLICATION_KEYS, 'Current application image set changed');
  equal(component.slots, CURRENT_APPLICATION_SLOTS, 'Current application seven-container slot map changed');
  for (const key of ['dashboardRuntimeActivation', 'ordinaryComponentReuse', 'topologyAnalyticsComponentReuse', 'gatewayComponentReuse',
    'homeComponentReuse', 'identityComponentReuse', 'reportsComponentReuse', 'reportsContainmentHold', 'reportsSeccompProvisioning',
    'operationsBootstrapAddition', 'bootstrapRetirement']) assert(!Object.hasOwn(selection, key), 'Current application cannot mix configuration or historical image authority');
  equal(component.sourceControl, selection.sourceControl, 'Current application executor/source binding changed');
  equal(component.reviewedSourceIntegration, selection.reviewedSourceIntegration, 'Current application maintenance review changed');
  assert(Array.isArray(component.nativeBuilds) && component.nativeBuilds.length > 0 && component.nativeBuilds.length <= 5,
    'Current application native build set required');
  for (const pin of component.nativeBuilds) assertPin(pin);
  equal(Object.keys(component.imageOrigins ?? {}).sort(), [...CURRENT_APPLICATION_KEYS].sort(), 'Current application native origin inventory changed');
  for (const key of CURRENT_APPLICATION_KEYS) {
    const origin = component.imageOrigins[key];
    equal(Object.keys(origin).sort(), ['imageRef', 'buildId', 'sourceRevision', 'releaseConfigDigest'].sort(), 'Current application origin fields changed');
    assert(origin.sourceRevision === RELEASE_APPLICATION_SOURCE &&
      new RegExp('^asia-south1-docker\\.pkg\\.dev/veyviz-staging/veyviz/' + key + '@sha256:[a-f0-9]{64}$').test(origin.imageRef) &&
      /^[a-f0-9-]{36}$/.test(origin.buildId) && /^sha256:[a-f0-9]{64}$/.test(origin.releaseConfigDigest), 'Current application native origin invalid');
  }
  if (requireMerge || component.mergeSelection !== null) assertPin(component.mergeSelection);
  return component;
}

export function currentApplicationNativeOrigins(selection, readPin) {
  const component = assertCurrentApplicationDescriptor(selection, {requireMerge: true});
  const merge = JSON.parse(readPin(component.mergeSelection));
  assert(merge.kind === 'same-capture-current-application-native-selection-set-v1' && merge.rootReviewed === true && Array.isArray(merge.selections),
    'Actual maintained current application merge receipt required');
  equal(merge.selectedKeys, CURRENT_APPLICATION_KEYS, 'Current application merge image set changed');
  equal(merge.selections.map(row => row.nativeBuild).sort((a,b) => a.sha256.localeCompare(b.sha256)),
    [...component.nativeBuilds].sort((a,b) => a.sha256.localeCompare(b.sha256)), 'Current application merged native receipt set changed');
  const natives = component.nativeBuilds.map(pin => JSON.parse(readPin(pin)));
  assert(new Set(natives.map(native => native.id)).size === natives.length, 'Duplicate current application native build');
  for (const native of natives) assert(native.status === 'SUCCESS' && native.projectId === 'veyviz-staging' && !native.evidenceType &&
    !native.imageOrigins && !native.sourceControlOnly && native.source?.connectedRepository?.revision === component.sourceRevision &&
    native.substitutions?._SOURCE_REVISION === component.sourceRevision && /^sha256:[a-f0-9]{64}$/.test(native.substitutions?._RELEASE_CONFIG_DIGEST ?? ''),
    'Successful actual current application native source/config required');
  const used = new Set();
  const records = CURRENT_APPLICATION_KEYS.map(key => {
    const origin = component.imageOrigins[key], native = natives.find(row => row.id === origin.buildId);
    assert(native && native.substitutions._RELEASE_CONFIG_DIGEST === origin.releaseConfigDigest, 'Current application origin build/config changed');
    const images = native.results?.images?.filter(image => image.name.split(':')[0] + '@' + image.digest === origin.imageRef) ?? [];
    assert(images.length === 1, 'Current application image absent or duplicated in native receipt'); used.add(native.id);
    return {key, imageRef: origin.imageRef, classification: 'first-party', originBuildId: native.id,
      sourceRevision: origin.sourceRevision, releaseConfigDigest: origin.releaseConfigDigest, mirroredSource: 'NONE'};
  });
  assert(used.size === natives.length, 'Unrelated current application native build');
  return records;
}

export function assertCurrentApplicationOrigin(selection, key, record, origin) {
  const expected = selection.currentApplicationImageReuse.imageOrigins[key];
  assert(expected && record.imageRef === expected.imageRef && record.classification === 'first-party' &&
    origin.buildId === expected.buildId && origin.sourceRevision === expected.sourceRevision && origin.releaseConfigDigest === expected.releaseConfigDigest,
    'Current application selected source/native origin relabel refused');
}

export function assertCurrentApplicationBudget(selection, options = {}) {
  return selection.currentApplicationImageReuse ? assertNarrowRuntimeOperationBudget(selection, options) : null;
}

export function assertCurrentApplicationResourceCopies({packet, beforeText, afterText, values, qualifiedImages, resources, readPin}) {
  assertCurrentApplicationDescriptor(packet.selectedImages, {requireMerge: true});
  const before = resources(beforeText), remaining = [...resources(afterText)], live = JSON.parse(readPin(packet.hub.values));
  equal(Object.keys(values.images).sort(), Object.keys(live.images).sort(), 'Current application complete image inventory changed');
  for (const [key,image] of Object.entries(live.images)) if (!CURRENT_APPLICATION_KEYS.includes(key))
    equal(values.images[key], image, 'Current application unselected image values changed');
  const merge = JSON.parse(readPin(packet.selectedImages.currentApplicationImageReuse.mergeSelection));
  const inventory = JSON.parse(readPin(merge.liveInventory));
  assert(inventory.revision === packet.hub.revision, 'Current application merged inventory revision changed');
  for(const [key,image] of Object.entries(live.images)) assert(inventory.images[key] && ref(inventory.images[key]) === ref(image),
    'Current application captured native inventory changed');
  equal(JSON.parse(readPin(packet.runtimeValues)), live, 'Current application runtime settings must remain complete and unchanged');
  assert(before.length === remaining.length, 'Current application cannot add or delete resources');
  const found = new Set(), changed = new Set();
  for (const [identity, old] of before) {
    const expected = structuredClone(old);
    if (old.kind === 'Deployment') for (const slot of CURRENT_APPLICATION_SLOTS.filter(slot => slot.name === old.metadata.name)) {
      const containers = expected.spec.template.spec.containers.filter(container => container.name === slot.container);
      assert(containers.length === 1, 'Current application audited container missing or duplicated');
      const from = ref(live.images[slot.key]), to = ref(values.images[slot.key]);
      assert(containers[0].image === from && qualifiedImages.includes(from) && qualifiedImages.includes(to), 'Current application captured image or provenance changed');
      assert(to === packet.selectedImages.currentApplicationImageReuse.imageOrigins[slot.key].imageRef, 'Current application candidate differs from admitted origin');
      containers[0].image = to; found.add(slot.name + '/' + slot.container);
      if (from !== to) changed.add('Deployment/' + slot.name);
    }
    const match = remaining.findIndex(([key, body]) => key === identity && hash(body) === hash(expected));
    assert(match >= 0, 'Current application resource changed beyond exact image slots: ' + identity); remaining.splice(match, 1);
  }
  equal([...found].sort(), CURRENT_APPLICATION_SLOTS.map(slot => slot.name + '/' + slot.container).sort(), 'Current application audited slot inventory incomplete');
  for (const [, body] of resources(afterText)) {
    const pod = body.kind === 'Pod' ? body.spec : body.spec?.template?.spec ?? body.spec?.jobTemplate?.spec?.template?.spec;
    for (const container of [...(pod?.containers ?? []), ...(pod?.initContainers ?? []), ...(pod?.ephemeralContainers ?? [])])
      assert(qualifiedImages.includes(container.image), 'Current application retained hook/init image lacks native origin');
  }
  return {copiesBefore: before.length, copiesAfter: before.length, changed: [...changed].sort(), retiredKeys: [], changedHookImages: [], effectKind: 'image-only'};
}

export function assertCurrentApplicationPods({packet, pods, values}) {
  for (const slot of CURRENT_APPLICATION_SLOTS) {
    const owned = pods.items.filter(pod => !pod.metadata.deletionTimestamp && pod.metadata.labels?.['app.kubernetes.io/name'] === slot.name);
    assert(owned.length > 0, 'Current application owner has no current pod');
    for (const pod of owned) {
      const containers = pod.spec.containers.filter(container => container.name === slot.container);
      const statuses = pod.status.containerStatuses?.filter(status => status.name === slot.container) ?? [];
      assert(pod.status.phase === 'Running' && containers.length === 1 && containers[0].image === ref(values.images[slot.key]) &&
        statuses.length === 1 && statuses[0].ready === true && statuses[0].imageID?.endsWith(values.images[slot.key].digest),
        'Current application audited container not ready at exact digest');
    }
  }
}
