import { releaseIntegrationControlFiles, assertReviewedReleaseSource } from './release-source-inventory.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gitReader } from './reports-component-reuse.mjs';
import { mergeSelectedFirstPartyBuildEvidence } from './merge-first-party-build-evidence.mjs';

export const GATEWAY_BASE_SOURCE = 'ef87b5b428567576a12bf2cc51807150f53d01dc';
const PATCH_SOURCE = 'df64ebf4a14264fd7223dc674eecec44d1c24e7e';
const gatewayPaths = [
  'services/api-gateway/src/api/topology/camera-calibration-frames.controller.spec.ts',
  'services/api-gateway/src/api/topology/camera-calibration-frames.controller.ts',
];
export const gatewayControlFiles = [
  'tools/deploy/assert-reviewed-runtime-custody.mjs',
  'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1',
  'tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs',
  'tools/deploy/gateway-component-reuse.mjs',
];
export const runtimeStageProofFiles = [
  'tools/deploy/assert-release-workloads-live.mjs',
  'tools/deploy/assert-release-workloads-live.test.mjs',
];
export const gatewayControlFilesFor = (selection) => selection.reviewedSourceIntegration ? releaseIntegrationControlFiles : [
  ...(selection.operationsBootstrapAddition
    ? [
        ...gatewayControlFiles,
        'deploy/helm/veyviz-hub/templates/_helpers.tpl',
        'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
        'tools/deploy/render-helm-runtime-bundle.mjs',
        'tools/deploy/helm-runtime-bundle-parity.test.mjs',
      ]
    : gatewayControlFiles),
  ...(selection.runtimeStageAdmission ? runtimeStageProofFiles : []),
];
const canonical = (value) =>
  JSON.stringify(value, (_, item) =>
    item && !Array.isArray(item) && typeof item === 'object'
      ? Object.fromEntries(
          Object.keys(item)
            .sort()
            .map((key) => [key, item[key]]),
        )
      : item,
  );
const equal = (a, b, message) => assert(canonical(a) === canonical(b), message);
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function proveGatewaySourceDelta(source, git) {
  assert(
    /^[a-f0-9]{40}$/.test(source) && source !== GATEWAY_BASE_SOURCE,
    'Gateway new source required',
  );
  git(['merge-base', '--is-ancestor', GATEWAY_BASE_SOURCE, source]);
  const changed = git([
    'diff',
    '--no-renames',
    '--name-only',
    `${GATEWAY_BASE_SOURCE}..${source}`,
    '--',
  ])
    .toString()
    .trim()
    .split(/\r?\n/)
    .sort();
  equal(
    changed,
    gatewayPaths,
    'Gateway source delta must contain only exact controller and HTTP test',
  );
  const files = gatewayPaths.map((name) => {
    const before = git(['show', `${GATEWAY_BASE_SOURCE}:${name}`]);
    const after = git(['show', `${source}:${name}`]);
    assert(
      after.equals(git(['show', `${PATCH_SOURCE}:${name}`])),
      'Gateway published binary fix bytes changed',
    );
    assert(!before.equals(after), 'Gateway binary fix delta missing');
    return { path: name, beforeSHA256: hash(before), afterSHA256: hash(after) };
  });
  return {
    kind: 'gateway-calibration-binary-source-delta-v1',
    baseSourceCommit: GATEWAY_BASE_SOURCE,
    gatewaySourceCommit: source,
    patchSourceCommit: PATCH_SOURCE,
    changed,
    files,
    gitReadOnly: true,
    sdkCalls: 0,
    imageQualified: false,
  };
}

export function resolveGatewayComponentBuild(selection, readPin, git) {
  const component = selection.gatewayComponentReuse;
  assert(
    component?.kind === 'gateway-calibration-binary-component-reuse-v1' &&
      component.rootReviewed === true &&
      Date.parse(component.expiresAt) > Date.now() &&
      component.baseSourceCommit === GATEWAY_BASE_SOURCE &&
      component.executorCommit === selection.sourceControl.executorCommit,
    'Gateway component source, review or expiry changed',
  );
  assert(
    !selection.reportsComponentReuse &&
      !selection.reportsContainmentHold && !selection.identityComponentReuse &&
      !selection.topologyAnalyticsComponentReuse && !selection.ordinaryComponentReuse &&
      !selection.bootstrapRetirement &&
      selection.unsignedIteration,
    'Gateway follow-up cannot carry Reports replacement, retirement or signed authority',
  );
  equal(
    component.sourceControl,
    selection.sourceControl,
    'Gateway component source control changed',
  );
  equal(
    component.operationsBootstrapAddition,
    selection.operationsBootstrapAddition,
    'Gateway operations component authority changed',
  );
  equal(
    component.runtimeStageAdmission,
    selection.runtimeStageAdmission,
    'Gateway stage source authority changed',
  );
  const controlFiles = gatewayControlFilesFor(selection);
  equal(
    selection.sourceControl.allowedFiles,
    controlFiles,
    'Gateway exact control allowlist changed',
  );
  equal(
    JSON.parse(readPin(component.sourceDeltaProof)),
    proveGatewaySourceDelta(component.gatewaySourceCommit, git),
    'Gateway source proof changed',
  );
  if (selection.reviewedSourceIntegration) {
    equal(component.reviewedSourceIntegration, selection.reviewedSourceIntegration, 'Gateway reviewed maintenance source changed');
    assertReviewedReleaseSource(selection, git);
  } else {
  git(['merge-base', '--is-ancestor', component.gatewaySourceCommit, component.executorCommit]);
  const changed = git([
    'diff',
    '--no-renames',
    '--name-only',
    `${component.gatewaySourceCommit}..${component.executorCommit}`,
    '--',
  ])
    .toString()
    .trim()
    .split(/\r?\n/)
    .filter(Boolean);
  assert(
    changed.every((name) => controlFiles.includes(name)),
    'Gateway executor changed outside exact control/chart source',
  );
  }
  const nativeBytes = Buffer.from(readPin(component.nativeBuild));
  const native = JSON.parse(nativeBytes);
  assert(
    native.status === 'SUCCESS' &&
      native.projectId === 'veyviz-staging' &&
      !native.evidenceType &&
      !native.imageOrigins &&
      native.id === component.buildId &&
      native.source?.connectedRepository?.revision === component.gatewaySourceCommit &&
      native.substitutions?._SOURCE_REVISION === component.gatewaySourceCommit &&
      native.substitutions?._RELEASE_CONFIG_DIGEST === component.releaseConfigDigest &&
      /^sha256:[a-f0-9]{64}$/.test(component.releaseConfigDigest) &&
      native.results?.images?.length === 1 &&
      native.results.images[0].name.startsWith(
        'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/api-gateway:',
      ) &&
      native.results.images[0].digest === component.digest &&
      /^sha256:[a-f0-9]{64}$/.test(component.digest),
    'Gateway exact native source, config, build or digest changed',
  );
  const mergeSelection = JSON.parse(readPin(component.mergeSelection));
  equal(
    mergeSelection.selectedKeys,
    ['api-gateway'],
    'Gateway evidence selection must be one image',
  );
  equal(mergeSelection.nativeBuild, component.nativeBuild, 'Gateway selected native pin changed');
  const result = mergeSelectedFirstPartyBuildEvidence({
    selection: mergeSelection,
    nativeBytes,
    inventoryBytes: Buffer.from(readPin(mergeSelection.liveInventory)),
    snapshotBytes: Buffer.from(readPin(mergeSelection.liveSnapshot)),
  });
  assert(result.valid, 'Gateway maintained native merge refused');
  equal(
    JSON.parse(readPin(selection.firstPartyBuild)),
    result.evidence,
    'Gateway merged evidence changed',
  );
  return result.evidence;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, repo, source, proofPath, proofHash] = process.argv.slice(2);
  assert(mode === '--verify-source-proof', 'Gateway verifier arguments changed');
  const bytes = fs.readFileSync(proofPath);
  assert(hash(bytes) === proofHash, 'Gateway source proof pin changed');
  equal(
    JSON.parse(bytes),
    proveGatewaySourceDelta(source, gitReader(repo)),
    'Gateway committed source proof changed',
  );
  console.log(
    JSON.stringify({ gatewaySourceControlVerified: true, sdkCalls: 0, imageQualified: false }),
  );
}
