import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const worktree = 'C:/Users/rahul/.codex/worktrees/customer-native-signin/veyviz-mobile-app-v2';
const sourcePath = path.join(dir, 'customer-native-selector-678-diagnostic.json');
const receiptPath = path.join(dir, 'customer-native-remaining-digest-verification.json');
const logPath = path.join(dir, 'customer-native-remaining-digest-verification.jsonl');
const initial = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
const selector = await import(pathToFileURL(path.join(worktree, 'tools/quality/run-staging-route-matrix.mjs')).href);
const previous = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
const alreadyVerified = previous.digestProbe.verifiedKey;
const remaining = previous.selection.reuse.filter((item) => item.image !== alreadyVerified);
const results = [];
const scrub = (value) => String(value ?? '').replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/gu, '[redacted-email]').slice(0, 5000);

if (previous.target !== '67885b8f3d33d7762a4c85ec07b0dfe820c724f9' || previous.selection.reuse.length !== 25 || remaining.length !== 24 || alreadyVerified !== 'alerts-service') {
  throw new Error('saved selector custody does not match the expected 25 carried images / prior alerts probe');
}
for (const image of remaining) {
  if (!image.repository.startsWith('asia-south1-docker.pkg.dev/veyviz-staging/veyviz/') || !/^sha256:[a-f0-9]{64}$/u.test(image.digest) || image.from !== 'b275164d7d41117ce8c6681eca31cb682ec16dee') {
    throw new Error(`invalid carried image custody: ${image.image}`);
  }
}

function runOne(image) {
  return new Promise((resolve) => {
    const ref = `${image.repository}@${image.digest}`;
    const argv = ['artifacts', 'docker', 'images', 'describe', ref, '--format=value(name)'];
    const invocation = selector.shellInvocation(process.platform === 'win32' ? 'gcloud.cmd' : 'gcloud', argv);
    const startedAt = new Date();
    const begin = Date.now();
    const child = spawn(invocation.command, invocation.args, {
      cwd: worktree,
      env: { ...process.env, CLOUDSDK_CORE_DISABLE_PROMPTS: '1' },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let taskkill = null;
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout = (stdout + chunk).slice(-5000); });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr = (stderr + chunk).slice(-5000); });
    const timer = setTimeout(() => {
      timedOut = true;
      if (process.platform === 'win32' && child.pid) {
        const killed = spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
        taskkill = { pid: killed.pid ?? null, exitCode: killed.status, signal: killed.signal ?? null, error: scrub(killed.error?.message), stdout: scrub(killed.stdout), stderr: scrub(killed.stderr) };
      } else {
        child.kill('SIGTERM');
      }
    }, 20000);
    child.once('error', (error) => {
      clearTimeout(timer);
      resolve({ image: image.image, repository: image.repository, digest: image.digest, sourceRevision: image.from, originBuildId: image.originBuildId, pid: child.pid ?? null, startedAt: startedAt.toISOString(), endedAt: new Date().toISOString(), elapsedMs: Date.now() - begin, exitCode: null, signal: null, timedOut, closed: child.exitCode !== null || child.signalCode !== null, status: 'spawn_error', error: scrub(error.message), stdout: scrub(stdout), stderr: scrub(stderr), taskkill });
    });
    child.once('close', (exitCode, signal) => {
      clearTimeout(timer);
      const closed = true;
      const status = timedOut ? 'timeout' : (exitCode === 0 ? 'pass' : 'nonzero');
      resolve({ image: image.image, repository: image.repository, digest: image.digest, sourceRevision: image.from, originBuildId: image.originBuildId, pid: child.pid ?? null, startedAt: startedAt.toISOString(), endedAt: new Date().toISOString(), elapsedMs: Date.now() - begin, exitCode, signal: signal ?? null, timedOut, closed, status, error: '', stdout: scrub(stdout), stderr: scrub(stderr), taskkill });
    });
  });
}

function persist(status) {
  const verified = results.filter((item) => item.status === 'pass');
  const unresolved = results.filter((item) => item.status !== 'pass');
  const body = {
    ...initial,
    capturedAt: new Date().toISOString(),
    status,
    targetCommit: previous.target,
    buildCandidates: previous.selection.build,
    alreadyVerified,
    alreadyVerifiedExit: previous.digestProbe.exitCode,
    attemptedRemainingProbes: results.length,
    verifiedRemainingCount: verified.length,
    totalVerifiedCarriedCount: verified.length + 1,
    unresolvedAttemptCount: unresolved.length,
    activeChildren: 0,
    results,
    remainingUnprobed: remaining.filter((image) => !results.some((item) => item.image === image.image)),
    acceptance: false,
  };
  fs.writeFileSync(receiptPath, `${JSON.stringify(body, null, 2)}\n`, 'utf8');
  fs.writeFileSync(logPath, `${results.map((item) => JSON.stringify(item)).join('\n')}${results.length ? '\n' : ''}`, 'utf8');
}

persist('running');
for (let i = 0; i < remaining.length; i += 2) {
  const pair = remaining.slice(i, i + 2);
  const completed = await Promise.all(pair.map(runOne));
  results.push(...completed);
  const failed = completed.some((item) => item.status !== 'pass' || !item.closed);
  persist(failed ? 'stopped_on_unresolved_probe' : 'running');
  console.log(JSON.stringify({ verifiedRemainingCount: results.filter((item) => item.status === 'pass').length, attempted: results.length, unresolved: results.filter((item) => item.status !== 'pass').length }));
  if (failed) break;
}
persist(results.length === remaining.length && results.every((item) => item.status === 'pass') ? 'verified_all_24_remaining' : 'stopped_on_unresolved_probe');


