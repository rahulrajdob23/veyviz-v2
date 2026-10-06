import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import cp from 'node:child_process';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { evaluate, hash } = require('./signing-validator-native-20261006.cjs');
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('native inventory binds every original submission without historical IDs and refuses custody changes', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'signing-native-inventory-'));
  t.after(() => {
    assert(path.resolve(directory).startsWith(path.resolve(os.tmpdir()) + path.sep));
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const write = (name, document) => {
    const file = path.join(directory, name);
    fs.writeFileSync(file, JSON.stringify(document));
    return { path: file, sha256: hash(fs.readFileSync(file)) };
  };
  const source = cp.execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim();
  const signingBytes = cp.execFileSync('git', ['-C', repo, 'show', source + ':cloudbuild.sign-image.yaml'], { windowsHide: true });
  const sourceUri = 'https://github.com/accumenbridge/veyviz-mobile-app-v2.git';
  const run = { runId: 'native-inventory-test', source: { commit: source, remoteUrl: sourceUri }, config: { digest: 'sha256:' + 'b'.repeat(64), files: [{ path: 'cloudbuild.sign-image.yaml', sha256: 'sha256:' + hash(signingBytes) }] } };
  const records = Array.from({ length: 38 }, (_, index) => ({ key: 'image-' + index, imageRef: 'registry/image-' + index + '@sha256:' + 'a'.repeat(64), classification: 'first-party', originBuildId: 'origin', mirroredSource: 'NONE' }));
  const submissionDirectory = path.join(directory, 'submissions');
  fs.mkdirSync(submissionDirectory);
  const jobs = records.map((record, index) => {
    const file = path.join(submissionDirectory, record.key + '.submitted.json');
    fs.writeFileSync(file, JSON.stringify({ id: 'native-id-' + index }));
    return { id: 'native-id-' + index, key: record.key, record, originalSubmitted: { path: file, sha256: hash(fs.readFileSync(file)) } };
  });
  const currentSigningConfig = { path: path.join(repo, 'cloudbuild.sign-image.yaml'), sha256: hash(fs.readFileSync(path.join(repo, 'cloudbuild.sign-image.yaml'))) };
  const continuation = {
    project: 'veyviz-staging', region: 'asia-south1', runId: run.runId, sourceUri,
    originalSourceCommit: source, originalConfigDigest: run.config.digest,
    original: { run: write('run.json', run), manifest: write('manifest.json', { records }), submissionDirectory },
    currentSigningConfig, currentSecurityPolicy: currentSigningConfig, effectiveRecords: records, jobs,
  };
  const inspect = (candidate) => evaluate({ mode: 'Inventory', continuation: candidate });
  assert.deepEqual(inspect(continuation), { valid: true, originalRecords: 38, submittedIds: 38 });
  const missing = structuredClone(continuation);
  missing.jobs.pop();
  assert.throws(() => inspect(missing), /original_submission_inventory_required/);
  const changed = structuredClone(continuation);
  changed.jobs[0].id = 'another-native-id';
  assert.throws(() => inspect(changed), /submitted_id_pin_mismatch/);
  const substituted = structuredClone(continuation);
  substituted.jobs[0].record.imageRef = 'registry/other@sha256:' + 'c'.repeat(64);
  assert.throws(() => inspect(substituted), /original_job_record_mismatch/);
  fs.appendFileSync(jobs[0].originalSubmitted.path, ' ');
  assert.throws(() => inspect(continuation), /immutable_pin_mismatch/);
});
