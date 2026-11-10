#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import {
  DERIVED_SUPPORT_BASES,
  EXTERNAL_IMAGES,
  EXPECTED_EXTERNAL_SOURCES,
  derivedSupportIssues,
} from './generate-helm-image-values.mjs';
import { buildImageSigningManifest } from './generate-image-signing-manifest.mjs';
import { mergeFirstPartyBuildEvidence } from './merge-first-party-build-evidence.mjs';
import { EXPECTED_IMAGES } from './validate-cloudbuild-images.mjs';
import { deriveImageInputs, classifyChangedPaths, defaultGit } from './compute-image-build-set.mjs';
import { shellInvocation } from '../quality/run-staging-route-matrix.mjs';

export function validateDerivedSupportBaseline(packet) {
  assert.equal(
    packet.originalManifest.sha256,
    '97c9936044d9ab5676a61fefb209059a294d48dd793e312d400e919732fd966b',
  );
  const read = (pin) => {
    const bytes = fs.readFileSync(pin.path);
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), pin.sha256);
    return JSON.parse(bytes);
  };
  const original = read(packet.originalManifest);
  const firstPartyBuild = read(packet.firstPartyBuild),
    externalBuild = read(packet.externalBuild),
    externalEvidence = read(packet.externalEvidence);
  const regenerated = buildImageSigningManifest({
    firstPartyBuild,
    externalBuild,
    externalEvidence,
  });
  assert(regenerated.valid, regenerated.issues.join('\n'));
  assert.equal(regenerated.records.length, 38);
  assert.deepEqual(regenerated.records, original.records);
  return true;
}

export function mergeDerivedSupportEvidence({
  baseline,
  externalBuild,
  derivedBuild,
  config,
  registry,
  sourceRevision,
  releaseConfigDigest,
  project = 'veyviz-staging',
  region = 'asia-south1',
}) {
  assert.equal(project, 'veyviz-staging');
  assert.equal(region, 'asia-south1');
  assert.match(sourceRevision, /^[a-f0-9]{40}$/);
  assert.match(releaseConfigDigest, /^sha256:[a-f0-9]{64}$/);
  assert.equal(derivedBuild.status, 'SUCCESS');
  assert.match(derivedBuild.id, /^[a-f0-9-]{36}$/);
  assert.equal(derivedBuild.projectId, project);
  assert.equal(
    derivedBuild.name,
    `projects/687844045024/locations/${region}/builds/${derivedBuild.id}`,
  );
  assert.equal(
    derivedBuild.serviceAccount,
    `projects/${project}/serviceAccounts/${project}-release-build@${project}.iam.gserviceaccount.com`,
  );
  assert.equal(derivedBuild.substitutions._SOURCE_REVISION, sourceRevision);
  assert.equal(derivedBuild.substitutions._RELEASE_CONFIG_DIGEST, releaseConfigDigest);
  assert.equal(derivedBuild.substitutions._REGISTRY, registry);
  assert(
    derivedBuild.source?.connectedRepository?.revision === sourceRevision ||
      derivedBuild.sourceProvenance?.resolvedRepoSource?.commitSha === sourceRevision,
    'authenticated derived source revision required',
  );
  assert.equal(derivedBuild.options.logging, 'CLOUD_LOGGING_ONLY');
  assert.equal(derivedBuild.options.requestedVerifyOption, 'VERIFIED');
  assert(!derivedBuild.secrets?.length && !derivedBuild.availableSecrets);
  const substitutions = {
    ...config.substitutions,
    ...derivedBuild.substitutions,
    PROJECT_ID: project,
    LOCATION: region,
  };
  const resolve = (v) =>
    typeof v === 'string'
      ? v.replace(/\$\{([A-Z_]+)\}/g, (m, k) => substitutions[k] ?? m)
      : Array.isArray(v)
        ? v.map(resolve)
        : v && typeof v === 'object'
          ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolve(x)]))
          : v;
  assert.equal(derivedBuild.steps.length, config.steps.length);
  config.steps.forEach((step, i) => {
    const expected = resolve(step),
      actual = derivedBuild.steps[i];
    assert.equal(actual.status, 'SUCCESS');
    for (const field of [
      'id',
      'name',
      'args',
      'env',
      'waitFor',
      'entrypoint',
      'dir',
      'secretEnv',
      'script',
      'volumes',
      'timeout',
      'allowExitCodes',
      'allowFailure',
      'automapSubstitutions',
    ])
      assert.deepEqual(
        actual[field] ?? null,
        expected[field] ?? null,
        `derived step ${step.id}:${field}`,
      );
  });
  const entries = derivedBuild.results?.images ?? [];
  assert.equal(entries.length, 2);
  assert.deepEqual(Object.keys(baseline.images).sort(), [...EXTERNAL_IMAGES].sort());
  assert(externalBuild.id, 'original external origin required');
  const images = structuredClone(baseline.images);
  for (const [key, baseImageRef] of DERIVED_SUPPORT_BASES) {
    const matches = entries.filter(
      (x) => x.name === `${registry}/${key}:${derivedBuild.substitutions._TAG}`,
    );
    assert.equal(matches.length, 1, `one native digest for ${key}`);
    assert.match(matches[0].digest, /^sha256:[a-f0-9]{64}$/);
    images[key] = {
      repository: `${registry}/${key}`,
      digest: matches[0].digest,
      source: 'NONE',
      classification: 'derived-support',
      mirroredSource: 'NONE',
      originBuildId: derivedBuild.id,
      sourceRevision,
      releaseConfigDigest,
      baseImageRef,
    };
    assert.deepEqual(derivedSupportIssues(key, images[key]), []);
  }
  for (const key of EXTERNAL_IMAGES.filter((k) => !DERIVED_SUPPORT_BASES.has(k))) {
    assert.equal(images[key].source, EXPECTED_EXTERNAL_SOURCES.get(key));
    assert.equal(images[key].classification ?? 'mirrored-support', 'mirrored-support');
    assert.deepEqual(images[key], baseline.images[key]);
  }
  return { ...baseline, images };
}

export function validateRetainedDerivedSupport(packet) {
  assert.equal(packet.schema, 1);
  assert.equal(packet.rootReviewed, true);
  assert.equal(packet.project, 'veyviz-staging');
  assert.equal(packet.region, 'asia-south1');
  const read = (pin) => {
    assert.match(pin.sha256, /^[a-f0-9]{64}$/);
    const bytes = fs.readFileSync(pin.path);
    assert.equal(
      crypto.createHash('sha256').update(bytes).digest('hex'),
      pin.sha256,
      'retained derived input pin',
    );
    return bytes;
  };
  const derivedBuild = JSON.parse(read(packet.build)),
    run = JSON.parse(read(packet.releaseRun)),
    config = yaml.load(read(packet.config).toString());
  assert.equal(run.schemaVersion, 1);
  assert.equal(run.target.project, packet.project);
  assert.equal(run.target.region, packet.region);
  assert.equal(run.source.clean, true);
  assert.equal(run.source.pushedReachable, true);
  assert.equal(run.source.commit, packet.sourceRevision);
  assert.equal(run.config.digest, packet.releaseConfigDigest);
  assert.equal(derivedBuild.id, packet.buildId);
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  for (const relative of [
    'cloudbuild.tailscale-derived.yaml',
    'docker/tailscale-operator/Dockerfile',
    'docker/tailscale-proxy/Dockerfile',
  ]) {
    const recorded = run.config.files.filter((pin) => pin.path === relative);
    assert.equal(recorded.length, 1);
    assert.equal(
      'sha256:' +
        crypto
          .createHash('sha256')
          .update(fs.readFileSync(path.join(repo, relative)))
          .digest('hex'),
      recorded[0].sha256,
      'retained derived recipe unchanged',
    );
    if (relative === 'cloudbuild.tailscale-derived.yaml')
      assert.equal(recorded[0].sha256, 'sha256:' + packet.config.sha256);
  }
  const baseline = JSON.parse(read(packet.externalEvidence)),
    externalBuild = JSON.parse(read(packet.externalBuild));
  const inputs = {
    derivedBuild,
    config,
    registry: packet.registry,
    sourceRevision: packet.sourceRevision,
    releaseConfigDigest: packet.releaseConfigDigest,
    project: packet.project,
    region: packet.region,
  };
  const effective = mergeDerivedSupportEvidence({ baseline, externalBuild, ...inputs });
  assert.deepEqual(Object.keys(packet.images).sort(), [...DERIVED_SUPPORT_BASES.keys()].sort());
  for (const key of DERIVED_SUPPORT_BASES.keys())
    assert.equal(effective.images[key].digest, packet.images[key]);
  return inputs;
}

export function validateRetainedDerivedSelection(selection) {
  assert.equal(selection.schema, 1);
  assert.equal(selection.project, 'veyviz-staging');
  assert.equal(selection.region, 'asia-south1');
  assert.match(selection.runId, /^[A-Za-z0-9._-]+$/);
  assert.match(selection.sourceRevision, /^[a-f0-9]{40}$/);
  assert.match(selection.releaseConfigDigest, /^sha256:[a-f0-9]{64}$/);
  const read = (pin) => {
    assert.match(pin.sha256, /^[a-f0-9]{64}$/);
    const bytes = fs.readFileSync(pin.path);
    assert.equal(
      crypto.createHash('sha256').update(bytes).digest('hex'),
      pin.sha256,
      'retained selection input pin',
    );
    return JSON.parse(bytes);
  };
  const inputs = validateRetainedDerivedSupport(read(selection.packet));
  assert.equal(inputs.registry, selection.registry);
  const firstPartyBuild = read(selection.firstPartyBuild);
  assert.equal(firstPartyBuild.status, 'SUCCESS');
  assert.equal(firstPartyBuild.substitutions._SOURCE_REVISION, selection.sourceRevision);
  assert.equal(firstPartyBuild.substitutions._RELEASE_CONFIG_DIGEST, selection.releaseConfigDigest);
  const externalBuild = read(selection.externalBuild),
    mirrored = read(selection.mirroredEvidence),
    effective = read(selection.effectiveEvidence);
  assert.equal(externalBuild.status, 'SUCCESS');
  assert.deepEqual(
    effective,
    mergeDerivedSupportEvidence({ baseline: mirrored, externalBuild, ...inputs }),
    'exact persisted two-origin merge',
  );
  return {
    firstPartyBuild,
    externalBuild,
    externalEvidence: effective,
    registry: selection.registry,
  };
}

const INITIAL_SIGNING_KIND = 'initial-signing-origins-v1';
const INITIAL_CONFIG_ADDITIONS = [
  'deploy/helm/veyviz-hub/files/recordings/20261108-recording-export-recovery-ttl.mjs',
  'deploy/helm/veyviz-hub/files/recordings/run-export-ttl.mjs',
  'deploy/helm/veyviz-hub/files/reports-seccomp.json',
  'deploy/helm/veyviz-hub/files/reports-seccomp-installer.cjs',
  'deploy/helm/veyviz-hub/templates/recordings-export-ttl-migration.yaml',
];
const INITIAL_CONTROLLER = 'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1';
const INITIAL_CONTROL_FILES = new Set([
  INITIAL_CONTROLLER,
  'cloudbuild.staging-runtime.yaml',
  'tools/deploy/merge-derived-support-evidence.mjs',
  'tools/deploy/derived-support-route.test.mjs',
]);
const REVIEWED_POLICY_SUCCESSOR_PATHS = [
  'cloudbuild.sign-image.yaml',
  'tools/deploy/merge-derived-support-evidence.mjs',
  'tools/deploy/derived-support-route.test.mjs',
];
const INITIAL_SUPPORT_RECIPES = ['docker/tailscale-operator/Dockerfile', 'docker/tailscale-proxy/Dockerfile'];
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const readInitialBytes = (pin) => {
  assert.match(pin?.sha256 ?? '', /^[a-f0-9]{64}$/);
  const bytes = fs.readFileSync(pin.path);
  assert.equal(sha256(bytes), pin.sha256, 'initial signing input custody');
  return bytes;
};
const readInitialPin = (pin) => JSON.parse(readInitialBytes(pin));

export function validateD03HistoricalConfiguration({ declaredSnapshot, retainedPacket, derivedBuild,
  originalRun, observation, observationBuild, sourceFile }) {
  const source = 'd03cbdadf4f4d116e0fb64c802b35e149f84aa05';
  const declaredDigest = 'sha256:6693ebfb2746b4f312275d6464ab365628346ae7175efd462056d4dd8de0abb1';
  const observedDigest = 'sha256:2176b1131cfa3da5a5965a1bff3e390d1df78d09ba6f0251c4b103a10916fb52';
  const buildId = '6ad34b55-f723-4ecd-a593-e7de5d135d76';
  const locks = ['deploy/terraform/bootstrap-project/.terraform.lock.hcl',
    'deploy/terraform/bootstrap-state/.terraform.lock.hcl', 'deploy/terraform/envs/prod/.terraform.lock.hcl'];
  assert.equal(retainedPacket.sourceRevision, source, 'D03 representation source');
  assert.equal(retainedPacket.releaseConfigDigest, declaredDigest, 'D03 original image configuration');
  assert.equal(retainedPacket.buildId, buildId);
  assert.equal(derivedBuild.id, buildId);
  assert.equal(derivedBuild.substitutions._SOURCE_REVISION, source);
  assert.equal(derivedBuild.substitutions._RELEASE_CONFIG_DIGEST, declaredDigest);
  assert.equal(originalRun.source.commit, source);
  assert.equal(observation.source.commit, source);
  assert.equal(observationBuild.substitutions._SOURCE_REVISION, source);
  assert.equal(observationBuild.substitutions._RELEASE_CONFIG_DIGEST, observedDigest);
  assert.equal(observation.executor.sourceRevision, source);
  assert.equal(observation.executor.releaseConfigDigest, observedDigest);
  assert.deepEqual(observation.configuration, originalRun.config, 'D03 genuine observed configuration');
  const entries = (snapshot, digest, count) => {
    assert.equal(snapshot.digest, digest, 'D03 original ordered configuration identity');
    assert.equal(snapshot.files.length, count);
    const result = new Map();
    for (const entry of snapshot.files) {
      assert.equal(typeof entry.path, 'string');
      assert.match(entry.sha256, /^sha256:[a-f0-9]{64}$/);
      assert(!result.has(entry.path), 'duplicate D03 configuration path');
      result.set(entry.path, entry.sha256);
    }
    assert.equal('sha256:' + sha256(snapshot.files.map(entry => `${entry.path}=${entry.sha256}`).join('\n')), digest,
      'D03 historical order must not be rewritten');
    return result;
  };
  const declared = entries(declaredSnapshot, declaredDigest, 140);
  const observed = entries(originalRun.config, observedDigest, 137);
  assert.deepEqual([...declared.keys()].filter(key => !observed.has(key)).sort(), [...locks].sort(),
    'only the three exact D03 hidden Terraform locks may be omitted');
  for (const [key, digest] of observed) assert.equal(declared.get(key), digest, 'D03 common configuration bytes:' + key);
  for (const relative of locks) assert.equal(declared.get(relative), 'sha256:' + sha256(sourceFile(source, relative)),
    'D03 omitted lock must match original Git bytes:' + relative);
  return { kind: 'd03-linux-hidden-lockfiles-v1', sourceRevision: source, originBuildId: buildId,
    imageDeclaredConfigDigest: declaredDigest, observedRunConfigDigest: observedDigest,
    omittedLockfiles: locks.map(relative => ({ path: relative, sha256: declared.get(relative) })) };
}

function initialGcloud(args) {
  const invocation = shellInvocation(process.platform === 'win32' ? 'gcloud.cmd' : 'gcloud', args);
  const result = spawnSync(invocation.command, invocation.args, {
    encoding: 'utf8', timeout: 60_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true,
    env: { ...process.env, CLOUDSDK_CORE_DISABLE_PROMPTS: '1' },
  });
  assert(!result.error && result.status === 0, 'fresh initial signing native observation failed');
  return result.stdout.trim();
}

// Initial signing admits built origins, not a same-source retained-run resume.
export function validateInitialSigningOrigins(packet, {
  executorSource, executorConfig, git = defaultGit, gcloud = initialGcloud,
} = {}) {
  assert.equal(packet.schema, 1);
  assert.equal(packet.kind, INITIAL_SIGNING_KIND);
  assert(packet.applicationMode === undefined || ['same-source', 'reviewed-signing-policy-successor'].includes(packet.applicationMode), 'unknown initial signing application mode');
  const sameSource = packet.applicationMode === 'same-source';
  const policySuccessor = packet.applicationMode === 'reviewed-signing-policy-successor';
  const currentApplication = sameSource || policySuccessor;
  if (policySuccessor) assert(packet.derivedSupport.d03HistoricalConfigSnapshot && packet.derivedSupport.sourceObservation &&
    packet.derivedSupport.observationBuild && packet.derivedSupport.collector, 'policy successor requires complete genuine D03 proof');
  assert.equal(packet.project, 'veyviz-staging');
  assert.equal(packet.region, 'asia-south1');
  assert.equal(packet.registry, 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz');
  assert.match(packet.runId, /^[A-Za-z0-9._-]+$/);
  assert.match(executorSource ?? '', /^[a-f0-9]{40}$/);
  assert.match(executorConfig ?? '', /^sha256:[a-f0-9]{64}$/);
  assert.equal(packet.executor.sourceRevision, executorSource);
  assert.equal(packet.executor.releaseConfigDigest, executorConfig);
  const runGit = (args) => {
    const result = git(args);
    assert.equal(result.status, 0, 'initial signing Git evidence unavailable');
    return result.stdout;
  };
  assert.equal(runGit(['rev-parse', 'HEAD']).trim(), executorSource, 'initial signing executor checkout');
  const sourceFile = (revision, relative) => {
    assert.match(revision, /^[a-f0-9]{40}$/);
    assert(relative && !relative.startsWith('/') && !relative.includes('..') && !/[\\\x00-\x1f:]/u.test(relative));
    return runGit(['show', `${revision}:${relative}`]);
  };
  const snapshots = (pin, revision, expectedDigest, expectedCount) => {
    const document = readInitialPin(pin);
    const snapshot = document.schemaVersion === 1 ? document.config : document;
    assert.equal(snapshot.digest, expectedDigest, 'initial signing original configuration identity');
    if (expectedCount !== undefined) assert.equal(snapshot.files.length, expectedCount);
    const files = new Map();
    for (const entry of snapshot.files) {
      assert(!files.has(entry.path), 'duplicate initial signing configuration path');
      assert.match(entry.sha256, /^sha256:[a-f0-9]{64}$/);
      files.set(entry.path, entry.sha256);
      assert.equal(entry.sha256, 'sha256:' + sha256(entry.path === 'runtime-values-selection'
        ? 'none' : sourceFile(revision, entry.path)), 'initial signing configuration Git bytes:' + entry.path);
    }
    assert.equal('sha256:' + sha256(snapshot.files.map((entry) => `${entry.path}=${entry.sha256}`).join('\n')), snapshot.digest);
    return files;
  };
  const delta = (before, after) => ({
    added: [...after.keys()].filter((key) => !before.has(key)).sort(),
    removed: [...before.keys()].filter((key) => !after.has(key)).sort(),
    changed: [...before.keys()].filter((key) => after.has(key) && before.get(key) !== after.get(key)).sort(),
  });
  const observations = [];
  const freshBuild = (pin, { sourced = true, imageBuild = true } = {}) => {
    const original = readInitialPin(pin);
    assert.match(original.id, /^[a-f0-9-]{36}$/);
    const current = JSON.parse(gcloud(['builds', 'describe', original.id, '--project=veyviz-staging', '--region=asia-south1', '--format=json']));
    for (const field of ['id', 'projectId', 'name', 'status', 'source', 'substitutions', 'steps', 'results', 'serviceAccount', 'options', 'secrets', 'availableSecrets'])
      assert.deepEqual(current[field] ?? null, original[field] ?? null, 'fresh native origin changed:' + field);
    assert.equal(current.status, 'SUCCESS');
    assert.equal(current.projectId, packet.project);
    assert.equal(current.name, `projects/687844045024/locations/asia-south1/builds/${current.id}`);
    assert(current.steps.length && current.steps.every((step) => step.status === 'SUCCESS'));
    assert(!current.secrets?.length && !current.availableSecrets);
    if (imageBuild) {
      assert.equal(current.serviceAccount, `projects/${packet.project}/serviceAccounts/${packet.project}-release-build@${packet.project}.iam.gserviceaccount.com`);
      assert.equal(current.options?.logging, 'CLOUD_LOGGING_ONLY');
      assert.equal(current.options?.requestedVerifyOption, 'VERIFIED');
      assert.equal(current.substitutions._REGISTRY, packet.registry);
    }
    if (sourced) {
      assert.match(current.substitutions._SOURCE_REVISION, /^[a-f0-9]{40}$/);
      assert.equal(current.source?.connectedRepository?.revision ?? current.sourceProvenance?.resolvedRepoSource?.commitSha, current.substitutions._SOURCE_REVISION);
    } else assert.deepEqual(current.source ?? {}, {}, 'mirrored native build has no Git checkout authority');
    observations.push({ kind: 'build', observedAt: new Date().toISOString(), native: current });
    return current;
  };
  const nativeFirstParty = freshBuild(packet.firstParty.build);
  const externalBuild = freshBuild(packet.mirrors.build, { sourced: false });
  const retainedPacket = readInitialPin(packet.derivedSupport);
  assert.equal(retainedPacket.registry, packet.registry);
  const derivedBuild = freshBuild(retainedPacket.build);
  let retained, sourceObservationBinding = null, supportSnapshotPin = retainedPacket.releaseRun;
  const supportEnvelope = packet.derivedSupport;
  if (supportEnvelope.d03HistoricalConfigSnapshot) {
    assert(supportEnvelope.sourceObservation && supportEnvelope.observationBuild && supportEnvelope.collector,
      'D03 representation requires a complete genuine source observation');
  }
  if (supportEnvelope.sourceObservation || supportEnvelope.observationBuild || supportEnvelope.collector) {
    const observation = readInitialPin(supportEnvelope.sourceObservation);
    const collector = readInitialBytes(supportEnvelope.collector);
    const observationBuild = freshBuild(supportEnvelope.observationBuild, { imageBuild: false });
    const originalRun = readInitialPin(retainedPacket.releaseRun);
    assert.equal(observation.schemaVersion, 1);
    assert.equal(observation.kind, 'canonical-source-observation-v1');
    assert.equal(originalRun.schemaVersion, 1);
    assert.equal(originalRun.target.project, packet.project);
    assert.equal(originalRun.target.region, packet.region);
    assert.equal(originalRun.target.cluster, 'veyviz-staging-gke-asia-south1');
    assert.equal(originalRun.target.namespace, 'veyviz-staging');
    assert.match(originalRun.runId, /^[A-Za-z0-9._-]+$/);
    assert.equal(observation.runId, originalRun.runId);
    assert.equal(observation.project, packet.project);
    assert.equal(observation.region, packet.region);
    assert.equal(originalRun.source.clean, true);
    assert.equal(originalRun.source.pushedReachable, false, 'source observation never rewrites canonical run flags');
    assert.equal(observation.source.clean, true);
    assert.equal(observation.source.pushedReachable, true);
    for (const field of ['commit', 'branch', 'remote', 'remoteUrl']) {
      assert.equal(typeof originalRun.source[field], 'string');
      assert(originalRun.source[field]);
      assert.equal(observation.source[field], originalRun.source[field], 'observed source joins genuine run:' + field);
    }
    assert.equal(observation.source.commit, retainedPacket.sourceRevision);
    assert.match(observation.sourceTree, /^[a-f0-9]{40}$/);
    assert.equal(observation.sourceTree, runGit(['rev-parse', `${originalRun.source.commit}^{tree}`]).trim(), 'observed canonical source tree');
    assert.deepEqual(observation.configuration, originalRun.config, 'observed configuration equals genuine run');
    let historicalConfigurationJoin = null;
    if (supportEnvelope.d03HistoricalConfigSnapshot) {
      historicalConfigurationJoin = validateD03HistoricalConfiguration({
        declaredSnapshot: readInitialPin(supportEnvelope.d03HistoricalConfigSnapshot), retainedPacket,
        derivedBuild, originalRun, observation, observationBuild, sourceFile,
      });
      supportSnapshotPin = supportEnvelope.d03HistoricalConfigSnapshot;
    } else assert.equal(observation.configuration.digest, retainedPacket.releaseConfigDigest);
    const observedConfig = observation.configuration.digest;
    assert.equal(observation.nativeBuildId, observationBuild.id);
    assert.equal(observationBuild.substitutions._SOURCE_REVISION, retainedPacket.sourceRevision);
    assert.equal(observationBuild.substitutions._RELEASE_CONFIG_DIGEST, observedConfig);
    const observerAccount = 'projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com';
    assert.equal(observationBuild.serviceAccount, observerAccount);
    assert.equal(observationBuild.options?.logging, 'CLOUD_LOGGING_ONLY');
    assert.deepEqual(observation.executor, { sourceRevision: retainedPacket.sourceRevision,
      releaseConfigDigest: observedConfig, serviceAccount: observerAccount });
    assert.equal(observation.collectorSha256, supportEnvelope.collector.sha256);
    assert.equal(observation.releaseRunSha256, retainedPacket.releaseRun.sha256);
    const collectorSteps = observationBuild.steps.filter((step) => step.id === 'observe-canonical-source');
    assert.equal(collectorSteps.length, 1);
    const collectorStep = collectorSteps[0], collectorIndex = observationBuild.steps.indexOf(collectorStep);
    assert(collectorIndex > 0, 'observation follows the canonical Foundation operation');
    assert.equal(collectorStep.name, 'mcr.microsoft.com/powershell:7.5-ubuntu-24.04');
    assert.equal(collectorStep.entrypoint, 'bash');
    assert.deepEqual(collectorStep.args, ['-ceu', `printf '%s' '${collector.toString('base64')}' | base64 --decode | bash`], 'native executed exact pinned collector');
    if (collectorStep.waitFor) {
      assert(collectorStep.waitFor.length && !collectorStep.waitFor.includes('-'));
      assert(collectorStep.waitFor.includes(observationBuild.steps[collectorIndex - 1].id), 'observation cannot race canonical Foundation completion');
    }
    assert.equal(retainedPacket.schema, 1);
    assert.equal(retainedPacket.rootReviewed, true);
    assert.equal(retainedPacket.project, packet.project);
    assert.equal(retainedPacket.region, packet.region);
    for (const relative of ['cloudbuild.tailscale-derived.yaml', ...INITIAL_SUPPORT_RECIPES]) {
      const recorded = originalRun.config.files.filter((entry) => entry.path === relative);
      assert.equal(recorded.length, 1);
      assert.equal(recorded[0].sha256, 'sha256:' + sha256(fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..', relative))), 'observed retained recipe unchanged');
      if (relative === 'cloudbuild.tailscale-derived.yaml') assert.equal(recorded[0].sha256, 'sha256:' + retainedPacket.config.sha256);
    }
    retained = { derivedBuild, config: yaml.load(readInitialBytes(retainedPacket.config).toString('utf8')),
      registry: retainedPacket.registry, sourceRevision: retainedPacket.sourceRevision,
      releaseConfigDigest: retainedPacket.releaseConfigDigest, project: packet.project, region: packet.region };
    assert.deepEqual(Object.keys(retainedPacket.images).sort(), [...DERIVED_SUPPORT_BASES.keys()].sort());
    sourceObservationBinding = { nativeBuildId: observation.nativeBuildId, sourceTree: observation.sourceTree,
      collectorSha256: observation.collectorSha256, releaseRunSha256: observation.releaseRunSha256,
      ...(historicalConfigurationJoin ? { historicalConfigurationJoin: { ...historicalConfigurationJoin,
        declaredSnapshotSha256: supportEnvelope.d03HistoricalConfigSnapshot.sha256 } } : {}) };
  } else retained = validateRetainedDerivedSupport(retainedPacket);
  assert.deepEqual(derivedBuild, retained.derivedBuild);
  assert.deepEqual(externalBuild, readInitialPin(retainedPacket.externalBuild));
  const baseline = readInitialPin(packet.mirrors.evidence);
  assert.deepEqual(baseline, readInitialPin(retainedPacket.externalEvidence));
  const qualified = freshBuild(packet.qualifiedConfig.build, { imageBuild: false });
  // This admission reuses the already-qualified Recordings TTL source, not an arbitrary successful job.
  assert.equal(qualified.id, 'e0e71364-032a-4f1f-a7ed-8c6ed7cbf11a');
  assert.equal(packet.qualifiedConfig.sourceRevision, 'a207d7d533ed343a6a8c4aaebb05b03a551fa6a5');
  assert.equal(qualified.substitutions._SOURCE_REVISION, packet.qualifiedConfig.sourceRevision);
  assert.match(qualified.substitutions._RELEASE_CONFIG_DIGEST, /^sha256:[a-f0-9]{64}$/);
  const firstSource = nativeFirstParty.substitutions._SOURCE_REVISION;
  const firstConfig = snapshots(packet.firstParty.snapshot, firstSource, nativeFirstParty.substitutions._RELEASE_CONFIG_DIGEST, policySuccessor ? 145 : sameSource ? undefined : 140);
  const qualifiedConfig = snapshots(packet.qualifiedConfig.snapshot, packet.qualifiedConfig.sourceRevision, qualified.substitutions._RELEASE_CONFIG_DIGEST, 145);
  const run = readInitialPin(retainedPacket.releaseRun);
  const supportFiles = snapshots(supportSnapshotPin, retainedPacket.sourceRevision, retainedPacket.releaseConfigDigest, 140);
  assert.equal(run.source.commit, retainedPacket.sourceRevision);
  const executorFiles = snapshots(packet.executor.snapshot, executorSource, executorConfig);
  const executorDelta = delta(qualifiedConfig, executorFiles);
  if (sameSource) {
    assert.equal(firstSource, executorSource, 'same-source application native source');
    assert.equal(nativeFirstParty.substitutions._RELEASE_CONFIG_DIGEST, executorConfig, 'same-source application native configuration');
    assert.deepEqual(readInitialPin(packet.firstParty.snapshot), readInitialPin(packet.executor.snapshot), 'same-source complete canonical snapshot');
    const off = { enabled: false, apply: false, image: '', buildId: '' };
    const base = yaml.load(sourceFile(executorSource, 'deploy/helm/veyviz-hub/values.yaml')).recordingsExportTtlMigration;
    assert.deepEqual(base, off, 'current migration defaults remain off');
    const overlay = yaml.load(sourceFile(executorSource, 'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml')).recordingsExportTtlMigration;
    assert.deepEqual({ ...base, ...overlay }, off, 'current effective staging migration defaults remain off');
    for (const relative of INITIAL_CONFIG_ADDITIONS.filter((relative) => relative.includes('/recordings/') || relative.endsWith('/recordings-export-ttl-migration.yaml')))
      assert.equal(sourceFile(executorSource, relative), sourceFile(packet.qualifiedConfig.sourceRevision, relative), 'qualified migration asset unchanged:' + relative);
  } else if (policySuccessor) {
    assert.equal(nativeFirstParty.id, 'c0761e08-6e15-4a0c-9a24-90d3bae5303f', 'reviewed application native origin');
    assert.equal(firstSource, '1cd03bab0a1690cf0ebd09b6c1f15f21ed52b3db', 'reviewed application source');
    assert.equal(nativeFirstParty.substitutions._RELEASE_CONFIG_DIGEST,
      'sha256:d93b4f8ed18077e3a5fd623be95537f69501aaf0f2566c98d2d414ed7608eb41', 'reviewed application configuration');
    assert.notEqual(executorSource, firstSource, 'policy successor needs its own executor source');
    assert.deepEqual(delta(firstConfig, executorFiles),
      { added: [], removed: [], changed: ['cloudbuild.sign-image.yaml'] }, 'only the signing policy configuration changes');
    const before = sourceFile(firstSource, 'cloudbuild.sign-image.yaml');
    const after = sourceFile(executorSource, 'cloudbuild.sign-image.yaml');
    assert.equal(sha256(before), 'f9fa3fed45a8d31d19f64a119b5c644e73fd227c3d257276d4f72c677864599b', 'reviewed old signing recipe');
    const lines = before.split('\n'), removed = lines.filter(line => line.trimStart().startsWith('{"image":'));
    assert.equal(removed.length, 13);
    const entries = removed.map(line => JSON.parse(line.trim().replace(/,$/, '')));
    assert(entries.every(entry => entry.expires === '2026-11-03'));
    assert.deepEqual(['mongodb', 'kubectl'].map(image => entries.filter(entry => entry.image === image).length), [10, 3]);
    assert.equal(after, lines.filter(line => !removed.includes(line)).join('\n'),
      'only the exact thirteen expired entries may be removed; all signing and scan controls remain');
    const off = { enabled: false, apply: false, image: '', buildId: '' };
    for (const relative of ['deploy/helm/veyviz-hub/values.yaml', 'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml']) {
      const values = yaml.load(sourceFile(executorSource, relative)).recordingsExportTtlMigration;
      assert.deepEqual({ ...off, ...values }, off, 'policy successor migration remains off');
    }
    for (const relative of INITIAL_CONFIG_ADDITIONS.filter(relative => relative.includes('/recordings/') || relative.endsWith('/recordings-export-ttl-migration.yaml')))
      assert.equal(sourceFile(executorSource, relative), sourceFile(packet.qualifiedConfig.sourceRevision, relative), 'qualified migration asset unchanged:' + relative);
  } else {
    assert.deepEqual(delta(firstConfig, qualifiedConfig), {
      added: [...INITIAL_CONFIG_ADDITIONS].sort(), removed: [],
      changed: ['deploy/helm/veyviz-hub/values.yaml', ...INITIAL_SUPPORT_RECIPES, INITIAL_CONTROLLER].sort(),
    }, 'only qualified TTL/configuration collector and independently built support delta');
    for (const relative of INITIAL_CONFIG_ADDITIONS.filter((relative) => relative.startsWith('deploy/helm/veyviz-hub/files/reports-')))
      assert.equal(sourceFile(firstSource, relative), sourceFile(packet.qualifiedConfig.sourceRevision, relative), 'previously unbound Reports assets unchanged');
    assert.deepEqual(delta(firstConfig, supportFiles), { added: [], removed: [], changed: [...INITIAL_SUPPORT_RECIPES].sort() }, 'support build changes only its two Docker recipes');
    assert.deepEqual(executorDelta.removed, []);
    assert([...executorDelta.changed, ...executorDelta.added].every((relative) => INITIAL_CONTROL_FILES.has(relative)), 'initial signing cannot admit new runtime configuration');
    const beforeValues = yaml.load(sourceFile(firstSource, 'deploy/helm/veyviz-hub/values.yaml'));
    const afterValues = yaml.load(sourceFile(packet.qualifiedConfig.sourceRevision, 'deploy/helm/veyviz-hub/values.yaml'));
    assert.deepEqual(afterValues.recordingsExportTtlMigration, { enabled: false, apply: false, image: '', buildId: '' });
    delete afterValues.recordingsExportTtlMigration;
    assert.deepEqual(afterValues, beforeValues, 'TTL remains the only values change');
  }
  const controlQualification = freshBuild(packet.controlQualification.build, { imageBuild: false });
  assert.equal(controlQualification.substitutions._SOURCE_REVISION, executorSource, 'current control qualification source');
  assert.equal(controlQualification.substitutions._RELEASE_CONFIG_DIGEST, executorConfig, 'current control qualification configuration');
  const manifests = [firstSource, executorSource].map((revision) => {
    const derived = deriveImageInputs({ cloudBuildConfig: yaml.load(sourceFile(revision, 'cloudbuild.images.yaml')), readFile: (relative) => sourceFile(revision, relative) });
    assert.deepEqual(derived.issues, []);
    assert.deepEqual(derived.manifest, JSON.parse(sourceFile(revision, 'tools/deploy/image-input-manifest.json')), 'committed image input manifest parity');
    return derived.manifest;
  });
  assert.deepEqual(manifests[0], manifests[1], 'first-party build input definitions unchanged');
  const changedPaths = sameSource ? [] : runGit(['diff', '--no-renames', '--name-only', '-z', `${firstSource}..${executorSource}`, '--']).split('\0').filter(Boolean);
  if (policySuccessor) {
    assert.deepEqual([...changedPaths].sort(), [...REVIEWED_POLICY_SUCCESSOR_PATHS].sort(),
      'exhaustive policy successor Git delta must contain exactly policy, admission and its tests');
    for (const relative of REVIEWED_POLICY_SUCCESSOR_PATHS.slice(1))
      assert.equal(sourceFile(executorSource, relative), fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..', relative), 'utf8'),
        'executed admission and tested source must match executor Git bytes:' + relative);
  }
  if (!sameSource) {
    const classification = classifyChangedPaths(changedPaths, { ...manifests[1],
      nonBuildInputPrefixes: [...manifests[1].nonBuildInputPrefixes, ...(policySuccessor ? REVIEWED_POLICY_SUCCESSOR_PATHS : INITIAL_CONTROL_FILES),
        'AGENTS.md', 'AGENTS.human.md', 'CLAUDE.md', 'GEMINI.md'] });
    assert.equal(classification.full, false, classification.reason);
    assert.deepEqual([...classification.invalidated], [], 'initial signing application/global input closure changed');
  }
  for (const relative of ['tools/deploy/recordings-export-ttl-migration.test.mjs', 'tools/deploy/recordings-export-ttl-runner.test.mjs'])
    assert.equal(sourceFile(executorSource, relative), sourceFile(packet.qualifiedConfig.sourceRevision, relative), 'qualified TTL tests unchanged');
  const validateRecipe = (build, config) => {
    const substitutions = { ...config.substitutions, ...build.substitutions, PROJECT_ID: packet.project, LOCATION: packet.region, BUILD_ID: build.id };
    const resolve = (value) => typeof value === 'string' ? value.replaceAll('$$', '\0DOLLAR\0')
      .replace(/\$\{([A-Z_][A-Z0-9_]*)\}|\$([A-Z_][A-Z0-9_]*)/g, (match, braced, bare) => substitutions[braced ?? bare] ?? match).replaceAll('\0DOLLAR\0', '$')
      : Array.isArray(value) ? value.map(resolve) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, resolve(entry)])) : value;
    assert.equal(build.steps.length, config.steps.length);
    config.steps.forEach((step, index) => {
      const expected = resolve(step), actual = build.steps[index];
      for (const field of ['id', 'name', 'args', 'env', 'waitFor', 'entrypoint', 'dir', 'secretEnv', 'script', 'volumes', 'timeout', 'allowExitCodes', 'allowFailure', 'automapSubstitutions'])
        assert.deepEqual(actual[field] ?? null, expected[field] ?? null, `initial native recipe ${step.id}:${field}`);
    });
  };
  validateRecipe(nativeFirstParty, yaml.load(sourceFile(firstSource, 'cloudbuild.images.yaml')));
  validateRecipe(externalBuild, yaml.load(sourceFile(executorSource, 'cloudbuild.external-images.yaml')));
  let currentQualificationBinding = null;
  if (currentApplication) {
    const manifestBuild = freshBuild(packet.manifestQualification.build, { imageBuild: false });
    const manifestSource = sourceFile(executorSource, 'cloudbuild.manifest-preflight.yaml');
    const manifestConfig = yaml.load(manifestSource);
    assert.equal(firstConfig.get('cloudbuild.manifest-preflight.yaml'), 'sha256:' + sha256(manifestSource));
    assert.deepEqual(manifestConfig.steps.map((step) => step.id), [
      'verify-manifest-preflight-provenance', 'manifest-kustomize-runtime', 'manifest-dependencies',
      'validate-staging-profile', 'validate-day-one-parity', 'validate-all-kustomize', 'audit-runtime-bundle-parity',
    ], 'all seven canonical manifest guards remain mandatory');
    const releaseAccount = 'projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com';
    const repository = 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2';
    if (policySuccessor) assert.equal(nativeFirstParty.source?.connectedRepository?.repository, repository);
    for (const build of (policySuccessor ? [manifestBuild, controlQualification] : [nativeFirstParty, manifestBuild, controlQualification])) {
      assert.equal(build.source?.connectedRepository?.repository, repository);
      assert.equal(build.substitutions._SOURCE_REVISION, executorSource);
      assert.equal(build.substitutions._RELEASE_CONFIG_DIGEST, executorConfig);
      assert.equal(build.serviceAccount, releaseAccount);
      assert.equal(build.options?.logging, 'CLOUD_LOGGING_ONLY');
    }
    assert.equal(manifestBuild.options?.requestedVerifyOption, 'VERIFIED');
    assert.equal(manifestBuild.substitutions._MANIFEST_PREFLIGHT_CONFIG_SHA, sha256(manifestSource), 'current canonical manifest recipe hash');
    validateRecipe(manifestBuild, manifestConfig);
    const controlRequest = readInitialPin(packet.controlQualification.request);
    assert.deepEqual(controlRequest.source, controlQualification.source, 'control request native source');
    assert.equal(controlRequest.serviceAccount, releaseAccount);
    for (const [key, value] of Object.entries(controlRequest.options))
      assert.deepEqual(controlQualification.options?.[key], value, 'control native option:' + key);
    assert.equal(controlRequest.options.logging, 'CLOUD_LOGGING_ONLY');
    assert.equal(controlRequest.substitutions._SOURCE_REVISION, executorSource);
    assert.equal(controlRequest.substitutions._RELEASE_CONFIG_DIGEST, executorConfig);
    assert(!controlRequest.images?.length && !controlQualification.results?.images?.length);
    assert(!controlRequest.secrets?.length && !controlRequest.availableSecrets);
    assert.equal(controlRequest.timeout, controlQualification.timeout);
    validateRecipe(controlQualification, controlRequest);
    const result = readInitialPin(packet.controlQualification.result);
    const tap = readInitialBytes(packet.controlQualification.tap).toString('utf8');
    const expectedControlTests = policySuccessor ? 30 : 26;
    assert.equal(packet.controlQualification.expectedTests, expectedControlTests);
    assert.equal(result.source, executorSource);
    assert.equal(result.config, executorConfig);
    assert.equal(result.testExit, 0);
    assert.equal(result.runtimeEffects, 0);
    assert.equal(result.applicationRebuild, false);
    for (const [key, summary, expected] of [['tests', 'tests', expectedControlTests], ['passed', 'pass', expectedControlTests], ['failed', 'fail', 0], ['skipped', 'skipped', 0], ['todo', 'todo', 0]]) {
      assert.equal(result[key], expected);
      const summaries = [...tap.matchAll(new RegExp(`^# ${summary} ([0-9]+)\\r?$`, 'gm'))];
      assert.equal(summaries.length, 1, 'one current control TAP summary:' + summary);
      assert.equal(Number(summaries[0][1]), expected);
    }
    const names = packet.controlQualification.caseNames;
    assert(Array.isArray(names) && names.length === expectedControlTests && new Set(names).size === expectedControlTests && names.every((name) => typeof name === 'string' && name && !/[\r\n]/.test(name)));
    const passedNames = [...tap.matchAll(/^ok [0-9]+ - (.+)\r?$/gm)].map((match) => match[1].replace(/\r$/, ''));
    assert.deepEqual(passedNames.sort(), [...names].sort(), 'exact current control case identities');
    assert(!/^not ok /m.test(tap) && !/^\s*(?:ok|not ok)\b.*#\s*(?:SKIP|TODO)\b/im.test(tap));
    currentQualificationBinding = { manifestBuildId: manifestBuild.id, manifestRecipeSha256: sha256(manifestSource),
      controlBuildId: controlQualification.id, controlRequestSha256: packet.controlQualification.request.sha256,
      controlResultSha256: packet.controlQualification.result.sha256, controlTapSha256: packet.controlQualification.tap.sha256, caseNames: [...names] };
  }
  const firstParty = mergeFirstPartyBuildEvidence({ base: nativeFirstParty, narrowBuilds: [], registry: packet.registry });
  assert(firstParty.valid, firstParty.issues.join('\n'));
  assert.equal(nativeFirstParty.results.images.length, EXPECTED_IMAGES.length);
  assert.equal(externalBuild.results.images.length, EXTERNAL_IMAGES.length);
  for (const key of EXTERNAL_IMAGES) {
    const entry = baseline.images[key];
    assert.equal(entry.repository, `${packet.registry}/${key}`);
    const originals = externalBuild.results.images.filter((image) => image.name.split(':')[0] === entry.repository);
    assert.equal(originals.length, 1, 'unique original mirror digest:' + key);
    assert.equal(originals[0].digest, entry.digest);
    assert.equal(entry.source, EXPECTED_EXTERNAL_SOURCES.get(key));
    assert(!entry.sourceRevision && !entry.releaseConfigDigest, 'mirror cannot assert a resolved Git checkout');
    assert(!entry.originBuildId || entry.originBuildId === externalBuild.id);
  }
  const effective = mergeDerivedSupportEvidence({ baseline, externalBuild, ...retained });
  for (const key of DERIVED_SUPPORT_BASES.keys()) assert.equal(effective.images[key].digest, retainedPacket.images[key]);
  const inputs = { firstPartyBuild: firstParty.evidence, externalBuild, externalEvidence: effective };
  const manifest = buildImageSigningManifest(inputs);
  assert(manifest.valid, manifest.issues.join('\n'));
  assert.equal(manifest.records.length, 38);
  assert.equal(new Set(manifest.records.map((record) => record.key)).size, 38);
  for (const record of manifest.records) {
    assert(record.imageRef.startsWith(`${packet.registry}/${record.key}@sha256:`));
    const observedDigest = gcloud(['artifacts', 'docker', 'images', 'describe', record.imageRef, '--project=veyviz-staging', '--format=value(image_summary.digest)']);
    assert.equal(observedDigest, record.imageRef.split('@')[1], 'fresh Registry digest:' + record.key);
    observations.push({ kind: 'registry', observedAt: new Date().toISOString(), imageRef: record.imageRef, digest: observedDigest });
  }
  const compatibility = { schema: 1, kind: INITIAL_SIGNING_KIND, executorSource, executorConfig,
    applicationMode: packet.applicationMode ?? 'historical-unchanged', currentQualificationBinding,
    firstPartySource: firstSource, firstPartyConfig: nativeFirstParty.substitutions._RELEASE_CONFIG_DIGEST,
    derivedSource: retained.sourceRevision, derivedConfig: retained.releaseConfigDigest,
    qualifiedSource: packet.qualifiedConfig.sourceRevision, qualifiedConfig: qualified.substitutions._RELEASE_CONFIG_DIGEST,
    controlQualificationBuildId: controlQualification.id, sourceObservationBinding,
    configurationDelta: delta(firstConfig, qualifiedConfig), executorDelta, changedPaths,
    imageInputManifestSha256: sha256(JSON.stringify(manifests[1])), records: manifest.records };
  const sourceOrigins = {
    firstParty: { buildId: nativeFirstParty.id, sourceRevision: firstSource, releaseConfigDigest: nativeFirstParty.substitutions._RELEASE_CONFIG_DIGEST },
    derivedSupport: { buildId: derivedBuild.id, sourceRevision: retained.sourceRevision, releaseConfigDigest: retained.releaseConfigDigest },
    mirroredSupport: { buildId: externalBuild.id, source: 'NONE',
      sourceRevisionAttribute: externalBuild.substitutions._SOURCE_REVISION,
      releaseConfigDigestAttribute: externalBuild.substitutions._RELEASE_CONFIG_DIGEST },
    executor: { sourceRevision: executorSource, releaseConfigDigest: executorConfig },
  };
  return { ...inputs, mirroredEvidence: baseline, manifest: { records: manifest.records }, compatibility,
    compatibilitySha256: sha256(JSON.stringify(compatibility)), observations,
    fallbackSourceRevision: firstSource, registry: packet.registry, sourceOrigins };
}

export function writeInitialSigningOrigins({ packetPath, executorSource, executorConfig, outDir, ...observers }) {
  const packetBytes = fs.readFileSync(packetPath);
  const packet = JSON.parse(packetBytes);
  const admitted = validateInitialSigningOrigins(packet, { executorSource, executorConfig, ...observers });
  const values = {
    firstPartyBuild: ['cloudbuild-first-party.json', admitted.firstPartyBuild],
    externalBuild: ['cloudbuild-external.json', admitted.externalBuild],
    mirroredEvidence: ['external-image-evidence.json', admitted.mirroredEvidence],
    effectiveEvidence: ['external-image-evidence-derived.json', admitted.externalEvidence],
    manifest: ['image-signing-manifest.json', admitted.manifest],
    compatibility: ['initial-signing-compatibility.json', admitted.compatibility],
    observations: ['initial-signing-native-observations.json', admitted.observations],
  };
  const paths = Object.fromEntries(Object.entries(values).map(([key, [name]]) => [key, path.resolve(outDir, name)]));
  paths.selection = path.resolve(outDir, 'initial-signing-selection.json');
  assert(new Set(Object.values(paths)).size === 8);
  for (const destination of Object.values(paths)) assert(!fs.existsSync(destination), 'initial signing requires fresh output paths');
  const pin = (file, bytes) => ({ path: path.resolve(file), sha256: sha256(bytes) });
  const selection = { schema: 1, kind: INITIAL_SIGNING_KIND, runId: packet.runId,
    project: packet.project, region: packet.region, registry: packet.registry,
    sourceRevision: executorSource, releaseConfigDigest: executorConfig,
    packet: pin(packetPath, packetBytes), compatibilitySha256: admitted.compatibilitySha256,
    fallbackSourceRevision: admitted.fallbackSourceRevision, sourceOrigins: admitted.sourceOrigins };
  const outputs = Object.entries(values).map(([key, [, value]]) => {
    const bytes = JSON.stringify(value, null, 2) + '\n';
    selection[key] = pin(paths[key], bytes);
    return [paths[key], bytes];
  });
  fs.mkdirSync(outDir, { recursive: true });
  for (const [file, bytes] of outputs) fs.writeFileSync(file, bytes, { flag: 'wx' });
  fs.writeFileSync(paths.selection, JSON.stringify(selection, null, 2) + '\n', { flag: 'wx' });
  return { ...paths, counts: { firstParty: 27, mirroredSupport: 9, derivedSupport: 2 },
    compatibilitySha256: admitted.compatibilitySha256, fallbackSourceRevision: admitted.fallbackSourceRevision,
    registry: admitted.registry, sourceOrigins: admitted.sourceOrigins };
}

export function validateInitialSigningSelection(selection, observers = {}) {
  assert.equal(selection.schema, 1);
  assert.equal(selection.kind, INITIAL_SIGNING_KIND);
  const packet = readInitialPin(selection.packet);
  for (const key of ['runId', 'project', 'region', 'registry']) assert.equal(selection[key], packet[key]);
  const admitted = validateInitialSigningOrigins(packet, {
    executorSource: selection.sourceRevision, executorConfig: selection.releaseConfigDigest, ...observers,
  });
  for (const [key, value] of Object.entries({ firstPartyBuild: admitted.firstPartyBuild,
    externalBuild: admitted.externalBuild, mirroredEvidence: admitted.mirroredEvidence,
    effectiveEvidence: admitted.externalEvidence, manifest: admitted.manifest, compatibility: admitted.compatibility }))
    assert.deepEqual(readInitialPin(selection[key]), value, 'initial signing persisted admission:' + key);
  readInitialPin(selection.observations);
  assert.equal(selection.compatibilitySha256, admitted.compatibilitySha256);
  assert.equal(selection.fallbackSourceRevision, admitted.fallbackSourceRevision);
  assert.deepEqual(selection.sourceOrigins, admitted.sourceOrigins);
  return { firstPartyBuild: admitted.firstPartyBuild, externalBuild: admitted.externalBuild,
    externalEvidence: admitted.externalEvidence, registry: selection.registry };
}

export function assertRenderedSigningInventory({
  firstPartyBuild,
  externalBuild,
  externalEvidence,
  manifest,
  imageValues,
  tailscaleValues,
}) {
  const regenerated = buildImageSigningManifest({
    firstPartyBuild,
    externalBuild,
    externalEvidence,
  });
  assert(regenerated.valid, regenerated.issues.join('\n'));
  assert.equal(regenerated.records.length, 38);
  assert.deepEqual(regenerated.records, manifest.records, 'render inputs equal signed inventory');
  assert.deepEqual(
    Object.keys(imageValues.images).sort(),
    manifest.records.map((record) => record.key).sort(),
  );
  for (const record of manifest.records) {
    const rendered = imageValues.images[record.key];
    assert.equal(
      `${rendered.repository}@${rendered.digest}`,
      record.imageRef,
      'rendered signed image:' + record.key,
    );
  }
  for (const [key, group] of [
    ['tailscale-operator', 'operatorConfig'],
    ['tailscale-proxy', 'proxyConfig'],
  ]) {
    const rendered = tailscaleValues['tailscale-operator'][group].image;
    assert.equal(
      `${rendered.repository}@${rendered.digest}`,
      manifest.records.find((record) => record.key === key).imageRef,
      'rendered signed Tailscale image:' + key,
    );
  }
  return true;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2),
      value = (k) => args[args.indexOf(k) + 1];
    if (args.includes('--initial-signing')) {
      const allowed = ['--initial-signing', '--executor-source', '--executor-config', '--out-dir'];
      assert.equal(args.length, 8, 'initial signing requires exactly four named arguments');
      for (let index = 0; index < args.length; index += 2)
        assert(allowed.includes(args[index]) && args[index + 1] && !args[index + 1].startsWith('--'), 'initial signing requires known argument/value pairs');
      for (const key of allowed) assert.equal(args.filter((arg) => arg === key).length, 1, 'initial signing requires one of each named argument');
      console.log(JSON.stringify(writeInitialSigningOrigins({ packetPath: value('--initial-signing'),
        executorSource: value('--executor-source'), executorConfig: value('--executor-config'), outDir: value('--out-dir') })));
      process.exit(0);
    }
    if (args.includes('--check-selection')) {
      const selection = JSON.parse(fs.readFileSync(value('--check-selection'), 'utf8'));
      if (selection.kind === INITIAL_SIGNING_KIND) validateInitialSigningSelection(selection);
      else validateRetainedDerivedSelection(selection);
      process.exit(0);
    }
    if (args.includes('--assert-rendered')) {
      for (const key of [
        '--build',
        '--external-build',
        '--external-evidence',
        '--manifest',
        '--image-values',
        '--tailscale-values',
      ])
        assert(args.includes(key) && value(key), `${key} required`);
      const read = (key) => JSON.parse(fs.readFileSync(value(key), 'utf8'));
      assertRenderedSigningInventory({
        firstPartyBuild: read('--build'),
        externalBuild: read('--external-build'),
        externalEvidence: read('--external-evidence'),
        manifest: read('--manifest'),
        imageValues: yaml.load(fs.readFileSync(value('--image-values'), 'utf8')),
        tailscaleValues: yaml.load(fs.readFileSync(value('--tailscale-values'), 'utf8')),
      });
      process.exit(0);
    }
    if (args.includes('--check-retained')) {
      validateRetainedDerivedSupport(
        JSON.parse(fs.readFileSync(value('--check-retained'), 'utf8')),
      );
      process.exit(0);
    }
    if (args.includes('--retained')) {
      for (const key of ['--retained', '--baseline', '--external-build', '--out'])
        assert(args.includes(key) && value(key), `${key} required`);
      const inputs = validateRetainedDerivedSupport(
        JSON.parse(fs.readFileSync(value('--retained'), 'utf8')),
      );
      const result = mergeDerivedSupportEvidence({
        baseline: JSON.parse(fs.readFileSync(value('--baseline'), 'utf8')),
        externalBuild: JSON.parse(fs.readFileSync(value('--external-build'), 'utf8')),
        ...inputs,
      });
      fs.writeFileSync(value('--out'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
      process.exit(0);
    }
    if (args.includes('--check-baseline')) {
      validateDerivedSupportBaseline(
        JSON.parse(fs.readFileSync(value('--check-baseline'), 'utf8')),
      );
      process.exit(0);
    }
    for (const key of [
      '--baseline',
      '--external-build',
      '--build',
      '--config',
      '--registry',
      '--source-revision',
      '--release-config-digest',
      '--out',
    ])
      assert(args.includes(key) && value(key), `${key} required`);
    const read = (k) => JSON.parse(fs.readFileSync(value(k), 'utf8'));
    const result = mergeDerivedSupportEvidence({
      baseline: read('--baseline'),
      externalBuild: read('--external-build'),
      derivedBuild: read('--build'),
      config: yaml.load(fs.readFileSync(value('--config'), 'utf8')),
      registry: value('--registry'),
      sourceRevision: value('--source-revision'),
      releaseConfigDigest: value('--release-config-digest'),
    });
    fs.writeFileSync(value('--out'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
