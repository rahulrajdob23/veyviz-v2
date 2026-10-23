#!/usr/bin/env node
// Decides, per first-party image, whether this release must BUILD it or may REUSE the
// digest the deployed release is already running.
//
// The whole point of the file is that a wrong SKIP is invisible. A skipped image yields a
// green Builds phase, a green signing check, a green `--require-digests` render, a
// successful Helm upgrade and 31/31 Ready - while shipping the previous commit's code.
// So every rule here fails OPEN to a rebuild: an unreadable git tree, a missing manifest
// entry, a baseline without provenance, a digest that cannot be proven to exist, or a
// changed path nothing claims all end in "build it".
//
// The per-image input sets are NOT hand-written. They are derived from the same two
// sources Cloud Build uses - `cloudbuild.images.yaml` for (step id -> Dockerfile, context)
// and each Dockerfile's own COPY / ADD / --mount=type=bind sources. `image-input-manifest.json`
// is a committed snapshot of that derivation, and the gate regenerates it and demands a
// byte match, so a new COPY line cannot silently fall outside the set that guards it.
//
// That last claim only holds for forms the parser can READ: a line it ignores is ignored
// identically by the committed manifest and by the re-derivation, so there is no drift for
// the gate to catch. A form it cannot parse therefore REFUSES, by name, rather than
// contributing nothing.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import yaml from 'js-yaml';

import { shellInvocation } from '../quality/run-staging-route-matrix.mjs';

import { EXPECTED_IMAGES } from './validate-cloudbuild-images.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(__dirname, '..', '..');
export const MANIFEST_PATH = path.join(__dirname, 'image-input-manifest.json');
export const CLOUDBUILD_PATH = path.join(repoRoot, 'cloudbuild.images.yaml');

const SHA256_DIGEST = /^sha256:[a-f0-9]{64}$/u;
const GIT_REVISION = /^[a-f0-9]{40,64}$/u;

// A change to any of these invalidates EVERY image, including the four that copy no
// monorepo file. They are the build's own inputs rather than any one image's: the lock
// file and workspace definition every `pnpm install` resolves against, the base tsconfig
// every compile extends, the two shell helpers every Node runner bind-mounts, the
// .dockerignore that decides what each context even contains, and the Cloud Build config
// that carries the builder digest and the step arguments. Deployment tooling and tests are
// not copied into application images; their own checks gate release behavior.
// Entries carry no trailing slash: `matchesPrefix` appends the separator itself, so
// `docker/` would only ever match the literal path `docker//...`.
export const GLOBAL_INPUT_PREFIXES = [
  '.dockerignore',
  'cloudbuild.images.yaml',
  'docker/prune-node-runtime.sh',
  'docker/strip-package-managers.sh',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'tsconfig.base.json',
];

// Default-deny needs an escape list or nothing is ever reused: a docs commit would rebuild
// all 27. Image inputs are checked before this list, so a future Dockerfile that copies a
// file from one of these trees still invalidates that image.
//
// Anything outside all three lists forces a full rebuild. That default-deny is the second
// net; the first is `manifestDrift`, which refuses to reuse anything at all when the
// committed manifest no longer matches the working tree's Dockerfiles.
export const NON_BUILD_INPUT_PREFIXES = [
  // Compile-only deployment preflight; application COPY inputs still take precedence.
  'cloudbuild.web-preflight.yaml',
  // These are inputs to the separately selected derived-support build, never first-party images.
  'cloudbuild.tailscale-derived.yaml',
  'docker/tailscale-operator/Dockerfile',
  'docker/tailscale-proxy/Dockerfile',
  '.agents',
  '.claude',
  '.codex',
  '.github',
  '.husky',
  '.playwright-mcp',
  'apps/mobile',
  'artifacts',
  'context',
  'deploy',
  'docs',
  'keycloak',
  'libs/mobile-runtime',
  'logs',
  'tools',
];

function normalizePath(value) {
  const normalized = String(value ?? '')
    .replace(/\\/gu, '/')
    .replace(/^\.\//u, '')
    .replace(/\/+$/u, '');
  // The build context of 23 of the 27 images is literally `.`; left alone it would prefix
  // every derived path with `./` and stop `libs/shared/x.ts` matching `./libs/shared`.
  return normalized === '.' ? '' : normalized;
}

function matchesPrefix(changedPath, entry) {
  // An empty entry is the ROOT build context, which only a whole-context `COPY . .` can put
  // in an image's set. It matches every path, because that image reads every path.
  return entry === '' || changedPath === entry || changedPath.startsWith(`${entry}/`);
}

/** Join Dockerfile line continuations so a `RUN --mount=... \` pair parses as one line. */
function joinContinuations(source) {
  return source.replace(/\\\r?\n\s*/gu, ' ');
}

/**
 * Repo-relative paths a Dockerfile reads, resolved against its build context.
 *
 * COPY and ADD sources only - the final operand is the destination, `--from=<stage>` copies
 * come from an earlier stage rather than the context, and flags are dropped.
 * `--mount=type=bind` sources are context paths too and are the only reason `docker/*.sh` is
 * an input at all.
 *
 * A form this cannot parse pushes an issue onto `issues` rather than contributing nothing.
 * Silence is the dangerous answer here: the committed manifest and the re-derivation would
 * ignore the same line identically, so the drift gate stays green over an input it cannot
 * see, and the image is reused stale forever. `--write-manifest` throws on issues and the
 * gate asserts the derivation reports none, so one refusal reaches both.
 */
export function deriveDockerfileInputs(
  dockerfileSource,
  { context = '.', dockerfile = '', issues = [] } = {},
) {
  const inputs = new Set();
  const contextPrefix = normalizePath(context);
  const add = (value) => {
    let candidate = normalizePath(value);
    // A globbed source is widened to the deepest literal directory above the wildcard, never
    // dropped. Dropping it would REMOVE inputs from the set that decides whether the image is
    // stale, which is the one direction this file must never fail in; widening only costs a
    // rebuild. No Dockerfile in the tree globs today - this exists so the first one that does
    // cannot open the hole silently.
    if (candidate.includes('*')) {
      candidate = candidate.slice(0, candidate.indexOf('*')).replace(/\/[^/]*$/u, '');
    }
    // `COPY . .`, `COPY / /x`, a glob starting at the root and a bind mount with no `source=`
    // all read the WHOLE build context, so the image's input set IS that context - not an
    // empty contribution. For the usual `.` context that is the empty prefix, which
    // matchesPrefix reads as "every path".
    if (!candidate) {
      inputs.add(contextPrefix);
      return;
    }
    // Absolute paths and remote URLs are not context paths, so no change in this repository
    // can invalidate them. (A remote ADD is unpinned in exactly the way every `RUN apt-get`
    // in these files already is; that is a different problem from a stale monorepo path.)
    if (candidate.startsWith('/') || /^[a-z][a-z0-9+.-]*:\/\//iu.test(candidate)) return;
    inputs.add(contextPrefix ? `${contextPrefix}/${candidate}` : candidate);
  };

  for (const line of joinContinuations(dockerfileSource).split(/\r?\n/u)) {
    const trimmed = line.trim();

    for (const mount of trimmed.matchAll(/--mount=([^\s]+)/gu)) {
      const options = new Map(
        mount[1].split(',').map((option) => {
          const index = option.indexOf('=');
          return index < 0 ? [option, ''] : [option.slice(0, index), option.slice(index + 1)];
        }),
      );
      // `from=` binds an earlier stage or a named image, not the context. Everything else
      // that is a bind binds the context - and with no `source=` it binds the context ROOT.
      if (options.get('type') === 'bind' && !options.has('from')) add(options.get('source'));
    }

    const copy = /^(COPY|ADD)\s+(.*)$/iu.exec(trimmed);
    if (!copy) continue;
    const [, instruction, rest] = copy;
    const tokens = rest.split(/\s+/u).filter(Boolean);
    if (tokens.some((token) => /^--from=/iu.test(token))) continue;

    // Exec form: `COPY ["src", "dst"]`. Whitespace splitting turns this into `["src",` and
    // reads a quoted fragment as a path, which is how it used to survive undetected.
    const operandText = rest.replace(/^(?:--\S+\s+)*/u, '').trim();
    let operands;
    if (operandText.startsWith('[')) {
      try {
        operands = JSON.parse(operandText);
        if (!Array.isArray(operands) || operands.some((entry) => typeof entry !== 'string')) {
          throw new Error('not an array of strings');
        }
      } catch {
        issues.push(`${dockerfile}: unparseable ${instruction.toUpperCase()} form: ${trimmed}`);
        continue;
      }
    } else {
      operands = tokens.filter((token) => !token.startsWith('--'));
    }
    if (operands.length < 2) {
      issues.push(
        `${dockerfile}: ${instruction.toUpperCase()} needs a source and a destination: ${trimmed}`,
      );
      continue;
    }
    // Last operand is the destination inside the image, never a context path.
    for (const operand of operands.slice(0, -1)) add(operand);
  }

  if (dockerfile) inputs.add(normalizePath(dockerfile));
  return [...inputs].sort();
}

/** Per-image input sets derived from the Cloud Build config plus every Dockerfile it names. */
export function deriveImageInputs({ cloudBuildConfig, readFile }) {
  const images = {};
  const issues = [];
  for (const step of cloudBuildConfig?.steps ?? []) {
    const args = Array.isArray(step?.args) ? step.args : [];
    const dockerfileIndex = args.indexOf('-f');
    if (dockerfileIndex < 0) continue;
    const dockerfile = normalizePath(args[dockerfileIndex + 1]);
    const context = normalizePath(args.at(-1));
    const key = String(step.id ?? '');
    if (!EXPECTED_IMAGES.includes(key)) {
      issues.push(`Cloud Build step ${key || '<unnamed>'} builds an image outside EXPECTED_IMAGES`);
      continue;
    }
    let source;
    try {
      source = readFile(dockerfile);
    } catch {
      issues.push(`missing Dockerfile source for ${key}: ${dockerfile}`);
      continue;
    }
    images[key] = deriveDockerfileInputs(source, { context, dockerfile, issues });
  }
  for (const key of EXPECTED_IMAGES) {
    if (!images[key]) issues.push(`no Cloud Build step derives inputs for ${key}`);
  }
  return {
    manifest: {
      schemaVersion: 1,
      generatedFrom: 'cloudbuild.images.yaml + each Dockerfile COPY/--mount=type=bind source',
      globalInputPrefixes: GLOBAL_INPUT_PREFIXES,
      nonBuildInputPrefixes: NON_BUILD_INPUT_PREFIXES,
      images: Object.fromEntries(
        Object.keys(images)
          .sort()
          .map((key) => [key, images[key]]),
      ),
    },
    issues,
  };
}

export function deriveImageInputsFromRepo() {
  return deriveImageInputs({
    cloudBuildConfig: yaml.load(fs.readFileSync(CLOUDBUILD_PATH, 'utf8')),
    readFile: (relative) => fs.readFileSync(path.join(repoRoot, relative), 'utf8'),
  });
}

export function serializeManifest(manifest) {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

function runGit(args, { git = defaultGit } = {}) {
  return git(args);
}

export function defaultGit(args, launch = spawnSync) {
  // Retained release comparisons exceed spawnSync's 1 MiB default name-list buffer.
  const result = launch('git', ['-C', repoRoot, ...args], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  // An unreadable tree, a missing object and a bad revision all print nothing on stdout.
  // Without the status check that is indistinguishable from "nothing changed", which is
  // exactly the shape that makes a wrong skip silent.
  return { status: result.status, stdout: result.stdout ?? '' };
}

/**
 * Which images a set of changed paths invalidates.
 *
 * Returns `{ full: true }` when the answer is "all of them" - a global input moved, or a
 * path matched no image, no global and no declared non-input prefix.
 */
export function classifyChangedPaths(changedPaths, manifest) {
  const invalidated = new Set();
  for (const raw of changedPaths) {
    const changed = normalizePath(raw);
    if (!changed) continue;
    const global = manifest.globalInputPrefixes.find((entry) => matchesPrefix(changed, entry));
    if (global)
      return { full: true, reason: `global build input changed: ${changed}`, invalidated };
    let matched = false;
    for (const [key, inputs] of Object.entries(manifest.images)) {
      if (inputs.some((entry) => matchesPrefix(changed, entry))) {
        invalidated.add(key);
        matched = true;
      }
    }
    if (matched) continue;
    if (manifest.nonBuildInputPrefixes.some((entry) => matchesPrefix(changed, entry))) continue;
    // A repo-root file reaches a build only by being COPYd, which would have put it in an
    // image's set above. Ignoring the rest is only safe because `manifestDrift` has already
    // refused a manifest that no longer matches the Dockerfiles - without that refusal a
    // stale manifest plus this rule would be the silent-skip hole.
    if (!changed.includes('/')) continue;
    return {
      full: true,
      reason: `changed path is claimed by no image and by no declared non-input prefix: ${changed}`,
      invalidated,
    };
  }
  return { full: false, reason: '', invalidated };
}

function fullRebuild(reason, target) {
  return {
    schemaVersion: 1,
    target,
    fullRebuild: true,
    reason,
    build: [...EXPECTED_IMAGES],
    reuse: [],
    decisions: EXPECTED_IMAGES.map((key) => ({
      key,
      decision: 'built',
      reason,
      inputPaths: [],
      sourceCommit: target,
      baselineRevision: '',
      digest: '',
    })),
  };
}

/**
 * @param baseline `{ images: { <key>: { repository, digest, sourceRevision } } }` - the
 *   digests and per-image build commits of the release currently deployed. A digest without
 *   its OWN commit is unusable: diffing from the release-level commit would rule an image
 *   fresh that had itself been carried forward from an older one.
 * @param verifyDigest `(image) => boolean` - proves the digest is still pullable. Reuse of
 *   an absent digest costs the full `helm upgrade --wait` timeout plus a rollback.
 * @param derivedManifest the manifest re-derived from the working tree. When it disagrees
 *   with the committed one nothing is reused, because every skip below is only as current
 *   as the input sets it consults.
 */
export function computeImageBuildSet({
  baseline,
  manifest,
  target,
  git = defaultGit,
  verifyDigest = null,
  derivedManifest = null,
}) {
  if (!GIT_REVISION.test(String(target ?? ''))) {
    return fullRebuild(
      `target revision is missing or invalid: ${target ?? ''}`,
      String(target ?? ''),
    );
  }
  if (derivedManifest && serializeManifest(derivedManifest) !== serializeManifest(manifest)) {
    return fullRebuild(
      'committed image input manifest does not match the Dockerfiles in this tree',
      target,
    );
  }
  const manifestKeys = Object.keys(manifest?.images ?? {});
  const missingFromManifest = EXPECTED_IMAGES.filter((key) => !manifestKeys.includes(key));
  if (missingFromManifest.length > 0) {
    return fullRebuild(`input manifest is missing ${missingFromManifest.join(', ')}`, target);
  }
  const baselineImages = baseline?.images ?? {};
  if (Object.keys(baselineImages).length === 0) {
    return fullRebuild('no baseline digests are available', target);
  }

  // One diff per DISTINCT baseline revision - normally one - rather than one per image.
  const revisions = new Map();
  for (const key of EXPECTED_IMAGES) {
    const revision = String(baselineImages[key]?.sourceRevision ?? '');
    if (!GIT_REVISION.test(revision)) continue;
    if (!revisions.has(revision)) revisions.set(revision, new Set());
    revisions.get(revision).add(key);
  }

  const perRevision = new Map();
  for (const revision of revisions.keys()) {
    const ancestor = runGit(['merge-base', '--is-ancestor', revision, target], { git });
    if (ancestor.status !== 0) {
      perRevision.set(revision, {
        full: true,
        reason: `baseline revision ${revision} is not an ancestor of ${target}`,
      });
      continue;
    }
    // `--no-renames` is load-bearing, not tidiness. Git's default rename detection collapses
    // a delete+add pair into the DESTINATION path only, so the path an image LOST never
    // enters the changed set: `git mv services/api-gateway/src/main.ts services/iam/...`
    // measured as `build: ["iam-service"]` with api-gateway reused stale, and a move into
    // `docs/` measured as `0 to build, 26 reused`. Neither net catches it - no Dockerfile
    // changed, so there is no manifest drift, and the destination IS claimed, so default-deny
    // never fires. The flag also pins the decision against the operator's ambient
    // `diff.renames` config, which is unset here and would otherwise decide a deploy.
    const diff = runGit(['diff', '--no-renames', '--name-only', `${revision}..${target}`, '--'], {
      git,
    });
    if (diff.status !== 0) {
      perRevision.set(revision, {
        full: true,
        reason: `git diff ${revision}..${target} failed`,
      });
      continue;
    }
    perRevision.set(revision, classifyChangedPaths(diff.stdout.split(/\r?\n/u), manifest));
  }

  const decisions = [];
  for (const key of EXPECTED_IMAGES) {
    const entry = baselineImages[key] ?? {};
    const revision = String(entry.sourceRevision ?? '');
    const inputPaths = manifest.images[key];
    const build = (reason) =>
      decisions.push({
        key,
        decision: 'built',
        reason,
        inputPaths,
        sourceCommit: target,
        baselineRevision: revision,
        digest: '',
      });

    if (!SHA256_DIGEST.test(String(entry.digest ?? ''))) {
      build('baseline carries no valid digest');
      continue;
    }
    if (!entry.repository) {
      build('baseline carries no repository');
      continue;
    }
    // The digest is repository-scoped, so a baseline pairing THIS image's key with ANOTHER
    // image's repository verifies a real, pullable digest and then reuses the wrong image.
    // The only place that pairing is otherwise checked is the signing manifest, several
    // steps downstream, so a corrupted baseline travels a long way before anything objects.
    if (!String(entry.repository).endsWith(`/${key}`)) {
      build(`baseline repository ${entry.repository} does not name this image`);
      continue;
    }
    if (!GIT_REVISION.test(revision)) {
      build('baseline carries no source revision for this image');
      continue;
    }
    const classification = perRevision.get(revision);
    if (!classification || classification.full) {
      build(classification?.reason ?? 'baseline revision could not be compared');
      continue;
    }
    if (classification.invalidated.has(key)) {
      build(`inputs changed since ${revision}`);
      continue;
    }
    if (
      verifyDigest &&
      !verifyDigest({ key, repository: entry.repository, digest: entry.digest })
    ) {
      build('baseline digest could not be proven to exist in Artifact Registry');
      continue;
    }
    decisions.push({
      key,
      decision: 'reused',
      reason: `no input changed between ${revision} and ${target}`,
      inputPaths,
      sourceCommit: revision,
      baselineRevision: revision,
      digest: entry.digest,
      repository: entry.repository,
      originBuildId: String(entry.originBuildId ?? ''),
    });
  }

  const blanket = [...perRevision.values()].find((classification) => classification.full);
  return {
    schemaVersion: 1,
    target,
    fullRebuild: decisions.every((decision) => decision.decision === 'built'),
    // A full rebuild reached through classification has to say WHY at the top level too,
    // or the printed table is the only place the operator can find it.
    reason: decisions.every((decision) => decision.decision === 'built')
      ? (blanket?.reason ?? '')
      : '',
    build: decisions.filter((d) => d.decision === 'built').map((d) => d.key),
    reuse: decisions
      .filter((d) => d.decision === 'reused')
      .map((d) => ({
        image: d.key,
        repository: d.repository,
        digest: d.digest,
        from: d.sourceCommit,
        originBuildId: d.originBuildId,
      })),
    decisions,
  };
}

/**
 * The committed Cloud Build config with the reused images' steps and `images:` entries
 * removed, along with substitutions used only by removed steps.
 *
 * Deletion only. Every retained step keeps its committed bytes - same pinned builder digest,
 * same buildx cache refs, same arguments - so `_RELEASE_CONFIG_DIGEST`, which pins the
 * committed config, still describes every step this run actually executes. A renderer that
 * rewrote a step would break that claim silently, so the gate asserts byte identity of the
 * retained steps rather than trusting this comment.
 */
export function narrowCloudBuildConfig(config, plan) {
  const issues = [];
  const build = new Set(plan?.build ?? []);
  if (build.size === 0) issues.push('build set is empty; there is nothing to submit');
  const stepIds = new Set((config?.steps ?? []).map((step) => String(step.id ?? '')));
  for (const key of build) {
    if (!stepIds.has(key)) issues.push(`no Cloud Build step exists for ${key}`);
  }
  // A step with no `-f` is setup (provenance verification, buildx init) and is kept.
  const steps = (config?.steps ?? []).filter(
    (step) =>
      !(Array.isArray(step?.args) ? step.args : []).includes('-f') || build.has(String(step.id)),
  );
  const images = (config?.images ?? []).filter((entry) =>
    [...build].some((key) => String(entry).includes(`/${key}:`)),
  );
  if (images.length !== build.size) {
    issues.push(`narrowed images list has ${images.length} entries for ${build.size} built images`);
  }
  const narrowed = { ...config, steps, images };
  if (config.substitutions) {
    const references = JSON.stringify({ ...narrowed, substitutions: undefined });
    narrowed.substitutions = Object.fromEntries(
      Object.entries(config.substitutions).filter(
        ([key]) => references.includes(`$${key}`) || references.includes(`\${${key}}`),
      ),
    );
  }
  return { valid: issues.length === 0, issues, config: narrowed };
}

export function formatPlanTable(plan) {
  const width = Math.max(...plan.decisions.map((d) => d.key.length), 5);
  return plan.decisions
    .map((d) => `${d.key.padEnd(width)}  ${d.decision.toUpperCase().padEnd(6)}  ${d.reason}`)
    .join('\n');
}

export function verifyDigestWithGcloud({ repository, digest }, launch = spawnSync) {
  // Refuse shell syntax (including line breaks) before the shared Windows shim.
  // These values identify an image, not arbitrary gcloud flags or commands.
  if (
    typeof repository !== 'string' ||
    repository.trim() !== repository ||
    !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/u.test(repository) ||
    typeof digest !== 'string' ||
    digest.length !== 71 ||
    !SHA256_DIGEST.test(digest)
  )
    return false;
  try {
    const invocation = shellInvocation(process.platform === 'win32' ? 'gcloud.cmd' : 'gcloud', [
      'artifacts',
      'docker',
      'images',
      'describe',
      `${repository}@${digest}`,
      '--format=value(name)',
    ]);
    const result = launch(invocation.command, invocation.args, {
      encoding: 'utf8',
      timeout: 60_000,
      windowsHide: true,
      env: { ...process.env, CLOUDSDK_CORE_DISABLE_PROMPTS: '1' },
    });
    return !result.error && result.status === 0;
  } catch {
    return false; // Unverifiable digest always rebuilds, including CLI launch failure.
  }
}

export function parseArgs(argv) {
  const args = {
    baseline: '',
    target: '',
    out: '',
    narrowConfig: '',
    verifyDigests: false,
    writeManifest: false,
    errors: [],
  };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--baseline') args.baseline = argv[++index] ?? '';
    else if (value === '--target') args.target = argv[++index] ?? '';
    else if (value === '--out') args.out = argv[++index] ?? '';
    else if (value === '--narrow-config') args.narrowConfig = argv[++index] ?? '';
    else if (value === '--verify-digests') args.verifyDigests = true;
    else if (value === '--write-manifest') args.writeManifest = true;
    else args.errors.push(`unknown argument ${value}`);
  }
  if (!args.writeManifest) {
    if (!args.baseline && !args.narrowConfig) {
      args.errors.push('--baseline or --narrow-config is required');
    }
    if (!args.out) args.errors.push('--out is required');
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.errors.length > 0) throw new Error(args.errors.join('\n'));

  if (args.writeManifest) {
    const { manifest, issues } = deriveImageInputsFromRepo();
    if (issues.length > 0) throw new Error(issues.join('\n'));
    fs.writeFileSync(MANIFEST_PATH, serializeManifest(manifest), 'utf8');
    console.log(`OK image input manifest: ${Object.keys(manifest.images).length} images`);
    return;
  }

  if (args.narrowConfig) {
    const plan = JSON.parse(fs.readFileSync(path.resolve(repoRoot, args.narrowConfig), 'utf8'));
    const result = narrowCloudBuildConfig(
      yaml.load(fs.readFileSync(CLOUDBUILD_PATH, 'utf8')),
      plan,
    );
    if (!result.valid) throw new Error(result.issues.join('\n'));
    const outputPath = path.resolve(repoRoot, args.out);
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, yaml.dump(result.config, { lineWidth: -1, noRefs: true }), 'utf8');
    console.log(`OK narrowed Cloud Build config: ${plan.build.length} image steps`);
    return;
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const baseline = JSON.parse(fs.readFileSync(path.resolve(repoRoot, args.baseline), 'utf8'));
  const target = args.target || runGit(['rev-parse', 'HEAD']).stdout.trim();
  const plan = computeImageBuildSet({
    baseline,
    manifest,
    target,
    verifyDigest: args.verifyDigests ? verifyDigestWithGcloud : null,
    derivedManifest: deriveImageInputsFromRepo().manifest,
  });
  const outputPath = path.resolve(repoRoot, args.out);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(plan, null, 2)}\n`, 'utf8');
  console.log(formatPlanTable(plan));
  console.log(
    `OK image build set: ${plan.build.length} to build, ${plan.reuse.length} reused${plan.reason ? ` (${plan.reason})` : ''}`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`FAIL image build set: ${error.message}`);
    process.exitCode = 1;
  }
}
