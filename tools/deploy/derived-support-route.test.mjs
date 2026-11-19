import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import {
  EXTERNAL_IMAGES,
  EXPECTED_EXTERNAL_SOURCES,
  DERIVED_SUPPORT_BASES,
  buildHelmImageValues,
} from './generate-helm-image-values.mjs';
import { EXPECTED_IMAGES } from './validate-cloudbuild-images.mjs';
import { buildImageSigningManifest } from './generate-image-signing-manifest.mjs';
import { buildTailscaleImageValues } from './generate-tailscale-image-values.mjs';
import {
  mergeDerivedSupportEvidence,
  validateRetainedDerivedSupport,
  validateRetainedDerivedSelection,
  assertRenderedSigningInventory,
  validateInitialSigningOrigins,
  writeInitialSigningOrigins,
  validateInitialSigningSelection,
} from './merge-derived-support-evidence.mjs';
import { classifyChangedPaths, deriveImageInputsFromRepo } from './compute-image-build-set.mjs';

const spawnFailureDetails = (result) => JSON.stringify({
  error: result.error?.message ?? null,
  signal: result.signal ?? null,
  status: result.status,
  stderr: result.stderr?.toString().slice(0, 2048) ?? '',
});

const registry = 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz',
  revision = 'a'.repeat(40),
  digest = 'sha256:' + 'b'.repeat(64),
  configDigest = 'sha256:' + 'c'.repeat(64);
const config = yaml.load(
  fs.readFileSync(new URL('../../cloudbuild.tailscale-derived.yaml', import.meta.url), 'utf8'),
);
const firstPartyBuild = {
  id: 'original-first-party',
  results: {
    images: EXPECTED_IMAGES.map((key) => ({ name: registry + '/' + key + ':original', digest })),
  },
};
const externalBuild = { id: 'original-external' };
const baseline = {
  images: Object.fromEntries(
    EXTERNAL_IMAGES.map((key) => [
      key,
      { repository: registry + '/' + key, digest, source: EXPECTED_EXTERNAL_SOURCES.get(key) },
    ]),
  ),
};
const subs = {
  ...config.substitutions,
  _REGISTRY: registry,
  _TAG: 'derived-test',
  _SOURCE_REVISION: revision,
  _RELEASE_CONFIG_DIGEST: configDigest,
  PROJECT_ID: 'veyviz-staging',
  LOCATION: 'asia-south1',
};
const resolve = (v) =>
  typeof v === 'string'
    ? v.replace(/\$\{([A-Z_]+)\}/g, (m, k) => subs[k] ?? m)
    : Array.isArray(v)
      ? v.map(resolve)
      : v && typeof v === 'object'
        ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolve(x)]))
        : v;
const build = {
  id: '11111111-2222-3333-4444-555555555555',
  projectId: 'veyviz-staging',
  name: 'projects/687844045024/locations/asia-south1/builds/11111111-2222-3333-4444-555555555555',
  status: 'SUCCESS',
  serviceAccount: config.serviceAccount.replace(
    '${_RELEASE_SERVICE_ACCOUNT}',
    subs._RELEASE_SERVICE_ACCOUNT,
  ),
  options: config.options,
  substitutions: subs,
  source: { connectedRepository: { revision } },
  steps: config.steps.map((s) => ({ ...resolve(s), status: 'SUCCESS' })),
  results: {
    images: [...DERIVED_SUPPORT_BASES.keys()].map((key) => ({
      name: registry + '/' + key + ':derived-test',
      digest: 'sha256:' + 'd'.repeat(64),
    })),
  },
};
const merge = (b) =>
  mergeDerivedSupportEvidence({
    baseline,
    externalBuild,
    derivedBuild: b,
    config,
    registry,
    sourceRevision: revision,
    releaseConfigDigest: configDigest,
  });

// Exact observed Linux order; the original Windows declaration remains unchanged.
const D03_OBSERVED_ORDER = [0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,29,28,31,30,32,33,34,36,35,37,39,38,40,41,42,43,45,46,47,48,44,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,66,65,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,84,85,86,87,88,89,90,91,83,92,93,94,95,96,97,98,99,100,101,103,104,105,106,108,109,110,111,113,114,115,116,117,118,119,120,121,122,123,124,125,126,127,128,129,130,131,132,133,134,135,136,137,138,139];
let d03SourceFiles;
function initialSigningFixture({ historicalD03 = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veyviz-initial-signing-'));
  const qualifiedSource = 'a207d7d533ed343a6a8c4aaebb05b03a551fa6a5';
  const executorSource = 'f'.repeat(40), supportSource = historicalD03
    ? 'd03cbdadf4f4d116e0fb64c802b35e149f84aa05' : 'd'.repeat(40), firstSource = '9'.repeat(40);
  const read = (relative) => fs.readFileSync(new URL('../../' + relative, import.meta.url), 'utf8');
  const pin = (name, value) => {
    const bytes = typeof value === 'string' ? value : JSON.stringify(value);
    const file = path.join(dir, name);
    fs.writeFileSync(file, bytes);
    return { path: file, sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
  };
  const hash = (bytes) => 'sha256:' + crypto.createHash('sha256').update(bytes).digest('hex');
  const additions = [
    'deploy/helm/veyviz-hub/files/recordings/20261108-recording-export-recovery-ttl.mjs',
    'deploy/helm/veyviz-hub/files/recordings/run-export-ttl.mjs',
    'deploy/helm/veyviz-hub/files/reports-seccomp.json',
    'deploy/helm/veyviz-hub/files/reports-seccomp-installer.cjs',
    'deploy/helm/veyviz-hub/templates/recordings-export-ttl-migration.yaml',
  ];
  const controller = 'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1';
  const recipes = ['cloudbuild.images.yaml', 'cloudbuild.external-images.yaml', 'cloudbuild.sign-image.yaml',
    'cloudbuild.tailscale-derived.yaml', 'docker/tailscale-operator/Dockerfile', 'docker/tailscale-proxy/Dockerfile'];
  const valuesPath = 'deploy/helm/veyviz-hub/values.yaml';
  const values = yaml.load(read(valuesPath));
  delete values.recordingsExportTtlMigration;
  const firstFiles = new Map(recipes.map((relative) => [relative, read(relative)]));
  firstFiles.set(controller, 'old controller');
  firstFiles.set(valuesPath, yaml.dump(values));
  firstFiles.set('docker/tailscale-operator/Dockerfile', 'old operator');
  firstFiles.set('docker/tailscale-proxy/Dockerfile', 'old proxy');
  firstFiles.set('runtime-values-selection', 'none');
  while (firstFiles.size < 140) firstFiles.set(`deploy/config/fixture-${firstFiles.size}.yaml`, 'unchanged\n');
  const historicalSnapshot = historicalD03 ? JSON.parse(fs.readFileSync(new URL('./fixtures/d03-historical-release-config.json', import.meta.url))) : null;
  if (historicalD03 && !d03SourceFiles) {
    const paths = historicalSnapshot.files.filter(entry => entry.path !== 'runtime-values-selection').map(entry => entry.path);
    const result = spawnSync('git', ['cat-file', '--batch'], { input: paths.map(relative => supportSource + ':' + relative).join('\n') + '\n', maxBuffer: 32 * 1024 * 1024 });
    assert.equal(result.status, 0, spawnFailureDetails(result));
    let offset = 0;
    const files = new Map();
    for (const relative of paths) {
      const end = result.stdout.indexOf(10, offset), header = result.stdout.subarray(offset, end).toString().split(' ');
      assert.equal(header.length, 3, 'D03 history must be installed from the authenticated bundle');
      assert.equal(header[1], 'blob');
      const size = Number(header[2]);
      files.set(relative, result.stdout.subarray(end + 1, end + 1 + size).toString());
      offset = end + 1 + size;
      assert.equal(result.stdout[offset++], 10);
    }
    assert.equal(offset, result.stdout.length);
    files.set('runtime-values-selection', 'none');
    d03SourceFiles = files;
  }
  const supportFiles = new Map(historicalD03 ? d03SourceFiles : firstFiles);
  if (!historicalD03) for (const relative of recipes.filter((relative) => relative.startsWith('docker/'))) supportFiles.set(relative, read(relative));
  const qualifiedFiles = new Map(supportFiles);
  qualifiedFiles.set(controller, 'qualified TTL collector');
  qualifiedFiles.set(valuesPath, yaml.dump({ ...values, recordingsExportTtlMigration: { enabled: false, apply: false, image: '', buildId: '' } }));
  for (const relative of additions) qualifiedFiles.set(relative, read(relative));
  const executorFiles = new Map(qualifiedFiles);
  executorFiles.set(controller, 'initial-signing dispatch');
  const snapshot = (files) => {
    if (historicalD03 && files === supportFiles) {
      for (const entry of historicalSnapshot.files) assert.equal(hash(files.get(entry.path)), entry.sha256, entry.path);
      return structuredClone(historicalSnapshot);
    }
    const entries = [...files].sort(([a], [b]) => a.localeCompare(b)).map(([relative, bytes]) => ({ path: relative, sha256: hash(bytes) }));
    return { digest: hash(entries.map((entry) => `${entry.path}=${entry.sha256}`).join('\n')), files: entries };
  };
  const firstSnapshot = snapshot(firstFiles), supportSnapshot = snapshot(supportFiles), qualifiedSnapshot = snapshot(qualifiedFiles), executorSnapshot = snapshot(executorFiles);
  const sourceTrees = new Map([[firstSource, firstFiles], [supportSource, supportFiles], [qualifiedSource, qualifiedFiles], [executorSource, executorFiles]]);
  const firstId = '22222222-2222-3333-4444-555555555555';
  const mirrorId = '33333333-2222-3333-4444-555555555555';
  const nativeBuild = (id, configuration, sourceRevision, releaseConfigDigest, keys, noSource = false) => {
    const substitutions = { ...configuration.substitutions, _REGISTRY: registry, _TAG: 'initial', _MIRROR_TAG: 'initial',
      _SOURCE_REVISION: sourceRevision, _RELEASE_CONFIG_DIGEST: releaseConfigDigest,
      _RELEASE_SERVICE_ACCOUNT: 'projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com' };
    const expand = (value) => typeof value === 'string' ? value.replaceAll('$$', '\0DOLLAR\0')
      .replace(/\$\{([A-Z_][A-Z0-9_]*)\}|\$([A-Z_][A-Z0-9_]*)/g, (match, braced, bare) => ({ ...substitutions, PROJECT_ID: 'veyviz-staging', LOCATION: 'asia-south1', BUILD_ID: id })[braced ?? bare] ?? match).replaceAll('\0DOLLAR\0', '$')
      : Array.isArray(value) ? value.map(expand) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, expand(entry)])) : value;
    return { id, projectId: 'veyviz-staging', name: `projects/687844045024/locations/asia-south1/builds/${id}`, status: 'SUCCESS',
      source: noSource ? {} : { connectedRepository: { revision: sourceRevision } },
      options: { logging: 'CLOUD_LOGGING_ONLY', requestedVerifyOption: 'VERIFIED' },
      serviceAccount: substitutions._RELEASE_SERVICE_ACCOUNT, substitutions,
      steps: configuration.steps.map((step) => ({ ...expand(step), status: 'SUCCESS' })),
      results: { images: keys.map((key) => ({ name: `${registry}/${key}:initial`, digest })) } };
  };
  const main = nativeBuild(firstId, yaml.load(read('cloudbuild.images.yaml')), firstSource, firstSnapshot.digest, EXPECTED_IMAGES);
  const mirrors = nativeBuild(mirrorId, yaml.load(read('cloudbuild.external-images.yaml')), '4'.repeat(40), 'sha256:' + '4'.repeat(64), EXTERNAL_IMAGES, true);
  const derived = nativeBuild(historicalD03 ? '6ad34b55-f723-4ecd-a593-e7de5d135d76' : build.id, config, supportSource, supportSnapshot.digest, [...DERIVED_SUPPORT_BASES.keys()]);
  const qualification = nativeBuild('e0e71364-032a-4f1f-a7ed-8c6ed7cbf11a', { steps: [{ id: 'whole-five', name: 'node', args: ['--test', 'tools/deploy/recordings-export-ttl-migration.test.mjs'] }] }, qualifiedSource, qualifiedSnapshot.digest, []);
  const controlQualification = nativeBuild('44444444-2222-3333-4444-555555555555', { steps: [{ id: 'initial-signing-checks', name: 'node', args: ['--test', 'tools/deploy/derived-support-route.test.mjs'] }] }, executorSource, executorSnapshot.digest, []);
  const supportRun = { schemaVersion: 1, target: { project: 'veyviz-staging', region: 'asia-south1' },
    source: { clean: true, pushedReachable: true, commit: supportSource }, config: supportSnapshot };
  const mirrored = structuredClone(baseline);
  const supportPacket = { schema: 1, rootReviewed: true, project: 'veyviz-staging', region: 'asia-south1', registry,
    buildId: derived.id, sourceRevision: supportSource, releaseConfigDigest: supportSnapshot.digest,
    build: pin('derived-native.json', derived), releaseRun: pin('support-run.json', supportRun),
    config: pin('derived-config.yaml', read('cloudbuild.tailscale-derived.yaml')),
    externalBuild: pin('mirrors-native.json', mirrors), externalEvidence: pin('mirrors.json', mirrored),
    images: Object.fromEntries([...DERIVED_SUPPORT_BASES.keys()].map((key) => [key, digest])) };
  const packet = { schema: 1, kind: 'initial-signing-origins-v1', runId: 'initial-signing-test', project: 'veyviz-staging', region: 'asia-south1', registry,
    executor: { sourceRevision: executorSource, releaseConfigDigest: executorSnapshot.digest, snapshot: pin('executor-snapshot.json', executorSnapshot) },
    firstParty: { build: pin('main-native.json', main), snapshot: pin('main-snapshot.json', firstSnapshot) },
    mirrors: { build: supportPacket.externalBuild, evidence: supportPacket.externalEvidence },
    derivedSupport: pin('support-packet.json', supportPacket),
    qualifiedConfig: { sourceRevision: qualifiedSource, snapshot: pin('qualified-snapshot.json', qualifiedSnapshot), build: pin('qualified-native.json', qualification) },
    controlQualification: { build: pin('control-native.json', controlQualification) } };
  const native = new Map([main, mirrors, derived, qualification, controlQualification].map((value) => [value.id, value]));
  const calls = [];
  const changedPaths = [...additions, controller, valuesPath, ...recipes.filter((relative) => relative.startsWith('docker/')), 'AGENTS.md', 'tools/deploy/merge-derived-support-evidence.mjs'];
  const git = (args) => {
    if (args[0] === 'rev-parse') return { status: 0, stdout: args[1].endsWith('^{tree}') ? 'e'.repeat(40) : executorSource };
    if (args[0] === 'diff') { assert(args.includes('--no-renames') && args.includes('-z')); return { status: 0, stdout: changedPaths.join('\0') + '\0' }; }
    assert.equal(args[0], 'show');
    const [revision, relative] = args[1].split(':');
    if (!sourceTrees.has(revision)) return { status: 1, stdout: '' };
    const text = sourceTrees.get(revision).get(relative) ?? (() => { try { return read(relative); } catch { return undefined; } })();
    return { status: text === undefined ? 1 : 0, stdout: text ?? '' };
  };
  const gcloud = (args) => {
    calls.push(args);
    assert(!args.some((arg) => ['submit', 'create', 'delete', 'update'].includes(arg)), 'read-only native observations');
    if (args[0] === 'builds') return JSON.stringify(native.get(args[2]));
    assert.deepEqual(args.slice(0, 4), ['artifacts', 'docker', 'images', 'describe']);
    return digest;
  };
  return { dir, pin, packet, native, supportPacket, supportRun, sourceTrees, changedPaths, executorSource,
    executorConfig: executorSnapshot.digest, git, gcloud, calls, firstSource, supportSource, qualifiedSource,
    setExecutorFile(relative, bytes) {
      executorFiles.set(relative, bytes);
      const current = snapshot(executorFiles);
      this.executorConfig = current.digest;
      packet.executor.releaseConfigDigest = current.digest;
      packet.executor.snapshot = pin('rebound-executor-snapshot.json', current);
      controlQualification.substitutions._RELEASE_CONFIG_DIGEST = current.digest;
      packet.controlQualification.build = pin('rebound-control-native.json', controlQualification);
      changedPaths.push(relative);
    },
    addSourceObservation() {
      supportRun.runId = 'genuine-foundation-plan';
      supportRun.target.cluster = 'veyviz-staging-gke-asia-south1';
      supportRun.target.namespace = 'veyviz-staging';
      Object.assign(supportRun.source, { pushedReachable: false, branch: 'fixture-branch', remote: 'origin',
        remoteUrl: 'https://github.com/accumenbridge/veyviz-mobile-app-v2.git' });
      supportPacket.releaseRun = pin('observed-genuine-run.json', supportRun);
      packet.derivedSupport = pin('observed-support-packet.json', supportPacket);
      const collector = 'set -e\n# controlled fixture for the native collector byte binding\npwsh -NoProfile -Command "Get-SourceProvenance -RequirePushed; Get-ReleaseConfigSnapshot"\n';
      const collectorPin = pin('collector.sh', collector);
      const observer = nativeBuild('55555555-2222-3333-4444-555555555555', { steps: [
        { id: 'canonical-foundation-plan', name: 'sdk', args: ['plan'] },
        { id: 'observe-canonical-source', name: 'mcr.microsoft.com/powershell:7.5-ubuntu-24.04', entrypoint: 'bash',
          waitFor: ['canonical-foundation-plan'], args: ['-ceu', `printf '%s' '${Buffer.from(collector).toString('base64')}' | base64 --decode | bash`] },
      ] }, supportSource, supportSnapshot.digest, []);
      observer.serviceAccount = 'projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com';
      const observation = { schemaVersion: 1, kind: 'canonical-source-observation-v1', runId: supportRun.runId,
        project: 'veyviz-staging', region: 'asia-south1', source: { ...supportRun.source, pushedReachable: true },
        sourceTree: 'e'.repeat(40), configuration: supportSnapshot,
        executor: { sourceRevision: supportSource, releaseConfigDigest: supportSnapshot.digest, serviceAccount: observer.serviceAccount },
        nativeBuildId: observer.id, collectorSha256: collectorPin.sha256, releaseRunSha256: supportPacket.releaseRun.sha256 };
      native.set(observer.id, observer);
      Object.assign(packet.derivedSupport, { sourceObservation: pin('source-observation.json', observation),
        observationBuild: pin('observer-native.json', observer), collector: collectorPin });
      return { observation, observer, collector, repin: () => {
        packet.derivedSupport.sourceObservation = pin('source-observation.json', observation);
        packet.derivedSupport.observationBuild = pin('observer-native.json', observer);
      } };
    },

    d03HistoricalRepresentation() {
      assert(historicalD03);
      this.sameSourceApplication();
      const declaredSnapshot = structuredClone(supportSnapshot);
      const actual = { digest: 'sha256:2176b1131cfa3da5a5965a1bff3e390d1df78d09ba6f0251c4b103a10916fb52',
        files: D03_OBSERVED_ORDER.map(index => structuredClone(declaredSnapshot.files[index])) };
      supportRun.config = actual;
      const observation = JSON.parse(fs.readFileSync(packet.derivedSupport.sourceObservation.path));
      const observer = native.get('55555555-2222-3333-4444-555555555555');
      observation.configuration = structuredClone(actual);
      observation.executor.releaseConfigDigest = actual.digest;
      observer.substitutions._RELEASE_CONFIG_DIGEST = actual.digest;
      const state = { declaredSnapshot, observation, observer, derived, run: supportRun, repin: () => {
        supportPacket.build = pin('d03-derived-native.json', derived);
        supportPacket.releaseRun = pin('d03-genuine-run.json', supportRun);
        Object.assign(packet.derivedSupport, pin('d03-support-packet.json', supportPacket));
        observation.releaseRunSha256 = supportPacket.releaseRun.sha256;
        Object.assign(packet.derivedSupport, {
          d03HistoricalConfigSnapshot: pin('d03-declared-config.json', declaredSnapshot),
          sourceObservation: pin('d03-observation.json', observation),
          observationBuild: pin('d03-observer-native.json', observer) });
      } };
      state.repin();
      return state;
    },

    reviewedSigningPolicySuccessor() {
      assert(historicalD03, 'policy successor fixture uses the exact retained D03 representation');
      const state = this.sameSourceApplication();
      this.d03HistoricalRepresentation();
      const baselineSource = '1cd03bab0a1690cf0ebd09b6c1f15f21ed52b3db';
      const baselineConfig = 'sha256:d93b4f8ed18077e3a5fd623be95537f69501aaf0f2566c98d2d414ed7608eb41';
      const paths = [...new Set([...historicalSnapshot.files.map(entry => entry.path), ...additions])].sort();
      assert.equal(paths.length, 145);
      const requestPaths = paths.filter(relative => relative !== 'runtime-values-selection');
      const result = spawnSync('git', ['cat-file', '--batch'], {
        input: requestPaths.map(relative => baselineSource + ':' + relative).join('\n') + '\n', maxBuffer: 32 * 1024 * 1024 });
      assert.equal(result.status, 0, spawnFailureDetails(result));
      const original = new Map(); let offset = 0;
      for (const relative of requestPaths) {
        const end = result.stdout.indexOf(10, offset), header = result.stdout.subarray(offset, end).toString().split(' ');
        assert.equal(header.length, 3); assert.equal(header[1], 'blob');
        const size = Number(header[2]);
        original.set(relative, result.stdout.subarray(end + 1, end + 1 + size).toString());
        offset = end + size + 2; assert.equal(result.stdout[offset - 1], 10);
      }
      assert.equal(offset, result.stdout.length); original.set('runtime-values-selection', 'none');
      const entries = paths.map(relative => ({ path: relative, sha256: hash(original.get(relative)) }));
      const baseline = { digest: hash(entries.map(entry => entry.path + '=' + entry.sha256).join('\n')), files: entries };
      assert.equal(baseline.digest, baselineConfig, 'fixture loads the genuine 145-input application configuration');
      sourceTrees.set(baselineSource, original); executorFiles.clear();
      for (const [relative, bytes] of original) executorFiles.set(relative, bytes);
      executorFiles.set('cloudbuild.sign-image.yaml', read('cloudbuild.sign-image.yaml'));
      packet.applicationMode = 'reviewed-signing-policy-successor';
      changedPaths.splice(0, changedPaths.length, 'cloudbuild.sign-image.yaml',
        'tools/deploy/merge-derived-support-evidence.mjs', 'tools/deploy/derived-support-route.test.mjs');
      while (state.cases.length < 30) state.cases.push('reviewed policy successor control case ' + (state.cases.length + 1));
      Object.assign(state.result, { tests: 30, passed: 30 });
      state.tap = state.cases.map((name, index) => 'ok ' + (index + 1) + ' - ' + name).join('\n') +
        '\n# tests 30\n# pass 30\n# fail 0\n# skipped 0\n# todo 0\n';
      const refresh = state.refresh;
      state.refresh = () => {
        refresh();
        native.delete(main.id);
        Object.assign(main, nativeBuild('c0761e08-6e15-4a0c-9a24-90d3bae5303f',
          yaml.load(original.get('cloudbuild.images.yaml')), baselineSource, baselineConfig, EXPECTED_IMAGES));
        main.source.connectedRepository.repository = 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2';
        native.set(main.id, main); packet.firstParty.snapshot = pin('policy-original-145.json', baseline);
        packet.controlQualification.expectedTests = 30;
        state.repin();
      };
      state.refresh(); return state;
    },

    sameSourceApplication() {
      this.addSourceObservation();
      packet.applicationMode = 'same-source';
      executorFiles.delete('deploy/config/fixture-9.yaml');
      executorFiles.delete('deploy/config/fixture-10.yaml');
      this.setExecutorFile('cloudbuild.manifest-preflight.yaml', read('cloudbuild.manifest-preflight.yaml'));
      this.setExecutorFile('deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml', read('deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml'));
      executorFiles.set('services/recordings/src/main.ts', 'new composed application bytes');
      changedPaths.push('services/recordings/src/main.ts', 'pnpm-lock.yaml');
      const cases = Array.from({ length: 26 }, (_, index) => 'reviewed current control case ' + (index + 1));
      const result = { source: executorSource, config: this.executorConfig, testExit: 0,
        tests: 26, passed: 26, failed: 0, skipped: 0, todo: 0, applicationRebuild: false, runtimeEffects: 0 };
      const tap = cases.map((name, index) => `ok ${index + 1} - ${name}`).join('\n') + '\n# tests 26\n# pass 26\n# fail 0\n# skipped 0\n# todo 0\n';
      let manifest, request;
      const state = { cases, result, tap, main, control: controlQualification,
        refresh: () => {
          // Application bytes are not release configuration snapshot entries.
          const files = new Map([...executorFiles].filter(([relative]) => relative !== 'services/recordings/src/main.ts'));
          const current = snapshot(files);
          this.executorConfig = current.digest;
          packet.executor.releaseConfigDigest = current.digest;
          packet.executor.snapshot = pin('current-executor-snapshot.json', current);
          Object.assign(main, nativeBuild(main.id, yaml.load(executorFiles.get('cloudbuild.images.yaml')), executorSource, current.digest, EXPECTED_IMAGES));
          main.source.connectedRepository.repository = 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2';
          packet.firstParty.build = pin('current-main.json', main);
          packet.firstParty.snapshot = packet.executor.snapshot;
          controlQualification.substitutions._RELEASE_CONFIG_DIGEST = current.digest;
          controlQualification.source.connectedRepository.repository = main.source.connectedRepository.repository;
          controlQualification.timeout = '1800s';
          packet.controlQualification.build = pin('current-control.json', controlQualification);
          const recipe = executorFiles.get('cloudbuild.manifest-preflight.yaml');
          const configuration = yaml.load(recipe);
          configuration.substitutions._MANIFEST_PREFLIGHT_CONFIG_SHA = hash(recipe).slice(7);
          manifest = nativeBuild('77777777-2222-3333-4444-555555555555', configuration, executorSource, current.digest, []);
          manifest.source.connectedRepository.repository = main.source.connectedRepository.repository;
          native.set(manifest.id, manifest);
          packet.manifestQualification = { build: pin('current-manifest.json', manifest) };
          request = { source: structuredClone(controlQualification.source), serviceAccount: controlQualification.serviceAccount,
            options: structuredClone(controlQualification.options), timeout: controlQualification.timeout,
            substitutions: structuredClone(controlQualification.substitutions),
            steps: controlQualification.steps.map(({ status, ...step }) => structuredClone(step)) };
          result.config = current.digest;
          Object.assign(packet.controlQualification, { request: pin('current-control-request.json', request),
            result: pin('current-control-result.json', result), tap: pin('current-control.tap', state.tap), expectedTests: 26, caseNames: [...cases] });
          Object.assign(state, { manifest, request });
        },
        repin: () => {
          packet.firstParty.build = pin('current-main.json', main);
          packet.controlQualification.build = pin('current-control.json', controlQualification);
          packet.manifestQualification.build = pin('current-manifest.json', manifest);
          packet.controlQualification.request = pin('current-control-request.json', request);
          packet.controlQualification.result = pin('current-control-result.json', result);
          packet.controlQualification.tap = pin('current-control.tap', state.tap);
        } };
      state.refresh();
      return state;
    } };
}

test('initial signing keeps 27/9/2 authentic origins and current read-only native/Registry observations', () => {
  const fixture = initialSigningFixture();
  try {
    fixture.setExecutorFile('cloudbuild.staging-runtime.yaml', 'reviewed control-only SDK bootstrap');
    const result = validateInitialSigningOrigins(fixture.packet, fixture);
    assert.equal(result.manifest.records.length, 38);
    assert.equal(fixture.calls.filter((args) => args[0] === 'builds').length, 5);
    assert.equal(fixture.calls.filter((args) => args[0] === 'artifacts').length, 38);
    assert.equal(result.fallbackSourceRevision, fixture.firstSource);
    assert.equal(result.sourceOrigins.mirroredSupport.source, 'NONE');
    assert.notEqual(result.sourceOrigins.firstParty.releaseConfigDigest, fixture.executorConfig);
    for (const record of result.manifest.records) {
      if (record.classification === 'mirrored-support') assert.equal(record.sourceRevision, undefined);
      else assert.equal(record.sourceRevision, record.classification === 'first-party' ? fixture.firstSource : fixture.supportSource);
    }
    const values = buildHelmImageValues({ build: result.firstPartyBuild, external: result.externalEvidence, registry });
    assert(values.valid);
    assertRenderedSigningInventory({ ...result, imageValues: values.values,
      tailscaleValues: buildTailscaleImageValues(result.externalEvidence, registry).values });
    const packetPath = fixture.pin('initial-packet.json', fixture.packet).path;
    const paths = writeInitialSigningOrigins({ packetPath, outDir: path.join(fixture.dir, 'out'), ...fixture });
    assert.equal(paths.compatibilitySha256, result.compatibilitySha256);
    const selection = JSON.parse(fs.readFileSync(paths.selection, 'utf8'));
    assert.equal(validateInitialSigningSelection(selection, fixture).firstPartyBuild.id, result.firstPartyBuild.id);
    assert.throws(() => writeInitialSigningOrigins({ packetPath, outDir: path.join(fixture.dir, 'out'), ...fixture }), /fresh output/);
  } finally { fs.rmSync(fixture.dir, { recursive: true, force: true }); }
});

test('initial signing refuses changed native origins, incomplete keys, wrong targets, custody and non-native claims', () => {
  const mutations = [
    (f) => { f.packet.project = 'wrong'; },
    (f) => { f.packet.registry += '/wrong'; },
    (f) => { f.packet.executor.sourceRevision = '1'.repeat(40); },
    (f) => { f.packet.firstParty.build.sha256 = '0'.repeat(64); },
    (f) => { f.native.values().next().value.status = 'FAILURE'; },
    (f) => { f.native.values().next().value.results.images.pop(); },
    (f) => { f.native.values().next().value.source.connectedRepository.revision = '1'.repeat(40); },
    (f) => { f.native.values().next().value.steps[0].status = 'QUEUED'; },
    (f) => { const n = f.native.values().next().value; n.results.images.push(n.results.images[0]); },
    (f) => { f.native.values().next().value.serviceAccount = 'wrong'; },
    (f) => { f.native.values().next().value.availableSecrets = { secretManager: [] }; },
    (f) => { f.native.get(f.supportPacket.buildId).substitutions._RELEASE_CONFIG_DIGEST = digest; },
    (f) => { f.gcloud = () => { throw new Error('native unavailable'); }; },
    (f) => { const observe = f.gcloud; f.gcloud = (args) => args[0] === 'artifacts' ? 'sha256:' + '0'.repeat(64) : observe(args); },
  ];
  for (const mutate of mutations) {
    const fixture = initialSigningFixture();
    try {
      mutate(fixture);
      const packetPath = fixture.pin('invalid-packet.json', fixture.packet).path;
      const outDir = path.join(fixture.dir, 'refused');
      assert.throws(() => writeInitialSigningOrigins({ packetPath, outDir, ...fixture }));
      assert.equal(fs.existsSync(outDir), false, 'refusal precedes output writes');
    } finally { fs.rmSync(fixture.dir, { recursive: true, force: true }); }
  }
});

test('initial signing rejects application/global changes, renamed-away inputs and input-manifest drift', () => {
  for (const relative of ['services/recordings/src/main.ts', 'pnpm-lock.yaml', 'package.json',
    'services/api-gateway/src/main.ts', 'unclaimed-source/file.ts']) {
    const fixture = initialSigningFixture();
    try {
      fixture.changedPaths.push(relative);
      assert.throws(() => validateInitialSigningOrigins(fixture.packet, fixture), undefined, relative);
    } finally { fs.rmSync(fixture.dir, { recursive: true, force: true }); }
  }
  const fixture = initialSigningFixture();
  try {
    fixture.sourceTrees.get(fixture.executorSource).set('tools/deploy/image-input-manifest.json', '{}');
    assert.throws(() => validateInitialSigningOrigins(fixture.packet, fixture), /manifest parity/);
  } finally { fs.rmSync(fixture.dir, { recursive: true, force: true }); }
});

test('initial signing requires genuine retained source, exact 140-to-145 config and unchanged TTL qualification', () => {
  const mutations = [
    (f) => { f.supportRun.source.clean = false; f.supportPacket.releaseRun = f.pin('bad-run.json', f.supportRun); f.packet.derivedSupport = f.pin('bad-support.json', f.supportPacket); },
    (f) => { f.supportRun.source.pushedReachable = false; f.supportPacket.releaseRun = f.pin('bad-run.json', f.supportRun); f.packet.derivedSupport = f.pin('bad-support.json', f.supportPacket); },
    (f) => { const s = JSON.parse(fs.readFileSync(f.packet.qualifiedConfig.snapshot.path)); s.files.pop(); f.packet.qualifiedConfig.snapshot = f.pin('bad-qualified-snapshot.json', s); },
    (f) => { f.sourceTrees.get(f.executorSource).set('deploy/helm/veyviz-hub/files/recordings/run-export-ttl.mjs', 'changed runner'); },
    (f) => { f.sourceTrees.get(f.executorSource).set('tools/deploy/recordings-export-ttl-runner.test.mjs', 'weakened tests'); },
    (f) => { f.packet.qualifiedConfig.sourceRevision = f.firstSource; },
    (f) => { f.sourceTrees.get(f.firstSource).set('deploy/helm/veyviz-hub/files/reports-seccomp.json', 'changed previously-unbound Reports asset'); },
    (f) => { f.setExecutorFile('deploy/config/unreviewed-runtime.yaml', 'must refuse'); },
    (f) => { f.setExecutorFile('deploy/helm/veyviz-hub/values.yaml', 'unreviewed runtime change'); },
    (f) => { const n = f.native.get('44444444-2222-3333-4444-555555555555'); n.substitutions._RELEASE_CONFIG_DIGEST = digest; f.packet.controlQualification.build = f.pin('bad-control-native.json', n); },
    (f) => { const observe = f.git; f.git = (args) => args[0] === 'show' && args[1].startsWith(f.firstSource + ':') ? { status: 1, stdout: '' } : observe(args); },
  ];
  for (const mutate of mutations) {
    const fixture = initialSigningFixture();
    try { mutate(fixture); assert.throws(() => validateInitialSigningOrigins(fixture.packet, fixture)); }
    finally { fs.rmSync(fixture.dir, { recursive: true, force: true }); }
  }
});

test('initial signing selection refuses rewritten origin identities and output custody', () => {
  const fixture = initialSigningFixture();
  try {
    const packetPath = fixture.pin('packet.json', fixture.packet).path;
    const paths = writeInitialSigningOrigins({ packetPath, outDir: path.join(fixture.dir, 'out'), ...fixture });
    const selection = JSON.parse(fs.readFileSync(paths.selection, 'utf8'));
    for (const mutate of [
      (s) => { s.sourceOrigins.firstParty.sourceRevision = fixture.executorSource; },
      (s) => { s.fallbackSourceRevision = fixture.supportSource; },
      (s) => { s.compatibilitySha256 = '0'.repeat(64); },
      (s) => { s.firstPartyBuild.sha256 = '0'.repeat(64); },
      (s) => { s.registry += '/wrong'; },
    ]) {
      const changed = structuredClone(selection); mutate(changed);
      assert.throws(() => validateInitialSigningSelection(changed, fixture));
    }
  } finally { fs.rmSync(fixture.dir, { recursive: true, force: true }); }
});

test('initial signing CLI refuses missing, duplicated and unknown arguments before native reads/writes', () => {
  for (const args of [[], ['--out-dir', 'unused'], ['--executor-source', revision, '--executor-source', revision, '--out-dir', 'unused'],
    ['--executor-source', revision, '--executor-config', configDigest, '--unknown', 'unused']]) {
    const child = spawnSync(process.execPath, [fileURLToPath(new URL('./merge-derived-support-evidence.mjs', import.meta.url)),
      '--initial-signing', 'must-not-read-this-file.json', ...args], { encoding: 'utf8', timeout: 10_000 });
    assert.equal(child.status, 1);
    assert.match(child.stderr, /initial signing requires|assertion|false == true/i);
    assert.doesNotMatch(child.stderr, /ENOENT|gcloud/i);
  }
});

test('typed initial signing joins a genuine false-flag run to an actual same-job canonical source observation', () => {
  const fixture = initialSigningFixture();
  try {
    fixture.addSourceObservation();
    const original = fs.readFileSync(fixture.supportPacket.releaseRun.path);
    const result = validateInitialSigningOrigins(fixture.packet, fixture);
    assert.equal(result.manifest.records.length, 38);
    assert.equal(fixture.calls.filter((args) => args[0] === 'builds').length, 6);
    assert.equal(result.observations.filter((item) => item.kind === 'build').length, 6);
    assert.equal(JSON.parse(original).source.pushedReachable, false);
    assert.deepEqual(fs.readFileSync(fixture.supportPacket.releaseRun.path), original);
    assert.throws(() => validateRetainedDerivedSupport(fixture.supportPacket), 'legacy release-run validator remains strict');
    const packetPath = fixture.pin('observed-initial-packet.json', fixture.packet).path;
    const output = writeInitialSigningOrigins({ packetPath, outDir: path.join(fixture.dir, 'observed-output'), ...fixture });
    const selection = JSON.parse(fs.readFileSync(output.selection));
    assert.equal(validateInitialSigningSelection(selection, fixture).externalEvidence.images['tailscale-proxy'].sourceRevision, fixture.supportSource);
  } finally { fs.rmSync(fixture.dir, { recursive: true, force: true }); }
});

test('source observation refuses forged source/config/tree/target/collector/run bindings before writes', () => {
  for (const mutate of [
    (o) => { o.kind = 'release-run'; },
    (o) => { o.source.pushedReachable = false; },
    (o) => { o.source.clean = false; },
    (o) => { o.source.commit = '0'.repeat(40); },
    (o) => { o.source.remoteUrl = 'https://invalid.example/other'; },
    (o) => { o.sourceTree = '0'.repeat(40); },
    (o) => { o.configuration = { digest }; },
    (o) => { o.project = 'wrong'; },
    (o) => { o.runId = 'another-run'; },
    (o) => { o.nativeBuildId = '66666666-2222-3333-4444-555555555555'; },
    (o) => { o.collectorSha256 = '0'.repeat(64); },
    (o) => { o.releaseRunSha256 = '0'.repeat(64); },
    (o) => { o.executor.releaseConfigDigest = digest; },
    (o) => { o.executor.serviceAccount = 'wrong'; },
  ]) {
    const fixture = initialSigningFixture();
    try {
      const state = fixture.addSourceObservation(); mutate(state.observation); state.repin();
      const packetPath = fixture.pin('bad-observed-packet.json', fixture.packet).path;
      const outDir = path.join(fixture.dir, 'refused');
      assert.throws(() => writeInitialSigningOrigins({ packetPath, outDir, ...fixture }));
      assert.equal(fs.existsSync(outDir), false);
    } finally { fs.rmSync(fixture.dir, { recursive: true, force: true }); }
  }
});

test('canonical source observation requires successful native admin/source/collector bytes and sequential step', () => {
  for (const mutate of [
    (b) => { b.status = 'FAILURE'; },
    (b) => { b.serviceAccount = 'projects/veyviz-staging/serviceAccounts/wrong@veyviz-staging.iam.gserviceaccount.com'; },
    (b) => { b.source.connectedRepository.revision = '0'.repeat(40); },
    (b) => { b.substitutions._RELEASE_CONFIG_DIGEST = digest; },
    (b) => { b.steps[0].status = 'FAILURE'; },
    (b) => { b.steps[1].status = 'QUEUED'; },
    (b) => { b.steps[1].name = 'wrong-image'; },
    (b) => { b.steps[1].entrypoint = 'pwsh'; },
    (b) => { b.steps[1].args[1] += '\necho unreviewed'; },
    (b) => { b.steps[1].waitFor = ['-']; },
    (b) => { b.steps[1].waitFor = ['unrelated-step']; },
    (b) => { b.steps.push(structuredClone(b.steps[1])); },
  ]) {
    const fixture = initialSigningFixture();
    try {
      const state = fixture.addSourceObservation(); mutate(state.observer); state.repin();
      assert.throws(() => validateInitialSigningOrigins(fixture.packet, fixture));
    } finally { fs.rmSync(fixture.dir, { recursive: true, force: true }); }
  }
});

test('source observation is never silently downgraded or accepted as a release-shaped run', () => {
  for (const missing of ['sourceObservation', 'observationBuild', 'collector']) {
    const fixture = initialSigningFixture();
    try {
      fixture.addSourceObservation(); delete fixture.packet.derivedSupport[missing];
      assert.throws(() => validateInitialSigningOrigins(fixture.packet, fixture));
    } finally { fs.rmSync(fixture.dir, { recursive: true, force: true }); }
  }
  const fixture = initialSigningFixture();
  try {
    fixture.addSourceObservation();
    fixture.supportPacket.releaseRun = fixture.packet.derivedSupport.sourceObservation;
    const changed = fixture.pin('observation-is-not-a-run.json', fixture.supportPacket);
    Object.assign(fixture.packet.derivedSupport, changed);
    assert.throws(() => validateInitialSigningOrigins(fixture.packet, fixture));
    assert.throws(() => validateRetainedDerivedSupport(fixture.supportPacket));
  } finally { fs.rmSync(fixture.dir, { recursive: true, force: true }); }
});

test('same-source initial signing accepts fresh 145-entry native27 with current manifest/control proof and retained nine/two', () => {
  const fixture = initialSigningFixture();
  try {
    fixture.sameSourceApplication();
    assert.equal(JSON.parse(fs.readFileSync(fixture.packet.firstParty.snapshot.path)).files.length, 145);
    const result = validateInitialSigningOrigins(fixture.packet, fixture);
    assert.equal(result.manifest.records.length, 38);
    assert.equal(result.compatibility.applicationMode, 'same-source');
    assert.equal(result.compatibility.currentQualificationBinding.caseNames.length, 26);
    assert.equal(result.sourceOrigins.firstParty.sourceRevision, fixture.executorSource);
    assert.equal(result.sourceOrigins.derivedSupport.sourceRevision, fixture.supportSource);
    assert.equal(fixture.calls.filter((args) => args[0] === 'builds').length, 7);
    const packetPath = fixture.pin('same-source-packet.json', fixture.packet).path;
    const files = writeInitialSigningOrigins({ packetPath, outDir: path.join(fixture.dir, 'same-source-output'), ...fixture });
    assert.equal(validateInitialSigningSelection(JSON.parse(fs.readFileSync(files.selection)), fixture).firstPartyBuild.imageOrigins.web.sourceRevision, fixture.executorSource);
  } finally { fs.rmSync(fixture.dir, { recursive: true, force: true }); }
});

test('same-source initial signing refuses mode/source/config/snapshot/recipe/inventory/current-proof/TTL drift before effects', () => {
  const mutations = [
    (f) => { f.packet.applicationMode = 'unknown'; },
    (f) => { delete f.packet.applicationMode; },
    (f, s) => { s.main.substitutions._SOURCE_REVISION = f.firstSource; s.main.source.connectedRepository.revision = f.firstSource; },
    (f, s) => { s.main.substitutions._RELEASE_CONFIG_DIGEST = digest; },
    (f) => { const snapshot = JSON.parse(fs.readFileSync(f.packet.firstParty.snapshot.path)); snapshot.files.pop(); f.packet.firstParty.snapshot = f.pin('wrong-current-snapshot.json', snapshot); },
    (f, s) => { s.main.steps[0].args.push('unreviewed'); },
    (f, s) => { s.main.results.images.pop(); },
    (f, s) => { s.manifest.substitutions._SOURCE_REVISION = f.firstSource; s.manifest.source.connectedRepository.revision = f.firstSource; },
    (f, s) => { s.manifest.substitutions._RELEASE_CONFIG_DIGEST = digest; },
    (f, s) => { s.manifest.substitutions._MANIFEST_PREFLIGHT_CONFIG_SHA = '0'.repeat(64); },
    (f, s) => { s.manifest.steps[3].status = 'SKIPPED'; },
    (f, s) => { s.manifest.steps.pop(); },
    (f, s) => { s.manifest.steps[3].args.push('--skip'); },
    (f, s) => { const p = 'cloudbuild.manifest-preflight.yaml'; const v = yaml.load(f.sourceTrees.get(f.executorSource).get(p)); v.steps.pop(); f.setExecutorFile(p, yaml.dump(v)); s.refresh(); },
    (f, s) => { s.control.substitutions._SOURCE_REVISION = f.firstSource; s.control.source.connectedRepository.revision = f.firstSource; },
    (f, s) => { s.request.steps[0].args.push('--test-name-pattern=one'); },
    (f, s) => { s.request.options.logging = 'NONE'; },
    (f, s) => { s.result.source = f.firstSource; },
    (f, s) => { s.result.config = digest; },
    (f, s) => { s.result.skipped = 1; },
    (f, s) => { s.result.passed = 23; },
    (f, s) => { s.tap = s.tap.replace('# skipped 0', '# skipped 1'); },
    (f) => { f.packet.controlQualification.caseNames[0] = 'unexecuted control'; },
    (f, s) => { f.setExecutorFile('deploy/helm/veyviz-hub/files/recordings/run-export-ttl.mjs', 'changed migration'); s.refresh(); },
    (f, s) => { const p = 'deploy/helm/veyviz-hub/values.yaml'; const v = yaml.load(f.sourceTrees.get(f.executorSource).get(p)); v.recordingsExportTtlMigration.enabled = true; f.setExecutorFile(p, yaml.dump(v)); s.refresh(); },
    (f, s) => { const p = 'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml'; const v = yaml.load(f.sourceTrees.get(f.executorSource).get(p)); v.recordingsExportTtlMigration = { enabled: true }; f.setExecutorFile(p, yaml.dump(v)); s.refresh(); },
  ];
  for (const [index, mutate] of mutations.entries()) {
    const fixture = initialSigningFixture();
    try {
      const state = fixture.sameSourceApplication(); mutate(fixture, state); state.repin();
      const packetPath = fixture.pin('invalid-same-source-packet.json', fixture.packet).path;
      const outDir = path.join(fixture.dir, 'refused');
      assert.throws(() => writeInitialSigningOrigins({ packetPath, outDir, ...fixture }), undefined, 'same-source mutation ' + index);
      assert.equal(fs.existsSync(outDir), false);
      assert(!fixture.calls.some((args) => args.includes('submit')));
    } finally { fs.rmSync(fixture.dir, { recursive: true, force: true }); }
  }
});


test('D03 alone joins retained declared140 and Linux137 configurations without rewriting either identity', () => {
  const mutations = [
    ['common file hash', (f, s) => { s.run.config.files[0].sha256 = 'sha256:' + '0'.repeat(64); s.observation.configuration = structuredClone(s.run.config); }],
    ['fourth missing path', (f, s) => { s.run.config.files.pop(); s.observation.configuration = structuredClone(s.run.config); }],
    ['added path', (f, s) => { s.run.config.files[0].path = 'deploy/unknown.yaml'; s.observation.configuration = structuredClone(s.run.config); }],
    ['wrong original lock bytes', (f) => f.sourceTrees.get(f.supportSource).set('deploy/terraform/bootstrap-project/.terraform.lock.hcl', 'changed lock bytes')],
    ['rewritten declared order', (f, s) => s.declaredSnapshot.files.reverse()],
    ['different observed native config', (f, s) => { s.observer.substitutions._RELEASE_CONFIG_DIGEST = f.supportPacket.releaseConfigDigest; }],
    ['rewritten support config', (f, s) => { f.supportPacket.releaseConfigDigest = s.run.config.digest; }],
    ['different support source', (f) => { f.supportPacket.sourceRevision = 'd'.repeat(40); }],
    ['rewritten native image metadata', (f, s) => { s.derived.substitutions._RELEASE_CONFIG_DIGEST = s.run.config.digest; }],
    ['rewritten actual run order', (f, s) => { s.run.config.files.reverse(); s.observation.configuration = structuredClone(s.run.config); }],
  ];
  for (const [label, mutate] of [['positive', null], ...mutations]) {
    const fixture = initialSigningFixture({ historicalD03: true });
    try {
      const state = fixture.d03HistoricalRepresentation();
      if (mutate) mutate(fixture, state);
      state.repin();
      const packetPath = fixture.pin('d03-packet.json', fixture.packet).path;
      const outDir = path.join(fixture.dir, 'd03-output');
      if (mutate) {
        assert.throws(() => writeInitialSigningOrigins({ packetPath, outDir, ...fixture }), undefined, label);
        assert.equal(fs.existsSync(outDir), false, label + ': refusal before output');
      } else {
        const beforeRun = fs.readFileSync(fixture.supportPacket.releaseRun.path);
        const result = validateInitialSigningOrigins(fixture.packet, fixture);
        const join = result.compatibility.sourceObservationBinding.historicalConfigurationJoin;
        assert.equal(join.imageDeclaredConfigDigest, 'sha256:6693ebfb2746b4f312275d6464ab365628346ae7175efd462056d4dd8de0abb1');
        assert.equal(join.observedRunConfigDigest, 'sha256:2176b1131cfa3da5a5965a1bff3e390d1df78d09ba6f0251c4b103a10916fb52');
        assert.equal(join.omittedLockfiles.length, 3);
        assert.equal(result.sourceOrigins.derivedSupport.releaseConfigDigest, join.imageDeclaredConfigDigest);
        assert.equal(fixture.supportRun.config.digest, join.observedRunConfigDigest);
        assert.deepEqual(fs.readFileSync(fixture.supportPacket.releaseRun.path), beforeRun);
        const files = writeInitialSigningOrigins({ packetPath, outDir, ...fixture });
        assert.doesNotThrow(() => validateInitialSigningSelection(JSON.parse(fs.readFileSync(files.selection)), fixture));
      }
    } finally { fs.rmSync(fixture.dir, { recursive: true, force: true }); }
  }
});

test('exact two derived outputs retain nine original entries and 38 unique signing records', () => {
  const effective = merge(build);
  for (const key of EXTERNAL_IMAGES.filter((k) => !DERIVED_SUPPORT_BASES.has(k)))
    assert.deepEqual(effective.images[key], baseline.images[key]);
  assert.deepEqual(baseline.images['tailscale-operator'].digest, digest);
  const manifest = buildImageSigningManifest({
    firstPartyBuild,
    externalBuild,
    externalEvidence: effective,
  });
  assert(manifest.valid, manifest.issues.join('\n'));
  assert.equal(manifest.records.length, 38);
  assert.equal(new Set(manifest.records.map((r) => r.key)).size, 38);
  const regenerated = buildImageSigningManifest({
    firstPartyBuild,
    externalBuild,
    externalEvidence: structuredClone(effective),
  });
  assert.deepEqual(regenerated.records, manifest.records);
  for (const key of DERIVED_SUPPORT_BASES.keys()) {
    const r = manifest.records.find((r) => r.key === key);
    assert.equal(r.classification, 'derived-support');
    assert.equal(r.mirroredSource, 'NONE');
    assert.equal(r.baseImageRef, DERIVED_SUPPORT_BASES.get(key));
    assert.equal(r.originBuildId, build.id);
  }
  assert(buildHelmImageValues({ build: firstPartyBuild, external: effective, registry }).valid);
  const values = buildTailscaleImageValues(effective, registry);
  assert(values.valid);
  assert.equal(
    values.values['tailscale-operator'].proxyConfig.image.digest,
    'sha256:' + 'd'.repeat(64),
  );
});

test('native output/source/config/step mismatches refuse before evidence writes', () => {
  for (const mutation of [
    (b) => b.results.images.pop(),
    (b) => b.results.images.push(b.results.images[0]),
    (b) => (b.substitutions._SOURCE_REVISION = 'f'.repeat(40)),
    (b) => (b.source.connectedRepository.revision = 'f'.repeat(40)),
    (b) => (b.substitutions._RELEASE_CONFIG_DIGEST = digest),
    (b) => (b.steps[1].args[4] = 'docker/unknown/Dockerfile'),
    (b) => (b.steps[4].status = 'FAILURE'),
    (b) => (b.serviceAccount = 'wrong'),
    (b) => (b.options.requestedVerifyOption = 'NOT_VERIFIED'),
  ]) {
    const b = structuredClone(build);
    mutation(b);
    assert.throws(() => merge(b));
  }
});

test('retained admission pins native recipe and origins; ordinary Builds merges before rendering/signing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veyviz-retained-derived-'));
  try {
    const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex'),
      pin = (name, value) => {
        const file = path.join(dir, name),
          bytes = typeof value === 'string' ? value : JSON.stringify(value);
        fs.writeFileSync(file, bytes);
        return { path: file, sha256: sha(bytes) };
      };
    const recipes = [
      'cloudbuild.tailscale-derived.yaml',
      'docker/tailscale-operator/Dockerfile',
      'docker/tailscale-proxy/Dockerfile',
    ];
    const run = {
      schemaVersion: 1,
      target: { project: 'veyviz-staging', region: 'asia-south1' },
      source: { clean: true, pushedReachable: true, commit: revision },
      config: {
        digest: configDigest,
        files: recipes.map((relative) => ({
          path: relative,
          sha256: 'sha256:' + sha(fs.readFileSync(relative)),
        })),
      },
    };
    const packet = {
      schema: 1,
      rootReviewed: true,
      project: 'veyviz-staging',
      region: 'asia-south1',
      registry,
      buildId: build.id,
      sourceRevision: revision,
      releaseConfigDigest: configDigest,
      build: pin('build.json', build),
      releaseRun: pin('run.json', run),
      config: pin('config.yaml', fs.readFileSync('cloudbuild.tailscale-derived.yaml', 'utf8')),
      externalBuild: pin('external.json', externalBuild),
      externalEvidence: pin('evidence.json', baseline),
      images: Object.fromEntries(
        [...DERIVED_SUPPORT_BASES.keys()].map((key) => [key, 'sha256:' + 'd'.repeat(64)]),
      ),
    };
    const retained = validateRetainedDerivedSupport(packet),
      fresh = structuredClone(baseline);
    for (const image of Object.values(fresh.images)) image.digest = 'sha256:' + 'e'.repeat(64);
    const effective = mergeDerivedSupportEvidence({
      baseline: fresh,
      externalBuild: { id: 'fresh-mirror' },
      ...retained,
    });
    for (const key of EXTERNAL_IMAGES.filter((key) => !DERIVED_SUPPORT_BASES.has(key)))
      assert.deepEqual(effective.images[key], fresh.images[key]);
    const currentBuild = {
        ...firstPartyBuild,
        status: 'SUCCESS',
        substitutions: { _SOURCE_REVISION: revision, _RELEASE_CONFIG_DIGEST: configDigest },
      },
      currentExternal = { id: 'fresh-mirror', status: 'SUCCESS' };
    const selection = {
      schema: 1,
      runId: 'separate-runtime',
      project: 'veyviz-staging',
      region: 'asia-south1',
      registry,
      sourceRevision: revision,
      releaseConfigDigest: configDigest,
      packet: pin('admitted-packet.json', packet),
      firstPartyBuild: pin('cloudbuild-first-party.json', currentBuild),
      externalBuild: pin('cloudbuild-external.json', currentExternal),
      mirroredEvidence: pin('external-image-evidence.json', fresh),
      effectiveEvidence: pin('external-image-evidence-derived.json', effective),
    };
    const selected = validateRetainedDerivedSelection(selection),
      signed = buildImageSigningManifest(selected),
      imageValues = buildHelmImageValues({
        build: currentBuild,
        external: effective,
        registry,
      }).values,
      tailscaleValues = buildTailscaleImageValues(effective, registry).values;
    assert.equal(
      assertRenderedSigningInventory({
        ...selected,
        manifest: signed,
        imageValues,
        tailscaleValues,
      }),
      true,
    );
    assert.throws(
      () =>
        assertRenderedSigningInventory({
          ...selected,
          manifest: signed,
          imageValues: buildHelmImageValues({ build: currentBuild, external: fresh, registry })
            .values,
          tailscaleValues,
        }),
      'old mirrored Runtime inventory cannot accompany derived signatures',
    );
    const staleTailscale = structuredClone(tailscaleValues);
    staleTailscale['tailscale-operator'].proxyConfig.image.digest = digest;
    assert.throws(() =>
      assertRenderedSigningInventory({
        ...selected,
        manifest: signed,
        imageValues,
        tailscaleValues: staleTailscale,
      }),
    );
    const altered = structuredClone(selection);
    altered.effectiveEvidence.sha256 = '0'.repeat(64);
    assert.throws(() => validateRetainedDerivedSelection(altered));
    for (const mutate of [
      (p) => (p.rootReviewed = false),
      (p) => (p.build.sha256 = '0'.repeat(64)),
      (p) => (p.sourceRevision = 'f'.repeat(40)),
      (p) => (p.releaseConfigDigest = digest),
      (p) => (p.buildId = '22222222-2222-3333-4444-555555555555'),
      (p) => (p.images['tailscale-proxy'] = digest),
      (p) => (p.images.extra = digest),
    ]) {
      const invalid = structuredClone(packet);
      mutate(invalid);
      assert.throws(() => validateRetainedDerivedSupport(invalid));
    }
    const changedRun = structuredClone(run);
    changedRun.config.files[1].sha256 = digest;
    assert.throws(() =>
      validateRetainedDerivedSupport({
        ...packet,
        releaseRun: pin('changed-run.json', changedRun),
      }),
    );
    const controller = fs.readFileSync(
        'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1',
        'utf8',
      ),
      phase = controller.slice(controller.indexOf("    'Builds' {"));
    assert(phase.indexOf('Assert-RetainedDerivedSupport') < phase.indexOf("'builds','submit'"));
    const conversion = phase.indexOf('      Convert-ExternalBuildEvidence');
    assert(conversion >= 0);
    const mergeAt = phase.indexOf("'--retained',$RetainedDerivedSupportPath", conversion),
      renderAt = phase.indexOf("'tools\\deploy\\generate-helm-image-values.mjs'", conversion),
      signAt = phase.indexOf('Invoke-ReleaseImageSigning', conversion);
    assert(mergeAt > conversion && mergeAt < renderAt && renderAt < signAt);
    assert(phase.includes("'external-image-evidence-derived.json'"));
    const fn = controller.slice(
      controller.indexOf('function Assert-RetainedDerivedSupport {'),
      controller.indexOf('function Get-ImageBuildSet {'),
    );
    const check = path.join(dir, 'controller-check.ps1'),
      packetFile = pin('packet.json', packet);
    fs.writeFileSync(
      check,
      `$ErrorActionPreference='Stop'\nSet-StrictMode -Version Latest\n$RetainedDerivedSupportPath='${packetFile.path.replace(/'/g, "''")}'\n$RetainedDerivedSupportSha256='${packetFile.sha256}'\n$project='veyviz-staging';$region='asia-south1';$registry='${registry}';$repoRoot=(Get-Location).Path\nfunction Get-SigningContinuationHash($Path){(Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()}\nfunction Invoke-NativeCommand { param($Stage,$FilePath,$Arguments) if($Stage -cne 'Builds' -or $FilePath -cne 'node' -or $Arguments[2] -cne '--check-retained'){throw 'wrong validation call'}; $script:validated=$true }\n${fn}\n$script:validated=$false;Assert-RetainedDerivedSupport;if(-not $script:validated){throw 'validation missing'}\n$RetainedDerivedSupportSha256='${'0'.repeat(64)}';$script:validated=$false;try { Assert-RetainedDerivedSupport;throw 'unexpected acceptance' } catch { if($_.Exception.Message -cne 'Retained derived support admission changed.'){throw} };if($script:validated){throw 'changed packet reached validator'}\n$tokens=$null;$errors=$null;[System.Management.Automation.Language.Parser]::ParseFile((Join-Path $repoRoot 'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1'),[ref]$tokens,[ref]$errors)|Out-Null;if($errors.Count){throw 'controller parse errors'}\n'actual-controller-function-and-parser-PASS'\n`,
    );
    const result = spawnSync('pwsh', ['-NoProfile', '-File', check], {
      encoding: 'utf8',
      timeout: 30000,
    });
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert(result.stdout.includes('actual-controller-function-and-parser-PASS'));
    const selectionPin = pin('external-image-evidence-selection.json', selection),
      selectionAnchor = {
        path: 'external-image-evidence-selection.json',
        sha256: 'sha256:' + selectionPin.sha256,
      },
      existingPin = pin('selection-run.json', {
        source: { commit: revision },
        config: { digest: configDigest },
        externalEvidenceSelection: selectionAnchor,
        artifacts: [selectionAnchor],
      }),
      restoreCheck = path.join(dir, 'separate-runtime-check.ps1');
    fs.writeFileSync(
      restoreCheck,
      `$ErrorActionPreference='Stop'\nSet-StrictMode -Version Latest\n$preview=$false;$SkipImageSigning=$false;$RetainedDerivedSupportPath='';$RetainedDerivedSupportSha256='';$RunId='separate-runtime';$artifactDir='${dir.replace(/'/g, "''")}';$repoRoot=(Get-Location).Path;$project='veyviz-staging';$region='asia-south1';$registry='${registry}'\n$retainedDerivedSelectionPath=Join-Path $artifactDir 'external-image-evidence-selection.json';$script:externalEvidencePath=Join-Path $artifactDir 'external-image-evidence.json'\nfunction Get-Sha256Digest($Path){'sha256:'+(Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()}\nfunction Invoke-NativeCommand {param($Stage,$FilePath,$Arguments) if($Stage -cne 'Builds' -or $FilePath -cne 'node' -or $Arguments[2] -cne '--check-selection'){throw 'wrong restore validation call'};$script:validated=$true}\n${fn}\n$existing=Get-Content -LiteralPath '${existingPin.path.replace(/'/g, "''")}' -Raw|ConvertFrom-Json;$script:validated=$false;Restore-RetainedDerivedSelection -Existing $existing;if(-not $script:validated -or $script:externalEvidencePath -cne (Join-Path $artifactDir 'external-image-evidence-derived.json')){throw 'separate Runtime silently selected original mirrors'}\n$existing.artifacts[0].sha256='sha256:${'0'.repeat(64)}';$script:validated=$false;try{Restore-RetainedDerivedSelection -Existing $existing;throw 'unexpected changed selection acceptance'}catch{if($_.Exception.Message -cne 'Retained derived selection custody changed or signing skipped.'){throw}};if($script:validated){throw 'changed selection reached validator'}\n'actual-separate-process-Runtime-selection-PASS'\n`,
    );
    const restored = spawnSync('pwsh', ['-NoProfile', '-File', restoreCheck], {
      encoding: 'utf8',
      timeout: 30000,
    });
    assert.equal(restored.status, 0, restored.stderr + restored.stdout);
    assert(restored.stdout.includes('actual-separate-process-Runtime-selection-PASS'));
    const runtimePhase = controller.slice(controller.indexOf("    'Runtime' {"));
    assert(runtimePhase.indexOf("'--assert-rendered'") < runtimePhase.indexOf("-FilePath 'helm'"));
    assert(
      controller.indexOf('Restore-RetainedDerivedSelection -Existing $existing') <
        controller.indexOf('      Assert-SigningContinuationResume -Existing'),
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('missing/forged derived base, origin, source or classification cannot render or sign', () => {
  for (const [field, value] of [
    ['baseImageRef', 'NONE'],
    ['originBuildId', ''],
    ['sourceRevision', ''],
    ['releaseConfigDigest', ''],
    ['mirroredSource', 'vendor'],
    ['classification', 'invented'],
  ]) {
    const effective = merge(build);
    effective.images['tailscale-proxy'][field] = value;
    assert.equal(
      buildImageSigningManifest({ firstPartyBuild, externalBuild, externalEvidence: effective })
        .valid,
      false,
    );
    assert.equal(
      buildHelmImageValues({ build: firstPartyBuild, external: effective, registry }).valid,
      false,
    );
    assert.equal(buildTailscaleImageValues(effective, registry).valid, false);
  }
});

test('derived input paths never force first-party builds; unknown Dockerfile still does', () => {
  const { manifest, issues } = deriveImageInputsFromRepo();
  assert.deepEqual(issues, []);
  const committed = JSON.parse(
    fs.readFileSync(new URL('./image-input-manifest.json', import.meta.url)),
  );
  assert.deepEqual(manifest, committed);
  const selected = classifyChangedPaths(
    [
      'cloudbuild.tailscale-derived.yaml',
      'docker/tailscale-operator/Dockerfile',
      'docker/tailscale-proxy/Dockerfile',
    ],
    manifest,
  );
  assert.equal(selected.full, false);
  assert.equal(selected.invalidated.size, 0);
  assert.equal(classifyChangedPaths(['docker/unknown/Dockerfile'], manifest).full, true);
  assert.deepEqual(config.images, [
    '${_REGISTRY}/tailscale-operator:${_TAG}',
    '${_REGISTRY}/tailscale-proxy:${_TAG}',
  ]);
  for (const [key, base] of DERIVED_SUPPORT_BASES) {
    const df = fs.readFileSync(
      new URL('../../docker/' + key + '/Dockerfile', import.meta.url),
      'utf8',
    );
    assert(df.startsWith('FROM ' + base + '\n'));
    assert(!/^(USER|CMD|ENTRYPOINT|WORKDIR|COPY|ADD)\s/m.test(df));
    assert(df.includes('apk add --no-cache libcrypto3=3.5.9-r0 libssl3=3.5.9-r0'));
    assert(!df.includes('apk add --upgrade'));
    assert(!df.includes('apk upgrade --no-cache libcrypto3='));
    assert(df.includes('cmp /tmp/packages.before /tmp/packages.after'));
    assert(df.includes('sha256sum -c /tmp/binaries.before'));
  }
});


test('reviewed signing-policy successor retains exact current native27 and D03 origins with fresh thirty-case proof', () => {
  const f = initialSigningFixture({ historicalD03: true });
  try {
    f.reviewedSigningPolicySuccessor();
    const result = validateInitialSigningOrigins(f.packet, f);
    assert.equal(result.compatibility.applicationMode, 'reviewed-signing-policy-successor');
    assert.equal(result.sourceOrigins.firstParty.buildId, 'c0761e08-6e15-4a0c-9a24-90d3bae5303f');
    assert.equal(result.sourceOrigins.firstParty.sourceRevision, '1cd03bab0a1690cf0ebd09b6c1f15f21ed52b3db');
    assert.equal(result.sourceOrigins.firstParty.releaseConfigDigest, 'sha256:d93b4f8ed18077e3a5fd623be95537f69501aaf0f2566c98d2d414ed7608eb41');
    assert.equal(result.manifest.records.length, 38);
    assert.equal(result.compatibility.currentQualificationBinding.caseNames.length, 30);
    assert(result.compatibility.sourceObservationBinding.historicalConfigurationJoin);
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('reviewed signing-policy successor refuses application global recipe and unlisted Git changes', () => {
  for (const relative of ['services/recordings/src/main.ts', 'pnpm-lock.yaml', 'cloudbuild.images.yaml', 'tools/deploy/unreviewed-control.mjs']) {
    const f = initialSigningFixture({ historicalD03: true });
    try {
      const state = f.reviewedSigningPolicySuccessor();
      const files = f.sourceTrees.get(f.executorSource);
      files.set(relative, (files.get(relative) ?? '') + '\n# unreviewed input bytes\n');
      f.changedPaths.push(relative); state.refresh();
      assert.throws(() => validateInitialSigningOrigins(f.packet, f));
      assert(!f.calls.some(args => args.includes('submit')));
    } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
  }
});

test('reviewed signing-policy successor refuses extra acceptances weaker thresholds and changed signing tools', () => {
  for (const mutate of [
    text => text.replace('const ACCEPTED = [', 'const ACCEPTED = [\n          {"image":"mongodb","package":"extra","vulnerability":"extra","expires":"2099-01-01"},'),
    text => text.replace('      - critical', '      - high'),
    text => text.replace('_GRYPE_IMAGE: docker.io/anchore/grype@sha256:', '_GRYPE_IMAGE: docker.io/changed/grype@sha256:'),
    text => text.replace('  - id: cosign-verify\n', '  - id: removed-cosign-verify\n'),
  ]) {
    const f = initialSigningFixture({ historicalD03: true });
    try {
      const state = f.reviewedSigningPolicySuccessor(), files = f.sourceTrees.get(f.executorSource);
      const before = files.get('cloudbuild.sign-image.yaml'), after = mutate(before);
      assert.notEqual(after, before); files.set('cloudbuild.sign-image.yaml', after); state.refresh();
      assert.throws(() => validateInitialSigningOrigins(f.packet, f));
    } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
  }
});

test('reviewed signing-policy successor refuses snapshot stale proof missing D03 and replaced native origins', () => {
  for (const mutate of [
    (f) => { f.packet.executor.snapshot = f.pin('wrong-policy-snapshot.json', JSON.parse(fs.readFileSync(f.packet.firstParty.snapshot.path))); },
    (f, state) => { state.control.substitutions._SOURCE_REVISION = 'b'.repeat(40); state.repin(); },
    (f, state) => { state.manifest.substitutions._RELEASE_CONFIG_DIGEST = 'sha256:' + 'b'.repeat(64); state.repin(); },
    (f) => { delete f.packet.derivedSupport.sourceObservation; },
    (f) => { f.packet.controlQualification.expectedTests = 26; },
    (f, state) => { state.result.skipped = 1; state.repin(); },
    (f, state) => { state.main.id = '88888888-2222-3333-4444-555555555555'; f.native.set(state.main.id, state.main); state.repin(); },
  ]) {
    const f = initialSigningFixture({ historicalD03: true });
    try {
      const state = f.reviewedSigningPolicySuccessor(); mutate(f, state);
      assert.throws(() => validateInitialSigningOrigins(f.packet, f));
    } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
  }
});
