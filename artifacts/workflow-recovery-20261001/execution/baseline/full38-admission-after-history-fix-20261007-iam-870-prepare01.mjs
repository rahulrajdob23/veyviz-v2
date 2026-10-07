import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
const repo = 'C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2';
const base = path.dirname(fileURLToPath(import.meta.url));
const prefix = 'full38-admission-after-history-fix-20261007-';
const yaml = createRequire(path.join(repo, 'package.json'))('js-yaml');
const planner = await import(pathToFileURL(path.join(repo, 'tools/deploy/compute-image-build-set.mjs')));
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const pin = file => ({ path: file, sha256: hash(file) });
const write = (name, value) => { const file = path.join(base, prefix + name); fs.writeFileSync(file, value, { flag: 'wx' }); return file; };
const commit = '870cd5bf5a05a77c23a130f42edde2c62bcd5f67';
const git = args => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
assert.equal(git(['rev-parse', 'HEAD']), commit);
assert.equal(git(['status', '--porcelain=v1', '--untracked-files=all']), '');
const changed = git(['diff', '--name-only', 'c7e7c7a235681b5e8f3da07a730035cf073a77ed', commit]).split('\n').sort();
const approved = ['services/iam/src/domain/keycloak-provisioner.service.ts', 'services/iam/src/domain/keycloak-provisioner.service.spec.ts', 'services/iam/src/tenant-client-reconcile.main.ts', 'services/iam/src/tenant-client-reconcile.main.spec.ts'].sort();
assert.deepEqual(changed, approved);
const manifest = JSON.parse(fs.readFileSync(path.join(repo, 'tools/deploy/image-input-manifest.json')));
const derived = planner.deriveImageInputsFromRepo();
assert.deepEqual(derived.issues, []);
assert.equal(planner.serializeManifest(derived.manifest), planner.serializeManifest(manifest));
const scope = planner.classifyChangedPaths(changed, manifest);
assert.equal(scope.full, false);
assert.deepEqual([...scope.invalidated], ['iam-service']);
const original = yaml.load(fs.readFileSync(path.join(repo, 'cloudbuild.images.yaml'), 'utf8'));
const narrowed = planner.narrowCloudBuildConfig(original, { build: ['iam-service'] });
assert.equal(narrowed.valid, true);
assert.deepEqual(narrowed.config.steps.map(row => row.id), ['verify-release-provenance', 'buildx-init', 'iam-service']);
for (const step of narrowed.config.steps) assert.deepEqual(step, original.steps.find(row => row.id === step.id));
assert.equal(narrowed.config.images.length, 1);
const configPath = write('iam-870-only-cloudbuild01.yaml', yaml.dump(narrowed.config, { lineWidth: -1, noRefs: true }));
const snapshotPath = path.join(base, prefix + 'iam-870-config01.json');
const snapshot = JSON.parse(fs.readFileSync(snapshotPath));
assert.equal(snapshot.digest, 'sha256:dfef36d77e7dd80d13dd544b0d620901db824dfeca92b9c60c18c077ad364e9e');
const runId = 'acceptance-iam-receipt-870cd5bf5-20261007-build01';
const serviceAccount = 'projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com';
const registry = 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz';
const repositoryResource = 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2';
const substitutions = { _REGISTRY: registry, _TAG: runId, _RELEASE_SERVICE_ACCOUNT: serviceAccount, _SOURCE_REVISION: commit, _RELEASE_CONFIG_DIGEST: snapshot.digest, _CACHE_TAG: 'buildcache' };
const replacements = { ...substitutions, PROJECT_ID: 'veyviz-staging' };
const resolve = value => typeof value === 'string' ? value.replace(/\$\{([A-Z_][A-Z_0-9]*)\}|\$([A-Z_][A-Z_0-9]*)/g, (whole, braced, plain) => replacements[braced ?? plain] ?? whole) : Array.isArray(value) ? value.map(resolve) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, row]) => [key, resolve(row)])) : value;
const expected = { projectId: 'veyviz-staging', serviceAccount, source: { connectedRepository: { repository: repositoryResource, revision: commit } }, substitutions, steps: resolve(narrowed.config.steps), images: resolve(narrowed.config.images) };
const expectedPath = write('iam-870-native-expected-request01.json', JSON.stringify(expected, null, 2) + '\n');
let command = fs.readFileSync(path.join(base, prefix + 'lpr-d148-command02.ps1'), 'utf8');
command = command.replaceAll('d148e5c8fd449c0a8f38e26d0b68541c28281135', commit).replaceAll('lpr-service', 'iam-service').replaceAll('sha256:efdfa6c407e05ea7c1773ad3b5bc22b6c641f787f68945c5c9a7a473442fa68e', snapshot.digest).replace('One LPR build submitted:', 'One IAM build submitted:');
const commandPath = write('iam-870-command01.ps1', command);
const packet = { kind: 'one-affected-iam-native-build-root-admitted', schemaVersion: 1, rootReviewed: true, launchReady: true, rootExecutorAdmissionPending: false,
  sourceCommit: commit, sourceTree: git(['rev-parse', `${commit}^{tree}`]), repoRoot: repo, runId, project: 'veyviz-staging', projectNumber: '687844045024', region: 'asia-south1', registry, repositoryResource, serviceAccount,
  ExpectedBuildImages: 'iam-service', canonicalSteps: expected.steps.map(row => row.id), retainedStepsFullyEqual: true, exactChangedSourcePaths: changed,
  config: pin(configPath), configSnapshot: pin(snapshotPath), releaseConfig: snapshot, releaseConfigDigest: snapshot.digest,
  collector: pin(path.join(base, prefix + 'iam-870-collect01.ps1')), submissionGuard: pin(commandPath), nativeExpectedRequest: pin(expectedPath),
  canonicalPlanner: pin(path.join(repo, 'tools/deploy/compute-image-build-set.mjs')), committedCloudBuild: pin(path.join(repo, 'cloudbuild.images.yaml')), canonicalInputManifest: pin(path.join(repo, 'tools/deploy/image-input-manifest.json')),
  canonicalOrchestrator: pin(path.join(repo, 'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1')), canonicalWrapper: pin(path.join(repo, 'tools/deploy/invoke-veyviz-staging-deploy.ps1')),
  sourcePins: changed.map(relative => pin(path.join(repo, relative))), sourceArchiveCustody: { mode: 'connected-repository exact revision; no local upload', sourceTree: git(['rev-parse', `${commit}^{tree}`]), gcloudIgnore: pin(path.join(repo, '.gcloudignore')), dockerIgnore: pin(path.join(repo, '.dockerignore')), canonicalIamInputs: manifest.images['iam-service'], gcloudIgnoreAppliedToConnectedFetch: false },
  buildGateCustody: ['iam-creation-receipt-source-commit01.json', 'iam-creation-receipt-checks02.json', 'final-candidate-authenticated-full38-closure01.json'].map(name => pin(path.join(base, prefix + name))),
  authorizedBudget: { affectedImageBuilds: 1, affectedInitialSigners: 1, retainedImageBuilds: 0, retainedSigningJobs: 0, externalMirrors: 0, retries: 0, helmEffects: 0 },
  rootAuthorization: 'ROOT task after published clean 870 source: proceed canonical ONE affected IAM Cloud Build plus ONE native14-step initial signer. Runtime remains held.',
  creationCustody: 'Safe POST201 UUID/realm/client/invocation result and native hook output; ROOT read-only external Job/Pod/log collector before Helm. Native producer compiled-image qualification pending.',
};
const packetPath = write('iam-870-ROOT-READY01.json', JSON.stringify(packet, null, 2) + '\n');
console.log(JSON.stringify({ packet: pin(packetPath), command: pin(commandPath), config: pin(configPath), expectedRequest: pin(expectedPath), scope: ['iam-service'], source: commit, remoteCalls: 0 }));
