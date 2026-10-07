import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import cp from 'node:child_process';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { evaluate, hash, importedSelection, bindings } = require('./signing-validator-native-20261006.cjs');
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('authenticated wrapper accepts the exact core pin and refuses changed bytes', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'signing-wrapper-pin-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const wrapper = fs.readFileSync(path.join(repo, 'tools/deploy/signing-validator-authenticated-20261006.ps1'), 'utf8');
  const corePath = path.join(repo, 'tools/deploy/signing-validator-native-20261006.cjs');
  const changedPath = path.join(directory, 'changed.cjs');
  fs.writeFileSync(changedPath, Buffer.concat([fs.readFileSync(corePath), Buffer.from('\n// changed\n')]));
  const functionText = wrapper.match(/function Get-ValidatorHash\([\s\S]*?\r?\n\}/)[0];
  const pinText = wrapper.match(/\$expectedCoreSha256='[a-f0-9]{64}'/)[0];
  const guardText = wrapper.match(/if \(\(Get-ValidatorHash \$corePath\)[^\r\n]+validator_core_pin_mismatch[^\r\n]+/)[0];
  const quote = value => "'" + value.replaceAll("'", "''") + "'";
  const script = `${functionText}\n${pinText}\n$corePath=${quote(corePath)}\n${guardText}\n$corePath=${quote(changedPath)}\ntry { ${guardText}; throw 'changed_core_accepted' } catch { if ($_.Exception.Message -ne 'validator_core_pin_mismatch') { throw }; Write-Output 'EXACT_ACCEPTED_CHANGED_REFUSED' }`;
  const result = cp.execFileSync('pwsh', ['-NoProfile', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', windowsHide: true });
  assert.match(result, /EXACT_ACCEPTED_CHANGED_REFUSED/);
});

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

test('imported Audit selection preserves genuine run and exact custody without retry or provenance waivers', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'signing-imported-audit-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const write = (name, value) => { const p = path.join(directory, name); fs.writeFileSync(p, JSON.stringify(value)); return { path: p, sha256: hash(fs.readFileSync(p)) }; };
  const configPath = path.join(repo, 'cloudbuild.sign-image.yaml');
  const config = require('js-yaml').load(fs.readFileSync(configPath, 'utf8'));
  const configPin = { path: configPath, sha256: hash(fs.readFileSync(configPath)) };
  const source = 'a'.repeat(40), digest = 'sha256:' + 'b'.repeat(64), releaseConfig = 'sha256:' + 'c'.repeat(64);
  const record = { key: 'policy-audit-service', imageRef: 'registry/policy-audit-service@' + digest, originBuildId: 'audit-origin', sourceRevision: source, classification: 'first-party', mirroredSource: 'NONE', releaseConfigDigest: releaseConfig };
  const c = { project: 'veyviz-staging', region: 'asia-south1', sourceUri: 'https://github.com/accumenbridge/veyviz-mobile-app-v2.git', runId: 'original-run', originalSourceCommit: 'd'.repeat(40), kmsKey: 'gcpkms://projects/veyviz-staging/locations/asia-south1/keyRings/veyviz-staging-release-signing/cryptoKeys/cosign-release-signing', serviceAccount: 'projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com', evidenceBucket: 'evidence-bucket', currentSigningConfig: configPin, acceptedSigningConfigDigests: [releaseConfig], submissionBudget: 0, newEligibleKeys: [], retryBuildIds: [], jobs: Array.from({ length: 38 }, (_, i) => ({ id: 'original-' + i })), effectiveRecords: [record, ...Array.from({ length: 37 }, (_, i) => ({ key: 'other-' + i }))] };
  const substitutions = { _IMAGE_REF: record.imageRef, _SOURCE_REVISION: source, _SOURCE_URI: c.sourceUri, _ORIGIN_BUILD_ID: record.originBuildId, _IMAGE_CLASSIFICATION: record.classification, _MIRRORED_SOURCE: 'NONE', _KMS_KEY_REF: c.kmsKey, _RELEASE_SERVICE_ACCOUNT: c.serviceAccount, _RELEASE_CONFIG_DIGEST: releaseConfig, _EVIDENCE_BUCKET: c.evidenceBucket, _EVIDENCE_PREFIX: 'release-evidence/audit-run/continuations/audit-attempt/policy-audit-service' };
  const job = { key: record.key, id: 'audit-signer', record, substitutions, signingConfigDigest: releaseConfig };
  const vars = { ...config.substitutions, ...substitutions, PROJECT_ID: c.project, LOCATION: c.region, BUILD_ID: job.id };
  const resolve = v => typeof v === 'string' ? v.replace(/\$\{([A-Z_]+)\}/g, (all, key) => vars[key] ?? all) : Array.isArray(v) ? v.map(resolve) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolve(x)])) : v;
  const now = new Date().toISOString();
  const terminal = { id: job.id, name: `projects/687844045024/locations/${c.region}/builds/${job.id}`, projectId: c.project, serviceAccount: c.serviceAccount, status: 'SUCCESS', startTime: now, options: config.options, substitutions: vars, steps: config.steps.map(s => ({ ...resolve(s), status: 'SUCCESS', timing: { startTime: now, endTime: now } })) };
  const origin = { id: record.originBuildId, projectId: c.project, name: `projects/687844045024/locations/${c.region}/builds/${record.originBuildId}`, status: 'SUCCESS', source: { connectedRepository: { revision: source } }, substitutions: { _SOURCE_REVISION: source }, results: { images: [{ name: 'registry/policy-audit-service', digest }] } };
  const scan = { descriptor: { name: 'grype', timestamp: now, version: 'fixture', configuration: { 'only-fixed': true, 'fail-on-severity': 'critical', db: { 'auto-update': true, 'validate-by-hash-on-start': true, 'validate-age': true, 'max-allowed-built-age': 432000000000000 } }, db: { status: { valid: true, built: new Date(Date.now() - 86400000).toISOString(), from: 'https://grype.anchore.io/db?checksum=sha256:' + 'e'.repeat(64) } } }, matches: [], source: { type: 'image', target: { userInput: 'registry/policy-audit-service', manifestDigest: digest } } };
  const provenance = { builder: { id: `https://cloudbuild.googleapis.com/projects/${c.project}/locations/${c.region}` }, buildType: 'https://cloudbuild.googleapis.com/CloudBuild/v1', metadata: { buildInvocationId: job.id, buildStartedOn: now }, invocation: { configSource: { uri: c.sourceUri, digest: { gitCommit: source }, entryPoint: 'cloudbuild.sign-image.yaml' }, parameters: { imageRef: record.imageRef, classification: record.classification, originBuildId: record.originBuildId, mirroredSource: 'NONE' }, environment: { project: c.project, region: c.region, sourceRevision: source } }, materials: [{ uri: c.sourceUri, digest: { gitCommit: source } }, { uri: 'registry/policy-audit-service', digest: { sha256: digest.slice(7) } }] };
  const object = (name, value) => {
    const content = write(name, value), bytes = fs.readFileSync(content.path), md5 = hash(bytes, 'md5');
    const metadata = write(name + '.metadata', { bucket: c.evidenceBucket, name: substitutions._EVIDENCE_PREFIX + '/' + name, generation: '1', md5_hash: md5, size: bytes.length, creation_time: now });
    return { uri: `gs://${c.evidenceBucket}/${substitutions._EVIDENCE_PREFIX}/${name}`, generation: '1', md5, sha256: content.sha256, contentPath: content.path, metadataPath: metadata.path };
  };
  const sourceRun = write('source-run.json', { runId: 'audit-run', sourceCommit: source, project: c.project, region: c.region, serviceAccount: c.serviceAccount });
  const configSnapshot = write('config-snapshot.json', { digest: releaseConfig, files: [{ path: 'cloudbuild.sign-image.yaml', sha256: 'sha256:' + configPin.sha256 }] });
  const admission = write('root-admission.json', { kind: 'one-native-Audit-signing-root-review', schemaVersion: 1, rootExecutorAdmissionPending: false, runId: 'audit-run', signingAttemptId: 'audit-attempt', record, sourceCommit: source, releaseConfigDigest: releaseConfig, project: c.project, region: c.region, sourceUri: c.sourceUri, kmsKey: c.kmsKey, serviceAccount: c.serviceAccount, evidenceBucket: c.evidenceBucket, buildAdmission: sourceRun, configSnapshot, signingConfig: configPin, postTerminalCustody: { evidencePrefix: substitutions._EVIDENCE_PREFIX } });
  const args = ['--substitutions=' + Object.entries(substitutions).map(([k, v]) => k + '=' + v).join(',')];
  const selection = { schema: 1, key: record.key, job, admission, sourceRun, configSnapshot, signingConfig: configPin, planned: write('planned.json', { key: record.key, record, signingConfigDigest: releaseConfig, arguments: args }), submitted: write('submitted.json', { key: record.key, id: job.id, record, signingConfigDigest: releaseConfig, arguments: args }), nativeSubmit: write('native-submit.json', { ...terminal, status: 'QUEUED', steps: config.steps.map(resolve) }), nativeBuild: write('terminal.json', terminal), nativeOrigin: write('origin.json', origin), authenticatedProject: write('project.json', { projectId: c.project, projectNumber: '687844045024', lifecycleState: 'ACTIVE' }), objects: [object('image-sbom.cdx.json', { bomFormat: 'CycloneDX', metadata: { component: { name: 'registry/policy-audit-service', version: digest } } }), object('image-provenance.json', provenance), object('image-vulnerabilities.json', scan)] };
  c.importedSelectedProofs = [selection];
  const original = JSON.stringify(c);
  assert.equal(importedSelection(c, job).runId, 'audit-run');
  assert.doesNotThrow(() => bindings(c, job, terminal, config));
  assert.equal(c.runId, 'original-run');
  assert.equal(c.jobs.length, 38);
  assert.equal(c.effectiveRecords.length, 38);
  assert.equal(JSON.stringify(c), original);
  for (const [name, change] of [
    ['pin', x => { x.importedSelectedProofs[0].nativeBuild.sha256 = 'f'.repeat(64); }],
    ['sameDigestDifferentOrigin', x => { x.importedSelectedProofs[0].job.record.originBuildId = 'other-origin'; }],
    ['configSwap', x => { x.importedSelectedProofs[0].job.signingConfigDigest = 'other-config'; }],
    ['sourceSwap', x => { x.importedSelectedProofs[0].job.record.sourceRevision = 'f'.repeat(40); }],
    ['jobSwap', x => { x.importedSelectedProofs[0].job.id = 'other-job'; }],
    ['unknown', x => { x.importedSelectedProofs[0].key = 'unknown'; }],
    ['duplicate', x => { x.importedSelectedProofs.push(x.importedSelectedProofs[0]); }],
    ['originalCollision', x => { x.jobs[0].id = job.id; }],
    ['prefix', x => { x.importedSelectedProofs[0].job.substitutions._EVIDENCE_PREFIX = 'release-evidence/original-run/policy-audit-service'; }],
    ['retry', x => { x.retryBuildIds = [job.id]; }],
    ['eligible', x => { x.newEligibleKeys = [record.key]; }],
    ['budget', x => { x.submissionBudget = 1; }],
    ['missingObject', x => { x.importedSelectedProofs[0].objects.pop(); }],
  ]) { const changed = structuredClone(c); change(changed); assert.throws(() => importedSelection(changed, changed.importedSelectedProofs[0].job), undefined, name); }
  for (const [name, field, change] of [
    ['runSwap', 'sourceRun', x => { x.runId = 'another-run'; }],
    ['nonSuccess', 'nativeBuild', x => { x.status = 'FAILURE'; }],
    ['incompleteSteps', 'nativeBuild', x => { x.steps[0].status = 'QUEUED'; }],
    ['submitStep', 'nativeSubmit', x => { x.steps[0].args = ['changed']; }],
    ['originSource', 'nativeOrigin', x => { x.source.connectedRepository.revision = 'wrong'; }],
  ]) { const changed = structuredClone(c), s = changed.importedSelectedProofs[0], value = JSON.parse(fs.readFileSync(s[field].path)); change(value); s[field] = write(name + '.json', value); assert.throws(() => importedSelection(changed, s.job), undefined, name); }
  for (const [name, change] of [['critical', x => { x.matches = [{ vulnerability: { severity: 'Critical' } }]; }], ['expired', x => { x.descriptor.db.status.built = new Date(Date.now() - 6 * 86400000).toISOString(); }]]) {
    const changed = structuredClone(c), s = changed.importedSelectedProofs[0], value = structuredClone(scan); change(value); s.objects[2] = object('image-vulnerabilities.json', value); assert.throws(() => importedSelection(changed, s.job), /scan_verdict_or_gate|database_age_expired/, name);
  }
});
