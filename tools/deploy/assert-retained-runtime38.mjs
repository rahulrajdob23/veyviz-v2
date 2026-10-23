import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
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
  if (m.runtimeSelection) {
    pin(m.runtimeSelection);
    demand(
      same(document(request.custody).runtimeImageSelection, m.runtimeSelection),
      'runtime_selection_custody_changed',
    );
    checkedPins.push(m.runtimeSelection);
  }
  // Re-pin immediately before returning the all-or-nothing local custody receipt.
  for (const p of checkedPins) pin(p);
  demand(!fs.existsSync(request.outputDirectory), 'retained38_output_collision_or_path_changed');
  return {
    schema: 1,
    kind: 'authenticated-completed38-runtime-check',
    completed: true,
    currentContinuation: request.continuation,
    runtimeSelectionAuthority: m.runtimeSelection,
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

export async function checkRuntimeSelection(request, { liveRead, renderRead } = {}) {
  const c = document(request.continuation),
    proof = document(request.retainedReceipt);
  const authority = document(request.authority),
    custody = document(c.runtimeCustody);
  const keys = ['iam-service', 'policy-audit-service'];
  demand(
    ['prepare', 'before-helm', 'after-helm'].includes(request.phase),
    'runtime_selection_phase_changed',
  );
  demand(
    authority.schema === 1 &&
      authority.kind === 'iam-audit-runtime-selection' &&
      Object.keys(authority).sort().join(',') ===
        'baselineAuthority,effectReview,expiresAt,kcPoolBootstrap,kind,rootReviewed,schema,selectedKeys,selectedRecords,tailMutation' &&
      authority.rootReviewed === true &&
      authority.tailMutation === false &&
      same(authority.selectedKeys, keys) &&
      Date.parse(authority.expiresAt) > Date.now(),
    'runtime_selection_exact_two_authority_required',
  );
  demand(
    same(custody.runtimeImageSelection, request.authority) &&
      same(proof.runtimeSelectionAuthority, request.authority) &&
      same(proof.currentContinuation, request.continuation) &&
      proof.kind === 'authenticated-completed38-runtime-check' &&
      proof.completed === true &&
      same(proof.core, c.nativeCore) &&
      same(proof.custody, c.runtimeCustody) &&
      same(proof.checker, custody.currentSourcePins.retained38Guard) &&
      proof.executorCommit === c.executorCommit &&
      proof.configDigest === c.executorConfigDigest &&
      same(document(proof.manifest).runtimeSelection, request.authority) &&
      unique(proof.admittedProofs, 'key', 38) &&
      proof.nativeHistory === 85 &&
      proof.newNativeReads === 0 &&
      proof.admittedProofs.every((p) => Date.parse(p.expiresAt) > Date.now()),
    'runtime_selection_current_complete38_required',
  );
  const selected = c.effectiveRecords
    .filter((r) => keys.includes(r.key))
    .sort((a, b) => a.key.localeCompare(b.key));
  demand(
    unique(selected, 'key', 2) && same(authority.selectedRecords, selected),
    'runtime_selection_selected_origin_or_digest_changed',
  );
  demand(
    same(authority.kcPoolBootstrap.pool, { initial: 1, min: 1, max: 10 }) &&
      authority.kcPoolBootstrap.hookImage ===
        selected.find((r) => r.key === 'iam-service').imageRef,
    'runtime_selection_pool_bootstrap_changed',
  );
  pin(authority.kcPoolBootstrap.approval);
  const baseline = document(authority.baselineAuthority);
  demand(
    baseline.completed === true &&
      baseline.remoteWrites === 0 &&
      baseline.project === c.project &&
      baseline.region === c.region &&
      baseline.cluster === 'veyviz-staging-gke-asia-south1' &&
      baseline.kubeContext === 'gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1' &&
      baseline.captures.length === 2,
    'runtime_selection_baseline_target_changed',
  );
  const hub = baseline.captures.find(
    (x) => x.release === 'veyviz-staging' && x.namespace === 'veyviz-staging',
  );
  const tail = baseline.captures.find(
    (x) => x.release === 'tailscale-operator' && x.namespace === 'tailscale',
  );
  demand(
    hub &&
      tail &&
      Number.isInteger(hub.revision) &&
      Number.isInteger(tail.revision) &&
      !samePath(hub.pins.values.path, tail.pins.values.path) &&
      same(custody.hub.values, hub.pins.values) &&
      same(custody.hub.manifest, hub.pins.manifest) &&
      same(custody.hub.hooks, hub.pins.hooks) &&
      custody.hub.revision === hub.revision &&
      same(custody.tailscale.values, tail.pins.values) &&
      same(custody.tailscale.manifest, tail.pins.manifest) &&
      same(custody.tailscale.hooks, tail.pins.hooks) &&
      custody.tailscale.revision === tail.revision,
    'runtime_selection_per_release_baseline_changed',
  );
  for (const capture of [hub, tail]) for (const held of Object.values(capture.pins)) pin(held);
  const effect = document(authority.effectReview);
  demand(
    effect.schema === 1 &&
      effect.kind === 'iam-audit-runtime-effect-review' &&
      effect.rootReviewed === true &&
      same(effect.selectedKeys, keys) &&
      effect.heldKeys === 36 &&
      effect.tailMutation === false &&
      same(effect.pool, { initial: 1, min: 1, max: 10 }) &&
      effect.hubResourceHash === custody.hub.candidateResourcesSha256 &&
      same(effect.tailManifest, tail.pins.manifest) &&
      same(effect.tailHooks, tail.pins.hooks) &&
      same(custody.actualEffectReview, authority.effectReview),
    'runtime_selection_effect_scope_changed',
  );
  const tools = path.dirname(c.nativeCore.path);
  const helperPath = path.join(tools, 'assert-reviewed-runtime-custody.mjs');
  demand(
    c.releaseConfig.files.some(
      (x) =>
        x.path === 'reviewed-runtime-checker' &&
        x.sha256 === 'sha256:' + hash(fs.readFileSync(helperPath)),
    ),
    'runtime_selection_review_helper_changed',
  );
  const { resources, resourceHash } = await import(pathToFileURL(helperPath).href);
  const imageRows = (text) =>
    resources(text)
      .flatMap(([resource, body]) => {
        const rows = [];
        const walk = (value, field) => {
          if (!value || typeof value !== 'object') return;
          for (const [key, item] of Object.entries(value)) {
            const next = field + '.' + key;
            if (key === 'image' && typeof item === 'string' && item.includes('@sha256:'))
              rows.push({ resource, field: next, imageRef: item });
            else walk(item, next);
          }
        };
        walk(body, 'resource');
        return rows;
      })
      .sort((a, b) => canonical(a).localeCompare(canonical(b)));
  const hubImages = structuredClone(document(hub.pins.values).images);
  demand(
    Object.keys(hubImages).length === 38 &&
      same(Object.keys(hubImages).sort(), c.effectiveRecords.map((r) => r.key).sort()),
    'runtime_selection_baseline_image_inventory_changed',
  );
  const tailValues = document(tail.pins.values)['tailscale-operator'];
  const tailImages = Object.fromEntries(
    ['operatorConfig', 'proxyConfig'].map((k) => [k, { image: tailValues[k].image }]),
  );
  for (const entry of [
    ...Object.values(hubImages),
    ...Object.values(tailImages).map((x) => x.image),
  ])
    demand(
      typeof entry.repository === 'string' &&
        entry.repository.startsWith('asia-south1-docker.pkg.dev/veyviz-staging/veyviz/') &&
        /^sha256:[a-f0-9]{64}$/.test(entry.digest),
      'runtime_selection_baseline_image_changed',
    );
  for (const record of selected) {
    const [repository, digest] = record.imageRef.split('@');
    hubImages[record.key] = { ...hubImages[record.key], repository, digest };
  }
  const baselineHubText =
    pin(hub.pins.manifest).toString('utf8') + '\n---\n' + pin(hub.pins.hooks).toString('utf8');
  let expectedHubRows = imageRows(baselineHubText)
    .map((row) => {
      const replacement = selected.find(
        (record) => row.imageRef.split('/').pop().split('@')[0] === record.key,
      );
      return replacement ? { ...row, imageRef: replacement.imageRef } : row;
    })
    .sort((a, b) => canonical(a).localeCompare(canonical(b)));
  let checkHookTopology = () => {};
  if (effect.hookTopology) {
    const topology = document(effect.hookTopology);
    const iam = selected.find((record) => record.key === 'iam-service');
    const removedNames = [
      'keycloak-prod-bootstrap',
      'keycloak-prod-bootstrap-bhive-workspace',
      'keycloak-prod-bootstrap-pukalakkatt-builders',
      'keycloak-prod-bootstrap-sparemate',
      'veyviz-staging-veyviz-hub-clean-install',
    ];
    demand(
      topology.schema === 1 &&
        topology.kind === 'iam-audit-exact-six-hook-topology' &&
        topology.rootReviewed === true &&
        same(topology.baselineAuthority, authority.baselineAuthority) &&
        same(topology.priorEffectAuthority, authority.kcPoolBootstrap.approval) &&
        unique(topology.removed, 'resource', 5) &&
        unique(topology.added, 'resource', 1) &&
        same(topology.removed.map((row) => row.name).sort(), removedNames.slice().sort()) &&
        same(topology.admittedIAM, iam),
      'runtime_selection_exact_six_hook_authority_required',
    );
    const prior = document(topology.priorEffectAuthority);
    demand(
      prior.rootReviewed === true &&
        prior.changeCount === 48 &&
        prior.tailscaleChanges === 0 &&
        same(prior.pool, { initial: 1, minimum: 1, maximum: 10 }),
      'runtime_selection_prior_hook_effect_authority_changed',
    );
    const diagnostic = document({ path: prior.diagnosticPath, sha256: prior.diagnosticSHA256 });
    const priorHub = diagnostic.scopes.find((scope) => scope.scope === 'hub');
    const render = document(topology.actualRender),
      publication = document(topology.sourcePublication);
    demand(
      render.completed === true &&
        render.remoteWrites === 0 &&
        render.executorCommit === publication.publishedCommit &&
        publication.normalHooksPassed === true &&
        same(render.outputs.find((output) => output.scope === 'hub').candidate, topology.candidate),
      'runtime_selection_hook_render_origin_changed',
    );
    const baselineBodies = new Map(resources(baselineHubText));
    const renderedBodies = new Map(resources(pin(topology.candidate).toString('utf8')));
    const references = (body) => ({
      envFrom: (body.spec?.template?.spec?.containers ?? []).flatMap((container) =>
        (container.envFrom ?? []).map((ref) => ({ container: container.name, ...ref })),
      ),
      volumes: body.spec?.template?.spec?.volumes ?? [],
      mounts: (body.spec?.template?.spec?.containers ?? []).flatMap((container) =>
        (container.volumeMounts ?? []).map((mount) => ({ container: container.name, ...mount })),
      ),
    });
    const validJob = (row, body) =>
      row.kind === 'Job' &&
      row.apiVersion === 'batch/v1' &&
      row.namespace === hub.namespace &&
      body?.kind === row.kind &&
      body.apiVersion === row.apiVersion &&
      body.metadata?.name === row.name &&
      (body.metadata.namespace ?? hub.namespace) === row.namespace &&
      !!body.metadata.annotations?.['helm.sh/hook'] &&
      hash(JSON.stringify(body)) === row.resourceBodySha256;
    for (const row of topology.removed) {
      const body = baselineBodies.get(row.resource);
      demand(
        validJob(row, body) &&
          priorHub.removedResources.includes(row.resource) &&
          !renderedBodies.has(row.resource) &&
          imageRows(baselineHubText).some((actual) =>
            same(actual, { resource: row.resource, field: row.imageField, imageRef: row.imageRef }),
          ),
        'runtime_selection_removed_hook_identity_changed',
      );
    }
    const addition = topology.added[0],
      body = renderedBodies.get(addition.resource);
    demand(
      addition.name === 'tenant-client-reconcile' &&
        addition.resource === 'batch/v1/Job//tenant-client-reconcile' &&
        validJob(addition, body) &&
        !baselineBodies.has(addition.resource) &&
        priorHub.changes.some(
          (change) => change.resource === addition.resource && change.change === 'create',
        ) &&
        addition.imageRef === iam.imageRef &&
        addition.imageField === 'resource.spec.template.spec.containers.0.image' &&
        body.spec.template.spec.containers.length === 1 &&
        body.spec.template.spec.containers[0].image === iam.imageRef &&
        body.spec.template.spec.serviceAccountName === 'iam-service' &&
        same(references(body), addition.references),
      'runtime_selection_added_hook_custody_changed',
    );
    const saKey = 'v1/ServiceAccount//iam-service';
    const rbacRows = (bodies) =>
      [...bodies]
        .filter(
          ([, value]) =>
            ['ServiceAccount', 'Role', 'RoleBinding', 'ClusterRole', 'ClusterRoleBinding'].includes(
              value.kind,
            ) &&
            ((value.kind === 'ServiceAccount' && value.metadata.name === 'iam-service') ||
              (value.subjects ?? []).some(
                (subject) => subject.kind === 'ServiceAccount' && subject.name === 'iam-service',
              )),
        )
        .map(([resource, value]) => ({ resource, bodySha256: hash(JSON.stringify(value)) }))
        .sort((a, b) => a.resource.localeCompare(b.resource));
    demand(
      hash(JSON.stringify(baselineBodies.get(saKey))) === topology.serviceAccountBodySha256 &&
        hash(JSON.stringify(renderedBodies.get(saKey))) === topology.serviceAccountBodySha256 &&
        same(rbacRows(baselineBodies), topology.rbacRows) &&
        same(rbacRows(renderedBodies), topology.rbacRows),
      'runtime_selection_hook_service_account_changed',
    );
    expectedHubRows = expectedHubRows.filter(
      (row) => !topology.removed.some((removed) => removed.resource === row.resource),
    );
    expectedHubRows.push({
      resource: addition.resource,
      field: addition.imageField,
      imageRef: addition.imageRef,
    });
    expectedHubRows.sort((a, b) => canonical(a).localeCompare(canonical(b)));
    checkHookTopology = (text) => {
      const actual = new Map(resources(text));
      demand(
        topology.removed.every((row) => !actual.has(row.resource)) &&
          validJob(addition, actual.get(addition.resource)) &&
          same(references(actual.get(addition.resource)), addition.references) &&
          hash(JSON.stringify(actual.get(saKey))) === topology.serviceAccountBodySha256 &&
          same(rbacRows(actual), topology.rbacRows),
        'runtime_selection_live_hook_topology_changed',
      );
    };
  }
  const kubeEnv = async () => {
    const kube = custody.externalCreationReceiptCollector.lateStart.kubeconfig;
    const observer = custody.currentSourcePins.observerGuard;
    pin(observer);
    const { observerKubeconfigEnv } = await import(pathToFileURL(observer.path).href);
    return observerKubeconfigEnv(kube, baseline.kubeContext);
  };
  if (request.phase === 'before-helm') {
    const renderArguments = document(request.renderArguments);
    demand(
      Array.isArray(renderArguments.hub) &&
        renderArguments.hub[0] === 'template' &&
        renderArguments.hub[1] === hub.release &&
        renderArguments.hub.includes('--dry-run=server') &&
        renderArguments.hub.includes('--is-upgrade') &&
        renderArguments.hub[renderArguments.hub.indexOf('--namespace') + 1] === hub.namespace &&
        !renderArguments.hub.some((x) => String(x).startsWith('--post-renderer')),
      'runtime_selection_readonly_render_arguments_changed',
    );
    const candidate = renderRead
      ? await renderRead(renderArguments.hub)
      : await (async () => {
          const env = await kubeEnv();
          try {
            return execFileSync(
              'helm',
              [...renderArguments.hub, '--kube-context', baseline.kubeContext],
              { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env },
            );
          } catch {
            throw new Error('runtime_selection_candidate_render_refused');
          }
        })();
    demand(
      resourceHash(candidate) === custody.hub.candidateResourcesSha256,
      'runtime_selection_candidate_render_hash_changed',
    );
    demand(
      same(imageRows(candidate), expectedHubRows),
      'runtime_selection_candidate_held_images_changed',
    );
    checkHookTopology(candidate);
  }
  const readLive =
    liveRead ??
    (async (capture) => {
      const env = await kubeEnv();
      const command = (args) => {
        try {
          return execFileSync(
            'helm',
            [...args, '--namespace', capture.namespace, '--kube-context', baseline.kubeContext],
            { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env },
          );
        } catch {
          throw new Error('runtime_selection_native_read_refused');
        }
      };
      const startedAt = Date.now();
      const status = JSON.parse(command(['status', capture.release, '--output', 'json']));
      const argv = ['get'];
      const values = JSON.parse(command([...argv, 'values', capture.release, '--output', 'json']));
      const manifest = command([...argv, 'manifest', capture.release]),
        hooks = command([...argv, 'hooks', capture.release]);
      const final = JSON.parse(command(['status', capture.release, '--output', 'json']));
      demand(same(status, final), 'runtime_selection_concurrent_release_changed');
      return { observedAt: startedAt, status, values, manifest, hooks };
    });
  for (const capture of [hub, tail]) {
    const live = await readLive(capture);
    demand(
      Number.isFinite(live.observedAt) &&
        live.observedAt <= Date.now() &&
        Date.now() - live.observedAt <= 60000 &&
        live.status.name === capture.release &&
        live.status.namespace === capture.namespace &&
        live.status.info.status === 'deployed' &&
        live.status.version ===
          (request.phase === 'after-helm' && capture === hub
            ? custody.hub.revision + 1
            : capture.revision),
      'runtime_selection_stale_or_changed_baseline',
    );
    if (request.phase === 'after-helm' && capture === hub) {
      checkHookTopology(live.manifest + '\n---\n' + live.hooks);
      demand(
        same(live.values.images, hubImages) &&
          same(imageRows(live.manifest + '\n---\n' + live.hooks), expectedHubRows),
        'runtime_selection_post_held_images_changed',
      );
    } else
      demand(
        same(live.values, document(capture.pins.values)) &&
          same(resources(live.manifest), resources(pin(capture.pins.manifest).toString('utf8'))) &&
          same(resources(live.hooks), resources(pin(capture.pins.hooks).toString('utf8'))),
        'runtime_selection_held_baseline_drift',
      );
  }
  const output = {
    schema: 1,
    kind: 'iam-audit-selected-runtime-images',
    authority: request.authority,
    continuation: request.continuation,
    retainedReceipt: request.retainedReceipt,
    validator: { path: request.checkerPath, sha256: hash(fs.readFileSync(request.checkerPath)) },
    controller: c.executor,
    configDigest: c.executorConfigDigest,
    baselineAuthority: authority.baselineAuthority,
    selectedRecords: selected,
    hubImages,
    tailscaleImages: tailImages,
    tailMutation: false,
    kcPoolBootstrap: authority.kcPoolBootstrap,
    effectReview: authority.effectReview,
    finalRenderHash: custody.hub.candidateResourcesSha256,
  };
  return output;
}
async function runRuntimeSelection(request) {
  const data = await checkRuntimeSelection(request);
  const proof = document(request.retainedReceipt);
  const directory = path.join(proof.outputDirectory, 'runtime-selection');
  if (request.phase === 'prepare') {
    demand(!fs.existsSync(directory), 'runtime_selection_output_collision');
    fs.mkdirSync(directory);
    for (const [name, value] of [
      ['selection.json', data],
      ['image-values.json', { images: data.hubImages }],
      ['tailscale-image-values.json', { 'tailscale-operator': data.tailscaleImages }],
    ])
      fs.writeFileSync(path.join(directory, name), JSON.stringify(value, null, 2) + '\n', {
        flag: 'wx',
      });
  } else
    demand(
      same(JSON.parse(fs.readFileSync(path.join(directory, 'selection.json'), 'utf8')), data) &&
        same(JSON.parse(fs.readFileSync(path.join(directory, 'image-values.json'), 'utf8')), {
          images: data.hubImages,
        }) &&
        same(
          JSON.parse(fs.readFileSync(path.join(directory, 'tailscale-image-values.json'), 'utf8')),
          { 'tailscale-operator': data.tailscaleImages },
        ),
      'runtime_selection_output_changed',
    );
  return {
    receipt: path.join(directory, 'selection.json'),
    sha256: hash(fs.readFileSync(path.join(directory, 'selection.json'))),
    hubOverlay: path.join(directory, 'image-values.json'),
    tailOverlay: path.join(directory, 'tailscale-image-values.json'),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const selectionMode = process.argv[2] === '--runtime-selection';
    const request = JSON.parse(
      fs.readFileSync(process.argv[selectionMode ? 3 : 2], 'utf8').replace(/^\uFEFF/, ''),
    );
    request.checkerPath = process.argv[1];
    if (selectionMode) {
      console.log(JSON.stringify(await runRuntimeSelection(request)));
    } else {
      const receipt = checkRetainedRuntime38(request);
      fs.mkdirSync(request.outputDirectory);
      const output = path.join(request.outputDirectory, 'retained38-check.json');
      fs.writeFileSync(output, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
      console.log(JSON.stringify({ receipt: output, sha256: hash(fs.readFileSync(output)) }));
    }
  } catch (error) {
    console.log(JSON.stringify({ completed: false, blocker: error.message }));
    process.exitCode = 2;
  }
}
