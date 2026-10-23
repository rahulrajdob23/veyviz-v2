import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { GATEWAY_BASE_SOURCE, gatewayControlFilesFor, gatewayControlFiles, proveGatewaySourceDelta, resolveGatewayComponentBuild } from './gateway-component-reuse.mjs';
import { releaseIntegrationControlFiles, RELEASE_APPLICATION_SOURCE } from './release-source-inventory.mjs';
test('Gateway source inventory keeps legacy scope and requires closed reviewed batch inventory', () => {
  assert.deepEqual(gatewayControlFilesFor({}), gatewayControlFiles);
  assert.deepEqual(gatewayControlFilesFor({ reviewedSourceIntegration: {} }), releaseIntegrationControlFiles);
});
test('Gateway actual shared source branch preserves native build refusal', () => {
  const bytes = Buffer.from('reviewed'), sourceControl = { executorCommit: 'a'.repeat(40), allowedFiles: releaseIntegrationControlFiles,
    fileHashes: Object.fromEntries(releaseIntegrationControlFiles.map(file => [file, createHash('sha256').update(bytes).digest('hex')])) };
  const reviewedSourceIntegration = { kind: 'audited-release-maintenance-source-v1', rootReviewed: true,
    expiresAt: new Date(Date.now() + 60000).toISOString(), sourceAnchor: RELEASE_APPLICATION_SOURCE,
    executorCommit: sourceControl.executorCommit, sourceControl };
  const gatewaySourceCommit = 'b'.repeat(40);
  const git = args => args[0] === 'rev-parse' ? Buffer.from(sourceControl.executorCommit) : args[0] === 'show' ?
    (args[1].startsWith(GATEWAY_BASE_SOURCE + ':') ? Buffer.from('before') : bytes) : args[0] === 'diff' ?
    Buffer.from(args[3].startsWith(GATEWAY_BASE_SOURCE) ? ['services/api-gateway/src/api/topology/camera-calibration-frames.controller.spec.ts', 'services/api-gateway/src/api/topology/camera-calibration-frames.controller.ts'].join('\n') : releaseIntegrationControlFiles.join('\n')) : Buffer.from('');
  const proof = proveGatewaySourceDelta(gatewaySourceCommit, git);
  const selection = { sourceControl, unsignedIteration: {}, reviewedSourceIntegration, gatewayComponentReuse: {
    kind: 'gateway-calibration-binary-component-reuse-v1', rootReviewed: true,
    expiresAt: new Date(Date.now() + 60000).toISOString(), baseSourceCommit: GATEWAY_BASE_SOURCE,
    executorCommit: sourceControl.executorCommit, gatewaySourceCommit, sourceControl, reviewedSourceIntegration,
    sourceDeltaProof: { path: 'proof' }, nativeBuild: { path: 'native' } } };
  const read = pin => JSON.stringify(pin.path === 'proof' ? proof : {});
  assert.throws(() => resolveGatewayComponentBuild(selection, read, git), /Gateway exact native source/);
  assert.throws(() => resolveGatewayComponentBuild(selection, read, args => args[0] === 'status' ? Buffer.from(' M dirty') : git(args)), /must be clean/);
});
test('Gateway source integration cannot combine owner identity ordinary or Reports effects', () => {
  const sourceControl = { executorCommit: 'a'.repeat(40) };
  const selection = { sourceControl, unsignedIteration: {}, gatewayComponentReuse: {
    kind: 'gateway-calibration-binary-component-reuse-v1', rootReviewed: true,
    expiresAt: new Date(Date.now() + 60000).toISOString(), baseSourceCommit: GATEWAY_BASE_SOURCE,
    executorCommit: sourceControl.executorCommit } };
  for (const key of ['topologyAnalyticsComponentReuse', 'identityComponentReuse', 'ordinaryComponentReuse', 'reportsComponentReuse', 'reportsContainmentHold'])
    assert.throws(() => resolveGatewayComponentBuild({ ...selection, [key]: {} }, () => { throw Error('unexpected pin read'); }, () => { throw Error('unexpected git'); }), /Gateway follow-up cannot carry/);
});
