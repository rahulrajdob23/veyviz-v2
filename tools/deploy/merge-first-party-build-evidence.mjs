#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {HOME_KEYS,homeNativeOrigins,homeMergeNative} from './home-component-reuse.mjs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { EXPECTED_IMAGES } from './validate-cloudbuild-images.mjs';
import { EXTERNAL_IMAGES } from './generate-helm-image-values.mjs';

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
    const historical = entry.historicalProvenance;
    const archived = historical?.kind === 'qualified-source-archive-v1' && historical.nativeBuild && historical.qualification &&
      /^gs:\/\/.+#\d+$/.test(historical.sourceGenerationUri ?? '') && /^[a-f0-9]{64}$/.test(historical.sourceArchiveSha256 ?? '');
    if (!SOURCE_REVISION.test(String(entry?.from ?? '')) && !(archived && entry.from === null)) {
      issues.push(`reuse image ${key} carries no source revision`);
      continue;
    }
    images.set(key, {
      entry: { name: `${entry.repository}:reused`, digest: entry.digest },
      origin: {
        buildId: String(entry.originBuildId ?? ''),
        sourceRevision: archived ? null : String(entry.from),
        releaseConfigDigest: archived ? null : String(entry.releaseConfigDigest ?? ''),
        ...(historical ? {historicalProvenance: historical} : {}),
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

// A reviewed selection changes release evidence, never the immutable native build result.
export function mergeSelectedFirstPartyBuildEvidence({ selection, nativeBytes, inventoryBytes, snapshotBytes, now = Date.now(), homeComponent, readPin }) {
  try {
    assert.equal(selection?.schemaVersion, 1);
    assert.equal(selection.rootReviewed, true);
    assert.equal(selection.authorizedBy, 'root');
    assert.equal(selection.project, 'veyviz-staging');
    for (const [pin, bytes] of [[selection.nativeBuild, nativeBytes], [selection.liveInventory, inventoryBytes], [selection.liveSnapshot, snapshotBytes]]) {
      assert(pin?.path && /^[a-f0-9]{64}$/u.test(pin.sha256), 'selected evidence requires exact input references');
      assert.equal(createHash('sha256').update(bytes).digest('hex'), pin.sha256, 'selected evidence input SHA mismatch');
    }
    let native = JSON.parse(nativeBytes);
    if(homeComponent){
      homeNativeOrigins(homeComponent,native,readPin);
      assert.deepEqual(selection.selectedKeys,HOME_KEYS,'Home selected merger scope changed');
      native=homeMergeNative(native);
    }
    const inventory = JSON.parse(inventoryBytes), snapshot = JSON.parse(snapshotBytes);
    const captured = Date.parse(snapshot.capturedUtc);
    assert(Number.isFinite(captured) && captured <= now && now - captured <= 15 * 60 * 1000, 'selected evidence requires a live snapshot within 15 minutes');
    assert.equal(snapshot.namespace, 'veyviz-staging');
    assert.match(snapshot.context ?? '', /^gke_veyviz-staging_asia-south1(?:-[a-c])?_veyviz-staging-gke-asia-south1$/u);
    assert.equal(snapshot.helm?.status, 'deployed');
    assert(Number.isInteger(inventory.revision) && inventory.revision > 0);
    assert.equal(snapshot.helm.revision, inventory.revision, 'live inventory/snapshot revision mismatch');
    assert.deepEqual(Object.keys(inventory.images ?? {}).sort(), [...EXPECTED_IMAGES, ...EXTERNAL_IMAGES].sort(), 'live inventory must retain all 38 keys');
    const registry = 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz';
    for (const [key, entry] of Object.entries(inventory.images)) {
      assert.equal(entry.repository, `${registry}/${key}`);
      assert.match(entry.digest ?? '', SHA256_DIGEST);
    }
    assert(Array.isArray(snapshot.workloads) && snapshot.workloads.length > 0, 'live snapshot has no workloads');
    for (const workload of snapshot.workloads) {
      assert(Array.isArray(workload.containers) && workload.containers.length > 0);
      for (const container of workload.containers) {
        const key = repository(container.image).split('/').at(-1), live = inventory.images[key];
        assert(live && container.image === `${live.repository}@${live.digest}`, 'live workload/inventory image mismatch');
      }
    }
    const selected = selection.selectedKeys;
    assert(Array.isArray(selected) && selected.length > 0 && new Set(selected).size === selected.length, 'selected keys must be nonempty and unique');
    assert(selected.every(key => EXPECTED_IMAGES.includes(key)), 'selected keys must be first-party images');
    assert.equal(native.status, 'SUCCESS', 'selected native Cloud Build must be SUCCESS');
    assert(!native.imageOrigins && !native.evidenceType, 'selected input must be native Cloud Build evidence');
    const nativeResult = collect(native, 'selected native', registry);
    assert.deepEqual(nativeResult.issues, []);
    for (const [key, value] of nativeResult.images) assert.equal(repository(value.entry.name ?? value.entry.tag), `${registry}/${key}`);
    assert(selected.every(key => nativeResult.images.has(key)), 'selected image missing from native build');
    const reuse = EXPECTED_IMAGES.filter(key => !selected.includes(key)).map(key => {
      const entry = inventory.images[key];
      assert(entry.originBuildId, `retained image ${key} requires its actual build origin`);
      return { image: key, ...entry, from: entry.sourceRevision };
    });
    const result = mergeFirstPartyBuildEvidence({
      narrowBuilds: [{ ...native, results: { ...native.results, images: selected.map(key => nativeResult.images.get(key).entry) } }],
      reuse, registry,
    });
    result.evidence.reviewedSelection = selection;
    return result;
  } catch (error) {
    return { valid: false, issues: [error.message] };
  }
}

export function parseArgs(argv) {
  const args = { base: '', narrow: [], reuse: '', registry: '', out: '', selection: '', selectionSha: '', errors: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--base') args.base = argv[++index] ?? '';
    else if (value === '--narrow') args.narrow.push(argv[++index] ?? '');
    else if (value === '--reuse') args.reuse = argv[++index] ?? '';
    else if (value === '--registry') args.registry = argv[++index] ?? '';
    else if (value === '--out') args.out = argv[++index] ?? '';
    else if (value === '--selection') args.selection = argv[++index] ?? '';
    else if (value === '--selection-sha') args.selectionSha = argv[++index] ?? '';
    else args.errors.push(`unknown argument ${value}`);
  }
  // `--base` is a full build to merge narrow builds over; `--reuse` is a build-set plan
  // whose reused digests play the same role. One of the two must supply the floor.
  if (args.selection) {
    if (!/^[a-f0-9]{64}$/u.test(args.selectionSha)) args.errors.push('--selection-sha is required');
    if (args.base || args.reuse || args.narrow.length || args.registry) args.errors.push('--selection cannot mix with base/narrow/reuse/registry inputs');
  } else if (args.selectionSha) args.errors.push('--selection-sha requires --selection');
  if (!args.selection && !args.base && !args.reuse) args.errors.push('--base or --reuse is required');
  if (!args.selection && (args.narrow.length === 0 || args.narrow.some((value) => !value))) {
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
  let result;
  if (args.selection) {
    const bytes = await fs.readFile(path.resolve(repoRoot, args.selection));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), args.selectionSha, 'selection review SHA mismatch');
    const selection = JSON.parse(bytes);
    const [nativeBytes, inventoryBytes, snapshotBytes] = await Promise.all([selection.nativeBuild, selection.liveInventory, selection.liveSnapshot].map(pin => fs.readFile(path.resolve(repoRoot, pin.path))));
    result = mergeSelectedFirstPartyBuildEvidence({ selection, nativeBytes, inventoryBytes, snapshotBytes });
  } else result = mergeFirstPartyBuildEvidence({
    base: args.base ? await readJson(args.base) : null,
    narrowBuilds: await Promise.all(args.narrow.map(readJson)),
    reuse: args.reuse ? ((await readJson(args.reuse)).reuse ?? []) : [],
    ...(args.registry ? { registry: args.registry } : {}),
  });
  if (!result.valid) throw new Error(result.issues.join('\n'));
  const outputPath = path.resolve(repoRoot, args.out);
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, `${JSON.stringify(result.evidence, null, 2)}\n`, { encoding: 'utf8', ...(args.selection ? { flag: 'wx' } : {}) });
  console.log(`OK merged first-party build evidence: ${path.relative(repoRoot, outputPath)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`FAIL merged first-party build evidence: ${error.message}`);
    process.exitCode = 1;
  });
}
