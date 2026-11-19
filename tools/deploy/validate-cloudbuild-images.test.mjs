import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';
import yaml from 'js-yaml';

import { validateCloudBuildImages } from './validate-cloudbuild-images.mjs';

test('checked-in Cloud Build image config covers all internal images and provenance mode', async () => {
  const config = yaml.load(await fs.readFile('cloudbuild.images.yaml', 'utf8'));
  const dockerfiles = {};
  for (const step of config.steps) {
    const dockerfileIndex = step.args?.indexOf('-f') ?? -1;
    if (dockerfileIndex === -1) continue;

    dockerfiles[step.args[dockerfileIndex + 1]] = await fs.readFile(
      step.args[dockerfileIndex + 1],
      'utf8',
    );
  }
  const result = validateCloudBuildImages(config, dockerfiles);

  assert.equal(result.valid, true, result.issues.join('\n'));
});

test('Cloud Build validator rejects explicit docker push steps', () => {
  const result = validateCloudBuildImages({
    options: { requestedVerifyOption: 'VERIFIED' },
    steps: [{ id: 'alerts-service', args: ['push', 'example'] }],
    images: [],
  });

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /explicit docker push/);
});

test('Cloud Build validator rejects mutable builder and Node base images', () => {
  const result = validateCloudBuildImages(
    {
      options: { requestedVerifyOption: 'VERIFIED' },
      steps: [
        {
          id: 'alerts-service',
          name: 'gcr.io/cloud-builders/docker:latest',
          args: ['build', '-f', 'services/alerts/Dockerfile', '.'],
        },
      ],
      images: [],
    },
    { 'services/alerts/Dockerfile': 'FROM node:20-alpine AS builder\n' },
  );

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /pin its builder image by digest/);
  assert.match(result.issues.join('\n'), /mutable Node base image/);
});

test('Cloud Build validator rejects quota-sensitive custom machine types', () => {
  const result = validateCloudBuildImages({
    options: { requestedVerifyOption: 'VERIFIED', machineType: 'E2_HIGHCPU_8' },
    steps: [],
    images: [],
  });

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /must not pin a custom machineType/);
});

test('focused camera-policy build uploads one source for exactly four affected images', async () => {
  const config = yaml.load(await fs.readFile('cloudbuild.camera-policy-stack.yaml', 'utf8'));
  const buildSteps = config.steps.filter((step) => step.id !== 'verify-release-provenance');

  assert.deepEqual(
    buildSteps.map((step) => step.id),
    ['api-gateway', 'runtime-config-controller', 'topology-service', 'alerts-service'],
  );
  assert.equal(config.serviceAccount, '${_RELEASE_SERVICE_ACCOUNT}');
  assert.equal(config.options.requestedVerifyOption, 'VERIFIED');
  assert.equal(config.images.length, 4);
  assert.match(JSON.stringify(config.steps[0].args), /_SOURCE_REVISION/u);
  assert.match(JSON.stringify(config.steps[0].args), /_RELEASE_CONFIG_DIGEST/u);
  for (const step of buildSteps) {
    assert.match(step.name, /@sha256:[a-f0-9]{64}$/u);
    assert.equal(step.args.at(-1), '.');
  }
});

test('Cloud Build and Docker ignore generated proof workspaces', async () => {
  const requiredIgnores = [
    '.tmp',
    '.worktrees',
    'outputs',
    'artifacts',
    'logs',
    'context',
    '**/.gradle',
    '**/.expo',
    '**/.cxx',
    '**/.idea',
    '**/Pods',
    '*.apk',
    '*.aab',
    '*.ipa',
    '*.keystore',
    '*.jks',
  ];
  const files = ['.gcloudignore', '.dockerignore'];

  for (const file of files) {
    const ignored = new Set(
      (await fs.readFile(file, 'utf8'))
        .split(/\r?\n/u)
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('#')),
    );

    for (const entry of requiredIgnores) {
      assert.ok(ignored.has(entry), `${file} must ignore generated ${entry}`);
    }
  }
});

test('Mobile Experience runtime pins fixed OpenSSL libraries and excludes npm tooling', async () => {
  const dockerfile = await fs.readFile('services/mobile-experience/Dockerfile', 'utf8');

  assert.match(dockerfile, /FROM node@sha256:[a-f0-9]{64} AS runner/u);
  assert.match(dockerfile, /libcrypto3=3\.5\.9-r0/u);
  assert.match(dockerfile, /libssl3=3\.5\.9-r0/u);
  assert.match(dockerfile, /sh \/strip-package-managers\.sh/u);
  assert.doesNotMatch(dockerfile, /FROM node:(?:latest|\d|alpine)/u);
});

test('Cloud processor runtime upgrades the fixed OpenSSL libraries', async () => {
  const dockerfile = await fs.readFile('services/cloud-processor/Dockerfile', 'utf8');

  assert.match(dockerfile, /FROM cgr\.dev\/chainguard\/python@sha256:[a-f0-9]{64}/u);
  assert.match(dockerfile, /apk add --no-cache --upgrade libcrypto3 libssl3/u);
});

test('Cloud Build validator rejects a Node runtime without the fixed OpenSSL packages', () => {
  const digest = 'a'.repeat(64);
  const result = validateCloudBuildImages(
    {
      options: { requestedVerifyOption: 'VERIFIED' },
      steps: [
        {
          id: 'alerts-service',
          name: `docker.io/library/docker@sha256:${digest}`,
          args: ['build', '-f', 'services/alerts/Dockerfile', '.'],
        },
      ],
      images: [],
    },
    {
      'services/alerts/Dockerfile': `FROM node@sha256:${digest} AS runner\nUSER node\n`,
    },
  );

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /must install the fixed Node runtime OpenSSL packages/u);
});

test('Cloud Build validator rejects an OpenSSL patch that exists only in a builder stage', () => {
  const digest = 'a'.repeat(64);
  const result = validateCloudBuildImages(
    {
      options: { requestedVerifyOption: 'VERIFIED' },
      steps: [
        {
          id: 'alerts-service',
          name: `docker.io/library/docker@sha256:${digest}`,
          args: ['build', '-f', 'services/alerts/Dockerfile', '.'],
        },
      ],
      images: [],
    },
    {
      'services/alerts/Dockerfile': [
        `FROM node@sha256:${digest} AS builder`,
        'RUN apk add --no-cache \\',
        "      'libcrypto3=3.5.8-r0' \\",
        "      'libssl3=3.5.8-r0'",
        `FROM node@sha256:${digest} AS runner`,
        'USER node',
      ].join('\n'),
    },
  );

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /runner stage.*found 0/u);
});

test('Cloud Build validator rejects duplicate OpenSSL patch blocks in a runner stage', () => {
  const digest = 'a'.repeat(64);
  const patch = [
    'RUN apk add --no-cache \\',
    "      'libcrypto3=3.5.8-r0' \\",
    "      'libssl3=3.5.8-r0'",
  ].join('\n');
  const result = validateCloudBuildImages(
    {
      options: { requestedVerifyOption: 'VERIFIED' },
      steps: [
        {
          id: 'alerts-service',
          name: `docker.io/library/docker@sha256:${digest}`,
          args: ['build', '-f', 'services/alerts/Dockerfile', '.'],
        },
      ],
      images: [],
    },
    {
      'services/alerts/Dockerfile': [
        `FROM node@sha256:${digest} AS runner`,
        patch,
        patch,
        'USER node',
      ].join('\n'),
    },
  );

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /runner stage.*found 2/u);
});

test('Node runner accepts only reviewed matching OpenSSL pairs and rejects downgrade or mismatch', () => {
  const digest = 'a'.repeat(64);
  for (const [cryptoPatch, sslPatch, accepted] of [[8, 8, true], [9, 9, true], [7, 7, false], [9, 8, false], [8, 9, false], [10, 10, false]]) {
    const result = validateCloudBuildImages(
      {
        options: { requestedVerifyOption: 'VERIFIED' },
        steps: [{ id: 'alerts-service', name: `docker.io/library/docker@sha256:${digest}`, args: ['build', '-f', 'services/alerts/Dockerfile', '.'] }],
        images: [],
      },
      { 'services/alerts/Dockerfile': [
        `FROM node@sha256:${digest} AS runner`,
        'RUN apk add --no-cache \\',
        `      'libcrypto3=3.5.${cryptoPatch}-r0' \\`,
        `      'libssl3=3.5.${sslPatch}-r0'`,
        'USER node',
      ].join('\n') },
    );
    assert.equal(result.issues.some(issue => issue.includes('fixed Node runtime OpenSSL')), !accepted, `pair ${cryptoPatch}/${sslPatch}`);
  }
});

test('VerneMQ is rebuilt from the pinned vendor base with current TLS and Erlang packages', async () => {
  const config = yaml.load(await fs.readFile('cloudbuild.images.yaml', 'utf8'));
  const external = yaml.load(await fs.readFile('cloudbuild.external-images.yaml', 'utf8'));
  const dockerfile = await fs.readFile('docker/vernemq/Dockerfile', 'utf8');
  const signing = await fs.readFile('cloudbuild.sign-image.yaml', 'utf8');
  const step = config.steps.find((entry) => entry.id === 'vernemq');

  assert.ok(step, 'VerneMQ must be built as a release-owned image');
  assert.match(
    dockerfile,
    /^ARG VERNEMQ_BASE_IMAGE=docker\.io\/vernemq\/vernemq@sha256:[a-f0-9]{64}$/mu,
  );
  assert.match(dockerfile, /RUN apk add --upgrade --no-cache libcrypto3 libssl3 erlang zlib/u);
  assert.match(dockerfile, /apk info -e 'curl>=8\.14\.1-r4' 'libcurl>=8\.14\.1-r4'/u);
  assert.match(dockerfile, /USER 10000:10000/u);
  assert.equal(step.args[step.args.indexOf('-f') + 1], 'docker/vernemq/Dockerfile');
  assert.ok(config.images.includes('${_REGISTRY}/vernemq:${_TAG}'));
  assert.equal(external.images.includes('${_REGISTRY}/vernemq:${_MIRROR_TAG}'), false);
  assert.doesNotMatch(
    signing,
    /"image":"vernemq"/u,
    'the patched image must pass the critical scan without a dated exception',
  );
});

// The package-manager removal used to be an inline `rm` list in each runner
// stage. It is now one script every image runs, so this is the only place the
// removal itself can be asserted -- and the script is what must keep npm and
// npx off a running container.
test('the shared package-manager strip removes npm tooling and fails closed', async () => {
  const strip = await fs.readFile('docker/strip-package-managers.sh', 'utf8');

  assert.match(strip, /\/usr\/local\/lib\/node_modules\/npm/u);
  assert.match(strip, /\/usr\/local\/bin\/npm\b/u);
  assert.match(strip, /\/usr\/local\/bin\/npx\b/u);
  assert.match(strip, /exit 1/u);
});

test('every image build reuses and refreshes its own registry layer cache', async () => {
  const config = yaml.load(await fs.readFile('cloudbuild.images.yaml', 'utf8'));
  const steps = config.steps ?? [];

  // Without this the whole 25-image set recompiles from zero on every run, which
  // is what a one-package security patch used to cost: ~40 minutes of rebuilding
  // 24 images that did not change.
  const builder = steps.find((step) => step.id === 'buildx-init');
  assert.ok(builder, 'cloudbuild.images.yaml must create the buildx builder');
  assert.ok(
    builder.args.includes('docker-container'),
    'the default docker driver cannot export a mode=max cache',
  );
  assert.match(
    builder.args.join(' '),
    /image=moby\/buildkit@sha256:[a-f0-9]{64}/u,
    'the buildkit image must be pinned by digest like every other builder image here',
  );

  for (const step of steps) {
    const tagIndex = step.args?.indexOf('-t') ?? -1;
    if (tagIndex === -1) continue;
    const name = /\$\{_REGISTRY\}\/([a-z0-9-]+):\$\{_TAG\}/u.exec(step.args[tagIndex + 1])?.[1];
    assert.ok(name, `cannot read the image name for step ${step.id}`);

    const args = step.args.join(' ');
    const ref = `type=registry,ref=\${_REGISTRY}/${name}:\${_CACHE_TAG}`;
    assert.ok(
      step.args.includes('buildx'),
      `${step.id} must build through buildx to use the cache`,
    );
    // Scoped to its own image: a cache ref pointing at another image would feed
    // one service's layers into another's build.
    assert.ok(step.args.includes(ref), `${step.id} must read its own layer cache`);
    assert.ok(
      step.args.includes(`${ref},mode=max,image-manifest=true`),
      `${step.id} must write its own layer cache, including intermediate stages`,
    );
    assert.ok(
      step.args.includes('--load'),
      `${step.id} must load the result into the daemon so the top-level images list can push it`,
    );
    assert.ok(
      !args.includes('--push'),
      `${step.id} must not push directly; provenance needs images`,
    );
  }
});
