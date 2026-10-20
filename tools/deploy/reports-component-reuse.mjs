import { mergeSelectedFirstPartyBuildEvidence } from './merge-first-party-build-evidence.mjs';
import { assertReviewedReleaseSource } from './release-source-inventory.mjs';
import { withReportsProfileControls, assertReportsProfileSelection } from './reports-seccomp-custody.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SOURCE400 = '400a92a6420b3aa30bbd863b5aca9210836048e7';
export const REPORTS_SOURCE = 'e5626dad2e816b6472c4824b217e11e905fed481';
export const componentControlFiles = [
  'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  'tools/deploy/assert-reviewed-runtime-custody.mjs',
  'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1',
  'tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs',
  'tools/deploy/reports-component-reuse.mjs',
  'tools/deploy/render-helm-runtime-bundle.mjs',
  'tools/deploy/helm-runtime-bundle-parity.test.mjs',
];
export const componentControlFilesFor = (selection) =>
  selection.runtimeStageAdmission
    ? [
        ...componentControlFiles,
        'tools/deploy/assert-release-workloads-live.mjs',
        'tools/deploy/assert-release-workloads-live.test.mjs',
      ]
    : componentControlFiles;
const reportPath = 'services/reports/Dockerfile';
const globalInputs = [
  '.dockerignore',
  'cloudbuild.images.yaml',
  'docker/prune-node-runtime.sh',
  'docker/strip-package-managers.sh',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'tsconfig.base.json',
];
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const canonical = (value) =>
  JSON.stringify(value, (_, v) =>
    v && !Array.isArray(v) && typeof v === 'object'
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
const equal = (a, b, code) => assert(canonical(a) === canonical(b), code);

// Actual adapter is Git reads only. The injected adapter in focused tests is synthetic.
export function gitReader(repoRoot) {
  return (args) =>
    execFileSync('git', ['-C', repoRoot, ...args], {
      maxBuffer: 8 * 1024 * 1024,
      timeout: 30000,
      windowsHide: true,
    });
}

export function proveReportsSourceDelta(reportsCommit, git) {
  assert(reportsCommit === REPORTS_SOURCE, 'reports-source-commit-required');
  git(['merge-base', '--is-ancestor', SOURCE400, reportsCommit]);
  const changed = git([
    'diff',
    '--no-renames',
    '--name-only',
    `${SOURCE400}..${reportsCommit}`,
    '--',
  ])
    .toString()
    .trim()
    .split(/\r?\n/);
  equal(changed, [reportPath], 'reports-source-delta-must-be-Dockerfile-only');
  const numstat = git(['diff', '--no-renames', '--numstat', `${SOURCE400}..${reportsCommit}`, '--'])
    .toString()
    .trim();
  assert(
    numstat === `2\t1\t${reportPath}`,
    'reports-source-delta-must-be-two-insertions-one-deletion',
  );
  const before = git(['show', `${SOURCE400}:${reportPath}`]);
  const after = git(['show', `${reportsCommit}:${reportPath}`]);
  const install =
    '  && apt-get install -y --no-install-recommends ca-certificates libssl3 fonts-freefont-ttf fonts-dejavu-core';
  const browser =
    '  && node node_modules/playwright/cli.js install --with-deps --only-shell chromium \\\n';
  const guard =
    "  && dpkg --compare-versions \"$(dpkg-query -W -f='${Version}' perl-base)\" ge '5.36.0-7+deb12u4' \\\n";
  const text = before.toString('utf8');
  assert(
    text.split(install).length === 2 && text.split(browser).length === 2,
    'reports-before-contract-ambiguous',
  );
  const expected = text
    .replace(install, `${install} perl-base`)
    .replace(browser, `${browser}${guard}`);
  assert(Buffer.from(expected).equals(after), 'reports-source-patch-bytes-mismatch');
  const commonInputs = globalInputs.map((path) => {
    const a = git(['show', `${SOURCE400}:${path}`]);
    const b = git(['show', `${reportsCommit}:${path}`]);
    assert(a.equals(b), 'reports-common-input-byte-change');
    return { path, beforeSHA256: hash(a), afterSHA256: hash(b), bytes: a.length };
  });
  const sharedPaths = ['libs/contracts', 'libs/data-authority', 'libs/shared'];
  const oldTree = git(['ls-tree', '-r', '-z', SOURCE400, '--', ...sharedPaths]);
  const newTree = git(['ls-tree', '-r', '-z', reportsCommit, '--', ...sharedPaths]);
  assert(
    oldTree.length > 0 && oldTree.equals(newTree),
    'reports-shared-library-blob-inventory-change',
  );
  return {
    kind: 'reports-perl-only-committed-source-delta-v1',
    baseSourceCommit: SOURCE400,
    reportsSourceCommit: reportsCommit,
    changed,
    numstat,
    beforeDockerfileSHA256: hash(before),
    afterDockerfileSHA256: hash(after),
    commonInputs,
    sharedBlobInventorySHA256: hash(oldTree),
    gitReadOnly: true,
    sdkCalls: 0,
    imageQualified: false,
  };
}

// A reviewed application delta is separate from the retained historical Perl-only release.
export function proveReportsApplicationDelta(review, git) {
  assert(review?.kind === 'reviewed-reports-application-source-delta-v1' &&
    review.rootReviewed === true && /^[a-f0-9]{40}$/.test(review.baseSourceCommit ?? '') &&
    /^[a-f0-9]{40}$/.test(review.reportsSourceCommit ?? '') &&
    review.baseSourceCommit !== review.reportsSourceCommit,
  'reports-application-source-review-required');
  git(['merge-base', '--is-ancestor', review.baseSourceCommit, review.reportsSourceCommit]);
  const changed = git(['diff', '--no-renames', '--name-only',
    `${review.baseSourceCommit}..${review.reportsSourceCommit}`, '--']).toString().trim().split(/\r?\n/).filter(Boolean).sort();
  assert(changed.length > 0 && changed.every(file =>
    /^services\/reports\/[A-Za-z0-9_./-]+$/.test(file) && !file.split('/').includes('..')),
  'reports-application-delta-must-be-reports-only');
  equal(review.files.map(row => row.path).sort(), changed, 'reports-application-file-inventory-changed');
  for (const row of review.files) {
    for (const [field, revision] of [['beforeSHA256', review.baseSourceCommit], ['afterSHA256', review.reportsSourceCommit]]) {
      let bytes;
      try { bytes = git(['show', `${revision}:${row.path}`]); }
      catch { bytes = null; }
      assert(row[field] === (bytes === null ? null : hash(bytes)), 'reports-application-source-bytes-changed');
    }
  }
  return review;
}

export function retainedBaseline(native, expectedKeys) {
  assert(
    expectedKeys.length === 27 && new Set(expectedKeys).size === 27,
    'canonical-first-party-key-count-required',
  );
  assert(
    native.status === 'SUCCESS' && native.projectId === 'veyviz-staging',
    'retained-native-success-required',
  );
  assert(
    !native.imageOrigins && !native.evidenceType && !native.sourceControlOnly,
    'retained-input-must-be-native',
  );
  assert(
    native.substitutions?._SOURCE_REVISION === SOURCE400 &&
      native.source?.connectedRepository?.revision === SOURCE400,
    'retained-native-source400-required',
  );
  assert(
    /^[a-f0-9-]{36}$/.test(native.id) &&
      /^sha256:[a-f0-9]{64}$/.test(native.substitutions._RELEASE_CONFIG_DIGEST),
    'retained-native-origin-config-required',
  );
  const images = {};
  for (const entry of native.results?.images ?? []) {
    const repository = entry.name.split(':')[0];
    const key = repository.split('/').at(-1);
    assert(
      expectedKeys.includes(key) &&
        !images[key] &&
        repository === `asia-south1-docker.pkg.dev/veyviz-staging/veyviz/${key}` &&
        /^sha256:[a-f0-9]{64}$/.test(entry.digest),
      'retained-native-image-invalid',
    );
    images[key] = {
      repository,
      digest: entry.digest,
      sourceRevision: SOURCE400,
      originBuildId: native.id,
      releaseConfigDigest: native.substitutions._RELEASE_CONFIG_DIGEST,
    };
  }
  equal(Object.keys(images).sort(), [...expectedKeys].sort(), 'retained-native-exact27-required');
  return { kind: 'retained-native-first-party-baseline-v1', deployedBaseline: false, images };
}

export function buildReportsPlan({
  native,
  reportsCommit,
  manifest,
  derivedManifest,
  expectedKeys,
  git,
  computeImageBuildSet,
}) {
  const sourceProof = proveReportsSourceDelta(reportsCommit, git);
  const baseline = retainedBaseline(native, expectedKeys);
  const plan = computeImageBuildSet({
    baseline,
    manifest,
    derivedManifest,
    target: reportsCommit,
    git: (args) => {
      try {
        return { status: 0, stdout: git(args).toString() };
      } catch {
        return { status: 1, stdout: '' };
      }
    },
  });
  equal(plan.build, ['reports-service'], 'retained-plan-must-build-only-reports');
  assert(
    plan.fullRebuild === false && plan.reuse.length === expectedKeys.length - 1,
    'retained-plan-reuse-count-invalid',
  );
  // Existing planner's reuse omits config; add the actual per-image native config for truthful merged origins.
  for (const entry of plan.reuse)
    entry.releaseConfigDigest = baseline.images[entry.image].releaseConfigDigest;
  return {
    sourceProof,
    baseline,
    plan,
    nativeDigestExistenceProofPending: true,
    rootAdmitted: false,
  };
}

export function bindReportsReplacement({
  originalNative,
  reportsNative,
  reportsCommit,
  expectedKeys,
  mergeFirstPartyBuildEvidence,
}) {
  assert(reportsCommit === REPORTS_SOURCE, 'reports-source-commit-required');
  retainedBaseline(originalNative, expectedKeys);
  assert(
    reportsNative.status === 'SUCCESS' &&
      reportsNative.projectId === 'veyviz-staging' &&
      !reportsNative.imageOrigins &&
      !reportsNative.evidenceType &&
      !reportsNative.sourceControlOnly,
    'reports-input-must-be-successful-native',
  );
  assert(
    reportsNative.substitutions?._RELEASE_CONFIG_DIGEST ===
      originalNative.substitutions._RELEASE_CONFIG_DIGEST,
    'reports-native-config-changed',
  );
  assert(
    reportsNative.source?.connectedRepository?.revision === reportsCommit &&
      reportsNative.substitutions?._SOURCE_REVISION === reportsCommit,
    'reports-native-source-mismatch',
  );
  assert(
    reportsNative.id !== originalNative.id &&
      reportsNative.results?.images?.length === 1 &&
      reportsNative.results.images[0].name.split(':')[0].endsWith('/reports-service'),
    'reports-native-exact-one-image-required',
  );
  const merged = mergeFirstPartyBuildEvidence({
    base: originalNative,
    narrowBuilds: [reportsNative],
    registry: 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz',
  });
  assert(merged.valid, 'reports-native-merge-refused');
  for (const key of expectedKeys) {
    const origin = merged.evidence.imageOrigins[key];
    assert(
      origin.sourceRevision === (key === 'reports-service' ? reportsCommit : SOURCE400) &&
        origin.buildId === (key === 'reports-service' ? reportsNative.id : originalNative.id),
      'component-origin-relabel-refused',
    );
  }
  return merged.evidence;
}

export function resolveReportsComponentBuild(
  selection,
  readPin,
  expectedKeys,
  mergeFirstPartyBuildEvidence,
  git,
) {
  const component = selection.reportsComponentReuse;
  const application = component?.kind === 'reports-application-component-reuse-v1';
  assert(
    (application || component?.kind === 'reports-perl-security-component-reuse-v1') &&
      component.rootReviewed === true &&
      Date.parse(component.expiresAt) > Date.now() &&
      component.baseSourceCommit === SOURCE400 &&
      (application ? /^[a-f0-9]{40}$/.test(component.reportsSourceCommit ?? '') : component.reportsSourceCommit === REPORTS_SOURCE) &&
      component.executorCommit === selection.sourceControl.executorCommit,
    'component-root-source-or-expiry-refused',
  );
  const sourceProof = JSON.parse(readPin(component.sourceDeltaProof));
  equal(
    sourceProof,
    application ? proveReportsApplicationDelta(sourceProof, git) : proveReportsSourceDelta(REPORTS_SOURCE, git),
    'component-source-proof-changed',
  );
  if (application) assert(sourceProof.reportsSourceCommit === component.reportsSourceCommit &&
    component.mergeSelection && selection.reviewedSourceIntegration?.rootReviewed === true,
  'reports-application-requires-reviewed-same-capture-selection');
  assertReportsProfileSelection(selection);
  equal(
    selection.sourceControl.allowedFiles,
    selection.reviewedSourceIntegration
      ? assertReviewedReleaseSource(selection, git)
      : withReportsProfileControls(selection, componentControlFilesFor(selection)),
    'component-executor-allowlist-changed',
  );
  equal(
    component.runtimeStageAdmission,
    selection.runtimeStageAdmission,
    'component-stage-authority-changed',
  );
  let expected = application ? null : bindReportsReplacement({
    originalNative: JSON.parse(readPin(component.originalNative)),
    reportsNative: JSON.parse(readPin(component.reportsNative)),
    reportsCommit: REPORTS_SOURCE,
    expectedKeys,
    mergeFirstPartyBuildEvidence,
  });
  if (component.mergeSelection) {
    assert(selection.reviewedSourceIntegration?.rootReviewed === true,
      'component-same-capture-source-review-required');
    const mergeSelection = JSON.parse(readPin(component.mergeSelection));
    if (application) {
      const native = JSON.parse(readPin(component.reportsNative));
      assert(native.status === 'SUCCESS' && native.projectId === 'veyviz-staging' &&
        native.source?.connectedRepository?.revision === component.reportsSourceCommit &&
        native.substitutions?._SOURCE_REVISION === component.reportsSourceCommit &&
        native.results?.images?.length === 1 &&
        native.results.images[0].name.split(':')[0] === 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/reports-service' &&
        native.id === component.buildId &&
        native.results.images[0].digest === component.digest &&
        native.substitutions._RELEASE_CONFIG_DIGEST === component.releaseConfigDigest,
      'reports-application-native-origin-changed');
    }
    equal(mergeSelection.nativeBuild, component.reportsNative,
      'component-same-capture-native-pin-changed');
    equal(mergeSelection.selectedKeys, ['reports-service'],
      'component-same-capture-selected-keys-changed');
    const result = mergeSelectedFirstPartyBuildEvidence({
      selection: mergeSelection,
      nativeBytes: readPin(mergeSelection.nativeBuild),
      inventoryBytes: readPin(mergeSelection.liveInventory),
      snapshotBytes: readPin(mergeSelection.liveSnapshot),
    });
    assert(result.valid, 'component-same-capture-maintained-merge-refused');
    expected = result.evidence;
  }
  if (selection.reportsSeccompProvisioning) {
    const images = expected.results.images.filter(entry => entry.name.split(':')[0].endsWith('/reports-service'));
    assert(images.length === 1 &&
      images[0].name.split(':')[0] + '@' + images[0].digest === selection.reportsSeccompProvisioning.reportsImage,
      'component-qualified-profile-image-origin-changed');
  }
  const merged = JSON.parse(readPin(selection.firstPartyBuild));
  equal(merged, expected, 'component-maintained-merged-evidence-changed');
  return merged;
}

export function resolvedComponentOrigin(record, build, sourceDefault, configDefault) {
  const origin = build.imageOrigins?.[record.key];
  assert(
    origin?.buildId && origin.sourceRevision && origin.releaseConfigDigest,
    'component-origin-missing',
  );
  assert(
    record.originBuildId === origin.buildId &&
      (record.sourceRevision || sourceDefault) === origin.sourceRevision &&
      (record.releaseConfigDigest || configDefault) === origin.releaseConfigDigest,
    'component-origin-relabel-refused',
  );
  return origin;
}

// The actual queue calls this after every original/discovered job has a fresh native readback.
export function componentQueue({ records, jobs, readbacks, eligibleKeys, deferredKeys, readOnly }) {
  const proofs = [],
    pending = [],
    toSubmit = [];
  for (const record of records) {
    const same = jobs.filter((job) => canonical(job.record) === canonical(record));
    assert(same.length <= 1, 'component-effective-native-ID-ambiguous');
    const rows = readbacks.filter((row) => same.some((job) => job.id === row.buildId));
    assert(rows.length === same.length, 'component-fresh-native-readback-required');
    const success = rows.find((row) => row.status === 'SUCCESS');
    if (success) {
      proofs.push(success);
      continue;
    }
    if (rows.some((row) => ['PENDING', 'QUEUED', 'WORKING'].includes(row.status))) {
      pending.push(record.key);
      continue;
    }
    if (deferredKeys.includes(record.key) || readOnly) {
      pending.push(record.key);
      continue;
    }
    assert(
      eligibleKeys.includes(record.key) && same.length === 0,
      'component-existing-attempt-no-retry',
    );
    toSubmit.push(record);
  }
  return { proofs, pending, toSubmit };
}

export function effectiveProofLedger(records, jobs, proofs, sourceDefault) {
  assert(
    records.length === 38 &&
      proofs.length === 38 &&
      new Set(proofs.map((p) => p.buildId)).size === 38,
    'component-complete38-distinct-proofs-required',
  );
  return records.map((record) => {
    const rows = proofs.filter((p) => p.key === record.key);
    assert(rows.length === 1, 'component-exact-effective-proof-required');
    const proof = rows[0];
    const same = jobs.filter(
      (job) => job.id === proof.buildId && canonical(job.record) === canonical(record),
    );
    assert(
      same.length === 1 &&
        proof.status === 'SUCCESS' &&
        proof.imageRef === record.imageRef &&
        proof.originBuildId === record.originBuildId &&
        proof.sourceRevision === (record.sourceRevision || sourceDefault) &&
        same[0].signingConfigDigest &&
        proof.releaseConfigDigest === same[0].signingConfigDigest &&
        same[0].substitutions?._KMS_KEY_REF &&
        proof.kmsKey === same[0].substitutions._KMS_KEY_REF,
      'component-effective-proof-record-mismatch',
    );
    return { key: record.key, record, signingBuildId: proof.buildId };
  });
}

export function assertComponentRuntimeManifest(
  rendered,
  effective,
  build,
  sourceDefault,
  configDefault,
) {
  equal(
    rendered.map((r) => r.key).sort(),
    effective.map((r) => r.key).sort(),
    'component-runtime-key-change',
  );
  assert(
    effective.length === 38 && new Set(effective.map((r) => r.key)).size === 38,
    'component-runtime38-required',
  );
  for (const expected of effective) {
    const actual = rendered.find((r) => r.key === expected.key);
    const resolved = { ...expected };
    if (expected.classification === 'first-party') {
      const origin = resolvedComponentOrigin(expected, build, sourceDefault, configDefault);
      resolved.sourceRevision = origin.sourceRevision;
      resolved.releaseConfigDigest = origin.releaseConfigDigest;
    }
    equal(actual, resolved, 'component-runtime-origin-or-record-changed');
  }
}

export function componentSigningBatch({
  originalRecords,
  effectiveRecords,
  originalJobs,
  originalNativeStatuses,
  phase,
  batchKeys,
}) {
  assert(
    originalRecords.length === 38 &&
      new Set(originalRecords.map((r) => r.key)).size === 38 &&
      effectiveRecords.length === 38,
    'component-exact38-required',
  );
  equal(
    [...effectiveRecords.map((r) => r.key)].sort(),
    [...originalRecords.map((r) => r.key)].sort(),
    'component-record-key-change',
  );
  for (const old of originalRecords) {
    const next = effectiveRecords.find((r) => r.key === old.key);
    if (old.key !== 'reports-service')
      equal(next, old, 'component-unchanged-record-relabel-refused');
    else
      assert(
        next.imageRef !== old.imageRef &&
          next.originBuildId !== old.originBuildId &&
          next.sourceRevision !== SOURCE400 &&
          next.classification === 'first-party' &&
          next.mirroredSource === 'NONE' &&
          next.sourceRevision === REPORTS_SOURCE &&
          /^asia-south1-docker\.pkg\.dev\/veyviz-staging\/veyviz\/reports-service@sha256:[a-f0-9]{64}$/.test(
            next.imageRef,
          ) &&
          /^sha256:[a-f0-9]{64}$/.test(next.releaseConfigDigest),
        'reports-new-native-record-required',
      );
  }
  assert(
    originalJobs.length === 30 &&
      new Set(originalJobs.map((j) => j.id)).size === 30 &&
      new Set(originalJobs.map((j) => j.key)).size === 30,
    'original-exact30-submissions-required',
  );
  assert(
    originalNativeStatuses.length === 30 &&
      new Set(originalNativeStatuses.map((n) => n.id)).size === 30,
    'original-exact30-native-statuses-required',
  );
  for (const job of originalJobs) {
    equal(
      job.record,
      originalRecords.find((r) => r.key === job.key),
      'original-submitted-record-changed',
    );
    const native = originalNativeStatuses.find((n) => n.id === job.id);
    assert(
      native?.key === job.key &&
        native.status === (job.key === 'reports-service' ? 'FAILURE' : 'SUCCESS'),
      'original-29-success-one-failure-required',
    );
  }
  const remaining = originalRecords
    .filter((r) => !originalJobs.some((j) => j.key === r.key))
    .map((r) => r.key)
    .sort();
  assert(remaining.length === 8, 'original-eight-unsubmitted-required');
  assert(
    Array.isArray(batchKeys) && new Set(batchKeys).size === batchKeys.length,
    'component-batch-unique-required',
  );
  if (phase === 'reports-replacement')
    equal(batchKeys, ['reports-service'], 'reports-first-signing-only');
  else if (phase === 'runtime-complete')
    assert(batchKeys.length === 0, 'component-runtime-zero-submit-required');
  else
    assert(
      phase === 'remaining-eight' &&
        batchKeys.length > 0 &&
        batchKeys.length <= 2 &&
        batchKeys.every((k) => remaining.includes(k)),
      'remaining-signing-batch-outside-exact-eight',
    );
  return {
    kind: 'reports-component-signing-batch-v1',
    phase,
    newEligibleKeys: batchKeys,
    deferredKeys: originalRecords.map((r) => r.key).filter((k) => !batchKeys.includes(k)),
    retryBuildIds: [],
    submissionBudget: batchKeys.length,
    originalSubmittedCount: 30,
    retainedSuccessfulCount: 29,
    historicalFailedKey: 'reports-service',
    originalUnsubmittedKeys: remaining,
    finalEffectiveProofCountRequired: 38,
    historicalAttemptCountAfterCompletion: 39,
    coreAdmissionProofRequired: true,
    imageQualified: false,
  };
}

// Root's copied controller can verify retained proof bytes against actual committed Git bytes.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, a, b, c, d] = process.argv.slice(2);
  const readPin = (pin) => {
    assert(pin?.path && /^[a-f0-9]{64}$/.test(pin.sha256), 'component-verifier-pin-required');
    const bytes = fs.readFileSync(pin.path);
    assert(
      bytes.length <= 8 * 1024 * 1024 && hash(bytes) === pin.sha256,
      'component-verifier-pin-refused',
    );
    return JSON.parse(bytes);
  };
  if (mode === '--verify-runtime-manifest') {
    const input = readPin({ path: a, sha256: b });
    const current = readPin(input.continuation);
    const rendered = readPin(input.manifest);
    const build = readPin(current.runtimeInputs.firstPartyBuild);
    assertComponentRuntimeManifest(
      rendered.records,
      current.effectiveRecords,
      build,
      current.originalSourceCommit,
      current.originalConfigDigest,
    );
    const proof = input.proof;
    assert(
      proof.completed === true &&
        proof.historicalJobs.length === 39 &&
        new Set(proof.historicalJobs.map((j) => j.id)).size === 39 &&
        proof.historicalReadbacks.length === 39,
      'component-history39-required',
    );
    for (const job of current.jobs)
      assert(
        proof.historicalJobs.filter((j) => canonical(j) === canonical(job)).length === 1,
        'component-original-history-changed',
      );
    for (const job of proof.historicalJobs)
      assert(
        proof.historicalReadbacks.filter((r) => r.buildId === job.id).length === 1,
        'component-exact-historical-readback-required',
      );
    const failures = proof.historicalReadbacks.filter((r) => r.status !== 'SUCCESS');
    const oldReport = current.jobs.find((j) => j.key === 'reports-service');
    assert(
      failures.length === 1 &&
        failures[0].status === 'FAILURE' &&
        failures[0].buildId === oldReport.id,
      'component-historical-Reports-failure-hidden',
    );
    equal(
      proof.effectiveLedger,
      effectiveProofLedger(
        current.effectiveRecords,
        proof.historicalJobs,
        proof.proofs,
        current.originalSourceCommit,
      ),
      'component-effective-ledger-changed',
    );
  } else if (mode === '--select-signing-queue') {
    const input = readPin({ path: a, sha256: b });
    const result = componentQueue(input);
    result.effectiveLedger =
      result.proofs.length === 38
        ? effectiveProofLedger(input.records, input.jobs, result.proofs, input.sourceDefault)
        : null;
    console.log(JSON.stringify(result));
    process.exit(0);
  } else if (mode === '--verify-source-proof') {
    const proof = readPin({ path: c, sha256: d });
    equal(
      proof,
      proof.kind === 'reviewed-reports-application-source-delta-v1'
        ? proveReportsApplicationDelta(proof, gitReader(a)) : proveReportsSourceDelta(b, gitReader(a)),
      'component-source-proof-does-not-match-Git',
    );
    if (proof.kind === 'reviewed-reports-application-source-delta-v1') assert(proof.reportsSourceCommit === b, 'reports-application-source-argument-changed');
  } else {
    assert(mode === '--verify-signing-batch', 'component-verifier-argv-refused');
    const input = readPin({ path: a, sha256: b });
    const continuation = readPin({ path: c, sha256: d });
    assert(
      input.kind === 'reports-component-signing-inputs-v1' && continuation.rootReviewed === true,
      'component-signing-input-kind-refused',
    );
    const originalRecords = readPin(input.originalManifest).records;
    const originalJobs = readPin(input.originalJobs).jobs;
    equal(
      originalRecords,
      readPin(continuation.original.manifest).records,
      'component-original-manifest-mismatch',
    );
    equal(originalJobs, continuation.jobs, 'component-original-submitted-jobs-mismatch');
    assert(input.nativeReceipts.length === 30, 'component-native-exact30-receipt-pins-required');
    const originalNativeStatuses = input.nativeReceipts.map((pin) => {
      const native = readPin(pin);
      const job = originalJobs.find((j) => j.id === native.id);
      assert(
        job &&
          !native.sourceControlOnly &&
          native.projectId === 'veyviz-staging' &&
          native.substitutions?._IMAGE_REF === job.record.imageRef &&
          native.substitutions?._SOURCE_REVISION === (job.record.sourceRevision || SOURCE400),
        'component-native-receipt-record-mismatch',
      );
      return { id: native.id, key: job.key, status: native.status };
    });
    const component = continuation.reportsComponentReuse;
    assert(
      (continuation.replacements ?? []).length === 1 &&
        continuation.replacements[0].key === 'reports-service' &&
        !(continuation.importedSelectedProofs ?? []).length &&
        !(continuation.retiredSubmissions ?? []).length,
      'component-only-exact-Reports-replacement-required',
    );
    const { EXPECTED_IMAGES } = await import('./validate-cloudbuild-images.mjs');
    const { mergeFirstPartyBuildEvidence } = await import('./merge-first-party-build-evidence.mjs');
    const selected = {
      reportsComponentReuse: component,
      sourceControl: component.sourceControl,
      firstPartyBuild: continuation.runtimeInputs.firstPartyBuild,
    };
    resolveReportsComponentBuild(
      selected,
      (pin) => {
        const bytes = fs.readFileSync(pin.path);
        assert(
          bytes.length <= 8 * 1024 * 1024 && hash(bytes) === pin.sha256,
          'component-native-input-pin-refused',
        );
        return bytes;
      },
      EXPECTED_IMAGES,
      mergeFirstPartyBuildEvidence,
      gitReader(input.repoRoot),
    );
    const actual = componentSigningBatch({
      originalRecords,
      effectiveRecords: continuation.effectiveRecords,
      originalJobs,
      originalNativeStatuses,
      phase: component.signingBatch.phase,
      batchKeys: continuation.newEligibleKeys,
    });
    equal(component.signingBatch, actual, 'component-signing-batch-derived-mismatch');
    for (const name of ['newEligibleKeys', 'deferredKeys', 'retryBuildIds', 'submissionBudget'])
      equal(continuation[name], actual[name], 'component-signing-queue-mismatch');
  }
  console.log(
    JSON.stringify({ componentSourceControlVerified: true, sdkCalls: 0, imageQualified: false }),
  );
}
