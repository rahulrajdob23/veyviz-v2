#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import {
  DERIVED_SUPPORT_BASES,
  EXTERNAL_IMAGES,
  EXPECTED_EXTERNAL_SOURCES,
  derivedSupportIssues,
} from './generate-helm-image-values.mjs';
import { buildImageSigningManifest } from './generate-image-signing-manifest.mjs';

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
    if (args.includes('--check-selection')) {
      validateRetainedDerivedSelection(
        JSON.parse(fs.readFileSync(value('--check-selection'), 'utf8')),
      );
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
