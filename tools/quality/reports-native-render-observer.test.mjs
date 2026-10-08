import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  assessRenderObservation,
  correctedImage,
  validateRenderAdmission,
} from './reports-native-render-observer.mjs';

const good = () => ({
  page: {
    optionsPreserved: true,
    javaScriptBlocked: true,
    resourceProbeAttempts: 2,
    routeAbortCalls: 2,
    reportResourceHits: 0,
  },
  launch: {
    chromiumSandboxRequested: true,
    disabledSandboxFlags: [],
    unexpectedEnvironmentKeys: [],
    syntheticEnvironmentKeyInherited: false,
  },
  nodePositiveControl: true,
  syntheticFileReadable: false,
  nativeNegativeControlReachable: false,
  nativeNegativeControlHits: 0,
  rendererIds: [101],
  processes: [
    {
      pid: 100,
      type: 'browser',
      observed: true,
      seccomp: 2,
      seccompFilters: 1,
      noNewPrivs: 1,
      capEff: '0000000000000000',
      userNamespace: 'u1',
      pidNamespace: 'p1',
    },
    {
      pid: 101,
      type: 'renderer',
      observed: true,
      seccomp: 2,
      seccompFilters: 2,
      noNewPrivs: 1,
      capEff: '0000000000000000',
      userNamespace: 'u2',
      pidNamespace: 'p2',
    },
  ],
  browserStarts: 1,
  nativePDFs: 1,
  productCloseAttempts: 1,
  browserCloses: 1,
  observerForcedClose: false,
  listenerClosed: true,
});

test('controlled synthetic positives and negatives remain distinct from deployed credential/egress acceptance', () => {
  const assessment = assessRenderObservation(good());
  assert.equal(assessment.status, 'blocked');
  assert.equal(assessment.nativeSandboxObserved, true);
  assert.equal(assessment.controlledNativeEgressDenied, true);
  assert.equal(assessment.syntheticCredentialFileDenied, true);
  assert.equal(assessment.nativeEnvironmentIsolationVerified, false);
  assert.equal(assessment.nativeContainmentAccepted, false);
  const readable = good();
  readable.syntheticFileReadable = true;
  assert.match(assessRenderObservation(readable).failures.join(' '), /read.*synthetic credential/);
  const reachable = good();
  reachable.nativeNegativeControlReachable = true;
  reachable.nativeNegativeControlHits = 1;
  assert.equal(assessRenderObservation(reachable).controlledNativeEgressDenied, false);
  assert.match(assessRenderObservation(reachable).failures.join(' '), /negative egress/);
  const inherited = good();
  inherited.launch.syntheticEnvironmentKeyInherited = true;
  assert.equal(assessRenderObservation(inherited).status, 'failed');
  const missing = good();
  missing.syntheticFileReadable = null;
  missing.nodePositiveControl = false;
  assert.equal(assessRenderObservation(missing).syntheticCredentialFileDenied, false);
  assert.equal(assessRenderObservation(missing).controlledNativeEgressDenied, false);
});

test('current deployed image, unadmitted/expired runs and changed effect bounds refuse before native work', () => {
  const admission = {
    rootAdmitted: true,
    purpose: 'reports-corrected-image-controlled-native-observation',
    image: correctedImage,
    releaseCommit: '00997ec8ec4ae5d639bd1a8bab2ee27e5dbb6df9',
    runnerSHA256: 'a'.repeat(64),
    compiledRendererSHA256: 'b'.repeat(64),
    hostAdmissionSHA256: 'c'.repeat(64),
    canaryManifestSHA256: 'd'.repeat(64),
    wrapperSHA256: 'e'.repeat(64),
    browserLimit: 1,
    pdfLimit: 1,
    listenerLimit: 1,
    maxRunMilliseconds: 60000,
    cleanupBudgetMilliseconds: 20000,
    requiredHostFreeMiB: 3072,
    uid: 10001,
    gid: 10001,
    realSecretBytesRead: 0,
    exclusiveHostHeavy: true,
    imageAlreadyQualifiedByRoot: true,
    noRealCredentialsMounted: true,
    loopbackOnly: true,
    pdfAuthoringMarked: true,
    automaticRetry: false,
    leaseId: 'root-lease',
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  };
  validateRenderAdmission(admission, admission.runnerSHA256);
  for (const changes of [
    { rootAdmitted: false },
    { image: correctedImage.replace('8021d3b1', '55861919') },
    { expiresAt: '2020-01-01' },
    { browserLimit: 2 },
    { noRealCredentialsMounted: false },
    { realSecretBytesRead: 1 },
  ])
    assert.throws(() =>
      validateRenderAdmission({ ...admission, ...changes }, admission.runnerSHA256),
    );
});

test('adapter uses compiled startup rendering and never reads credential contents or process environment values', () => {
  const source = readFileSync(
    new URL('./reports-native-render-observer.mjs', import.meta.url),
    'utf8',
  );
  assert.doesNotMatch(source, /readFileSync\([^\n]*environ/);
  assert.equal(source.includes('require(rendererPath)'), true);
  assert.equal(source.includes('renderer.assertReportRendererAvailable'), true);
  assert.equal(source.includes('renderer.renderReportPdf'), false);
  assert.equal(source.includes('readFileSync(canary'), false);
  assert.equal(source.includes('options.chromiumSandbox === true'), true);
  assert.equal(source.includes('options.offline === true'), true);
  assert.equal(source.includes('finally { await diagnostic.close(); }'), true);
});
