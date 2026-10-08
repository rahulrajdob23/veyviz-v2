import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import cp from 'node:child_process';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const {
  evaluate,
  hash,
  importedSelection,
  bindings,
} = require('./signing-validator-native-20261006.cjs');
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('frozen actual IAM packet and genuine native metadata map only to schema 6', (t) => {
  const inputPath = process.env.VEYVIZ_FROZEN_IAM_CONTRACT;
  if (!inputPath) return t.skip('Requires the consumed actual IAM packet/native metadata contract');
  const inputs = JSON.parse(fs.readFileSync(inputPath));
  assert.equal(inputs.componentOnly, true);
  assert.equal(inputs.nativeTerminalProofAvailable, true);
  assert.equal(
    inputs.admission.sha256,
    'e8b091d4719c780043886be4b4d562abbfd5ceeb0fdf1bee3909e27b701df842',
  );
  for (const row of inputs.cases) {
    const bytes = fs.readFileSync(row.continuation.path);
    assert.equal(hash(bytes), row.continuation.sha256);
    const c = JSON.parse(bytes);
    if (row.name === 'actualContract') {
      const admitted = importedSelection(c, row.job);
      assert.equal(admitted.runId, 'acceptance-iam-bootstrap-e26c058cf-20261008-build01');
      assert.equal(admitted.selection.schema, 6);
      assert.equal(admitted.selection.admission.sha256, inputs.admission.sha256);
    } else {
      assert.throws(
        () => importedSelection(c, row.job),
        (error) => !['ENOENT', 'EACCES'].includes(error.code),
        row.name,
      );
    }
  }
  if (process.env.VEYVIZ_IAM_BASE_CORE) {
    const old = require(process.env.VEYVIZ_IAM_BASE_CORE);
    const row = inputs.cases.find((r) => r.name === 'actualContract');
    assert.throws(
      () => old.importedSelection(JSON.parse(fs.readFileSync(row.continuation.path)), row.job),
      /imported_selected_true_root_run_required/,
    );
  }
});

test('authenticated wrapper accepts the exact core pin and refuses changed bytes', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'signing-wrapper-pin-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const wrapper = fs.readFileSync(
    path.join(repo, 'tools/deploy/signing-validator-authenticated-byte-reuse-20261007.ps1'),
    'utf8',
  );
  const corePath = path.join(repo, 'tools/deploy/signing-validator-native-20261006.cjs');
  const changedPath = path.join(directory, 'changed.cjs');
  fs.writeFileSync(
    changedPath,
    Buffer.concat([fs.readFileSync(corePath), Buffer.from('\n// changed\n')]),
  );
  const functionText = wrapper.match(/function Get-ValidatorHash\([\s\S]*?\r?\n\}/)[0];
  const pinText = wrapper.match(/\$expectedCoreSha256='[a-f0-9]{64}'/)[0];
  const guardText = wrapper.match(
    /if \(\(Get-ValidatorHash \$corePath\)[^\r\n]+validator_core_pin_mismatch[^\r\n]+/,
  )[0];
  const quote = (value) => "'" + value.replaceAll("'", "''") + "'";
  const script = `${functionText}\n${pinText}\n$corePath=${quote(corePath)}\n${guardText}\n$corePath=${quote(changedPath)}\ntry { ${guardText}; throw 'changed_core_accepted' } catch { if ($_.Exception.Message -ne 'validator_core_pin_mismatch') { throw }; Write-Output 'EXACT_ACCEPTED_CHANGED_REFUSED' }`;
  const result = cp.execFileSync(
    'pwsh',
    ['-NoProfile', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { encoding: 'utf8', windowsHide: true },
  );
  assert.match(result, /EXACT_ACCEPTED_CHANGED_REFUSED/);
});

test('legacy three imports bind the original fifteen and historical program to current security', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'signing-imported-legacy-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  // Historical object reads remain available when a refusal fixture uses a temp YAML.
  fs.writeFileSync(
    path.join(directory, '.git'),
    'gitdir: ' +
      cp
        .execFileSync('git', ['-C', repo, 'rev-parse', '--absolute-git-dir'], {
          encoding: 'utf8',
          windowsHide: true,
        })
        .trim() +
      '\n',
  );
  const write = (name, value) => {
    const p = path.join(directory, name);
    fs.writeFileSync(p, typeof value === 'string' ? value : JSON.stringify(value));
    return { path: p, sha256: hash(fs.readFileSync(p)) };
  };
  const read = (p) => JSON.parse(fs.readFileSync(p.path));
  const signingSource = '44d8dfb14df7323319e93c528d8ca0af7bd1e4ae',
    imageSource = 'b275164d7d41117ce8c6681eca31cb682ec16dee';
  const releaseConfig = 'sha256:cefb9a17ea539e8accf5784822fe9906d01396d1173d2520db7c70207d455f39';
  const historicalText = cp.execFileSync(
    'git',
    ['-C', repo, 'show', signingSource + ':cloudbuild.sign-image.yaml'],
    { encoding: 'utf8', windowsHide: true },
  );
  const historicalSigningConfig = write('historical.yaml', historicalText),
    config = require('js-yaml').load(historicalText);
  const currentSigningConfig = {
    path: path.join(repo, 'cloudbuild.sign-image.yaml'),
    sha256: hash(fs.readFileSync(path.join(repo, 'cloudbuild.sign-image.yaml'))),
  };
  const ids = {
    'analytics-service': '4e5bdc3a-e96d-46a4-b509-3c3de0cb7671',
    'api-gateway': 'a630d0e2-939b-418f-a449-49142d9d6e67',
    'device-identity-service': '09823090-ec6d-4f80-a2d3-9ef47e160928',
  };
  const records = Array.from({ length: 38 }, (_, i) => ({
    key: Object.keys(ids)[i] ?? 'other-' + i,
    imageRef: 'registry/' + (Object.keys(ids)[i] ?? 'other-' + i) + '@sha256:' + 'b'.repeat(64),
    sourceRevision: imageSource,
    releaseConfigDigest: '',
    originBuildId: 'origin-' + i,
    classification: 'first-party',
    mirroredSource: 'NONE',
  }));
  const c = {
    project: 'veyviz-staging',
    region: 'asia-south1',
    runId: 'current-d16-run',
    originalSourceCommit: 'd'.repeat(40),
    sourceUri: 'https://github.com/accumenbridge/veyviz-mobile-app-v2.git',
    kmsKey:
      'gcpkms://projects/veyviz-staging/locations/asia-south1/keyRings/veyviz-staging-release-signing/cryptoKeys/cosign-release-signing',
    serviceAccount:
      'projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com',
    evidenceBucket: 'evidence-bucket',
    currentSigningConfig,
    currentSecurityPolicy: currentSigningConfig,
    acceptedSigningConfigDigests: [releaseConfig],
    effectiveRecords: records,
    jobs: Array.from({ length: 38 }, (_, i) => ({ id: 'd16-' + i })),
    submissionBudget: 0,
    retryBuildIds: [],
    newEligibleKeys: [],
  };
  c.legacySigningCompatibility = write('compatibility.json', {
    rootReviewed: true,
    passed: true,
    originalSigningConfigSHA256: historicalSigningConfig.sha256,
    currentSigningConfigSHA256: currentSigningConfig.sha256,
    currentValidatorSHA256: hash(
      fs.readFileSync(path.join(repo, 'tools/deploy/signing-validator-native-20261006.cjs')),
    ),
    authenticatedCompleted14ReceiptSHA256:
      '9ca52e62c2ef013d959aae1aae525ec323ca261b954971fcb47a5c6bf6b9108b',
    actualEligibleProofCount: 14,
    authenticatedObjectCount: 42,
    legacyPolicyProgramsEquivalent: true,
    legacyProvenanceProgramsEquivalent: true,
    scannerExportKmsStepsUnchanged: true,
  });
  const runId = 'customer-native-44d8dfb14df7-20261004-prep01',
    now = new Date().toISOString();
  const natives = [],
    jobs = records.slice(0, 15).map((record, i) => {
      const id = ids[record.key] ?? 'legacy-other-' + i;
      const substitutions = {
        ...config.substitutions,
        _IMAGE_REF: record.imageRef,
        _SOURCE_REVISION: imageSource,
        _SOURCE_URI: c.sourceUri,
        _ORIGIN_BUILD_ID: record.originBuildId,
        _IMAGE_CLASSIFICATION: record.classification,
        _MIRRORED_SOURCE: record.mirroredSource,
        _KMS_KEY_REF: c.kmsKey,
        _RELEASE_SERVICE_ACCOUNT: c.serviceAccount,
        _RELEASE_CONFIG_DIGEST: releaseConfig,
        _EVIDENCE_BUCKET: c.evidenceBucket,
        _EVIDENCE_PREFIX: `release-evidence/${runId}/${record.key}`,
      };
      const vars = { ...substitutions, PROJECT_ID: c.project, LOCATION: c.region, BUILD_ID: id };
      const resolve = (v) =>
        typeof v === 'string'
          ? v.replace(/\$\{([A-Z_]+)\}/g, (all, key) => vars[key] ?? all)
          : Array.isArray(v)
            ? v.map(resolve)
            : v && typeof v === 'object'
              ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolve(x)]))
              : v;
      const submitted = {
        id,
        name: `projects/687844045024/locations/${c.region}/builds/${id}`,
        projectId: c.project,
        serviceAccount: c.serviceAccount,
        options: config.options,
        substitutions,
        steps: config.steps.map(resolve),
      };
      const terminal = {
        ...submitted,
        status: 'SUCCESS',
        startTime: now,
        steps: submitted.steps.map((step) => ({
          ...step,
          status: 'SUCCESS',
          timing: { startTime: now, endTime: now },
        })),
      };
      natives.push({ key: record.key, id, ...write('native-' + i + '.json', terminal) });
      return {
        key: record.key,
        id,
        record,
        substitutions,
        signingConfigDigest: releaseConfig,
        originalSubmitted: write('submitted-' + i + '.json', submitted),
      };
    });
  const sourceRun = write('run.json', {
    runId,
    source: { commit: signingSource, remoteUrl: c.sourceUri },
    config: {
      digest: releaseConfig,
      files: [
        { path: 'cloudbuild.sign-image.yaml', sha256: 'sha256:' + historicalSigningConfig.sha256 },
      ],
    },
  });
  const originalManifest = write('manifest.json', { records });
  const old = {
    ...c,
    importedSelectedProofs: [],
    rootReviewed: true,
    submissionReady: true,
    runId,
    originalSourceCommit: signingSource,
    originalConfigDigest: releaseConfig,
    original: { run: sourceRun, manifest: originalManifest },
    jobs,
  };
  const admission = write('admission.json', old),
    authenticatedProject = write('project.json', {
      projectId: c.project,
      projectNumber: '687844045024',
      lifecycleState: 'ACTIVE',
    });
  const selections = jobs.slice(0, 3).map((job, i) => {
    const record = job.record,
      [repository, digest] = record.imageRef.split('@');
    const nativeOrigin = write('origin-' + i + '.json', {
      id: record.originBuildId,
      projectId: c.project,
      name: `projects/687844045024/locations/${c.region}/builds/${record.originBuildId}`,
      status: 'SUCCESS',
      substitutions: { _SOURCE_REVISION: imageSource },
      source: { connectedRepository: { revision: imageSource } },
      results: { images: [{ name: repository, digest }] },
    });
    const provenance = {
      builder: {
        id: `https://cloudbuild.googleapis.com/projects/${c.project}/locations/${c.region}`,
      },
      buildType: 'https://cloudbuild.googleapis.com/CloudBuild/v1',
      metadata: { buildStartedOn: now },
      invocation: {
        configSource: {
          uri: c.sourceUri,
          digest: { gitCommit: imageSource },
          entryPoint: 'cloudbuild.sign-image.yaml',
        },
        parameters: {
          imageRef: record.imageRef,
          classification: record.classification,
          originBuildId: record.originBuildId,
          mirroredSource: 'NONE',
        },
        environment: { project: c.project, region: c.region, sourceRevision: imageSource },
      },
      materials: [
        { uri: c.sourceUri, digest: { gitCommit: imageSource } },
        { uri: repository, digest: { sha256: digest.slice(7) } },
      ],
    };
    const scan = {
      descriptor: {
        name: 'grype',
        timestamp: now,
        version: 'fixture',
        configuration: {
          'only-fixed': true,
          'fail-on-severity': 'critical',
          db: {
            'auto-update': true,
            'validate-by-hash-on-start': true,
            'validate-age': true,
            'max-allowed-built-age': 432000000000000,
          },
        },
        db: {
          status: {
            valid: true,
            built: new Date(Date.now() - 86400000).toISOString(),
            from: 'https://grype.anchore.io/db?checksum=sha256:' + 'e'.repeat(64),
          },
        },
      },
      matches: [],
      source: { type: 'image', target: { userInput: repository, manifestDigest: digest } },
    };
    const objects = Object.entries({
      'image-sbom.cdx.json': {
        bomFormat: 'CycloneDX',
        metadata: { component: { name: repository, version: digest } },
      },
      'image-provenance.json': provenance,
      'image-vulnerabilities.json': scan,
    }).map(([name, value]) => {
      const content = write(i + '-' + name, value),
        bytes = fs.readFileSync(content.path),
        md5 = hash(bytes, 'md5');
      const metadata = write(i + '-' + name + '.metadata', {
        bucket: c.evidenceBucket,
        name: job.substitutions._EVIDENCE_PREFIX + '/' + name,
        generation: '1',
        md5_hash: md5,
        size: bytes.length,
        creation_time: now,
      });
      return {
        uri: `gs://${c.evidenceBucket}/${job.substitutions._EVIDENCE_PREFIX}/${name}`,
        generation: '1',
        md5,
        sha256: content.sha256,
        contentPath: content.path,
        metadataPath: metadata.path,
      };
    });
    const nativeBuild = { path: natives[i].path, sha256: natives[i].sha256 };
    const capturedRequest = write('request-' + i + '.json', {
      continuation: old,
      job,
      buildPath: nativeBuild.path,
      originPath: nativeOrigin.path,
      projectPath: authenticatedProject.path,
      objects,
    });
    const capturedResult = write('result-' + i + '.json', {
      valid: true,
      proof: {
        buildId: job.id,
        imageRef: record.imageRef,
        originBuildId: record.originBuildId,
        signingConfigDigest: releaseConfig,
        objects: objects.map(({ uri, generation, md5, sha256 }) => ({
          uri,
          generation,
          md5,
          sha256,
        })),
      },
    });
    return {
      schema: 2,
      key: job.key,
      job,
      admission,
      sourceRun,
      originalManifest,
      originalSubmitted: job.originalSubmitted,
      historicalSigningConfig,
      capturedRequest,
      capturedResult,
      nativeBuild,
      nativeOrigin,
      authenticatedProject,
      objects,
    };
  });
  const index = {
    schema: 2,
    kind: 'authenticated-successful14',
    originalRecords: 38,
    originalSubmittedIds: 15,
    sourceContinuation: admission,
    authenticatedProject,
    nativeBuilds: natives,
    retainedProofs: [
      ...selections.map((s) => ({
        key: s.key,
        id: s.job.id,
        request: s.capturedRequest,
        result: s.capturedResult,
        build: s.nativeBuild,
        origin: s.nativeOrigin,
        project: s.authenticatedProject,
        objects: s.objects.map((o) => ({
          uri: o.uri,
          metadata: { path: o.metadataPath, sha256: hash(fs.readFileSync(o.metadataPath)) },
          content: { path: o.contentPath, sha256: o.sha256 },
        })),
      })),
      ...jobs.slice(3, 14).map((j) => ({ key: j.key, id: j.id })),
    ],
  };
  index.authenticatedProject = write('index-project.json', read(authenticatedProject));
  const retainedIndex = write('index.json', index);
  selections.forEach((s) => {
    s.retainedIndex = retainedIndex;
  });
  c.importedSelectedProofs = selections;
  const unchanged = JSON.stringify(c);
  for (const s of selections) {
    const selected = importedSelection(c, s.job);
    assert.equal(selected.runId, runId);
    assert.equal(selected.sourceDefault, signingSource);
    assert.deepEqual(selected.configuration, config);
    assert.equal(s.job.record.releaseConfigDigest, '');
  }
  assert.equal(JSON.stringify(c), unchanged);
  assert.equal(c.jobs.length, 38);
  assert.equal(c.effectiveRecords.length, 38);
  for (const [name, change] of [
    [
      'record',
      (x) => {
        x.importedSelectedProofs[0].job.record.releaseConfigDigest = releaseConfig;
      },
    ],
    [
      'imageSource',
      (x) => {
        x.importedSelectedProofs[0].job.record.sourceRevision = signingSource;
      },
    ],
    [
      'job',
      (x) => {
        x.importedSelectedProofs[0].job.id = 'unknown';
      },
    ],
    [
      'duplicate',
      (x) => {
        x.importedSelectedProofs.push(x.importedSelectedProofs[0]);
      },
    ],
    [
      'collision',
      (x) => {
        x.jobs[0].id = selections[0].job.id;
      },
    ],
    [
      'seventhConfig',
      (x) => {
        x.acceptedSigningConfigDigests = [];
      },
    ],
    [
      'retry',
      (x) => {
        x.retryBuildIds = [selections[0].job.id];
      },
    ],
    [
      'budget',
      (x) => {
        x.submissionBudget = 1;
      },
    ],
    [
      'eligible',
      (x) => {
        x.newEligibleKeys = [selections[0].key];
      },
    ],
    [
      'coverage',
      (x) => {
        x.effectiveRecords.shift();
      },
    ],
  ]) {
    const changed = structuredClone(c);
    change(changed);
    assert.throws(
      () => importedSelection(changed, changed.importedSelectedProofs[0].job),
      undefined,
      name,
    );
  }
  for (const field of [
    'retainedIndex',
    'admission',
    'sourceRun',
    'originalManifest',
    'originalSubmitted',
    'historicalSigningConfig',
    'capturedRequest',
    'capturedResult',
    'nativeBuild',
    'nativeOrigin',
    'authenticatedProject',
  ]) {
    const changed = structuredClone(c);
    changed.importedSelectedProofs[0][field].sha256 = 'f'.repeat(64);
    assert.throws(
      () => importedSelection(changed, changed.importedSelectedProofs[0].job),
      undefined,
      field,
    );
  }
  // Repin the whole captured chain: refusal must come from the actual security contract.
  const altered = (name, mutate, expected) => {
    const x = structuredClone(c),
      s = x.importedSelectedProofs[0],
      frozen = read(s.retainedIndex),
      retained = frozen.retainedProofs[0];
    mutate(x, s, retained);
    s.capturedRequest = write(name + '-request.json', {
      ...read(s.capturedRequest),
      job: s.job,
      buildPath: s.nativeBuild.path,
      originPath: s.nativeOrigin.path,
      objects: s.objects,
    });
    retained.request = s.capturedRequest;
    s.retainedIndex = write(name + '-index.json', frozen);
    assert.throws(() => importedSelection(x, s.job), expected, name);
  };
  altered(
    'nonSuccess',
    (x, s, r) => {
      const b = read(s.nativeBuild);
      b.status = 'FAILURE';
      s.nativeBuild = write('failed.json', b);
      r.build = s.nativeBuild;
    },
    /native_signing_not_success/,
  );
  altered(
    'nativeStep',
    (x, s, r) => {
      const b = read(s.nativeBuild);
      b.steps[0].args = ['changed'];
      s.nativeBuild = write('step.json', b);
      r.build = s.nativeBuild;
    },
    /submit_step_inputs_changed/,
  );
  altered(
    'originSource',
    (x, s, r) => {
      const b = read(s.nativeOrigin);
      b.source.connectedRepository.revision = signingSource;
      s.nativeOrigin = write('wrong-origin.json', b);
      r.origin = s.nativeOrigin;
    },
    /authenticated_origin_source_revision_required/,
  );
  const changedProject = structuredClone(c),
    projectIndex = read(retainedIndex);
  projectIndex.authenticatedProject = write('wrong-index-project.json', {
    ...read(authenticatedProject),
    projectNumber: 'other',
  });
  changedProject.importedSelectedProofs[0].retainedIndex = write(
    'wrong-project-index.json',
    projectIndex,
  );
  assert.throws(
    () => importedSelection(changedProject, changedProject.importedSelectedProofs[0].job),
    /imported_legacy_selected_custody_mismatch/,
  );
  for (const [name, change] of [
    [
      'critical',
      (v) => {
        v.matches = [{ vulnerability: { severity: 'Critical' } }];
      },
    ],
    [
      'expiry',
      (v) => {
        v.descriptor.db.status.built = new Date(Date.now() - 6 * 86400000).toISOString();
      },
    ],
  ])
    altered(
      name,
      (x, s, r) => {
        const o = s.objects[2],
          value = JSON.parse(fs.readFileSync(o.contentPath));
        change(value);
        const content = write(name + '-scan.json', value),
          bytes = fs.readFileSync(content.path);
        o.contentPath = content.path;
        o.sha256 = content.sha256;
        o.md5 = hash(bytes, 'md5');
        const metadata = JSON.parse(fs.readFileSync(o.metadataPath));
        metadata.md5_hash = o.md5;
        metadata.size = bytes.length;
        const m = write(name + '-metadata.json', metadata);
        o.metadataPath = m.path;
        r.objects[2].content = content;
        r.objects[2].metadata = m;
        const result = read(s.capturedResult);
        result.proof.objects[2] = {
          uri: o.uri,
          generation: o.generation,
          md5: o.md5,
          sha256: o.sha256,
        };
        s.capturedResult = write(name + '-result.json', result);
        r.result = s.capturedResult;
      },
      /scan_verdict_or_gate|database_age_expired/,
    );
  for (const [name, change, expected] of [
    [
      'scanner',
      (cfg) => {
        cfg.steps.find((step) => step.id === 'scan-image-vulnerabilities').env.push('CHANGED=1');
      },
      /current_scanner_contract_changed/,
    ],
    [
      'policy',
      (cfg) => {
        const step = cfg.steps.find((step) => step.id === 'write-vulnerability-policy');
        step.args[1] = step.args[1].replace(
          /const ACCEPTED\s*=\s*(\[[\s\S]*?\]);/,
          (all, entries) =>
            'const ACCEPTED = ' +
            JSON.stringify([
              ...JSON.parse(entries),
              {
                image: 'analytics-service',
                firstParty: true,
                vulnerability: 'changed',
                package: 'changed',
                expires: '2099-01-01',
              },
            ]) +
            ';',
        );
      },
      /imported_legacy_current_policy_changed/,
    ],
  ]) {
    const x = structuredClone(c),
      cfg = require('js-yaml').load(fs.readFileSync(currentSigningConfig.path, 'utf8'));
    change(cfg);
    x.currentSigningConfig = write(name + '-current.yaml', require('js-yaml').dump(cfg));
    x.legacySigningCompatibility = write(name + '-compatibility.json', {
      ...read(c.legacySigningCompatibility),
      currentSigningConfigSHA256: x.currentSigningConfig.sha256,
    });
    assert.throws(() => importedSelection(x, x.importedSelectedProofs[0].job), expected);
  }
  const changedCompatibility = structuredClone(c);
  changedCompatibility.legacySigningCompatibility = write('wrong-core.json', {
    ...read(c.legacySigningCompatibility),
    currentValidatorSHA256: 'f'.repeat(64),
  });
  assert.throws(
    () => importedSelection(changedCompatibility, selections[0].job),
    /reviewed_legacy_signing_compatibility_binding_required/,
  );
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
  const source = cp
    .execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true })
    .trim();
  const signingBytes = cp.execFileSync(
    'git',
    ['-C', repo, 'show', source + ':cloudbuild.sign-image.yaml'],
    { windowsHide: true },
  );
  const sourceUri = 'https://github.com/accumenbridge/veyviz-mobile-app-v2.git';
  const run = {
    runId: 'native-inventory-test',
    source: { commit: source, remoteUrl: sourceUri },
    config: {
      digest: 'sha256:' + 'b'.repeat(64),
      files: [{ path: 'cloudbuild.sign-image.yaml', sha256: 'sha256:' + hash(signingBytes) }],
    },
  };
  const records = Array.from({ length: 38 }, (_, index) => ({
    key: 'image-' + index,
    imageRef: 'registry/image-' + index + '@sha256:' + 'a'.repeat(64),
    classification: 'first-party',
    originBuildId: 'origin',
    mirroredSource: 'NONE',
  }));
  const submissionDirectory = path.join(directory, 'submissions');
  fs.mkdirSync(submissionDirectory);
  const jobs = records.map((record, index) => {
    const file = path.join(submissionDirectory, record.key + '.submitted.json');
    fs.writeFileSync(file, JSON.stringify({ id: 'native-id-' + index }));
    return {
      id: 'native-id-' + index,
      key: record.key,
      record,
      originalSubmitted: { path: file, sha256: hash(fs.readFileSync(file)) },
    };
  });
  const currentSigningConfig = {
    path: path.join(repo, 'cloudbuild.sign-image.yaml'),
    sha256: hash(fs.readFileSync(path.join(repo, 'cloudbuild.sign-image.yaml'))),
  };
  const continuation = {
    project: 'veyviz-staging',
    region: 'asia-south1',
    runId: run.runId,
    sourceUri,
    originalSourceCommit: source,
    originalConfigDigest: run.config.digest,
    original: {
      run: write('run.json', run),
      manifest: write('manifest.json', { records }),
      submissionDirectory,
    },
    currentSigningConfig,
    currentSecurityPolicy: currentSigningConfig,
    effectiveRecords: records,
    jobs,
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

for (const importedType of ['Audit', 'LPR'])
  test(`imported ${importedType} selection preserves genuine run and exact custody without retry or provenance waivers`, (t) => {
    const lpr = importedType === 'LPR';
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'signing-imported-audit-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const write = (name, value) => {
      const p = path.join(directory, name);
      fs.writeFileSync(p, JSON.stringify(value));
      return { path: p, sha256: hash(fs.readFileSync(p)) };
    };
    const configPath = path.join(repo, 'cloudbuild.sign-image.yaml');
    const config = require('js-yaml').load(fs.readFileSync(configPath, 'utf8'));
    const configPin = { path: configPath, sha256: hash(fs.readFileSync(configPath)) };
    const source = lpr ? 'd148e5c8fd449c0a8f38e26d0b68541c28281135' : 'a'.repeat(40),
      digest = 'sha256:' + 'b'.repeat(64),
      releaseConfig = lpr
        ? 'sha256:efdfa6c407e05ea7c1773ad3b5bc22b6c641f787f68945c5c9a7a473442fa68e'
        : 'sha256:' + 'c'.repeat(64);
    const key = lpr ? 'lpr-service' : 'policy-audit-service',
      repository = lpr
        ? 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/lpr-service'
        : 'registry/policy-audit-service';
    const record = {
      key,
      imageRef: repository + '@' + digest,
      originBuildId: lpr ? '1edca25d-16c4-4b8e-af1f-898adde0cc1b' : 'audit-origin',
      sourceRevision: source,
      classification: 'first-party',
      mirroredSource: 'NONE',
      releaseConfigDigest: releaseConfig,
    };
    const c = {
      project: 'veyviz-staging',
      region: 'asia-south1',
      sourceUri: 'https://github.com/accumenbridge/veyviz-mobile-app-v2.git',
      runId: 'original-run',
      originalSourceCommit: 'd'.repeat(40),
      kmsKey:
        'gcpkms://projects/veyviz-staging/locations/asia-south1/keyRings/veyviz-staging-release-signing/cryptoKeys/cosign-release-signing',
      serviceAccount:
        'projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com',
      evidenceBucket: 'evidence-bucket',
      currentSigningConfig: configPin,
      acceptedSigningConfigDigests: [releaseConfig],
      submissionBudget: 0,
      newEligibleKeys: [],
      retryBuildIds: [],
      jobs: Array.from({ length: 38 }, (_, i) => ({
        id: 'original-' + i,
        context: { source: 'original', generation: 1 },
      })),
      effectiveRecords: [record, ...Array.from({ length: 37 }, (_, i) => ({ key: 'other-' + i }))],
    };
    const substitutions = {
      _IMAGE_REF: record.imageRef,
      _SOURCE_REVISION: source,
      _SOURCE_URI: c.sourceUri,
      _ORIGIN_BUILD_ID: record.originBuildId,
      _IMAGE_CLASSIFICATION: record.classification,
      _MIRRORED_SOURCE: 'NONE',
      _KMS_KEY_REF: c.kmsKey,
      _RELEASE_SERVICE_ACCOUNT: c.serviceAccount,
      _RELEASE_CONFIG_DIGEST: releaseConfig,
      _EVIDENCE_BUCKET: c.evidenceBucket,
      _EVIDENCE_PREFIX: `release-evidence/audit-run/continuations/audit-attempt/${key}`,
    };
    const job = {
      key: record.key,
      id: 'audit-signer',
      record,
      substitutions,
      signingConfigDigest: releaseConfig,
    };
    const vars = {
      ...config.substitutions,
      ...substitutions,
      PROJECT_ID: c.project,
      LOCATION: c.region,
      BUILD_ID: job.id,
    };
    const resolve = (v) =>
      typeof v === 'string'
        ? v.replace(/\$\{([A-Z_]+)\}/g, (all, key) => vars[key] ?? all)
        : Array.isArray(v)
          ? v.map(resolve)
          : v && typeof v === 'object'
            ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolve(x)]))
            : v;
    const now = new Date().toISOString();
    const terminal = {
      id: job.id,
      name: `projects/687844045024/locations/${c.region}/builds/${job.id}`,
      projectId: c.project,
      serviceAccount: c.serviceAccount,
      status: 'SUCCESS',
      startTime: now,
      options: config.options,
      substitutions: vars,
      steps: config.steps.map((s) => ({
        ...resolve(s),
        status: 'SUCCESS',
        timing: { startTime: now, endTime: now },
      })),
    };
    const origin = {
      id: record.originBuildId,
      projectId: c.project,
      name: `projects/687844045024/locations/${c.region}/builds/${record.originBuildId}`,
      status: 'SUCCESS',
      source: { connectedRepository: { revision: source } },
      substitutions: { _SOURCE_REVISION: source },
      results: { images: [{ name: repository, digest }] },
    };
    const scan = {
      descriptor: {
        name: 'grype',
        timestamp: now,
        version: 'fixture',
        configuration: {
          'only-fixed': true,
          'fail-on-severity': 'critical',
          db: {
            'auto-update': true,
            'validate-by-hash-on-start': true,
            'validate-age': true,
            'max-allowed-built-age': 432000000000000,
          },
        },
        db: {
          status: {
            valid: true,
            built: new Date(Date.now() - 86400000).toISOString(),
            from: 'https://grype.anchore.io/db?checksum=sha256:' + 'e'.repeat(64),
          },
        },
      },
      matches: [],
      source: { type: 'image', target: { userInput: repository, manifestDigest: digest } },
    };
    const provenance = {
      builder: {
        id: `https://cloudbuild.googleapis.com/projects/${c.project}/locations/${c.region}`,
      },
      buildType: 'https://cloudbuild.googleapis.com/CloudBuild/v1',
      metadata: { buildInvocationId: job.id, buildStartedOn: now },
      invocation: {
        configSource: {
          uri: c.sourceUri,
          digest: { gitCommit: source },
          entryPoint: 'cloudbuild.sign-image.yaml',
        },
        parameters: {
          imageRef: record.imageRef,
          classification: record.classification,
          originBuildId: record.originBuildId,
          mirroredSource: 'NONE',
        },
        environment: { project: c.project, region: c.region, sourceRevision: source },
      },
      materials: [
        { uri: c.sourceUri, digest: { gitCommit: source } },
        { uri: repository, digest: { sha256: digest.slice(7) } },
      ],
    };
    const object = (name, value) => {
      const content = write(name, value),
        bytes = fs.readFileSync(content.path),
        md5 = hash(bytes, 'md5');
      const metadata = write(name + '.metadata', {
        bucket: c.evidenceBucket,
        name: substitutions._EVIDENCE_PREFIX + '/' + name,
        generation: '1',
        md5_hash: md5,
        size: bytes.length,
        creation_time: now,
      });
      return {
        uri: `gs://${c.evidenceBucket}/${substitutions._EVIDENCE_PREFIX}/${name}`,
        generation: '1',
        md5,
        sha256: content.sha256,
        contentPath: content.path,
        metadataPath: metadata.path,
      };
    };
    const sourceRun = write('source-run.json', {
      runId: 'audit-run',
      sourceCommit: source,
      project: c.project,
      region: c.region,
      serviceAccount: c.serviceAccount,
    });
    const configSnapshot = write('config-snapshot.json', {
      digest: releaseConfig,
      files: [{ path: 'cloudbuild.sign-image.yaml', sha256: 'sha256:' + configPin.sha256 }],
    });
    const prior = structuredClone(c);
    prior.effectiveRecords[0] = {
      ...record,
      imageRef: repository + '@sha256:' + 'f'.repeat(64),
      sourceRevision: 'd'.repeat(40),
      originBuildId: 'previous-origin',
    };
    const priorSelection = lpr
      ? write('prior-selection.json', {
          ...prior,
          schema: 1,
          rootReviewed: true,
          submissionReady: true,
          importedSelectedProofs: [],
        })
      : undefined;
    const admission = write('root-admission.json', {
      kind: `one-native-${importedType}-signing-root-review`,
      ...(lpr ? { priorSelection } : {}),
      schemaVersion: 1,
      rootExecutorAdmissionPending: false,
      runId: 'audit-run',
      signingAttemptId: 'audit-attempt',
      record,
      sourceCommit: source,
      releaseConfigDigest: releaseConfig,
      project: c.project,
      region: c.region,
      sourceUri: c.sourceUri,
      kmsKey: c.kmsKey,
      serviceAccount: c.serviceAccount,
      evidenceBucket: c.evidenceBucket,
      buildAdmission: sourceRun,
      configSnapshot,
      signingConfig: configPin,
      postTerminalCustody: { evidencePrefix: substitutions._EVIDENCE_PREFIX },
    });
    const args = [
      '--substitutions=' +
        Object.entries(substitutions)
          .map(([k, v]) => k + '=' + v)
          .join(','),
    ];
    const selection = {
      schema: lpr ? 3 : 1,
      ...(lpr ? { priorSelection } : {}),
      key: record.key,
      job,
      admission,
      sourceRun,
      configSnapshot,
      signingConfig: configPin,
      planned: write('planned.json', {
        key: record.key,
        record,
        signingConfigDigest: releaseConfig,
        arguments: args,
      }),
      submitted: write('submitted.json', {
        key: record.key,
        id: job.id,
        record,
        signingConfigDigest: releaseConfig,
        arguments: args,
      }),
      nativeSubmit: write('native-submit.json', {
        ...terminal,
        status: 'QUEUED',
        steps: config.steps.map(resolve),
      }),
      nativeBuild: write('terminal.json', terminal),
      nativeOrigin: write('origin.json', origin),
      authenticatedProject: write('project.json', {
        projectId: c.project,
        projectNumber: '687844045024',
        lifecycleState: 'ACTIVE',
      }),
      objects: [
        object('image-sbom.cdx.json', {
          bomFormat: 'CycloneDX',
          metadata: { component: { name: repository, version: digest } },
        }),
        object('image-provenance.json', provenance),
        object('image-vulnerabilities.json', scan),
      ],
    };
    c.importedSelectedProofs = [selection];
    const original = JSON.stringify(c);
    assert.equal(importedSelection(c, job).runId, 'audit-run');
    assert.doesNotThrow(() => bindings(c, job, terminal, config));
    assert.equal(c.runId, 'original-run');
    assert.equal(c.jobs.length, 38);
    assert.equal(c.effectiveRecords.length, 38);
    assert.equal(JSON.stringify(c), original);
    for (const [name, change] of [
      [
        'pin',
        (x) => {
          x.importedSelectedProofs[0].nativeBuild.sha256 = 'f'.repeat(64);
        },
      ],
      [
        'sameDigestDifferentOrigin',
        (x) => {
          x.importedSelectedProofs[0].job.record.originBuildId = 'other-origin';
        },
      ],
      [
        'configSwap',
        (x) => {
          x.importedSelectedProofs[0].job.signingConfigDigest = 'other-config';
        },
      ],
      [
        'sourceSwap',
        (x) => {
          x.importedSelectedProofs[0].job.record.sourceRevision = 'f'.repeat(40);
        },
      ],
      [
        'jobSwap',
        (x) => {
          x.importedSelectedProofs[0].job.id = 'other-job';
        },
      ],
      [
        'unknown',
        (x) => {
          x.importedSelectedProofs[0].key = 'unknown';
        },
      ],
      [
        'duplicate',
        (x) => {
          x.importedSelectedProofs.push(x.importedSelectedProofs[0]);
        },
      ],
      [
        'originalCollision',
        (x) => {
          x.jobs[0].id = job.id;
        },
      ],
      [
        'prefix',
        (x) => {
          x.importedSelectedProofs[0].job.substitutions._EVIDENCE_PREFIX =
            'release-evidence/original-run/policy-audit-service';
        },
      ],
      [
        'retry',
        (x) => {
          x.retryBuildIds = [job.id];
        },
      ],
      [
        'eligible',
        (x) => {
          x.newEligibleKeys = [record.key];
        },
      ],
      [
        'budget',
        (x) => {
          x.submissionBudget = 1;
        },
      ],
      [
        'missingObject',
        (x) => {
          x.importedSelectedProofs[0].objects.pop();
        },
      ],
      [
        'generationSwap',
        (x) => {
          x.importedSelectedProofs[0].objects[0].generation = '2';
        },
      ],
      [
        'objectHashSwap',
        (x) => {
          x.importedSelectedProofs[0].objects[0].sha256 = 'f'.repeat(64);
        },
      ],
    ]) {
      const changed = structuredClone(c);
      change(changed);
      assert.throws(
        () => importedSelection(changed, changed.importedSelectedProofs[0].job),
        undefined,
        name,
      );
    }
    if (lpr) {
      for (const [name, mutate] of [
        [
          'current37Drift',
          (x) => {
            x.effectiveRecords[1].extra = null;
          },
        ],
        [
          'originalJobsDrift',
          (x) => {
            x.jobs[1].extra = false;
          },
        ],
        [
          'originalJobsAppend',
          (x) => {
            x.jobs.push(job);
          },
        ],
        [
          'originalManifestSwap',
          (x) => {
            x.original = { manifest: { path: 'changed' } };
          },
        ],
        [
          'missingCoverage',
          (x) => {
            x.effectiveRecords.pop();
          },
        ],
        [
          'priorPin',
          (x) => {
            x.importedSelectedProofs[0].priorSelection.sha256 = 'f'.repeat(64);
          },
        ],
        [
          'retainedConfigDrop',
          (x) => {
            x.acceptedSigningConfigDigests = [];
          },
        ],
      ]) {
        const changed = structuredClone(c);
        mutate(changed);
        assert.throws(
          () => importedSelection(changed, changed.importedSelectedProofs[0].job),
          undefined,
          name,
        );
      }
      const reordered = structuredClone(c);
      reordered.jobs[0].context = { generation: 1, source: 'original' };
      assert.doesNotThrow(() =>
        importedSelection(reordered, reordered.importedSelectedProofs[0].job),
      );
    }
    for (const [name, field, change] of [
      [
        'runSwap',
        'sourceRun',
        (x) => {
          x.runId = 'another-run';
        },
      ],
      [
        'nonSuccess',
        'nativeBuild',
        (x) => {
          x.status = 'FAILURE';
        },
      ],
      [
        'incompleteSteps',
        'nativeBuild',
        (x) => {
          x.steps[0].status = 'QUEUED';
        },
      ],
      [
        'submitStep',
        'nativeSubmit',
        (x) => {
          x.steps[0].args = ['changed'];
        },
      ],
      [
        'originSource',
        'nativeOrigin',
        (x) => {
          x.source.connectedRepository.revision = 'wrong';
        },
      ],
    ]) {
      const changed = structuredClone(c),
        s = changed.importedSelectedProofs[0],
        value = JSON.parse(fs.readFileSync(s[field].path));
      change(value);
      s[field] = write(name + '.json', value);
      assert.throws(() => importedSelection(changed, s.job), undefined, name);
    }
    for (const [name, change] of [
      [
        'critical',
        (x) => {
          x.matches = [{ vulnerability: { severity: 'Critical' } }];
        },
      ],
      [
        'expired',
        (x) => {
          x.descriptor.db.status.built = new Date(Date.now() - 6 * 86400000).toISOString();
        },
      ],
    ]) {
      const changed = structuredClone(c),
        s = changed.importedSelectedProofs[0],
        value = structuredClone(scan);
      change(value);
      s.objects[2] = object('image-vulnerabilities.json', value);
      assert.throws(
        () => importedSelection(changed, s.job),
        /scan_verdict_or_gate|database_age_expired/,
        name,
      );
    }
    if (lpr) {
      object('image-vulnerabilities.json', scan);
      const predecessor = structuredClone(c);
      Object.assign(predecessor, {
        schema: 1,
        rootReviewed: true,
        submissionReady: true,
        original: { manifest: { path: 'immutable-original' } },
      });
      const retainedKeys = [
        'policy-audit-service',
        'analytics-service',
        'api-gateway',
        'device-identity-service',
      ];
      const retainedIds = [
        'audit-retained',
        '4e5bdc3a-e96d-46a4-b509-3c3de0cb7671',
        'a630d0e2-939b-418f-a449-49142d9d6e67',
        '09823090-ec6d-4f80-a2d3-9ef47e160928',
      ];
      const retained = retainedKeys.map((key, i) => {
        const record = { key, imageRef: 'registry/' + key + '@sha256:' + 'a'.repeat(64) };
        predecessor.effectiveRecords[i + 1] = record;
        return {
          schema: i ? 2 : 1,
          key,
          job: { key, id: retainedIds[i], record },
          immutableCustody: { value: i, blank: '', nullable: null },
        };
      });
      predecessor.effectiveRecords[5] = {
        key: 'web',
        imageRef: 'registry/web@sha256:' + 'f'.repeat(64),
      };
      predecessor.effectiveRecords[6] = {
        key: 'reports-service',
        imageRef: 'registry/reports-service@sha256:' + 'f'.repeat(64),
      };
      const old = JSON.parse(fs.readFileSync(selection.priorSelection.path));
      Object.assign(old, {
        original: predecessor.original,
        effectiveRecords: structuredClone(predecessor.effectiveRecords),
        importedSelectedProofs: retained,
      });
      old.effectiveRecords[0] = prior.effectiveRecords[0];
      const oldPin = write('candidate-old-lpr-prior.json', old),
        p = JSON.parse(fs.readFileSync(selection.admission.path));
      p.priorSelection = oldPin;
      predecessor.importedSelectedProofs = [
        ...retained,
        {
          ...structuredClone(selection),
          priorSelection: oldPin,
          admission: write('candidate-retained-lpr-admission.json', p),
        },
      ];
      const final = structuredClone(predecessor);
      const newSelections = ['web', 'reports-service'].map((key) => {
        const replace = (value) =>
          JSON.stringify(value)
            .replaceAll('lpr-service', key)
            .replaceAll(source, 'a'.repeat(40))
            .replaceAll('audit-signer', key + '-signer')
            .replaceAll(record.originBuildId, 'joint-web-reports-origin')
            .replaceAll(
              'one-native-LPR-signing-root-review',
              'one-native-selected-candidate-signing-root-review',
            );
        const s = JSON.parse(replace(selection));
        s.schema = 4;
        delete s.priorSelection;
        for (const field of [
          'admission',
          'sourceRun',
          'configSnapshot',
          'planned',
          'submitted',
          'nativeSubmit',
          'nativeBuild',
          'nativeOrigin',
          'authenticatedProject',
        ]) {
          const value = JSON.parse(replace(JSON.parse(fs.readFileSync(selection[field].path))));
          if (field === 'admission') delete value.priorSelection;
          s[field] = write('candidate-' + key + '-' + field + '.json', value);
        }
        s.admission = write('candidate-' + key + '-root-bound.json', {
          ...JSON.parse(fs.readFileSync(s.admission.path)),
          buildAdmission: s.sourceRun,
          configSnapshot: s.configSnapshot,
          signingConfig: s.signingConfig,
        });
        s.objects = selection.objects.map((o, i) => {
          const content = write(
            'candidate-' + key + '-object' + i + '.json',
            JSON.parse(replace(JSON.parse(fs.readFileSync(o.contentPath)))),
          );
          const bytes = fs.readFileSync(content.path),
            metadata = JSON.parse(replace(JSON.parse(fs.readFileSync(o.metadataPath))));
          metadata.md5_hash = hash(bytes, 'md5');
          metadata.size = bytes.length;
          const pin = write('candidate-' + key + '-metadata' + i + '.json', metadata);
          return {
            ...JSON.parse(replace(o)),
            contentPath: content.path,
            metadataPath: pin.path,
            md5: metadata.md5_hash,
            sha256: content.sha256,
          };
        });
        final.effectiveRecords[final.effectiveRecords.findIndex((r) => r.key === key)] =
          s.job.record;
        return s;
      });
      final.importedSelectedProofs.push(...newSelections);
      const manifest = {
        schema: 1,
        kind: 'three-native-selected-candidate-root-review',
        rootReviewed: true,
        submissionBudget: 0,
        predecessor: write('candidate-predecessor.json', predecessor),
        selected: [final.importedSelectedProofs.find((s) => s.schema === 3), ...newSelections],
      };
      final.finalCandidate = write('final-candidate.json', manifest);
      for (const s of manifest.selected)
        assert.equal(importedSelection(final, s.job).runId, 'audit-run');
      for (const [name, change] of [
        [
          'noManifest',
          (x) => {
            delete x.finalCandidate;
          },
        ],
        [
          'manifestPin',
          (x) => {
            x.finalCandidate.sha256 = 'f'.repeat(64);
          },
        ],
        [
          'current35',
          (x) => {
            x.effectiveRecords[7].extra = null;
          },
        ],
        [
          'original38',
          (x) => {
            x.jobs[0].extra = false;
          },
        ],
        [
          'retainedLpr',
          (x) => {
            x.importedSelectedProofs.find((s) => s.schema === 3).job.id = 'replaced-lpr';
          },
        ],
        [
          'retainedImport',
          (x) => {
            x.importedSelectedProofs[0].immutableCustody.blank = null;
          },
        ],
        [
          'duplicate',
          (x) => {
            x.importedSelectedProofs.push(x.importedSelectedProofs[5]);
          },
        ],
        [
          'retry',
          (x) => {
            x.retryBuildIds = ['web-signer'];
          },
        ],
        [
          'budget',
          (x) => {
            x.submissionBudget = 1;
          },
        ],
      ]) {
        const x = structuredClone(final);
        change(x);
        assert.throws(() => importedSelection(x, x.importedSelectedProofs[5].job), undefined, name);
      }
      for (const [name, mutate] of [
        [
          'extraKey',
          (m) => {
            m.selected.push(m.selected[0]);
          },
        ],
        [
          'wrongKey',
          (m) => {
            m.selected[1].key = 'unknown';
          },
        ],
        [
          'rootPending',
          (m) => {
            m.rootReviewed = false;
          },
        ],
        [
          'predecessorPin',
          (m) => {
            m.predecessor.sha256 = 'f'.repeat(64);
          },
        ],
      ]) {
        const x = structuredClone(final),
          m = structuredClone(manifest);
        mutate(m);
        x.finalCandidate = write('candidate-refusal-' + name + '.json', m);
        assert.throws(() => importedSelection(x, x.importedSelectedProofs[5].job), undefined, name);
      }
      for (const [name, field, mutate] of [
        [
          'nativePin',
          'nativeBuild',
          (s) => {
            s.nativeBuild.sha256 = 'f'.repeat(64);
          },
        ],
        [
          'source',
          'job',
          (s) => {
            s.job.record.sourceRevision = 'e'.repeat(40);
          },
        ],
        [
          'config',
          'job',
          (s) => {
            s.job.signingConfigDigest = 'sha256:' + 'e'.repeat(64);
          },
        ],
        [
          'generation',
          'objects',
          (s) => {
            s.objects[0].generation = '2';
          },
        ],
        [
          'critical',
          'objects',
          (s) => {
            const v = JSON.parse(fs.readFileSync(s.objects[2].contentPath));
            v.matches = [{ vulnerability: { severity: 'Critical' } }];
            const p = write('candidate-critical.json', v),
              bytes = fs.readFileSync(p.path),
              m = JSON.parse(fs.readFileSync(s.objects[2].metadataPath));
            m.md5_hash = hash(bytes, 'md5');
            m.size = bytes.length;
            s.objects[2] = {
              ...s.objects[2],
              contentPath: p.path,
              sha256: p.sha256,
              md5: m.md5_hash,
              metadataPath: write('candidate-critical-metadata.json', m).path,
            };
          },
        ],
      ]) {
        const x = structuredClone(final),
          s = x.importedSelectedProofs[5];
        mutate(s);
        const m = structuredClone(manifest);
        m.selected[1] = s;
        x.finalCandidate = write('candidate-native-refusal-' + name + '.json', m);
        if (field === 'job')
          x.effectiveRecords[x.effectiveRecords.findIndex((r) => r.key === s.key)] = s.job.record;
        assert.throws(() => importedSelection(x, s.job), undefined, name);
      }
      const completedPrior = structuredClone(final);
      completedPrior.effectiveRecords[7] = {
        key: 'iam-service',
        imageRef: 'registry/iam-service@sha256:' + 'f'.repeat(64),
      };
      const oldLpr = JSON.parse(fs.readFileSync(oldPin.path));
      oldLpr.effectiveRecords[7] = completedPrior.effectiveRecords[7];
      const updatedOldPin = write('iam-predecessor-old-lpr.json', oldLpr);
      const priorLpr = completedPrior.importedSelectedProofs.find((s) => s.schema === 3);
      priorLpr.priorSelection = updatedOldPin;
      priorLpr.admission = write('iam-predecessor-lpr-admission.json', {
        ...JSON.parse(fs.readFileSync(priorLpr.admission.path)),
        priorSelection: updatedOldPin,
      });
      const updatedPredecessor = JSON.parse(fs.readFileSync(manifest.predecessor.path));
      updatedPredecessor.effectiveRecords[7] = completedPrior.effectiveRecords[7];
      updatedPredecessor.importedSelectedProofs[4] = priorLpr;
      const threeManifest = {
        ...manifest,
        predecessor: write('iam-predecessor-five-imports.json', updatedPredecessor),
        selected: [priorLpr, ...newSelections],
      };
      completedPrior.finalCandidate = write('iam-predecessor-three-manifest.json', threeManifest);
      const predecessorPin = write('iam-predecessor-completed-continuation.json', completedPrior);
      const selectedJobs = completedPrior.effectiveRecords.map((r, i) => ({
        key: r.key,
        job: completedPrior.importedSelectedProofs.find((s) => s.key === r.key)?.job ?? {
          key: r.key,
          id: 'qualified-old-' + i,
          record: r,
          signingConfigDigest: releaseConfig,
        },
      }));
      const selectedPlan = write('iam-predecessor-selected38.json', {
        packet: predecessorPin,
        selectedRecords: completedPrior.effectiveRecords,
        selected: selectedJobs,
      });
      const completion = {
        kind: 'actual-current-canonical-authenticated-admission-and-selected-proof38',
        request: predecessorPin,
        selectedPlan,
        completed: true,
        admissionPassed: true,
        selectedProofsPassed: 38,
        failure: null,
        readOnly: true,
        submissionBudget: 0,
        newCloudJobs: 0,
        newScans: 0,
        retries: 0,
        remoteWrites: 0,
        selectedProofs: selectedJobs.map(({ key, job }, i) => ({
          key,
          jobId: job.id,
          passed: true,
          report: write('iam-predecessor-proof-' + i + '.json', {
            mode: 'Proof',
            authenticatedReadOnly: true,
            allAdmitted: true,
            results: [
              {
                admitted: true,
                nativeProofEligible: true,
                id: job.id,
                proof: {
                  imageRef: job.record.imageRef,
                  originBuildId: job.record.originBuildId,
                  signingConfigDigest: job.signingConfigDigest,
                },
              },
            ],
          }),
        })),
      };
      const iamConfig = 'sha256:dfef36d77e7dd80d13dd544b0d620901db824dfeca92b9c60c18c077ad364e9e';
      const replaceIam = (value) =>
        JSON.stringify(value)
          .replaceAll('lpr-service', 'iam-service')
          .replaceAll(source, '870cd5bf5a05a77c23a130f42edde2c62bcd5f67')
          .replaceAll(record.originBuildId, '00b0e5b9-e9fe-4388-b3f8-ee2a227b4dec')
          .replaceAll('audit-signer', 'iam-signer')
          .replaceAll(releaseConfig, iamConfig)
          .replaceAll(
            'one-native-LPR-signing-root-review',
            'one-native-selected-candidate-signing-root-review',
          );
      const iam = JSON.parse(replaceIam(selection));
      iam.schema = 5;
      delete iam.priorSelection;
      for (const field of [
        'admission',
        'sourceRun',
        'configSnapshot',
        'planned',
        'submitted',
        'nativeSubmit',
        'nativeBuild',
        'nativeOrigin',
        'authenticatedProject',
      ]) {
        const value = JSON.parse(replaceIam(JSON.parse(fs.readFileSync(selection[field].path))));
        if (field === 'admission') {
          delete value.priorSelection;
          value.importedSelectionSchema = 5;
          value.submissionBudget = 1;
        }
        iam[field] = write('iam-' + field + '.json', value);
      }
      iam.admission = write('iam-root-bound.json', {
        ...JSON.parse(fs.readFileSync(iam.admission.path)),
        buildAdmission: iam.sourceRun,
        configSnapshot: iam.configSnapshot,
        signingConfig: iam.signingConfig,
      });
      iam.objects = selection.objects.map((o, i) => {
        const content = write(
            'iam-object-' + i + '.json',
            JSON.parse(replaceIam(JSON.parse(fs.readFileSync(o.contentPath)))),
          ),
          bytes = fs.readFileSync(content.path);
        const metadata = JSON.parse(replaceIam(JSON.parse(fs.readFileSync(o.metadataPath))));
        metadata.md5_hash = hash(bytes, 'md5');
        metadata.size = bytes.length;
        return {
          ...JSON.parse(replaceIam(o)),
          contentPath: content.path,
          metadataPath: write('iam-metadata-' + i + '.json', metadata).path,
          md5: metadata.md5_hash,
          sha256: content.sha256,
        };
      });
      const successor = structuredClone(completedPrior);
      successor.effectiveRecords[7] = iam.job.record;
      successor.importedSelectedProofs.push(iam);
      successor.acceptedSigningConfigDigests.push(iamConfig);
      const fourManifest = {
        schema: 2,
        kind: 'four-native-selected-candidate-root-review',
        rootReviewed: true,
        submissionBudget: 0,
        predecessor: predecessorPin,
        predecessorProof: write('iam-predecessor-complete38.json', completion),
        selected: [...threeManifest.selected, iam],
      };
      successor.finalCandidate = write('iam-four-manifest.json', fourManifest);
      for (const s of fourManifest.selected)
        assert.equal(importedSelection(successor, s.job).runId, 'audit-run');
      const auditSource = '53a72655beb41c7de64c52e8eaa9e12e93a9e23b',
        auditConfig = 'sha256:7a8572ac780ebce7a04a2277b4e870bf76ae40752f5e24cb13a1eb29d3e47bc3';
      const replaceAudit = (value) =>
        JSON.stringify(value)
          .replaceAll('lpr-service', 'policy-audit-service')
          .replaceAll(source, auditSource)
          .replaceAll(record.originBuildId, 'e49c603d-fe0b-41d4-ad35-ba417b3c496c')
          .replaceAll('audit-signer', 'new-audit-signer')
          .replaceAll(releaseConfig, auditConfig)
          .replaceAll(
            record.imageRef.split('@')[1].slice(7),
            'cd8451928118cd3d698b192d08cc660d12c3639b8d2b380d118ee3946b5887c6',
          )
          .replaceAll('one-native-LPR-signing-root-review', 'one-native-Audit-signing-root-review');
      const audit = JSON.parse(replaceAudit(selection));
      audit.schema = 1;
      delete audit.priorSelection;
      for (const field of [
        'admission',
        'sourceRun',
        'configSnapshot',
        'planned',
        'submitted',
        'nativeSubmit',
        'nativeBuild',
        'nativeOrigin',
        'authenticatedProject',
      ]) {
        const value = JSON.parse(replaceAudit(JSON.parse(fs.readFileSync(selection[field].path))));
        if (field === 'admission') {
          delete value.priorSelection;
          value.importedSelectionSchema = 1;
          value.submissionBudget = 1;
        }
        audit[field] = write('audit-successor-' + field + '.json', value);
      }
      audit.admission = write('audit-successor-root-bound.json', {
        ...JSON.parse(fs.readFileSync(audit.admission.path)),
        buildAdmission: audit.sourceRun,
        configSnapshot: audit.configSnapshot,
        signingConfig: audit.signingConfig,
      });
      audit.objects = selection.objects.map((o, i) => {
        const content = write(
            'audit-successor-object-' + i + '.json',
            JSON.parse(replaceAudit(JSON.parse(fs.readFileSync(o.contentPath)))),
          ),
          bytes = fs.readFileSync(content.path);
        const metadata = JSON.parse(replaceAudit(JSON.parse(fs.readFileSync(o.metadataPath))));
        metadata.md5_hash = hash(bytes, 'md5');
        metadata.size = bytes.length;
        return {
          ...JSON.parse(replaceAudit(o)),
          contentPath: content.path,
          metadataPath: write('audit-successor-metadata-' + i + '.json', metadata).path,
          md5: metadata.md5_hash,
          sha256: content.sha256,
        };
      });
      const fourPin = write('audit-qualified-four-predecessor.json', successor);
      const fourJobs = successor.effectiveRecords.map((r, i) => ({
        key: r.key,
        job: successor.importedSelectedProofs.find((s) => s.key === r.key)?.job ?? {
          key: r.key,
          id: 'qualified-four-' + i,
          record: r,
          signingConfigDigest: releaseConfig,
        },
      }));
      const fourCompletion = {
        ...completion,
        request: fourPin,
        selectedPlan: write('audit-four-selected38.json', {
          packet: fourPin,
          selectedRecords: successor.effectiveRecords,
          selected: fourJobs,
        }),
        selectedProofs: fourJobs.map(({ key, job }, i) => ({
          key,
          jobId: job.id,
          passed: true,
          report: write('audit-four-proof-' + i + '.json', {
            mode: 'Proof',
            authenticatedReadOnly: true,
            allAdmitted: true,
            results: [
              {
                admitted: true,
                nativeProofEligible: true,
                id: job.id,
                proof: {
                  imageRef: job.record.imageRef,
                  originBuildId: job.record.originBuildId,
                  signingConfigDigest: job.signingConfigDigest,
                },
              },
            ],
          }),
        })),
      };
      const auditSuccessor = structuredClone(successor);
      const auditIndex = auditSuccessor.importedSelectedProofs.findIndex(
        (s) => s.key === 'policy-audit-service',
      );
      auditSuccessor.importedSelectedProofs[auditIndex] = audit;
      auditSuccessor.effectiveRecords = auditSuccessor.effectiveRecords.map((r) =>
        r.key === 'policy-audit-service' ? audit.job.record : r,
      );
      auditSuccessor.acceptedSigningConfigDigests.push(auditConfig);
      const fiveManifest = {
        schema: 3,
        kind: 'five-native-selected-candidate-root-review',
        rootReviewed: true,
        submissionBudget: 0,
        predecessor: fourPin,
        predecessorProof: write('audit-four-complete38.json', fourCompletion),
        selected: [...fourManifest.selected, audit],
      };
      auditSuccessor.finalCandidate = write('audit-five-manifest.json', fiveManifest);
      for (const selected of fiveManifest.selected)
        assert.equal(importedSelection(auditSuccessor, selected.job).runId, 'audit-run');
      // Schema4/6 fixtures are component-only; actual tuple comes exclusively from reviewed native build/signing.
      const nextSource = '6'.repeat(40),
        nextConfig = 'sha256:' + '6'.repeat(64),
        nextOrigin = '00000000-0000-4000-8000-000000000006',
        nextDigest = '6'.repeat(64);
      const replaceNextIam = (value) =>
        JSON.stringify(value)
          .replaceAll(iam.job.record.sourceRevision, nextSource)
          .replaceAll(iamConfig, nextConfig)
          .replaceAll(iam.job.record.originBuildId, nextOrigin)
          .replaceAll('iam-signer', 'next-iam-signer')
          .replaceAll(iam.job.record.imageRef.split('@sha256:')[1], nextDigest);
      const nextIam = JSON.parse(replaceNextIam(iam));
      nextIam.schema = 6;
      for (const field of [
        'admission',
        'sourceRun',
        'configSnapshot',
        'planned',
        'submitted',
        'nativeSubmit',
        'nativeBuild',
        'nativeOrigin',
        'authenticatedProject',
      ]) {
        const value = JSON.parse(replaceNextIam(JSON.parse(fs.readFileSync(iam[field].path))));
        if (field === 'admission') value.importedSelectionSchema = 6;
        nextIam[field] = write('iam-successor-' + field + '.json', value);
      }
      nextIam.admission = write('iam-successor-bound-root.json', {
        ...JSON.parse(fs.readFileSync(nextIam.admission.path)),
        buildAdmission: nextIam.sourceRun,
        configSnapshot: nextIam.configSnapshot,
        signingConfig: nextIam.signingConfig,
      });
      nextIam.objects = iam.objects.map((o, i) => {
        const content = write(
            'iam-successor-object-' + i + '.json',
            JSON.parse(replaceNextIam(JSON.parse(fs.readFileSync(o.contentPath)))),
          ),
          bytes = fs.readFileSync(content.path);
        const metadata = JSON.parse(replaceNextIam(JSON.parse(fs.readFileSync(o.metadataPath))));
        metadata.md5_hash = hash(bytes, 'md5');
        metadata.size = bytes.length;
        return {
          ...JSON.parse(replaceNextIam(o)),
          contentPath: content.path,
          metadataPath: write('iam-successor-metadata-' + i + '.json', metadata).path,
          md5: metadata.md5_hash,
          sha256: content.sha256,
        };
      });
      const fivePin = write('iam-successor-completed-five.json', auditSuccessor);
      const fiveJobs = auditSuccessor.effectiveRecords.map((r, i) => ({
        key: r.key,
        job: auditSuccessor.importedSelectedProofs.find((s) => s.key === r.key)?.job ?? {
          key: r.key,
          id: 'qualified-five-' + i,
          record: r,
          signingConfigDigest: releaseConfig,
        },
      }));
      const fiveCompletion = {
        ...completion,
        request: fivePin,
        selectedPlan: write('iam-successor-five-selected38.json', {
          packet: fivePin,
          selectedRecords: auditSuccessor.effectiveRecords,
          selected: fiveJobs,
        }),
        selectedProofs: fiveJobs.map(({ key, job }, i) => ({
          key,
          jobId: job.id,
          passed: true,
          report: write('iam-successor-five-proof-' + i + '.json', {
            schema: 1,
            mode: 'Proof',
            authenticatedReadOnly: true,
            allAdmitted: true,
            results: [
              {
                admitted: true,
                nativeProofEligible: true,
                id: job.id,
                proof: {
                  imageRef: job.record.imageRef,
                  originBuildId: job.record.originBuildId,
                  signingConfigDigest: job.signingConfigDigest,
                },
              },
            ],
          }),
        })),
      };
      const next = structuredClone(auditSuccessor),
        iamIndex = next.importedSelectedProofs.findIndex((s) => s.key === 'iam-service');
      next.importedSelectedProofs[iamIndex] = nextIam;
      next.effectiveRecords = next.effectiveRecords.map((r) =>
        r.key === 'iam-service' ? nextIam.job.record : r,
      );
      next.acceptedSigningConfigDigests.push(nextConfig);
      const nextManifest = {
        schema: 4,
        kind: 'five-native-IAM-successor-root-review',
        rootReviewed: true,
        submissionBudget: 0,
        predecessor: fivePin,
        predecessorProof: write('iam-successor-complete38.json', fiveCompletion),
        iamSuccessor: {
          sourceCommit: nextSource,
          releaseConfigDigest: nextConfig,
          originBuildId: nextOrigin,
          imageRef: nextIam.job.record.imageRef,
        },
        selected: fiveManifest.selected.map((s) => (s.key === 'iam-service' ? nextIam : s)),
      };
      next.finalCandidate = write('iam-successor-manifest.json', nextManifest);
      for (const selected of nextManifest.selected)
        assert.equal(importedSelection(next, selected.job).runId, 'audit-run');
      for (const [name, change] of [
        [
          'source',
          (m) => {
            m.iamSuccessor.sourceCommit = '7'.repeat(40);
          },
        ],
        [
          'config',
          (m) => {
            m.iamSuccessor.releaseConfigDigest = 'sha256:' + '7'.repeat(64);
          },
        ],
        [
          'origin',
          (m) => {
            m.iamSuccessor.originBuildId = '00000000-0000-4000-8000-000000000007';
          },
        ],
        [
          'digest',
          (m) => {
            m.iamSuccessor.imageRef = m.iamSuccessor.imageRef.replace(nextDigest, '7'.repeat(64));
          },
        ],
        [
          'extraAuthority',
          (m) => {
            m.iamSuccessor.extra = true;
          },
        ],
        [
          'duplicateSelectedIam',
          (m) => {
            m.selected.push(nextIam);
          },
        ],
        [
          'oldSelectedIam',
          (m) => {
            m.selected = m.selected.map((s) => (s.key === 'iam-service' ? iam : s));
          },
        ],
        [
          'incomplete38',
          (m) => {
            m.predecessorProof = write('iam-successor-incomplete.json', {
              ...fiveCompletion,
              selectedProofsPassed: 37,
            });
          },
        ],
        [
          'missingOldIam',
          (m) => {
            const p = structuredClone(auditSuccessor);
            p.importedSelectedProofs = p.importedSelectedProofs.filter(
              (s) => s.key !== 'iam-service',
            );
            m.predecessor = write('iam-successor-missing-old.json', p);
          },
        ],
      ]) {
        const x = structuredClone(next),
          m = structuredClone(nextManifest);
        change(m);
        x.finalCandidate = write('iam-successor-refusal-' + name + '.json', m);
        assert.throws(
          () => importedSelection(x, x.importedSelectedProofs[iamIndex].job),
          undefined,
          name,
        );
      }
      for (const [name, change] of [
        [
          'duplicateIam',
          (x) => {
            x.importedSelectedProofs.push(x.importedSelectedProofs[iamIndex]);
          },
        ],
        [
          'oldEffectiveIam',
          (x) => {
            x.effectiveRecords = x.effectiveRecords.map((r) =>
              r.key === 'iam-service' ? iam.job.record : r,
            );
          },
        ],
        [
          'changedAudit',
          (x) => {
            x.effectiveRecords = x.effectiveRecords.map((r) =>
              r.key === 'policy-audit-service' ? { ...r, extra: true } : r,
            );
          },
        ],
        [
          'otherRecord',
          (x) => {
            x.effectiveRecords[8].extra = null;
          },
        ],
        [
          'otherImport',
          (x) => {
            x.importedSelectedProofs[0].extra = null;
          },
        ],
        [
          'original38',
          (x) => {
            x.jobs.pop();
          },
        ],
        [
          'nativePin',
          (x) => {
            x.importedSelectedProofs[iamIndex].nativeBuild.sha256 = 'f'.repeat(64);
          },
        ],
      ]) {
        const x = structuredClone(next);
        change(x);
        assert.throws(
          () => importedSelection(x, x.importedSelectedProofs[iamIndex].job),
          undefined,
          name,
        );
      }
      for (const [name, change] of [
        [
          'jobSource',
          (s) => {
            s.job.record.sourceRevision = '7'.repeat(40);
          },
        ],
        [
          'jobConfig',
          (s) => {
            s.job.signingConfigDigest = 'sha256:' + '7'.repeat(64);
          },
        ],
        [
          'jobOrigin',
          (s) => {
            s.job.record.originBuildId = '00000000-0000-4000-8000-000000000007';
          },
        ],
        [
          'jobDigest',
          (s) => {
            s.job.record.imageRef = s.job.record.imageRef.replace(nextDigest, '7'.repeat(64));
          },
        ],
      ]) {
        const x = structuredClone(next),
          selected = x.importedSelectedProofs[iamIndex];
        change(selected);
        x.effectiveRecords = x.effectiveRecords.map((r) =>
          r.key === 'iam-service' ? selected.job.record : r,
        );
        const m = structuredClone(nextManifest);
        m.selected = m.selected.map((s) => (s.key === 'iam-service' ? selected : s));
        x.finalCandidate = write('iam-successor-job-refusal-' + name + '.json', m);
        assert.throws(() => importedSelection(x, selected.job), undefined, name);
      }
      assert.equal(JSON.parse(fs.readFileSync(fourPin.path)).importedSelectedProofs.length, 8);
      for (const [name, change] of [
        [
          'oldFour',
          (x) => {
            x.finalCandidate = successor.finalCandidate;
          },
        ],
        [
          'current37',
          (x) => {
            x.effectiveRecords[8].extra = null;
          },
        ],
        [
          'retainedIam',
          (x) => {
            x.importedSelectedProofs[7].job.record.extra = false;
          },
        ],
        [
          'original38',
          (x) => {
            x.jobs[0].context.generation = '1';
          },
        ],
        [
          'oldAuditAppended',
          (x) => {
            x.importedSelectedProofs.push(successor.importedSelectedProofs[0]);
          },
        ],
        [
          'retry',
          (x) => {
            x.retryBuildIds = ['new-audit-signer'];
          },
        ],
        [
          'budget',
          (x) => {
            x.submissionBudget = 1;
          },
        ],
      ]) {
        const x = structuredClone(auditSuccessor);
        change(x);
        assert.throws(
          () => importedSelection(x, x.importedSelectedProofs[auditIndex].job),
          undefined,
          'audit-' + name,
        );
      }
      for (const [name, change] of [
        [
          'fiveExtra',
          (m) => {
            m.selected.push(m.selected[0]);
          },
        ],
        [
          'fourInsteadOfFive',
          (m) => {
            m.selected.pop();
          },
        ],
        [
          'predecessorPin',
          (m) => {
            m.predecessor.sha256 = 'f'.repeat(64);
          },
        ],
        [
          'completionPin',
          (m) => {
            m.predecessorProof.sha256 = 'f'.repeat(64);
          },
        ],
        [
          'incomplete',
          (m) => {
            m.predecessorProof = write('audit-incomplete.json', {
              ...fourCompletion,
              selectedProofsPassed: 37,
            });
          },
        ],
        [
          'reportJob',
          (m) => {
            const proof = structuredClone(fourCompletion);
            proof.selectedProofs[0].jobId = 'other-job';
            m.predecessorProof = write('audit-report-job.json', proof);
          },
        ],
      ]) {
        const x = structuredClone(auditSuccessor),
          m = structuredClone(fiveManifest);
        change(m);
        x.finalCandidate = write('audit-manifest-refusal-' + name + '.json', m);
        assert.throws(
          () => importedSelection(x, x.importedSelectedProofs[auditIndex].job),
          undefined,
          name,
        );
      }
      for (const [name, mutate] of [
        [
          'source',
          (s) => {
            s.job.record.sourceRevision = 'e'.repeat(40);
          },
        ],
        [
          'config',
          (s) => {
            s.job.signingConfigDigest = 'sha256:' + 'e'.repeat(64);
          },
        ],
        [
          'origin',
          (s) => {
            s.job.record.originBuildId = 'other-origin';
          },
        ],
        [
          'nativePin',
          (s) => {
            s.nativeBuild.sha256 = 'f'.repeat(64);
          },
        ],
        [
          'generation',
          (s) => {
            s.objects[0].generation = '2';
          },
        ],
        [
          'missingObject',
          (s) => {
            s.objects.pop();
          },
        ],
        [
          'critical',
          (s) => {
            const v = JSON.parse(fs.readFileSync(s.objects[2].contentPath));
            v.matches = [{ vulnerability: { severity: 'Critical' } }];
            const content = write('audit-critical.json', v),
              bytes = fs.readFileSync(content.path),
              metadata = JSON.parse(fs.readFileSync(s.objects[2].metadataPath));
            metadata.md5_hash = hash(bytes, 'md5');
            metadata.size = bytes.length;
            s.objects[2] = {
              ...s.objects[2],
              contentPath: content.path,
              sha256: content.sha256,
              md5: metadata.md5_hash,
              metadataPath: write('audit-critical-metadata.json', metadata).path,
            };
          },
        ],
      ]) {
        const x = structuredClone(auditSuccessor),
          selected = x.importedSelectedProofs[auditIndex];
        mutate(selected);
        x.effectiveRecords = x.effectiveRecords.map((r) =>
          r.key === 'policy-audit-service' ? selected.job.record : r,
        );
        const m = structuredClone(fiveManifest);
        m.selected[4] = selected;
        x.finalCandidate = write('audit-native-refusal-' + name + '.json', m);
        assert.throws(() => importedSelection(x, selected.job), undefined, name);
      }
      for (const [name, change] of [
        [
          'noFourManifest',
          (x) => {
            x.finalCandidate = completedPrior.finalCandidate;
          },
        ],
        [
          'current37Null',
          (x) => {
            x.effectiveRecords[8].extra = null;
          },
        ],
        [
          'retainedWeb',
          (x) => {
            x.importedSelectedProofs[5].job.record.extra = false;
          },
        ],
        [
          'original38',
          (x) => {
            x.jobs[0].context.generation = '1';
          },
        ],
        [
          'prior7',
          (x) => {
            x.importedSelectedProofs[0].immutableCustody.blank = null;
          },
        ],
        [
          'duplicate',
          (x) => {
            x.importedSelectedProofs.push(x.importedSelectedProofs[7]);
          },
        ],
        [
          'budget',
          (x) => {
            x.submissionBudget = 1;
          },
        ],
        [
          'retry',
          (x) => {
            x.retryBuildIds = ['iam-signer'];
          },
        ],
        [
          'eligible',
          (x) => {
            x.newEligibleKeys = ['iam-service'];
          },
        ],
      ]) {
        const x = structuredClone(successor);
        change(x);
        assert.throws(
          () => importedSelection(x, x.importedSelectedProofs[7].job),
          undefined,
          'iam-' + name,
        );
      }
      for (const [name, change] of [
        [
          'fourExtra',
          (m) => {
            m.selected.push(m.selected[0]);
          },
        ],
        [
          'fourWrongKey',
          (m) => {
            m.selected[3].key = 'unknown';
          },
        ],
        [
          'predecessorPin',
          (m) => {
            m.predecessor.sha256 = 'f'.repeat(64);
          },
        ],
        [
          'completionPin',
          (m) => {
            m.predecessorProof.sha256 = 'f'.repeat(64);
          },
        ],
        [
          'incomplete',
          (m) => {
            m.predecessorProof = write('iam-incomplete.json', {
              ...completion,
              selectedProofsPassed: 37,
            });
          },
        ],
        [
          'reportPin',
          (m) => {
            const proof = structuredClone(completion);
            proof.selectedProofs[0].report.sha256 = 'f'.repeat(64);
            m.predecessorProof = write('iam-report-pin.json', proof);
          },
        ],
        [
          'reportJob',
          (m) => {
            const proof = structuredClone(completion);
            proof.selectedProofs[0].jobId = 'other-job';
            m.predecessorProof = write('iam-report-job.json', proof);
          },
        ],
      ]) {
        const x = structuredClone(successor),
          m = structuredClone(fourManifest);
        change(m);
        x.finalCandidate = write('iam-manifest-refusal-' + name + '.json', m);
        assert.throws(() => importedSelection(x, x.importedSelectedProofs[7].job), undefined, name);
      }
      for (const [name, mutate] of [
        [
          'source',
          (s) => {
            s.job.record.sourceRevision = 'e'.repeat(40);
          },
        ],
        [
          'config',
          (s) => {
            s.job.signingConfigDigest = 'sha256:' + 'e'.repeat(64);
          },
        ],
        [
          'origin',
          (s) => {
            s.job.record.originBuildId = 'other-origin';
          },
        ],
        [
          'nativePin',
          (s) => {
            s.nativeBuild.sha256 = 'f'.repeat(64);
          },
        ],
        [
          'generation',
          (s) => {
            s.objects[0].generation = '2';
          },
        ],
        [
          'missingObject',
          (s) => {
            s.objects.pop();
          },
        ],
        [
          'critical',
          (s) => {
            const value = JSON.parse(fs.readFileSync(s.objects[2].contentPath));
            value.matches = [{ vulnerability: { severity: 'Critical' } }];
            const content = write('iam-critical.json', value),
              bytes = fs.readFileSync(content.path),
              metadata = JSON.parse(fs.readFileSync(s.objects[2].metadataPath));
            metadata.md5_hash = hash(bytes, 'md5');
            metadata.size = bytes.length;
            s.objects[2] = {
              ...s.objects[2],
              contentPath: content.path,
              sha256: content.sha256,
              md5: metadata.md5_hash,
              metadataPath: write('iam-critical-metadata.json', metadata).path,
            };
          },
        ],
      ]) {
        const x = structuredClone(successor),
          s = x.importedSelectedProofs[7];
        mutate(s);
        x.effectiveRecords[7] = s.job.record;
        const m = structuredClone(fourManifest);
        m.selected[3] = s;
        x.finalCandidate = write('iam-native-refusal-' + name + '.json', m);
        assert.throws(() => importedSelection(x, s.job), undefined, name);
      }
    }
  });
