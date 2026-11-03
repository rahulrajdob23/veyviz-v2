import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import yaml from 'js-yaml';

import {
  MANIFEST_PATH,
  verifyDigestWithGcloud,
  classifyChangedPaths,
  computeImageBuildSet,
  defaultGit,
  deriveDockerfileInputs,
  deriveImageInputs,
  deriveImageInputsFromRepo,
  narrowCloudBuildConfig,
  repoRoot,
  serializeManifest,
} from './compute-image-build-set.mjs';
import { EXPECTED_IMAGES } from './validate-cloudbuild-images.mjs';

const COMMITTED_MANIFEST = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
const BASE = 'a'.repeat(40);
const TARGET = 'b'.repeat(40);
const DIGEST = `sha256:${'c'.repeat(64)}`;

/** A baseline where every image was built at BASE and carries a valid digest. */
function baselineAt(revision = BASE, overrides = {}) {
  const images = {};
  for (const key of EXPECTED_IMAGES) {
    images[key] = {
      repository: `asia-south1-docker.pkg.dev/veyviz-staging/veyviz/${key}`,
      digest: DIGEST,
      sourceRevision: revision,
      ...(overrides[key] ?? {}),
    };
  }
  return { images };
}

/** A stub git that reports `changed` for every diff and treats every revision as an ancestor. */
function gitReporting(changed, { diffStatus = 0, ancestorStatus = 0 } = {}) {
  return (args) => {
    if (args[0] === 'merge-base') return { status: ancestorStatus, stdout: '' };
    if (args[0] === 'diff') return { status: diffStatus, stdout: changed.join('\n') };
    return { status: 0, stdout: '' };
  };
}

function plan(changed, extra = {}) {
  return computeImageBuildSet({
    baseline: baselineAt(),
    manifest: COMMITTED_MANIFEST,
    target: TARGET,
    git: gitReporting(changed),
    ...extra,
  });
}

test('a change confined to one service builds exactly that service', () => {
  const result = plan(['services/alerts/src/alerts.service.ts']);
  assert.deepEqual(result.build, ['alerts-service']);
  assert.equal(result.reuse.length, EXPECTED_IMAGES.length - 1);
  assert.equal(result.fullRebuild, false);
  const reused = result.reuse.find((entry) => entry.image === 'web');
  assert.equal(reused.digest, DIGEST);
  assert.equal(reused.from, BASE);
});

test('deployment planner and validation test changes do not rebuild application images', () => {
  const result = plan([
    'tools/deploy/compute-image-build-set.mjs',
    'tools/deploy/validate-supply-chain-signing-config.test.mjs',
  ]);

  assert.equal(result.fullRebuild, false);
  assert.deepEqual(result.build, []);
  assert.equal(result.reuse.length, EXPECTED_IMAGES.length);
});

test('the remote Web compile preflight config reuses unchanged images while COPY inputs take precedence', () => {
  const changed = ['cloudbuild.web-preflight.yaml'];
  const result = plan(changed);
  assert.equal(result.fullRebuild, false);
  assert.deepEqual(result.build, []);
  assert.equal(result.reuse.length, EXPECTED_IMAGES.length);
  const copied = structuredClone(COMMITTED_MANIFEST);
  copied.images['alerts-service'].push(changed[0]);
  const consumed = plan(changed, { manifest: copied });
  assert.equal(consumed.fullRebuild, false);
  assert.deepEqual(consumed.build, ['alerts-service']);
  assert.equal(consumed.reuse.length, EXPECTED_IMAGES.length - 1);
});

test('git name-list transport preserves more than 1 MiB and the final changed service path', () => {
  let transportedBytes = 0;
  const git = (args) =>
    defaultGit(args, (_command, actualArgs, options) => {
      assert.equal(actualArgs[0], '-C');
      assert.equal(options.maxBuffer, 16 * 1024 * 1024);
      if (args[0] === 'merge-base') return { status: 0, stdout: '' };
      assert.deepEqual(args.slice(0, 3), ['diff', '--no-renames', '--name-only']);
      const result = spawnSync(
        process.execPath,
        [
          '-e',
          "process.stdout.write(Array.from({length:100000},(_,i)=>'docs/retained-release-history/'+i+'.md').join('\\n')+'\\nservices/alerts/src/app.service.ts\\n')",
        ],
        options,
      );
      transportedBytes = Buffer.byteLength(result.stdout ?? '');
      assert.equal(result.status, 0, result.error?.message);
      return result;
    });
  const result = plan([], { git });
  assert(transportedBytes > 1024 * 1024);
  assert.equal(result.fullRebuild, false);
  assert.deepEqual(result.build, ['alerts-service']);
  assert.equal(result.reuse.length, EXPECTED_IMAGES.length - 1);
});

test('a change to libs/shared builds every image that copies it, and only those', () => {
  const result = plan(['libs/shared/src/alert.types.ts']);
  const expected = EXPECTED_IMAGES.filter((key) =>
    COMMITTED_MANIFEST.images[key].includes('libs/shared'),
  ).sort();
  assert.deepEqual([...result.build].sort(), expected);
  // The measured fan-out, pinned so a Dockerfile quietly dropping the lib is visible here.
  assert.equal(expected.length, 19);
  for (const independent of [
    'keycloak',
    'cloud-processor',
    'live-transcoder',
    'integration-dispatcher',
  ]) {
    assert.equal(result.build.includes(independent), false, `${independent} must not rebuild`);
  }
});

test('a change to libs/contracts rebuilds every consumer, including web', () => {
  const result = plan(['libs/contracts/src/generated/internal-command-catalog.ts']);
  const expected = EXPECTED_IMAGES.filter((key) =>
    COMMITTED_MANIFEST.images[key].includes('libs/contracts'),
  ).sort();
  assert.deepEqual([...result.build].sort(), expected);
  assert.equal(result.build.includes('web'), true);
  assert.equal(result.build.includes('mqtt-bridge'), true);
});

test('a change to pnpm-lock.yaml builds all', () => {
  const result = plan(['pnpm-lock.yaml']);
  assert.equal(result.fullRebuild, true);
  assert.deepEqual(result.build, [...EXPECTED_IMAGES]);
  assert.equal(result.reuse.length, 0);
  assert.match(result.reason, /global build input changed: pnpm-lock\.yaml/u);
});

test('a change to the Cloud Build image config builds all', () => {
  const result = plan(['cloudbuild.images.yaml']);
  assert.equal(result.fullRebuild, true);
  assert.equal(result.reuse.length, 0);
});

test('image-specific Dockerfiles rebuild their owner; shared and unknown Docker inputs rebuild all', () => {
  for (const [file, image] of [
    ['docker/keycloak/Dockerfile', 'keycloak'],
    ['docker/vernemq/Dockerfile', 'vernemq'],
  ]) {
    const result = plan([file]);
    assert.equal(result.fullRebuild, false);
    assert.deepEqual(result.build, [image]);
  }
  for (const file of [
    'docker/prune-node-runtime.sh',
    'docker/strip-package-managers.sh',
    'docker/unknown/nested/Dockerfile',
  ])
    assert.equal(plan([file]).fullRebuild, true, file);
});

test('an image whose digest cannot be proven to exist is built', () => {
  const result = plan(['services/alerts/src/alerts.service.ts'], {
    verifyDigest: ({ key }) => key !== 'web',
  });
  assert.deepEqual([...result.build].sort(), ['alerts-service', 'web']);
  const web = result.decisions.find((entry) => entry.key === 'web');
  assert.match(web.reason, /could not be proven to exist in Artifact Registry/u);
});

test('an image absent from the input manifest builds all', () => {
  const { web, ...rest } = COMMITTED_MANIFEST.images;
  assert.ok(web);
  const result = plan(['services/alerts/src/alerts.service.ts'], {
    manifest: { ...COMMITTED_MANIFEST, images: rest },
  });
  assert.equal(result.fullRebuild, true);
  assert.deepEqual(result.build, [...EXPECTED_IMAGES]);
  assert.match(result.reason, /input manifest is missing web/u);
});

test('a git diff that fails builds all rather than reading as nothing changed', () => {
  const result = computeImageBuildSet({
    baseline: baselineAt(),
    manifest: COMMITTED_MANIFEST,
    target: TARGET,
    git: gitReporting([], { diffStatus: 128 }),
  });
  assert.equal(result.fullRebuild, true);
  assert.equal(result.reuse.length, 0);
  assert.match(result.decisions[0].reason, /git diff .* failed/u);
});

test('a baseline revision that is not an ancestor of the target builds all', () => {
  const result = computeImageBuildSet({
    baseline: baselineAt(),
    manifest: COMMITTED_MANIFEST,
    target: TARGET,
    git: gitReporting([], { ancestorStatus: 1 }),
  });
  assert.equal(result.fullRebuild, true);
  assert.match(result.decisions[0].reason, /is not an ancestor of/u);
});

/**
 * A throwaway git repository, so the diff under test is a REAL one.
 *
 * Every other test here stubs git, and a stub cannot see which flags the tool passes. A
 * rename is precisely the case where the flags decide the answer, so this one runs the
 * shipped argument list against real history.
 */
function inFixtureRepo(body) {
  const directory = fs.mkdtempSync(path.join(tmpdir(), 'veyviz-image-set-git-'));
  const git = (args) => {
    const result = spawnSync('git', ['-C', directory, ...args], { encoding: 'utf8' });
    return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
  };
  const run = (...args) => {
    const result = git(args);
    assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
  };
  const write = (relative, contents) => {
    fs.mkdirSync(path.join(directory, path.dirname(relative)), { recursive: true });
    fs.writeFileSync(path.join(directory, relative), contents, 'utf8');
  };
  try {
    run('init', '--quiet');
    run('config', 'user.email', 'test@veyviz.invalid');
    run('config', 'user.name', 'veyviz test');
    // Set deliberately rather than inherited: the defect this test exists for is that the
    // decision was taken from ambient config, so the fixture must not be at its mercy either.
    run('config', 'diff.renames', 'true');
    body({ git, run, write });
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

test('a MOVED file rebuilds the image that lost it, not only the one that gained it', () => {
  // Git's default rename detection prints the DESTINATION path alone, so the path an image
  // lost never reaches the changed set. Measured on the shipped tool before the fix: a
  // cross-tree move planned `build: ["iam-service"]` with api-gateway reused stale, and a
  // move into docs/ planned `0 to build, 26 reused`. Neither declared net sees it - no
  // Dockerfile changed, and the destination IS claimed - and it is worse than a plain miss,
  // because the full build would have FAILED loudly on the same commit while the incremental
  // one deploys an image that still carries the file and comes up Ready.
  inFixtureRepo(({ git, run, write }) => {
    write('services/api-gateway/src/main.ts', 'export const main = 1;\n');
    write('services/iam/src/iam.ts', 'export const iam = 1;\n');
    write('docs/notes.md', 'notes\n');
    run('add', '.');
    run('commit', '--quiet', '-m', 'base');
    const base = run('rev-parse', 'HEAD');

    run('mv', 'services/api-gateway/src/main.ts', 'services/iam/src/moved-main.ts');
    run('commit', '--quiet', '-am', 'relocate the entrypoint into another service');
    const relocated = run('rev-parse', 'HEAD');

    run('mv', 'services/iam/src/moved-main.ts', 'docs/moved-main.ts');
    run('commit', '--quiet', '-am', 'relocate it again, into a declared non-input tree');
    const parked = run('rev-parse', 'HEAD');

    const planFor = (from, to) =>
      computeImageBuildSet({
        baseline: baselineAt(from),
        manifest: COMMITTED_MANIFEST,
        target: to,
        git,
      });

    assert.deepEqual([...planFor(base, relocated).build].sort(), ['api-gateway', 'iam-service']);
    // The worse shape: the destination is a non-input tree, so rename detection leaves
    // NOTHING in the changed set and every image is reused over a service that lost a file.
    assert.deepEqual(planFor(relocated, parked).build, ['iam-service']);
  });
});

test('an image whose baseline carries no provenance is built while the rest are reused', () => {
  for (const [field, value, expected] of [
    ['sourceRevision', '', /no source revision/u],
    ['digest', 'sha256:not-a-digest', /no valid digest/u],
    ['repository', '', /no repository/u],
  ]) {
    const result = computeImageBuildSet({
      baseline: baselineAt(BASE, { web: { [field]: value } }),
      manifest: COMMITTED_MANIFEST,
      target: TARGET,
      git: gitReporting([]),
    });
    assert.deepEqual(result.build, ['web'], field);
    assert.match(result.decisions.find((entry) => entry.key === 'web').reason, expected);
  }
});

test('a baseline whose repository names another image is rebuilt, not verified against it', () => {
  // The digest is repository-scoped, so this pairing verifies a REAL digest and then reuses
  // the wrong image. `verifyDigest` says yes here on purpose: what refuses is the binding.
  const result = computeImageBuildSet({
    baseline: baselineAt(BASE, {
      web: { repository: 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/keycloak' },
    }),
    manifest: COMMITTED_MANIFEST,
    target: TARGET,
    git: gitReporting([]),
    verifyDigest: () => true,
  });
  assert.deepEqual(result.build, ['web']);
  assert.match(
    result.decisions.find((entry) => entry.key === 'web').reason,
    /does not name this image/u,
  );
});

test('an empty baseline and an invalid target both build all', () => {
  const empty = computeImageBuildSet({
    baseline: { images: {} },
    manifest: COMMITTED_MANIFEST,
    target: TARGET,
    git: gitReporting([]),
  });
  assert.equal(empty.fullRebuild, true);
  assert.match(empty.reason, /no baseline digests/u);

  const badTarget = computeImageBuildSet({
    baseline: baselineAt(),
    manifest: COMMITTED_MANIFEST,
    target: 'HEAD',
    git: gitReporting([]),
  });
  assert.equal(badTarget.fullRebuild, true);
  assert.match(badTarget.reason, /target revision is missing or invalid/u);
});

test('a changed path claimed by no image and by no declared non-input tree builds all', () => {
  const result = plan(['libs/brand-new-lib/src/index.ts']);
  assert.equal(result.fullRebuild, true);
  assert.match(result.reason, /claimed by no image/u);
});

test('declared non-input trees are ignored, and a real input under one of them is not', () => {
  const ignored = plan(['docs/operations/runbook.md', 'context/CURRENT_TASK.md', 'CLAUDE.md']);
  assert.equal(ignored.build.length, 0);
  assert.equal(ignored.reuse.length, EXPECTED_IMAGES.length);

  // `keycloak` is a declared non-input tree AND holds the only input of the keycloak image.
  assert.ok(COMMITTED_MANIFEST.nonBuildInputPrefixes.includes('keycloak'));
  const themed = plan(['keycloak/themes/veyviz/login/login.ftl']);
  assert.deepEqual(themed.build, ['keycloak']);
  const realm = plan(['keycloak/realm-demo.json']);
  assert.equal(realm.build.length, 0);
});

test('patch changes rebuild their actual Docker consumers and missing patch inputs refuse reuse', () => {
  const { manifest: derived, issues } = deriveImageInputsFromRepo();
  assert.deepEqual(issues, []);
  const consumers = EXPECTED_IMAGES.filter((key) => derived.images[key].includes('patches')).sort();
  assert.equal(consumers.length, 23);

  const valid = plan([], { derivedManifest: derived });
  assert.equal(valid.fullRebuild, false);
  assert.equal(valid.reuse.length, EXPECTED_IMAGES.length);
  const changed = plan(['patches/changed.patch'], { derivedManifest: derived });
  assert.equal(changed.fullRebuild, false);
  assert.deepEqual([...changed.build].sort(), consumers);
  assert.equal(changed.reuse.length, EXPECTED_IMAGES.length - consumers.length);

  for (const key of consumers) {
    const missing = structuredClone(COMMITTED_MANIFEST);
    missing.images[key] = missing.images[key].filter((input) => input !== 'patches');
    const refused = plan([], { manifest: missing, derivedManifest: derived });
    assert.equal(refused.fullRebuild, true, key);
    assert.equal(refused.reuse.length, 0, key);
    assert.match(refused.reason, /does not match the Dockerfiles in this tree/u);
  }
});

test('a manifest that no longer matches the tree refuses to reuse anything', () => {
  const drifted = structuredClone(COMMITTED_MANIFEST);
  drifted.images.web = [...drifted.images.web, 'libs/contracts'];
  const result = computeImageBuildSet({
    baseline: baselineAt(),
    manifest: COMMITTED_MANIFEST,
    target: TARGET,
    git: gitReporting([]),
    derivedManifest: drifted,
  });
  assert.equal(result.fullRebuild, true);
  assert.match(result.reason, /does not match the Dockerfiles in this tree/u);
});

test('every decision is recorded, so a skip is an artifact rather than an inference', () => {
  const result = plan(['services/alerts/src/alerts.service.ts']);
  assert.equal(result.decisions.length, EXPECTED_IMAGES.length);
  for (const decision of result.decisions) {
    assert.ok(['built', 'reused'].includes(decision.decision));
    assert.ok(decision.reason.length > 0, `${decision.key} has no reason`);
    assert.ok(decision.key.length > 0);
  }
  const reused = result.decisions.find((entry) => entry.decision === 'reused');
  assert.equal(reused.sourceCommit, BASE);
  assert.ok(reused.inputPaths.length > 0);
});

// ---------------------------------------------------------------------------
// The manifest gate: the derivation is the authority, the committed file is a snapshot.
// ---------------------------------------------------------------------------

test('the committed input manifest matches the one derived from this tree', () => {
  const { manifest, issues } = deriveImageInputsFromRepo();
  assert.deepEqual(issues, []);
  // Bytes. The file is in .prettierignore precisely so this can be a byte comparison:
  // lint-staged used to reformat it into a shape JSON.stringify never produces, which would
  // have forced this down to a content comparison and let whitespace drift go unseen.
  assert.equal(
    serializeManifest(manifest),
    fs.readFileSync(MANIFEST_PATH, 'utf8'),
    'run `pnpm run deploy:image-manifest:generate`',
  );
});

test('the generated manifest is not reformatted behind the generator back', () => {
  const prettierIgnore = fs.readFileSync(path.join(repoRoot, '.prettierignore'), 'utf8');
  assert.match(prettierIgnore, /^tools\/deploy\/image-input-manifest\.json$/mu);
});

test('the manifest covers every built image and every path in it exists', () => {
  assert.deepEqual(Object.keys(COMMITTED_MANIFEST.images).sort(), [...EXPECTED_IMAGES].sort());
  for (const [key, inputs] of Object.entries(COMMITTED_MANIFEST.images)) {
    assert.ok(inputs.length > 0, `${key} has no inputs`);
    for (const input of inputs) {
      assert.ok(fs.existsSync(path.join(repoRoot, input)), `${key} names a missing path ${input}`);
    }
  }
  for (const prefix of [
    ...COMMITTED_MANIFEST.globalInputPrefixes,
    ...COMMITTED_MANIFEST.nonBuildInputPrefixes,
  ]) {
    assert.ok(
      fs.existsSync(path.join(repoRoot, prefix.replace(/\/$/u, ''))),
      `declared prefix ${prefix} does not exist`,
    );
  }
});

test('every Dockerfile names its own image, so a rename cannot orphan an input set', () => {
  for (const [key, inputs] of Object.entries(COMMITTED_MANIFEST.images)) {
    assert.equal(
      inputs.filter((input) => input.endsWith('Dockerfile')).length,
      1,
      `${key} must carry exactly its own Dockerfile`,
    );
  }
});

// THE KILLER CASE. Manifest drift is the only way a wrong skip ships stale code, so the
// gate has to go red when a Dockerfile reads a path the committed manifest does not cover.
// Driven through the real derivation with a synthetic Dockerfile rather than by editing the
// tree, so it proves the gate rather than the fixture.
test('a Dockerfile reading a path outside its manifest entry turns the gate red', () => {
  const dockerfiles = {
    'services/alerts/Dockerfile': fs.readFileSync(
      path.join(repoRoot, 'services/alerts/Dockerfile'),
      'utf8',
    ),
  };
  const cloudBuildConfig = {
    steps: [
      {
        id: 'alerts-service',
        args: ['buildx', 'build', '-f', 'services/alerts/Dockerfile', '.'],
      },
    ],
  };
  const readFile = (relative) => {
    if (dockerfiles[relative] === undefined) throw new Error(`no such Dockerfile ${relative}`);
    return dockerfiles[relative];
  };

  const before = deriveImageInputs({ cloudBuildConfig, readFile }).manifest.images[
    'alerts-service'
  ];
  assert.equal(before.includes('libs/data-authority'), false);
  assert.deepEqual(before, COMMITTED_MANIFEST.images['alerts-service']);

  // The mutation a stale manifest would hide: alerts starts compiling a lib nothing told
  // the build set about, so a change to that lib would leave alerts reused and stale.
  dockerfiles['services/alerts/Dockerfile'] += '\nCOPY libs/data-authority ./libs/data-authority\n';
  const after = deriveImageInputs({ cloudBuildConfig, readFile }).manifest.images['alerts-service'];
  assert.equal(after.includes('libs/data-authority'), true);
  assert.notDeepEqual(after, COMMITTED_MANIFEST.images['alerts-service']);

  // And the consequence the gate is protecting: with the stale manifest the build set
  // reuses alerts over a change it was compiled against; with the current one it rebuilds.
  const stale = plan(['libs/data-authority/src/database-authority.ts']);
  assert.equal(stale.build.includes('alerts-service'), false);
  const current = computeImageBuildSet({
    baseline: baselineAt(),
    manifest: {
      ...COMMITTED_MANIFEST,
      images: { ...COMMITTED_MANIFEST.images, 'alerts-service': after },
    },
    target: TARGET,
    git: gitReporting(['libs/data-authority/src/database-authority.ts']),
  });
  assert.equal(current.build.includes('alerts-service'), true);
});

test('the derivation refuses a Dockerfile it cannot read and a step outside EXPECTED_IMAGES', () => {
  const missing = deriveImageInputs({
    cloudBuildConfig: { steps: [{ id: 'web', args: ['-f', 'apps/web/Nope', '.'] }] },
    readFile: () => {
      throw new Error('nope');
    },
  });
  assert.ok(missing.issues.some((issue) => /missing Dockerfile source for web/u.test(issue)));

  const unknown = deriveImageInputs({
    cloudBuildConfig: { steps: [{ id: 'not-an-image', args: ['-f', 'x/Dockerfile', '.'] }] },
    readFile: () => 'FROM scratch',
  });
  assert.ok(unknown.issues.some((issue) => /outside EXPECTED_IMAGES/u.test(issue)));
});

test('COPY parsing takes sources only, skips --from stages, and reads bind mounts', () => {
  const inputs = deriveDockerfileInputs(
    [
      'FROM node AS builder',
      'COPY --chown=1000:0 keycloak/themes/ /opt/keycloak/themes/',
      'COPY pnpm-lock.yaml package.json ./',
      // The destination here LOOKS like a repo path. Taking it would put a directory that
      // does not exist into the input set and, worse, make `libs/shared` unnecessary there.
      // Every real Dockerfile copies to `./<same path>` or to an absolute path, so nothing
      // in the tree separates "sources only" from "all operands" - a mutation of the slice
      // survived the whole suite until this line existed.
      'COPY libs/shared ./libs/renamed-on-purpose',
      'COPY --from=builder /out ./',
      'RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \\',
      '  --mount=type=bind,source=docker/prune-node-runtime.sh,target=/prune.sh \\',
      '  sh /prune.sh /out',
    ].join('\n'),
    { context: '.', dockerfile: 'services/alerts/Dockerfile' },
  );
  assert.deepEqual(inputs, [
    'docker/prune-node-runtime.sh',
    'keycloak/themes',
    'libs/shared',
    'package.json',
    'pnpm-lock.yaml',
    'services/alerts/Dockerfile',
  ]);
  assert.equal(inputs.includes('libs/renamed-on-purpose'), false);
  assert.equal(inputs.includes('/out'), false);
});

test('a globbed COPY source widens to its literal directory rather than vanishing', () => {
  // Dropping it would REMOVE inputs from the set that decides staleness - the only direction
  // this file must never fail in. Widening costs a rebuild; dropping ships stale code.
  assert.deepEqual(
    deriveDockerfileInputs('FROM x\nCOPY libs/*/package.json ./libs/\nCOPY services/al*/ ./s/\n', {
      context: '.',
      dockerfile: 'services/alerts/Dockerfile',
    }),
    ['libs', 'services', 'services/alerts/Dockerfile'],
  );
});

test('ADD and the exec form are read, and a remote source is not a repository path', () => {
  const issues = [];
  assert.deepEqual(
    deriveDockerfileInputs(
      [
        'FROM x',
        'ADD services/iam/extra.json /x',
        'COPY ["libs/shared", "libs/contracts", "/x/"]',
        'ADD --chown=1000:0 ["docker/prune-node-runtime.sh", "/p.sh"]',
        // No change in this repository can invalidate a remote fetch, so it is not an input.
        'ADD https://example.invalid/x.tar.gz /x',
      ].join('\n'),
      { context: '.', dockerfile: 'services/iam/Dockerfile', issues },
    ),
    [
      'docker/prune-node-runtime.sh',
      'libs/contracts',
      'libs/shared',
      'services/iam/Dockerfile',
      'services/iam/extra.json',
    ],
  );
  assert.deepEqual(issues, []);
});

test('a whole-context copy makes EVERY path an input of that image', () => {
  const issues = [];
  const whole = (source, context = '.') =>
    deriveDockerfileInputs(source, {
      context,
      dockerfile: 'services/iam/Dockerfile',
      issues,
    });

  // The empty entry is the root context. Skipping the line instead - which is what happened
  // before - claims an image that reads the whole tree has no inputs at all.
  assert.deepEqual(whole('FROM x\nCOPY . .\n'), ['', 'services/iam/Dockerfile']);
  assert.deepEqual(whole('FROM x\nCOPY / /x\n'), ['', 'services/iam/Dockerfile']);
  // A bind mount with no `source=` binds the context root, so it says the same thing.
  assert.deepEqual(whole('FROM x\nRUN --mount=type=bind,target=/c sh /c/x\n'), [
    '',
    'services/iam/Dockerfile',
  ]);
  // ... but a bind from an earlier STAGE reads nothing from the context, so it says nothing.
  assert.deepEqual(whole('FROM x\nRUN --mount=type=bind,from=builder,target=/c sh /c/x\n'), [
    'services/iam/Dockerfile',
  ]);
  // ... and under a narrower context it is that context, not the repository root.
  assert.deepEqual(whole('FROM x\nCOPY . ./\n', 'services/live-transcoder'), [
    'services/iam/Dockerfile',
    'services/live-transcoder',
  ]);
  assert.deepEqual(issues, []);

  // The consequence, which is the only reason the empty entry is worth carrying.
  const manifest = {
    ...COMMITTED_MANIFEST,
    images: { ...COMMITTED_MANIFEST.images, 'iam-service': ['', 'services/iam/Dockerfile'] },
  };
  assert.equal(
    classifyChangedPaths(['services/alerts/src/alerts.service.ts'], manifest).invalidated.has(
      'iam-service',
    ),
    true,
  );
});

test('a COPY or ADD form the parser cannot read REFUSES rather than contributing nothing', () => {
  // The drift gate is structurally blind to this: the committed manifest and the
  // re-derivation ignore an unparseable line IDENTICALLY, so there is no drift to catch and
  // the image is reused stale forever, with every gate green.
  for (const line of [
    'COPY ["libs/shared", /x]',
    'ADD ["libs/shared"]',
    'COPY [1, 2]',
    'COPY libs/shared',
  ]) {
    const issues = [];
    deriveDockerfileInputs(`FROM x\n${line}\n`, {
      dockerfile: 'services/iam/Dockerfile',
      issues,
    });
    assert.equal(issues.length, 1, `${line} produced ${JSON.stringify(issues)}`);
    assert.match(issues[0], /services\/iam\/Dockerfile/u, line);
  }

  // And the refusal reaches the two places that act on it: `--write-manifest` throws on
  // issues, and the gate asserts the derivation reports none.
  const derived = deriveImageInputs({
    cloudBuildConfig: { steps: [{ id: 'web', args: ['-f', 'apps/web/Dockerfile', '.'] }] },
    readFile: () => 'FROM x\nADD ["apps/web", /x]\n',
  });
  assert.ok(derived.issues.some((issue) => /unparseable ADD form/u.test(issue)));
});

test('a non-default build context prefixes every derived path', () => {
  assert.deepEqual(
    deriveDockerfileInputs('FROM x\nCOPY main.py ./main.py\n', {
      context: 'services/live-transcoder',
      dockerfile: 'services/live-transcoder/Dockerfile',
    }),
    ['services/live-transcoder/Dockerfile', 'services/live-transcoder/main.py'],
  );
});

test('classification prefers a global over an image and an image over a non-input tree', () => {
  assert.equal(classifyChangedPaths(['cloudbuild.images.yaml'], COMMITTED_MANIFEST).full, true);
  assert.equal(classifyChangedPaths(['tools/deploy/anything.mjs'], COMMITTED_MANIFEST).full, false);
  assert.equal(
    classifyChangedPaths(['tools/security/anything.mjs'], COMMITTED_MANIFEST).full,
    false,
  );
  assert.deepEqual(
    [...classifyChangedPaths(['keycloak/themes/x.ftl'], COMMITTED_MANIFEST).invalidated],
    ['keycloak'],
  );
});

// ---------------------------------------------------------------------------
// Narrowing the submission. Deletion only: `_RELEASE_CONFIG_DIGEST` pins the committed
// config's bytes, so every step this run executes must still be those bytes.
// ---------------------------------------------------------------------------

const CLOUD_BUILD = yaml.load(
  fs.readFileSync(path.join(repoRoot, 'cloudbuild.images.yaml'), 'utf8'),
);

test('narrowing keeps the setup steps and the built images, byte for byte', () => {
  const result = narrowCloudBuildConfig(CLOUD_BUILD, { build: ['alerts-service', 'web'] });
  assert.deepEqual(result.issues, []);
  assert.deepEqual(
    result.config.steps.map((step) => step.id),
    ['verify-release-provenance', 'buildx-init', 'alerts-service', 'web'],
  );
  assert.equal(result.config.images.length, 2);
  for (const step of result.config.steps) {
    const committed = CLOUD_BUILD.steps.find((candidate) => candidate.id === step.id);
    assert.equal(
      JSON.stringify(step),
      JSON.stringify(committed),
      `${step.id} was rewritten rather than kept`,
    );
  }
  assert.equal(result.config.substitutions._KEYCLOAK_BASE_IMAGE, undefined);
  for (const key of ['serviceAccount', 'options']) {
    assert.deepEqual(result.config[key], CLOUD_BUILD[key]);
  }
});

test('narrowing refuses an empty build set and an image with no step', () => {
  assert.match(
    narrowCloudBuildConfig(CLOUD_BUILD, { build: [] }).issues.join('\n'),
    /build set is empty/u,
  );
  assert.match(
    narrowCloudBuildConfig(CLOUD_BUILD, { build: ['integration-hub'] }).issues.join('\n'),
    /no Cloud Build step exists for integration-hub/u,
  );
});

test('a full build set narrows to the committed config unchanged', () => {
  const result = narrowCloudBuildConfig(CLOUD_BUILD, { build: [...EXPECTED_IMAGES] });
  assert.deepEqual(result.issues, []);
  assert.equal(JSON.stringify(result.config), JSON.stringify(CLOUD_BUILD));
});

test('deploy:config:test names this suite, so the gate is actually run', async () => {
  const packageJson = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  assert.match(
    packageJson.scripts['deploy:config:test'],
    /tools\/deploy\/compute-image-build-set\.test\.mjs/u,
  );
  assert.equal(
    packageJson.scripts['deploy:image-manifest:generate'],
    'node tools/deploy/compute-image-build-set.mjs --write-manifest',
  );
});

test('digest verification uses the guarded platform shim with unchanged image arguments', () => {
  const repository = 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/web';
  let calls = 0;
  assert.equal(
    verifyDigestWithGcloud({ repository, digest: DIGEST }, (command, args, options) => {
      calls++;
      const expected = [
        'artifacts',
        'docker',
        'images',
        'describe',
        `${repository}@${DIGEST}`,
        '--format=value(name)',
      ];
      if (process.platform === 'win32') {
        assert.equal(command, 'cmd.exe');
        assert.deepEqual(args, ['/d', '/s', '/c', `gcloud.cmd ${expected.join(' ')}`]);
      } else {
        assert.equal(command, 'gcloud');
        assert.deepEqual(args, expected);
      }
      assert.equal(options.shell, undefined);
      assert.equal(options.windowsHide, true);
      assert.equal(options.env.CLOUDSDK_CORE_DISABLE_PROMPTS, '1');
      assert.equal(options.timeout, 60000);
      return { status: 0 };
    }),
    true,
  );
  assert.equal(calls, 1);
});
test('digest CLI errors, launch failures and unsafe image names cannot authorize reuse', () => {
  const image = {
    repository: 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/web',
    digest: DIGEST,
  };
  for (const result of [
    { status: 1 },
    { status: null, error: new Error('EINVAL') },
    { status: 0, error: new Error('launch failure') },
    { status: null, signal: 'SIGTERM' },
  ])
    assert.equal(
      verifyDigestWithGcloud(image, () => result),
      false,
    );
  assert.equal(
    verifyDigestWithGcloud(image, () => {
      throw new Error('ENOENT');
    }),
    false,
  );
  let unsafeLaunches = 0;
  for (const repository of [
    'bad&command',
    'bad\ncommand',
    'bad\n',
    '%SECRET%',
    'bad|command',
    '--flag',
    'bad name',
    'bad"name',
  ])
    assert.equal(
      verifyDigestWithGcloud({ ...image, repository }, () => {
        unsafeLaunches++;
        return { status: 0 };
      }),
      false,
    );
  assert.equal(unsafeLaunches, 0);
  assert.equal(
    verifyDigestWithGcloud({ ...image, digest: 'sha256:invalid' }, () => ({ status: 0 })),
    false,
  );
});
