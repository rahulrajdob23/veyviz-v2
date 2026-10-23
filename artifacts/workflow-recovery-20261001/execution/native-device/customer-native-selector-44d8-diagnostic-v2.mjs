import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const worktree = 'C:/Users/rahul/.codex/worktrees/customer-native-signin/veyviz-mobile-app-v2';
const target = '44d8dfb14df7323319e93c528d8ca0af7bd1e4ae';
const baselinePath = path.join(here, 'customer-native-deployed-image-baseline.json');
const priorSelectionPath = path.join(here, 'customer-native-selector-678-diagnostic.json');
const digestProofPath = path.join(here, 'customer-native-remaining-digest-verification.json');
const rawPlanPath = path.join(here, 'customer-native-selector-44d8-raw-plan.json');
const outPath = path.join(here, 'customer-native-selector-44d8-diagnostic-v2.json');
const logPath = path.join(here, 'customer-native-selector-44d8-diagnostic-v2.jsonl');
const selectorPath = path.join(worktree, 'tools/deploy/compute-image-build-set.mjs');
const selector = await import(pathToFileURL(selectorPath).href);
const gitInvocations = [];

function realGit(args) {
  const startedAt = new Date().toISOString();
  const start = Date.now();
  const result = spawnSync('git', ['-C', worktree, ...args], {
    encoding: 'utf8', windowsHide: true, timeout: 20000,
  });
  const entry = {
    tool: 'git', argv: args, pid: result.pid ?? null, startedAt,
    endedAt: new Date().toISOString(), elapsedMs: Date.now() - start,
    exitCode: result.status, signal: result.signal ?? null,
    timedOut: result.error?.code === 'ETIMEDOUT',
    errorCode: result.error?.code ?? null,
    childReturned: !result.error && result.status !== null,
    stdout: String(result.stdout ?? '').slice(0, 5000),
    stderr: String(result.stderr ?? '').slice(0, 1500),
  };
  gitInvocations.push(entry);
  if (result.error) throw Object.assign(new Error(`git child failed: ${result.error.code ?? 'unknown'}`), { entry });
  return result;
}

const ref = (entry) => ({
  key: entry.key ?? entry.image,
  repository: entry.repository,
  digest: entry.digest,
  sourceRevision: entry.sourceRevision ?? entry.baselineRevision ?? entry.from,
  originBuildId: entry.originBuildId,
});
const stable = (value) => JSON.stringify({
  key: value.key, repository: value.repository, digest: value.digest,
  sourceRevision: value.sourceRevision, originBuildId: value.originBuildId,
});

function write(status, details = {}) {
  const body = {
    capturedAt: new Date().toISOString(), status, target, worktree, selectorPath,
    baselinePath, rawPlanPath, gitInvocations, ...details,
  };
  fs.writeFileSync(logPath, `${gitInvocations.map((item) => JSON.stringify(item)).join('\n')}\n`, 'utf8');
  fs.writeFileSync(outPath, `${JSON.stringify(body, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({
    status, target, head: body.head ?? null, buildKeys: body.buildKeys ?? [],
    reuseCount: body.reuseRefs?.length ?? null,
    verifiedCarriedCount: body.verifiedCarriedRefs?.length ?? null,
  }));
}

try {
  const head = realGit(['rev-parse', 'HEAD']);
  const upstream = realGit(['rev-parse', '@{u}']);
  const branch = realGit(['branch', '--show-current']);
  const dirty = realGit(['status', '--porcelain']);
  if (head.status !== 0 || head.stdout.trim() !== target || upstream.status !== 0 ||
      upstream.stdout.trim() !== target || branch.status !== 0 ||
      branch.stdout.trim() !== 'codex/customer-native-signin' ||
      dirty.status !== 0 || dirty.stdout.trim()) {
    write('blocked_source_custody', {
      head: head.stdout.trim(), upstream: upstream.stdout.trim(),
      branch: branch.stdout.trim(), dirtyPaths: dirty.stdout.trim().split(/\r?\n/u).filter(Boolean),
    });
  } else {
    const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
    const prior = JSON.parse(fs.readFileSync(priorSelectionPath, 'utf8'));
    const digestProof = JSON.parse(fs.readFileSync(digestProofPath, 'utf8'));
    const manifest = JSON.parse(fs.readFileSync(selector.MANIFEST_PATH, 'utf8'));
    const derived = selector.deriveImageInputsFromRepo();
    if (derived.issues.length) throw new Error(`derived manifest issues: ${derived.issues.join('; ')}`);

    const selection = selector.computeImageBuildSet({
      baseline, manifest, target, git: realGit, verifyDigest: null, derivedManifest: derived.manifest,
    });
    // Preserve the complete actual API result before projecting fields or asserting anything.
    fs.writeFileSync(rawPlanPath, `${JSON.stringify({
      capturedAt: new Date().toISOString(), target, selection,
    }, null, 2)}\n`, 'utf8');

    const priorRefs = prior.selection.reuse.map(ref);
    const reuseRefs = selection.reuse.map(ref);
    const proofResults = digestProof.results ?? [];
    const priorAlert = prior.selection.reuse.find((entry) => entry.image === 'alerts-service');
    const alertProbe = prior.digestProbe;
    const verifiedCarriedRefs = proofResults
      .filter((entry) => entry.status === 'pass' && entry.exitCode === 0 && entry.closed === true)
      .map(ref);
    if (alertProbe?.status === 'pass' && alertProbe.exitCode === 0 && priorAlert &&
        alertProbe.verifiedKey === priorAlert.image && alertProbe.repository === priorAlert.repository &&
        alertProbe.digest === priorAlert.digest) {
      verifiedCarriedRefs.push(ref(priorAlert));
    }

    const sameHistoricalBatch = reuseRefs.length === priorRefs.length &&
      reuseRefs.every((item) => priorRefs.some((old) => stable(item) === stable(old)));
    const proofCoversSelection = reuseRefs.length === verifiedCarriedRefs.length &&
      reuseRefs.every((item) => verifiedCarriedRefs.some((proof) => stable(item) === stable(proof)));
    const buildKeys = selection.build;
    const expectedBuildKeys = ['iam-service', 'tenancy-service'];
    const expectedBuildSet = Array.isArray(buildKeys) && buildKeys.length === 2 &&
      expectedBuildKeys.every((key) => buildKeys.includes(key));
    const sourceDiff = gitInvocations.find((item) => item.argv[0] === 'diff');
    const allChildrenReturned = gitInvocations.every((item) => item.childReturned && !item.timedOut);
    const all24ProofsPass = digestProof.status === 'verified_all_24_remaining' &&
      digestProof.totalVerifiedCarriedCount === 25 && proofResults.length === 24 &&
      proofResults.every((entry) => entry.status === 'pass' && entry.exitCode === 0 && entry.closed === true);
    const status = sameHistoricalBatch && proofCoversSelection && expectedBuildSet &&
      all24ProofsPass && allChildrenReturned
      ? 'selection_and_carried_digest_proof_match'
      : 'hold_selection_or_proof_mismatch';
    write(status, {
      head: target, upstream: upstream.stdout.trim(), branch: branch.stdout.trim(),
      worktreeClean: true, allGitChildrenReturned: allChildrenReturned,
      baselineImageCount: Object.keys(baseline.images ?? {}).length,
      sourceRevision: baseline.images?.['iam-service']?.sourceRevision ?? null,
      sourceDiffPaths: sourceDiff?.stdout?.trim().split(/\r?\n/u).filter(Boolean) ?? [],
      buildKeys, expectedBuildKeys, expectedBuildSet,
      reuseRefs, historical678ReuseRefs: priorRefs,
      sameHistorical25DigestBatch: sameHistoricalBatch,
      verifiedCarriedRefs, carriedProofCount: verifiedCarriedRefs.length,
      proofCoversCurrentSelection: proofCoversSelection,
      proofAuthorities: {
        alerts: { status: alertProbe?.status, exitCode: alertProbe?.exitCode,
          key: alertProbe?.verifiedKey, repository: alertProbe?.repository, digest: alertProbe?.digest },
        remaining24: { status: digestProof.status, totalVerifiedCarriedCount: digestProof.totalVerifiedCarriedCount,
          resultCount: proofResults.length, allClosedPass: all24ProofsPass },
      },
      buildSetUsesNoDigestCallback: true,
    });
  }
} catch (error) {
  write('diagnostic_error', {
    error: String(error.message ?? error).slice(0, 500), failedGitChild: error.entry ?? null,
    rawPlanPersisted: fs.existsSync(rawPlanPath),
  });
}
