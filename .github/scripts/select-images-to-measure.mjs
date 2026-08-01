#!/usr/bin/env node
// Decides which container images this CI run should build and measure.
//
// Building all 25 on every push would put an hour and a half on every commit, so the
// default is "the images whose own directory changed". Two things are never subject
// to that narrowing:
//
//   - an image the baseline claims to have measured (measured: true) is always built.
//     The checker reports an image it cannot see as SKIPPED, and SKIPPED is a pass, so
//     a recorded budget that nobody measures is a budget that cannot fail. Building it
//     unconditionally is what turns the committed number back into a real gate.
//   - the cap below never defers one of those. It only defers images that have no
//     recorded baseline yet, where the run is gathering numbers rather than gating.
//
// Reads the changed-file list on stdin, one repo-relative path per line.
// Writes a tab-separated "<artifact id>\t<image name>\t<dockerfile>" plan to stdout.
import { readFileSync } from 'node:fs';
import path from 'node:path';

// A sweeping change (a merge, a lockfile bump) can touch every service at once. Past
// this many unrecorded images the run measures a prefix and says which it left, rather
// than turning a routine push into a ninety-minute job.
const UNRECORDED_CAP = 8;

const baselinePath = process.env.SIZE_BUDGET_BASELINE ?? 'tools/quality/size-budget-baseline.json';
const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
const images = baseline.artifacts.filter((entry) => entry.kind === 'image');

const requested = (process.env.REQUESTED_IMAGES ?? '').trim();
const changed = readFileSync(0, 'utf8')
  .split('\n')
  .map((line) => line.trim())
  .filter(Boolean);

function selectFromRequest(request) {
  if (request === 'all') return images;
  const wanted = new Set(
    request
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean),
  );
  const chosen = images.filter((entry) => wanted.has(entry.imageName) || wanted.has(entry.id));
  const known = new Set(chosen.flatMap((entry) => [entry.imageName, entry.id]));
  const unknown = [...wanted].filter((name) => !known.has(name));
  if (unknown.length > 0) {
    throw new Error(
      `no image named ${unknown.join(', ')} in ${baselinePath}. ` +
        `Known names: ${images.map((entry) => entry.imageName).join(', ')}`,
    );
  }
  return chosen;
}

function selectFromChanges() {
  return images.filter((entry) => {
    const dir = `${path.posix.dirname(entry.dockerfile.split(path.sep).join('/'))}/`;
    return changed.some((file) => file.startsWith(dir));
  });
}

const candidates = requested ? selectFromRequest(requested) : selectFromChanges();

// Recorded budgets first, so the cap can only ever bite the unrecorded tail.
const recorded = images.filter((entry) => entry.measured === true);
const recordedIds = new Set(recorded.map((entry) => entry.id));
const unrecorded = candidates.filter((entry) => !recordedIds.has(entry.id));

let plan = [...recorded, ...unrecorded];
if (requested !== 'all' && unrecorded.length > UNRECORDED_CAP) {
  const deferred = unrecorded.slice(UNRECORDED_CAP);
  console.error(
    `NOTE: ${deferred.length} image(s) changed but have no recorded baseline, so this run ` +
      `defers them: ${deferred.map((entry) => entry.imageName).join(', ')}. ` +
      'Run this workflow manually with those names to collect their sizes.',
  );
  plan = [...recorded, ...unrecorded.slice(0, UNRECORDED_CAP)];
}

console.error(
  plan.length === 0
    ? 'No image directory changed and no image has a recorded baseline: nothing to build.'
    : `Building ${plan.length} image(s): ${plan.map((entry) => entry.imageName).join(', ')}`,
);

for (const entry of plan) {
  process.stdout.write(`${entry.id}\t${entry.imageName}\t${entry.dockerfile}\n`);
}
