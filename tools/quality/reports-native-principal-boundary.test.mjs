import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assessBoundary,
  collectBoundary,
  runtimeCollector,
  selectorMatches,
  validateAdmission,
} from './reports-native-principal-boundary.mjs';

const image = `asia-south1-docker.pkg.dev/veyviz-staging/veyviz/reports-service@sha256:${'a'.repeat(64)}`;
const observation = () => ({
  expectedImage: image,
  serviceAccountBinding: 'reports-service@veyviz-staging.iam.gserviceaccount.com',
  pod: {
    uid: 'pod-uid',
    namespace: 'veyviz-staging',
    serviceAccount: 'reports-service',
    labels: { 'app.kubernetes.io/name': 'reports-service' },
    imageId: image,
    container: {
      image,
      mounts: ['/run/secrets/veyviz', '/run/internal-http-pki'].map((path) => ({
        path,
        readOnly: true,
      })),
    },
  },
  runtime: {
    uid: 10001,
    gid: 10001,
    rendererSHA256: 'b'.repeat(64),
    secretBytesRead: 0,
    browserStarts: 0,
    networkAttempts: 0,
    mounts: ['/run/secrets/veyviz', '/run/internal-http-pki'].map((path) => ({ path })),
    process: { noNewPrivs: 1, seccomp: 2, capEff: '0000000000000000' },
  },
  policies: [
    {
      metadata: { name: 'reports-egress' },
      spec: {
        podSelector: { matchLabels: { 'app.kubernetes.io/name': 'reports-service' } },
        policyTypes: ['Egress'],
        egress: [],
      },
    },
  ],
});

test('actual principal/mount/policy metadata never certifies native containment', () => {
  const result = assessBoundary(observation());
  assert.equal(result.status, 'blocked');
  assert.deepEqual(result.failures, []);
  assert.equal(result.selectedEgressPolicies[0].name, 'reports-egress');
  assert.equal(result.nativeCredentialIsolationVerified, false);
  assert.equal(result.effectiveNativeEgressVerified, false);
  assert.equal(result.nativeContainmentAccepted, false);
  assert.equal(result.principalBindingVerified, false);
  const weak = observation();
  weak.runtime.process.noNewPrivs = 0;
  assert.equal(assessBoundary(weak).status, 'failed');
  const wrong = observation();
  wrong.pod.container.image = image.replace(/a/g, 'c');
  assert.equal(assessBoundary(wrong).status, 'failed');
});

test('selector expressions preserve additive policy selection and reject unknown semantics', () => {
  assert.equal(
    selectorMatches(
      { matchExpressions: [{ key: 'app', operator: 'NotIn', values: ['gateway'] }] },
      {},
    ),
    true,
  );
  assert.equal(
    selectorMatches({ matchExpressions: [{ key: 'app', operator: 'Exists' }] }, {}),
    false,
  );
  assert.throws(() =>
    selectorMatches({ matchExpressions: [{ key: 'app', operator: 'unknown' }] }, {}),
  );
});

test('pending or broader admission refuses before any kubectl/browser/network operation', () => {
  const expected = {
    context: 'gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1',
    pod: 'reports-pod',
    image,
    collectorSHA256: 'c'.repeat(64),
  };
  const admission = {
    ...expected,
    rootAdmitted: true,
    purpose: 'reports-native-principal-metadata',
    namespace: 'veyviz-staging',
    container: 'reports-service',
    secretBytesRead: 0,
    browserLimit: 0,
    networkAttemptLimit: 0,
    automaticRetry: false,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  };
  validateAdmission(admission, expected);
  assert.throws(() => validateAdmission({ ...admission, rootAdmitted: false }, expected));
  assert.throws(() => validateAdmission({ ...admission, browserLimit: 1 }, expected));
  assert.throws(() => validateAdmission({ ...admission, collectorSHA256: 'wrong' }, expected));
  let calls = 0;
  assert.throws(() =>
    collectBoundary(
      {
        context: expected.context,
        podName: expected.pod,
        image,
        admissionPath: '/absent-admission',
        output: '/absent-output',
      },
      () => {
        calls++;
      },
    ),
  );
  assert.throws(
    () =>
      collectBoundary(
        {
          context: 'other-cluster',
          podName: expected.pod,
          image,
          admissionPath: '/absent-admission',
          output: '/absent-output',
        },
        () => {
          calls++;
        },
      ),
    /Canonical staging context/,
  );
  assert.equal(calls, 0);
});

test('embedded collector parses and reads only source/proc files, never credential contents or process environment values', () => {
  assert.doesNotThrow(() => new Function(runtimeCollector));
  assert.equal(runtimeCollector.includes('/environ'), false);
  assert.equal(runtimeCollector.includes('process.env['), false);
  assert.equal(runtimeCollector.includes('fs.readFileSync(path'), false);
  assert.equal(runtimeCollector.includes('fs.statSync(path)'), true);
  assert.equal(runtimeCollector.includes('Object.keys(process.env)'), true);
});
