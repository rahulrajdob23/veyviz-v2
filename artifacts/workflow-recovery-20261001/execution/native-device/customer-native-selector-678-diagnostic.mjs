import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const worktree = 'C:/Users/rahul/.codex/worktrees/customer-native-signin/veyviz-mobile-app-v2';
const target = '67885b8f3d33d7762a4c85ec07b0dfe820c724f9';
const baselinePath = path.join(here, 'customer-native-deployed-image-baseline.json');
const logPath = path.join(here, 'customer-native-selector-678-diagnostic.jsonl');
const outPath = path.join(here, 'customer-native-selector-678-diagnostic.json');
const selectorPath = path.join(worktree, 'tools/deploy/compute-image-build-set.mjs');
const selector = await import(pathToFileURL(selectorPath).href);
const invocations = [];
const scrub = (value) => String(value ?? '').replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/gu, '[redacted-email]').slice(0, 700);

function realGit(args) {
  const start = new Date();
  const begin = Date.now();
  const result = spawnSync('git', ['-C', worktree, ...args], { encoding: 'utf8', windowsHide: true });
  const entry = {
    tool: 'git', argv: args, pid: result.pid ?? null, startedAt: start.toISOString(),
    endedAt: new Date().toISOString(), elapsedMs: Date.now() - begin,
    exitCode: result.status, signal: result.signal ?? null,
    error: scrub(result.error?.message), stdout: scrub(result.stdout), stderr: scrub(result.stderr),
  };
  invocations.push(entry);
  if (result.error) throw Object.assign(new Error(`git spawn failed: ${result.error.code ?? result.error.message}`), { invocation: entry });
  return result;
}

function write(status, fields = {}) {
  const body = {
    capturedAt: new Date().toISOString(), status, target, baselinePath,
    worktree, selectorPath, gitInvocations: invocations, ...fields,
  };
  fs.writeFileSync(logPath, `${invocations.map((item) => JSON.stringify(item)).join('\n')}\n`, 'utf8');
  fs.writeFileSync(outPath, `${JSON.stringify(body, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({ status, target, buildCount: body.selection?.build?.length ?? null, reuseCount: body.selection?.reuse?.length ?? null, digestProbe: body.digestProbe?.status ?? 'not-run' }));
}

try {
  const head = realGit(['rev-parse', 'HEAD']);
  const upstream = realGit(['rev-parse', '@{u}']);
  const dirty = realGit(['status', '--porcelain']);
  if (head.status !== 0 || head.stdout.trim() !== target || upstream.status !== 0 || upstream.stdout.trim() !== target || dirty.status !== 0 || dirty.stdout.trim()) {
    write('blocked_source_custody', { head: head.stdout.trim(), upstream: upstream.stdout.trim(), dirtyPaths: dirty.stdout.trim().split(/\r?\n/u).filter(Boolean) });
  } else {
    const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
    const manifest = JSON.parse(fs.readFileSync(selector.MANIFEST_PATH, 'utf8'));
    const derived = selector.deriveImageInputsFromRepo();
    if (derived.issues.length) throw new Error(`derived input manifest issues: ${derived.issues.join('; ')}`);
    const selection = selector.computeImageBuildSet({ baseline, manifest, target, git: realGit, verifyDigest: null, derivedManifest: derived.manifest });
    let digestProbe = { status: 'not-needed', reuseDigestChecks: 'all-unverified', verifiedKey: null, exitCode: null, elapsedMs: 0 };
    if (selection.reuse.length) {
      const sample = selection.reuse[0];
      const probeStart = Date.now();
      const probeLauncher = (command, args, options) => {
        const result = spawnSync(command, args, { ...options, timeout: 20000, windowsHide: true });
        digestProbe = {
          status: result.error ? (result.error.code === 'ETIMEDOUT' ? 'timeout' : 'error') : (result.status === 0 ? 'pass' : 'nonzero'),
          verifiedKey: sample.image, repository: sample.repository, digest: sample.digest,
          exitCode: result.status, signal: result.signal ?? null, error: scrub(result.error?.message),
          stdout: scrub(result.stdout), stderr: scrub(result.stderr), elapsedMs: Date.now() - probeStart,
        };
        return result;
      };
      selector.verifyDigestWithGcloud({ repository: sample.repository, digest: sample.digest }, probeLauncher);
      if (digestProbe.status === 'not-needed') digestProbe = { ...digestProbe, status: 'unavailable' };
      digestProbe.reuseDigestChecks = 'one sample only; remaining reuse digests unverified';
    }
    const diff = invocations.find((item) => item.argv[0] === 'diff');
    write('selection_complete_digest_custody_partial', {
      baselineImageCount: Object.keys(baseline.images ?? {}).length,
      sourceRevision: baseline.images?.['iam-service']?.sourceRevision ?? null,
      sourceDiffPaths: diff?.stdout?.trim().split(/\r?\n/u).filter(Boolean) ?? [],
      selection,
      digestProbe,
      digestVerification: selection.reuse.length ? 'only one repository-scoped digest probe attempted; remaining reused digests are unverified' : 'no reuse digests to verify',
    });
  }
} catch (error) {
  write(error.invocation ? 'blocked_git_spawn' : 'diagnostic_error', { error: scrub(error.message), failedInvocation: error.invocation ?? null });
}

