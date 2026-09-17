#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { EXPECTED_IMAGES } from './validate-cloudbuild-images.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');
const SHA256_DIGEST = /^sha256:[a-f0-9]{64}$/u;
// Kept as the default so existing callers are unchanged, but it is now a PARAMETER: as a
// constant it rejected every veyviz-staging image, which is the only cell that exists.
const DEFAULT_REGISTRY = 'asia-south1-docker.pkg.dev/veyviz-product/veyviz';
const SOURCE_REVISION = /^[a-f0-9]{40,64}$/u;
const RELEASE_CONFIG_DIGEST = /^sha256:[a-f0-9]{64}$/u;

function repository(ref) {
  return String(ref ?? '')
    .split('@')[0]
    .split(':')[0];
}

function imageKey(entry) {
  return (
    repository(entry?.name ?? entry?.tag)
      .split('/')
      .at(-1) ?? ''
  );
}

function provenance(build) {
  return {
    buildId: String(build?.id ?? ''),
    sourceRevision: String(build?.substitutions?._SOURCE_REVISION ?? ''),
    releaseConfigDigest: String(build?.substitutions?._RELEASE_CONFIG_DIGEST ?? ''),
  };
}

function collect(build, label, expectedRegistry) {
  const issues = [];
  const entries = Array.isArray(build?.results?.images) ? build.results.images : [];
  const origin = provenance(build);
  const images = new Map();

  if (!origin.buildId) issues.push(`${label} Cloud Build id is missing`);
  if (!SOURCE_REVISION.test(origin.sourceRevision)) {
    issues.push(`${label} source revision is missing or invalid`);
  }
  if (!RELEASE_CONFIG_DIGEST.test(origin.releaseConfigDigest)) {
    issues.push(`${label} release config digest is missing or invalid`);
  }
  if (build?.status && build.status !== 'SUCCESS') {
    issues.push(`${label} Cloud Build status must be SUCCESS`);
  }
  if (entries.length === 0) issues.push(`${label} contains no image results`);

  for (const entry of entries) {
    const key = imageKey(entry);
    if (!EXPECTED_IMAGES.includes(key)) {
      issues.push(`${label} contains unexpected first-party image ${key || '<unknown>'}`);
      continue;
    }
    if (images.has(key)) {
      issues.push(`${label} contains duplicate image evidence for ${key}`);
      continue;
    }
    if (!SHA256_DIGEST.test(entry?.digest ?? '')) {
      issues.push(`${label} contains invalid digest for ${key}`);
      continue;
    }
    if (!repository(entry?.name ?? entry?.tag).startsWith(`${expectedRegistry}/`)) {
      issues.push(`${label} image ${key} is outside the production registry`);
      continue;
    }
    images.set(key, { entry, origin });
  }

  return { images, issues, origin };
}

/**
 * Digests carried forward from the deployed release rather than built by this run.
 *
 * Not a build, so it is not run through `collect`: it has no Cloud Build id and no release
 * config digest, and demanding them would only invite a caller to invent them. What it MUST
 * have is the commit the image was built from - without that a reuse cannot be checked
 * against anything - so a reuse entry missing it is refused rather than defaulted.
 */
function collectReused(reuse, expectedRegistry) {
  const issues = [];
  const images = new Map();
  for (const entry of reuse ?? []) {
    const key = String(entry?.image ?? '');
    if (!EXPECTED_IMAGES.includes(key)) {
      issues.push(`reuse contains unexpected first-party image ${key || '<unknown>'}`);
      continue;
    }
    if (images.has(key)) {
      issues.push(`reuse contains duplicate image evidence for ${key}`);
      continue;
    }
    if (!SHA256_DIGEST.test(entry?.digest ?? '')) {
      issues.push(`reuse contains invalid digest for ${key}`);
      continue;
    }
    if (!String(entry?.repository ?? '').startsWith(`${expectedRegistry}/`)) {
      issues.push(`reuse image ${key} is outside the release registry`);
      continue;
    }
    if (!SOURCE_REVISION.test(String(entry?.from ?? ''))) {
      issues.push(`reuse image ${key} carries no source revision`);
      continue;
    }
    images.set(key, {
      entry: { name: `${entry.repository}:reused`, digest: entry.digest },
      origin: {
        buildId: String(entry.originBuildId ?? ''),
        sourceRevision: String(entry.from),
        releaseConfigDigest: String(entry.releaseConfigDigest ?? ''),
      },
    });
  }
  return { images, issues };
}

export function mergeFirstPartyBuildEvidence({
  base,
  narrowBuilds,
  reuse = [],
  registry = DEFAULT_REGISTRY,
}) {
  // An incremental run has no base BUILD - its floor is the deployed release's digests.
  const baseResult = base ? collect(base, 'base', registry) : { images: new Map(), issues: [] };
  const narrowResults = (narrowBuilds ?? []).map((build, index) =>
    collect(build, `narrow[${index}]`, registry),
  );
  const reusedResult = collectReused(reuse, registry);
  const issues = [baseResult, ...narrowResults, reusedResult].flatMap((result) => result.issues);
  // Reused digests are the FLOOR: anything this run actually built wins over them.
  const merged = new Map([...reusedResult.images, ...baseResult.images]);

  for (const result of narrowResults) {
    for (const [key, value] of result.images) merged.set(key, value);
  }

  const images = EXPECTED_IMAGES.map((key) => merged.get(key)?.entry).filter(Boolean);
  for (const key of EXPECTED_IMAGES) {
    if (!merged.has(key)) issues.push(`merged evidence is missing ${key}`);
  }

  const imageOrigins = Object.fromEntries(
    EXPECTED_IMAGES.map((key) => [key, merged.get(key)?.origin]).filter(([, value]) => value),
  );

  return {
    valid: issues.length === 0,
    issues,
    evidence: {
      schemaVersion: 1,
      evidenceType: 'merged-first-party-cloud-build',
      // Consumers that predate `imageOrigins` fall back to a top-level id, so keep the id
      // of the build this run actually submitted rather than leaving them nothing.
      id: String(narrowResults.at(-1)?.origin?.buildId ?? baseResult.origin?.buildId ?? ''),
      results: { images },
      imageOrigins,
      sources: [baseResult.origin, ...narrowResults.map((result) => result.origin)].filter(Boolean),
    },
  };
}

export function parseArgs(argv) {
  const args = { base: '', narrow: [], reuse: '', registry: '', out: '', errors: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--base') args.base = argv[++index] ?? '';
    else if (value === '--narrow') args.narrow.push(argv[++index] ?? '');
    else if (value === '--reuse') args.reuse = argv[++index] ?? '';
    else if (value === '--registry') args.registry = argv[++index] ?? '';
    else if (value === '--out') args.out = argv[++index] ?? '';
    else args.errors.push(`unknown argument ${value}`);
  }
  // `--base` is a full build to merge narrow builds over; `--reuse` is a build-set plan
  // whose reused digests play the same role. One of the two must supply the floor.
  if (!args.base && !args.reuse) args.errors.push('--base or --reuse is required');
  if (args.narrow.length === 0 || args.narrow.some((value) => !value)) {
    args.errors.push('at least one non-empty --narrow is required');
  }
  if (!args.out) args.errors.push('--out is required');
  return args;
}

async function readJson(filePath) {
  return JSON.parse(await fs.readFile(path.resolve(repoRoot, filePath), 'utf8'));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.errors.length > 0) throw new Error(args.errors.join('\n'));
  const result = mergeFirstPartyBuildEvidence({
    base: args.base ? await readJson(args.base) : null,
    narrowBuilds: await Promise.all(args.narrow.map(readJson)),
    reuse: args.reuse ? ((await readJson(args.reuse)).reuse ?? []) : [],
    ...(args.registry ? { registry: args.registry } : {}),
  });
  if (!result.valid) throw new Error(result.issues.join('\n'));
  const outputPath = path.resolve(repoRoot, args.out);
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, `${JSON.stringify(result.evidence, null, 2)}\n`, 'utf8');
  console.log(`OK merged first-party build evidence: ${path.relative(repoRoot, outputPath)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`FAIL merged first-party build evidence: ${error.message}`);
    process.exitCode = 1;
  });
}
