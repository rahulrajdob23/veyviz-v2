import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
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
} from './merge-derived-support-evidence.mjs';
import { classifyChangedPaths, deriveImageInputsFromRepo } from './compute-image-build-set.mjs';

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
