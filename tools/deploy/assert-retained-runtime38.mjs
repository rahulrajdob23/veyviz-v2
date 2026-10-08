import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const demand = (ok, reason) => {
  if (!ok) throw new Error(reason);
};
const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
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
const same = (a, b) => canonical(a) === canonical(b);
const samePath = (a, b) =>
  typeof a === 'string' &&
  typeof b === 'string' &&
  path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const pin = (p) => {
  demand(p?.path && /^[a-f0-9]{64}$/.test(p.sha256), 'retained38_pin_required');
  const bytes = fs.readFileSync(p.path);
  demand(hash(bytes) === p.sha256, 'retained38_pin_changed');
  return bytes;
};
const document = (p) =>
  JSON.parse(
    pin(p)
      .toString('utf8')
      .replace(/^\uFEFF/, ''),
  );
const treePins = (value, pins = [], archive, historicalReferences = []) => {
  if (!value || typeof value !== 'object') return pins;
  if (typeof value.path === 'string' && /^[a-f0-9]{64}$/.test(value.sha256)) {
    if (archive && samePath(value.path, archive.canonicalPath)) {
      demand(
        value.sha256 === archive.bytes.sha256,
        'retained38_historical_executor_reference_changed',
      );
      pin(archive.bytes);
      pins.push(archive.bytes);
      historicalReferences.push(value);
    } else {
      pin(value);
      pins.push(value);
    }
  } else for (const v of Object.values(value)) treePins(v, pins, archive, historicalReferences);
  return pins;
};
const unique = (rows, field, count) =>
  rows.length === count && new Set(rows.map((r) => r[field])).size === count;

// Only release-executor and custody pointers can advance. Image/signing/history fields cannot.
const deltaPaths = new Set([
  'executorCommit',
  'executor',
  'executorConfigDigest',
  'validator.sha256',
  'executorConfigSnapshot',
  'configSnapshot',
  'releaseConfig',
  'releaseConfigDigest',
  'runtimeCustody',
  'runtimeExecutorSource',
  'rootReviewDecision',
]);
function currentFromPrior(prior, delta) {
  const current = structuredClone(prior);
  demand(
    Array.isArray(delta) && new Set(delta.map((d) => d.path)).size === delta.length,
    'retained38_duplicate_delta',
  );
  for (const d of delta) {
    demand(
      deltaPaths.has(d.path) && Object.keys(d).sort().join(',') === 'after,before,path',
      'retained38_delta_outside_executor_custody',
    );
    const parts = d.path.split('.'),
      leaf = parts.pop();
    const parent = parts.reduce((o, k) => o?.[k], current);
    demand(parent && same(parent[leaf], d.before), 'retained38_delta_prior_mismatch');
    parent[leaf] = d.after;
  }
  return current;
}

export function checkRetainedRuntime38(request) {
  demand(
    request.mode === 'RuntimeReadOnly' && request.mixedSuccessful14 === false,
    'retained38_runtime_only',
  );
  const m = document(request.manifest),
    prior = document(m.sourceContinuation),
    c = document(request.continuation);
  demand(
    m.schema === 1 && m.kind === 'authenticated-completed38-runtime' && m.rootReviewed === true,
    'retained38_typed_authority_required',
  );
  demand(
    m.project === 'veyviz-staging' &&
      m.region === 'asia-south1' &&
      m.namespace === 'veyviz-staging' &&
      m.runId === request.runId &&
      c.runId === m.runId &&
      prior.runId === m.runId &&
      c.project === m.project &&
      c.region === m.region,
    'retained38_target_changed',
  );
  demand(
    same(m.currentContinuation, request.continuation) &&
      same(m.currentCustody, request.custody) &&
      same(c.runtimeCustody, request.custody),
    'retained38_current_admission_changed',
  );
  demand(
    m.currentExecutorCommit === request.executorCommit &&
      c.executorCommit === request.executorCommit &&
      m.currentExecutorConfigDigest === request.configDigest &&
      c.executorConfigDigest === request.configDigest,
    'retained38_current_executor_changed',
  );
  demand(
    same(currentFromPrior(prior, m.continuationDelta), c),
    'retained38_unreviewed_continuation_delta',
  );
  demand(
    samePath(prior.executor.path, c.executor.path) &&
      m.sourceExecutorArchive?.bytes?.sha256 === prior.executor.sha256 &&
      m.sourceExecutorArchive.originalCommit === prior.executorCommit &&
      samePath(m.sourceExecutorArchive.canonicalPath, prior.executor.path) &&
      Object.keys(m.sourceExecutorArchive).sort().join(',') ===
        'bytes,canonicalPath,originalCommit',
    'retained38_original_executor_archive_binding_changed',
  );
  pin(m.sourceExecutorArchive.bytes);
  demand(
    prior.rootReviewed === true &&
      prior.submissionReady === true &&
      c.rootReviewed === true &&
      c.submissionReady === true &&
      c.submissionBudget === 0 &&
      c.newEligibleKeys.length === 0 &&
      c.retryBuildIds.length === 0,
    'retained38_readonly_admission_required',
  );
  demand(
    /^[A-Za-z0-9][A-Za-z0-9_-]{0,80}$/.test(request.outputAttempt) &&
      m.outputAttempt === request.outputAttempt &&
      request.outputAttempt !== document(m.result).attempt,
    'retained38_new_output_attempt_required',
  );
  const expectedDirectory = path.join(
    prior.original.submissionDirectory,
    'continuations',
    request.outputAttempt,
  );
  demand(
    samePath(expectedDirectory, request.outputDirectory) && !fs.existsSync(request.outputDirectory),
    'retained38_output_collision_or_path_changed',
  );
  demand(
    samePath(m.checker.path, request.checkerPath) &&
      hash(fs.readFileSync(request.checkerPath)) === m.checker.sha256,
    'retained38_checker_changed',
  );
  const coreBytes = pin(m.core);
  demand(
    same(m.core, c.nativeCore) && same(m.core, prior.nativeCore),
    'retained38_core_binding_changed',
  );
  const core = createRequire(import.meta.url)(m.core.path);
  demand(
    hash(fs.readFileSync(m.core.path)) === hash(coreBytes),
    'retained38_core_changed_during_load',
  );
  // Old requests retain their canonical path; its original bytes are archived
  // before the maintained executor advances. The current file is pinned normally.
  const historicalExecutorReferences = [];
  const admissionPins = [
    ...treePins(prior, [], m.sourceExecutorArchive, historicalExecutorReferences),
    ...treePins(c),
  ];
  pin(request.custody);
  const result = document(m.result),
    readbacks = document(m.priorReadbacks),
    jobs = document(request.jobs);
  demand(
    result.schema === 1 &&
      result.completed === true &&
      result.admissionSha256 === m.sourceContinuation.sha256 &&
      result.pending.length === 0 &&
      unique(result.proofs, 'key', 38) &&
      unique(result.proofs, 'buildId', 38),
    'retained38_incomplete_or_duplicate_result',
  );
  demand(
    same(result.original, prior.original) &&
      same(result.replacements, prior.replacements) &&
      same(result.effectiveRecords, prior.effectiveRecords) &&
      same(result.effectiveRecords, c.effectiveRecords),
    'retained38_record_or_origin_changed',
  );
  demand(
    readbacks.errors.length === 0 &&
      unique(readbacks.results, 'buildId', 85) &&
      unique(m.history, 'id', 85) &&
      unique(jobs, 'id', 85),
    'retained38_history_inventory_changed',
  );
  const checkedPins = [
    ...admissionPins,
    request.manifest,
    request.continuation,
    request.custody,
    request.jobs,
    m.sourceContinuation,
    m.result,
    m.priorReadbacks,
    m.core,
    m.checker,
  ];
  for (const row of m.history) {
    const old = readbacks.results.find((r) => r.buildId === row.id),
      job = jobs.find((j) => j.id === row.id),
      native = document(row.build);
    demand(
      old && job && old.key === row.key && job.key === row.key && old.status === row.status,
      'retained38_history_id_or_status_changed',
    );
    demand(
      !old.buildSHA256 || old.buildSHA256 === row.build.sha256,
      'retained38_history_native_hash_changed',
    );
    const expectedBuildPath =
      old.buildPath ||
      path.join(path.dirname(m.result.path), `${old.key}.${old.buildId}.describe.json`);
    demand(
      samePath(row.build.path, expectedBuildPath) &&
        native.id === row.id &&
        native.projectId === m.project &&
        native.name === `projects/687844045024/locations/${m.region}/builds/${row.id}` &&
        native.serviceAccount === c.serviceAccount,
      'retained38_native_history_identity_changed',
    );
    demand(
      Object.entries(job.substitutions).every(([k, v]) => native.substitutions?.[k] === v) &&
        old.status.replace(/^RETIRED_/, '') === native.status &&
        ['SUCCESS', 'FAILURE', 'EXPIRED'].includes(native.status),
      'retained38_native_history_binding_changed',
    );
    if (native.status === 'SUCCESS')
      demand(
        native.steps?.length &&
          native.steps.every(
            (s) =>
              s.status === 'SUCCESS' &&
              (s.exitCode === undefined || s.exitCode === null || s.exitCode === 0),
          ),
        'retained38_native_steps_changed',
      );
    if (row.status.startsWith('RETIRED_'))
      demand(
        c.retiredSubmissions.some((r) => r.id === row.id && same(r.job, job)),
        'retained38_retirement_changed',
      );
    checkedPins.push(row.build);
  }
  demand(
    unique(m.proofRefs, 'key', 38) && unique(m.proofRefs, 'id', 38),
    'retained38_proof_inventory_changed',
  );
  const admissions = new Set(),
    admitted = [];
  for (const retained of m.proofRefs) {
    const req = document(retained.request),
      old = document(retained.result),
      report = document(retained.report),
      job = jobs.find((j) => j.id === retained.id),
      selected = result.proofs.find((p) => p.key === retained.key);
    demand(
      req.mode === 'Proof' &&
        same(req.continuation, prior) &&
        job &&
        same(req.job, job) &&
        selected?.buildId === job.id &&
        selected.status === 'SUCCESS' &&
        same(
          job.record,
          c.effectiveRecords.find((r) => r.key === retained.key),
        ),
      'retained38_request_original_admission_changed',
    );
    demand(
      old.valid === true &&
        report.schema === 1 &&
        report.mode === 'Proof' &&
        report.authenticatedReadOnly === true &&
        report.allAdmitted === true &&
        report.results.length === 1,
      'retained38_native_proof_report_changed',
    );
    const row = report.results[0],
      proof = row.proof;
    demand(
      row.admitted === true &&
        row.nativeProofEligible === true &&
        row.nativeStatus === 'SUCCESS' &&
        row.id === job.id &&
        row.key === job.key &&
        same(old.proof, proof),
      'retained38_report_job_changed',
    );
    demand(
      proof.buildId === job.id &&
        proof.imageRef === job.record.imageRef &&
        proof.originBuildId === job.record.originBuildId &&
        proof.signingConfigDigest === job.signingConfigDigest &&
        proof.currentPolicySHA256 === c.currentSecurityPolicy.sha256 &&
        proof.security.nativeBuildId === job.id &&
        Date.parse(proof.security.expiresAt) > Date.now() &&
        proof.kmsVerification.nativeBuildId === job.id &&
        proof.kmsVerification.atBuildTime === true,
      'retained38_security_policy_expiry_or_kms_changed',
    );
    for (const [field, requestField] of [
      ['build', 'buildPath'],
      ['origin', 'originPath'],
      ['project', 'projectPath'],
    ]) {
      pin(retained[field]);
      demand(
        samePath(req[requestField], retained[field].path),
        'retained38_native_proof_path_changed',
      );
    }
    demand(
      req.objects.length === 3 &&
        retained.objects.length === 3 &&
        proof.objects.length === 3 &&
        new Set(req.objects.map((o) => o.uri)).size === 3,
      'retained38_object_inventory_changed',
    );
    for (const object of req.objects) {
      const held = retained.objects.find((o) => o.uri === object.uri),
        signed = proof.objects.find((o) => o.uri === object.uri);
      demand(
        held &&
          signed &&
          held.generation === object.generation &&
          held.md5 === object.md5 &&
          held.content.sha256 === object.sha256 &&
          signed.generation === object.generation &&
          signed.md5 === object.md5 &&
          signed.sha256 === object.sha256 &&
          samePath(held.content.path, object.contentPath) &&
          samePath(held.metadata.path, object.metadataPath),
        'retained38_object_generation_or_hash_changed',
      );
      const bytes = pin(held.content),
        metadata = document(held.metadata);
      demand(
        crypto.createHash('md5').update(bytes).digest('base64') === object.md5 &&
          String(metadata.generation) === object.generation &&
          metadata.md5_hash === object.md5 &&
          `gs://${metadata.bucket}/${metadata.name}` === object.uri,
        'retained38_authenticated_object_changed',
      );
      checkedPins.push(held.content, held.metadata);
    }
    if (!admissions.has(retained.project.sha256)) {
      demand(
        core.evaluate({ mode: 'Admission', continuation: c, projectPath: retained.project.path })
          .valid === true,
        'retained38_current_admission_refused',
      );
      admissions.add(retained.project.sha256);
    }
    const evaluated = core.evaluate({ ...req, continuation: c, job });
    demand(
      evaluated.valid === true &&
        Date.parse(evaluated.proof.security.expiresAt) === Date.parse(proof.security.expiresAt) &&
        same(
          {
            ...evaluated.proof,
            security: { ...evaluated.proof.security, expiresAt: proof.security.expiresAt },
          },
          proof,
        ),
      'retained38_current_native_proof_refused',
    );
    checkedPins.push(
      retained.request,
      retained.result,
      retained.report,
      retained.build,
      retained.origin,
      retained.project,
    );
    admitted.push({ key: job.key, id: job.id, expiresAt: proof.security.expiresAt });
  }
  // Re-pin immediately before returning the all-or-nothing local custody receipt.
  for (const p of checkedPins) pin(p);
  demand(!fs.existsSync(request.outputDirectory), 'retained38_output_collision_or_path_changed');
  return {
    schema: 1,
    kind: 'authenticated-completed38-runtime-check',
    completed: true,
    currentContinuation: request.continuation,
    sourceContinuation: m.sourceContinuation,
    originalExecutor: prior.executor,
    sourceExecutorArchive: m.sourceExecutorArchive,
    historicalExecutorReferences,
    result: m.result,
    priorReadbacks: m.priorReadbacks,
    manifest: request.manifest,
    custody: request.custody,
    checker: m.checker,
    core: m.core,
    executorCommit: request.executorCommit,
    configDigest: request.configDigest,
    outputAttempt: request.outputAttempt,
    outputDirectory: request.outputDirectory,
    admittedProofs: admitted,
    nativeHistory: 85,
    checkedPins,
    newNativeReads: 0,
    newJobs: 0,
    newScans: 0,
    runtimeEffects: 0,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const request = JSON.parse(fs.readFileSync(process.argv[2], 'utf8').replace(/^\uFEFF/, ''));
    request.checkerPath = process.argv[1];
    const receipt = checkRetainedRuntime38(request);
    fs.mkdirSync(request.outputDirectory);
    const output = path.join(request.outputDirectory, 'retained38-check.json');
    fs.writeFileSync(output, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
    console.log(JSON.stringify({ receipt: output, sha256: hash(fs.readFileSync(output)) }));
  } catch (error) {
    console.log(JSON.stringify({ completed: false, blocker: error.message }));
    process.exitCode = 2;
  }
}
