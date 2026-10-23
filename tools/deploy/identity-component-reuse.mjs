import { releaseIntegrationControlFiles, assertReviewedReleaseSource } from './release-source-inventory.mjs';
import assert from 'node:assert/strict';
import { mergeSelectedFirstPartyBuildEvidence } from './merge-first-party-build-evidence.mjs';

export const IDENTITY_KEYS = ['iam-service', 'tenancy-service'];
export const IDENTITY_SOURCE = '5b3002b89d8c836b53f202cb1530139e6f794cd7';
export const IDENTITY_EXECUTOR_BASE = '626b7acd4a4056edbf288f67870a4b363d21243b';
export const IDENTITY_BUILD = 'cf04012b-fa42-495f-9f0e-15172baad24c';
export const IDENTITY_CONFIG = 'sha256:5ef06efe8036365b490a276a05fe0d67c223aa9c477cf42f67aafcbbd65e4f1f';
export const IDENTITY_DIGESTS = {
  'iam-service': 'sha256:a4c083a77a40eb56e8c74673843fc99c8b0b17db0c2f735fb6448f02d9e5f779',
  'tenancy-service': 'sha256:81ff4b00807808597a632d6ec031c80246087f739dc9d7b65a8c60db5a67e12c',
};
export const identityControlFiles = [
  'tools/deploy/assert-reviewed-runtime-custody.mjs',
  'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1',
  'tools/deploy/identity-component-reuse.mjs',
  'tools/deploy/identity-component-reuse.test.mjs',
];
export const identityControlFilesFor = selection => selection.reviewedSourceIntegration ? releaseIntegrationControlFiles : identityControlFiles;
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const equal = (a, b, message) => assert(JSON.stringify(canonical(a)) === JSON.stringify(canonical(b)), message);

export function identityNativeOrigins(component, native) {
  assert(component?.kind === 'iam-tenancy-durable-native-component-reuse-v1' &&
    component.rootReviewed === true && Date.parse(component.expiresAt) > Date.now() &&
    component.identitySourceCommit === IDENTITY_SOURCE && component.buildId === IDENTITY_BUILD &&
    component.releaseConfigDigest === IDENTITY_CONFIG, 'Identity exact component admission required');
  assert(native.status === 'SUCCESS' && native.projectId === 'veyviz-staging' &&
    native.id === IDENTITY_BUILD && !native.evidenceType && !native.imageOrigins &&
    !native.sourceControlOnly && native.source?.connectedRepository?.revision === IDENTITY_SOURCE &&
    native.substitutions?._SOURCE_REVISION === IDENTITY_SOURCE &&
    native.substitutions?._RELEASE_CONFIG_DIGEST === IDENTITY_CONFIG &&
    native.results?.images?.length === 2, 'Identity actual two-image native build required');
  return IDENTITY_KEYS.map(key => {
    const repository = 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + key;
    const images = native.results.images.filter(image => image.name.startsWith(repository + ':'));
    assert(images.length === 1 && images[0].digest === IDENTITY_DIGESTS[key],
      'Identity exact native image digest missing or duplicated');
    return { key, imageRef: repository + '@' + IDENTITY_DIGESTS[key], classification: 'first-party',
      originBuildId: IDENTITY_BUILD, sourceRevision: IDENTITY_SOURCE,
      releaseConfigDigest: IDENTITY_CONFIG, mirroredSource: 'NONE' };
  });
}

export function assertIdentityControl(selection, git) {
  const component = selection.identityComponentReuse;
  assert(component && selection.unsignedIteration && !selection.gatewayComponentReuse &&
    !selection.topologyAnalyticsComponentReuse && !selection.reportsComponentReuse &&
    !selection.reportsContainmentHold && !selection.operationsBootstrapAddition &&
    !selection.bootstrapRetirement && !selection.ordinaryComponentReuse, 'Identity follow-up cannot combine unrelated effects');
  equal(selection.selectedKeys, IDENTITY_KEYS, 'Identity exact selected keys required');
  equal(component.sourceControl, selection.sourceControl, 'Identity source authority changed');
  equal(component.runtimeStageAdmission, selection.runtimeStageAdmission, 'Identity stage authority changed');
  if (selection.reviewedSourceIntegration) {
    equal(component.reviewedSourceIntegration, selection.reviewedSourceIntegration, 'Identity reviewed maintenance source changed');
    assert(component.executorCommit === selection.sourceControl.executorCommit, 'Identity executor binding changed');
    assertReviewedReleaseSource(selection, git);
    return;
  }
  equal(selection.sourceControl.allowedFiles, identityControlFiles, 'Identity control scope changed');
  assert(component.executorBase === IDENTITY_EXECUTOR_BASE &&
    component.executorCommit === selection.sourceControl.executorCommit &&
    /^[a-f0-9]{40}$/.test(component.executorCommit), 'Identity executor anchor changed');
  git(['merge-base', '--is-ancestor', IDENTITY_EXECUTOR_BASE, component.executorCommit]);
  const changed = git(['diff', '--no-renames', '--name-only',
    IDENTITY_EXECUTOR_BASE + '..' + component.executorCommit, '--']).toString().trim().split(/\r?\n/).filter(Boolean);
  assert(changed.length > 0 && changed.every(file => identityControlFiles.includes(file)),
    'Identity executor exceeds reviewed control files');
}

export function resolveIdentityComponentBuild(selection, readPin, git) {
  assertIdentityControl(selection, git);
  const component = selection.identityComponentReuse;
  const nativeBytes = Buffer.from(readPin(component.nativeBuild));
  identityNativeOrigins(component, JSON.parse(nativeBytes));
  const merge = JSON.parse(readPin(component.mergeSelection));
  equal(merge.selectedKeys, IDENTITY_KEYS, 'Identity native merge selection changed');
  equal(merge.nativeBuild, component.nativeBuild, 'Identity native merge pin changed');
  const result = mergeSelectedFirstPartyBuildEvidence({ selection: merge, nativeBytes,
    inventoryBytes: Buffer.from(readPin(merge.liveInventory)),
    snapshotBytes: Buffer.from(readPin(merge.liveSnapshot)) });
  assert(result.valid, 'Identity maintained native evidence merge refused');
  equal(JSON.parse(readPin(selection.firstPartyBuild)), result.evidence, 'Identity merged evidence changed');
  return result.evidence;
}

export function assertIdentityOperationBudget(selection, { iteration, atFirstEffect = false, now = Date.now() }) {
  if (!selection.identityComponentReuse) return;
  const budget = selection.identityComponentReuse.operationBudget;
  assert(budget && budget.rootReviewed === true && budget.kind === 'identity-runtime-operation-budget-v1' &&
    budget.helmTimeoutSeconds === 600 && budget.rollbackTimeoutSeconds === 600 &&
    budget.readbackBudgetSeconds === 600 && budget.closureReserveSeconds === 90 &&
    budget.maximumLeaseSeconds === 3600, 'Identity exact operation reserves required');
  equal(budget, iteration.identityComponentReuse?.operationBudget, 'Identity operation lease changed');
  assert(/^stg133-20261010-[a-f0-9-]{36}$/.test(budget.attempt ?? '') && budget.attempt === iteration.attempt &&
    budget.executorCommit === iteration.executorCommit &&
    budget.executorCommit === selection.sourceControl.executorCommit, 'Identity operation attempt changed');
  const issued = Date.parse(budget.issuedAtUtc), deadline = Date.parse(budget.hardDeadlineUtc);
  assert(Number.isFinite(issued) && Number.isFinite(deadline) && issued <= now && deadline > now &&
    deadline > issued && deadline - issued <= 3600000, 'Identity finite lease invalid');
  if (atFirstEffect) assert(deadline - now >= 1890000, 'Identity full remaining rollback/readback reserve required');
}
