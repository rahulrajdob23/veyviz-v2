#!/usr/bin/env node
/**
 * Superseded-architecture plan gate.
 *
 * WHY THIS EXISTS
 * ---------------
 * `docs/superpowers/plans/**` and `docs/superpowers/specs/**` are dated, point-in-time
 * implementation plans. Every plan in that corpus opens by instructing an agentic worker to
 * execute it task-by-task ("REQUIRED SUB-SKILL: superpowers:executing-plans"). A plan that
 * still describes a retired architecture in the present tense is therefore not inert
 * documentation - it is an executable instruction to rebuild the thing we just decided against.
 * Deleting those plans would destroy the evidence trail, so instead they must be visibly
 * labelled. This gate enforces the label.
 *
 * SCOPE - exactly which files are scanned
 * ---------------------------------------
 * Every `*.md` file, at any depth, under the directories listed in SCOPE_DIRECTORIES:
 *   - docs/superpowers/plans
 *   - docs/superpowers/specs
 * Nothing else. In particular `docs/product-readiness/**` is deliberately OUT of scope: it
 * holds live operator runbooks that are corrected in place when an architecture changes, not
 * retired. Banner one of those and you retire the only runbook an operator has. Two of them do
 * carry a SUPERSEDED IN PART header - the greenfield deployment and new-GCP-account runbooks,
 * whose networking tables still describe the retired cluster shape - but that label is
 * CONVENTION ONLY. This gate does not read those files and will not notice if the label is
 * dropped, moved or contradicted.
 *
 * WHAT MAKES A DOCUMENT A "DEPLOYMENT PLAN REFERRING TO AN OLDER ARCHITECTURE AS ACTIVE"
 * -------------------------------------------------------------------------------------
 * A file in scope that contains at least one RETIRED_ARCHITECTURE_MARKER. Each marker is a
 * literal token or phrase belonging to an architecture the ADR replaced; each carries the
 * sentence saying what replaced it. The scan is content-driven on purpose - a hardcoded list
 * of filenames passes forever the moment somebody writes a fourth stale plan.
 *
 * THE RULE
 * --------
 * A scoped file that matches any marker must carry a supersession banner inside its first
 * BANNER_WINDOW_LINES lines, and that banner must:
 *   1. be a markdown blockquote line that BEGINS with SUPERSEDED in capitals (optionally bold,
 *      optionally "SUPERSEDED IN PART"), is followed IMMEDIATELY by a separator - a dash or a
 *      colon - and also carries an ISO date, and
 *   2. name ADR_PATH literally.
 * Anchoring to the start of a blockquote is load-bearing, not tidiness. A bare substring test
 * for the word accepted two things that mean the opposite of a label: `> **NOT SUPERSEDED -
 * 2026-08-08.**`, which asserts the document is current, and
 * `<!-- SUPERSEDED 2026-08-08 ... -->`, which renders as nothing at all so no reader ever sees
 * it. The window is small so the label is the first thing a reader does see.
 *
 * The SEPARATOR is the second half of that lesson, and it was paid for separately. Anchoring
 * with `\b` alone still accepted `> **SUPERSEDED? NO - 2026-08-08.** ...ADR...`, measured
 * passing - a qualifier smuggled in after the keyword reverses the label while satisfying the
 * prefix. The same applies to the opt-out, where it is worse: `CURRENT ARCHITECTURE NOT ADOPTED`
 * skipped the document from marker accounting altogether.
 *
 * ADR_PATH must also RESOLVE. A banner that names a file which is not on the branch tells the
 * reader where the authority is and lands them on a 404, which is worse than no banner because
 * it looks authoritative.
 *
 * THE OPT-OUT, for a correct new plan that has to name the retired thing
 * ---------------------------------------------------------------------
 * A plan written to REMOVE a retired architecture must mention it, and would otherwise be
 * forced to put a false SUPERSEDED banner on itself. Such a document declares
 * `> **CURRENT ARCHITECTURE - <ISO date>.** ... docs/architecture/...md` in the same window and
 * is skipped entirely: it neither violates nor counts toward a marker. The exemption is
 * deliberately the same shape as the banner - anchored, dated, naming the ADR - so it is
 * exactly as auditable as the label it replaces.
 *
 * SELF-POLICING: A DEAD MARKER IS A FAILURE
 * -----------------------------------------
 * If any marker matches zero scoped files the gate FAILS, so a marker cannot be neutered to
 * nothing, and the gate tells you when a marker has outlived its subject instead of sitting
 * here as dead weight. Retiring a marker is then a deliberate edit to this table.
 *
 * `hits === 0` alone does NOT close the bypass, and this comment used to claim it did. A marker
 * with four matching documents keeps passing while three of them are quietly reworded out of
 * its hit set. Measured against the real 41-document corpus: rewording one document out of
 * `public-nodes-no-cloud-nat` leaves THIS gate at `failed: false`, hits 4 -> 3.
 *
 * So the FILE SET per marker - `markerFiles`, not `markerHits` - is PINNED in
 * check-superseded-architecture-plans.test.mjs (EXPECTED_MARKER_FILES). A count alone was tried
 * first and is not enough: measured, taking `public nodes` out of one document and adding it to a
 * different bannered one held the count at exactly 4 and the gate stayed green, while a document
 * had silently dropped out of the marker's reach. Any document joining or leaving a marker now
 * turns the suite red and has to be justified in review. The TEST, not this exit code, is what
 * closes that bypass.
 *
 * DELIBERATE, and raised in review as a defect: DELETING the last plan a marker matches turns
 * this gate red, which is red on the strongest form of the remediation the gate exists to
 * encourage. Kept anyway. A marker matching nothing is dead weight that reads as coverage, the
 * message below says exactly what to do about it, and deleting a plan changes
 * EXPECTED_MARKER_FILES too - so the same PR has to touch the test either way. Demoting this to
 * a warning would remove a loud signal and save nobody an edit.
 *
 * Marker matching runs against the document BELOW its banner. A banner has to quote the thing
 * it retires, so counting the banner would let a marker stay alive on its own labels long after
 * every body stopped mentioning the subject. The banner is only stripped when it is a VALID
 * banner, so an unlabelled document can never hide a marker in its first lines.
 *
 * KNOWN LIMITATION, stated rather than hidden: a stale plan written outside SCOPE_DIRECTORIES
 * is not seen, and a marker phrase can be paraphrased around. This gate raises the cost of
 * leaving a stale plan unlabelled; it does not make it impossible.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '../..');

export const ADR_PATH = 'docs/architecture/ADR-2026-08-fixed-four-ip-direct-media.md';

export const SCOPE_DIRECTORIES = ['docs/superpowers/plans', 'docs/superpowers/specs'];

export const BANNER_WINDOW_LINES = 8;

export const RETIRED_ARCHITECTURE_MARKERS = [
  {
    id: 'google-public-stun',
    // Google publishes stun.l, stun1.l .. stun4.l; the copy-paste snippet everyone starts from
    // lists stun1-stun4, so matching only the bare `stun.l` spelling misses the likely one.
    pattern: /stun\d*\.l\.google\.com/i,
    retiredBy:
      'viewer ICE is served from our own STUN/TURN/TURNS on the single fixed regional media address',
  },
  {
    id: 'public-nodes-no-cloud-nat',
    pattern: /public nodes/i,
    retiredBy:
      'the fourth fixed public IPv4 address is a regional address reserved for a manual Cloud NAT that stays',
  },
  {
    id: 'connector-ice-servers-config-string',
    // The same setting is spelled three ways across the tree: snake_case in connector config,
    // SCREAMING_SNAKE as an env var, camelCase in a hub-side TypeScript plan.
    pattern: /direct[_-]?feed[_-]?ice[_-]?servers/i,
    retiredBy:
      'connector media endpoints come from manifest V3 viewerIce.stunUrls / viewerIce.turnCredentialEndpoint',
  },
];

const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/;

/**
 * The banner grammar is EXACT, not prefix-anchored. `\b` after the keyword matched
 * `> **SUPERSEDED? NO - 2026-08-08.** ...ADR...`, which asserts the document is current and was
 * accepted as a label saying the opposite; `CURRENT ARCHITECTURE NOT ADOPTED` was worse, because
 * the opt-out skips the document from marker accounting entirely. Both were measured passing.
 *
 * So the keyword must be followed by a SEPARATOR - a dash, colon, or the closing bold markers -
 * and then, on the same line, an ISO date. Every banner in the corpus already reads
 * `> **SUPERSEDED - 2026-08-08.**` or `> **SUPERSEDED IN PART - ...`, so this costs nothing today
 * and rejects a qualifier smuggled in after the keyword.
 */
const SUPERSESSION_LINE = /^\s*>\s*\*{0,2}SUPERSEDED(?: IN PART)?\s*(?:\*{2}\s*)?[-‐-―:]/;
const CURRENT_ARCHITECTURE_LINE = /^\s*>\s*\*{0,2}CURRENT ARCHITECTURE\s*(?:\*{2}\s*)?[-‐-―:]/;

export function findRetiredMarkers(text) {
  return RETIRED_ARCHITECTURE_MARKERS.filter((marker) => marker.pattern.test(text)).map(
    (marker) => marker.id,
  );
}

function headLines(text) {
  return text.split(/\r?\n/).slice(0, BANNER_WINDOW_LINES);
}

// The banner is the run of blockquote lines at the very top of the file. Dropping it before
// marker matching stops a banner's own quotation of the retired thing from counting as evidence
// that the retired thing is still described somewhere.
function withoutLeadingBlockquote(text) {
  const lines = text.split(/\r?\n/);
  let index = 0;
  while (index < BANNER_WINDOW_LINES && (/^\s*>/.test(lines[index]) || lines[index] === '')) {
    index += 1;
  }
  return lines.slice(index).join('\n');
}

// "This plan implements the ADR" - same shape as the supersession banner so it is as auditable.
export function declaresCurrentArchitecture(text) {
  const head = headLines(text);
  return (
    head.some((line) => CURRENT_ARCHITECTURE_LINE.test(line) && ISO_DATE.test(line)) &&
    head.join('\n').includes(ADR_PATH)
  );
}

export function describeBannerDefect(text) {
  const head = headLines(text);
  if (!head.some((line) => SUPERSESSION_LINE.test(line) && ISO_DATE.test(line))) {
    return `no line in the first ${BANNER_WINDOW_LINES} lines is a blockquote beginning with SUPERSEDED (capitals) and carrying an ISO date`;
  }
  if (!head.join('\n').includes(ADR_PATH)) {
    return `banner does not name ${ADR_PATH}`;
  }
  return null;
}

export function evaluateSupersededPlans(documents) {
  const violations = [];
  // WHICH files, not how many. A pinned COUNT cannot see an equal substitution: measured, taking
  // `public nodes` out of one document and putting it into a different bannered one left the count
  // at exactly 4 and the gate green, while a document silently dropped out of the marker's reach.
  const markerFiles = new Map(RETIRED_ARCHITECTURE_MARKERS.map((marker) => [marker.id, []]));

  for (const { file, text } of documents) {
    if (declaresCurrentArchitecture(text)) continue;

    const defect = describeBannerDefect(text);
    const markers = findRetiredMarkers(defect ? text : withoutLeadingBlockquote(text));
    if (!markers.length) continue;
    for (const id of markers) markerFiles.get(id).push(file);

    if (defect) violations.push({ file, markers, defect });
  }

  const markerHits = new Map([...markerFiles.entries()].map(([id, files]) => [id, files.length]));
  const deadMarkers = [...markerHits.entries()].filter(([, hits]) => hits === 0).map(([id]) => id);

  return {
    failed: violations.length > 0 || deadMarkers.length > 0,
    scanned: documents.length,
    violations,
    deadMarkers,
    markerHits: Object.fromEntries(markerHits),
    markerFiles: Object.fromEntries(
      [...markerFiles.entries()].map(([id, files]) => [id, [...files].sort()]),
    ),
  };
}

export function collectScopedDocuments(root = repoRoot) {
  const documents = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir).sort()) {
      const absolute = path.join(dir, entry);
      if (statSync(absolute).isDirectory()) {
        walk(absolute);
      } else if (entry.endsWith('.md')) {
        documents.push({
          file: path.relative(root, absolute).split(path.sep).join('/'),
          text: readFileSync(absolute, 'utf8'),
        });
      }
    }
  };
  for (const scope of SCOPE_DIRECTORIES) walk(path.join(root, scope));
  return documents;
}

function main() {
  // Every banner names ADR_PATH as the current authority. If that file is not on the branch the
  // banners are dangling pointers and the gate would still be green.
  const adrMissing = !existsSync(path.join(repoRoot, ADR_PATH));
  if (adrMissing) {
    console.error(
      `${ADR_PATH} does not exist on this branch, but every supersession banner names it as the` +
        ' current authority. Commit the ADR, or repoint ADR_PATH and the banners together.',
    );
  }

  const result = evaluateSupersededPlans(collectScopedDocuments());

  for (const violation of result.violations) {
    console.error(
      `${violation.file}\n  refers to a retired architecture (${violation.markers.join(', ')})` +
        `\n  but ${violation.defect}`,
    );
  }
  for (const id of result.deadMarkers) {
    console.error(
      `Retired-architecture marker '${id}' now matches nothing in scope.` +
        ' Confirm its subject is gone and delete the marker deliberately, or restore the pattern.',
    );
  }

  console.log('Superseded architecture plan gate:');
  console.log(`- documents scanned: ${result.scanned} (${SCOPE_DIRECTORIES.join(', ')})`);
  for (const [id, hits] of Object.entries(result.markerHits)) {
    console.log(`- marker ${id}: ${hits} document(s)`);
  }
  console.log(`- unlabelled documents: ${result.violations.length}`);
  console.log(`- banner target ${ADR_PATH}: ${adrMissing ? 'MISSING' : 'present'}`);

  if (result.failed || adrMissing) {
    process.exitCode = 1;
    return;
  }
  console.log('Superseded architecture plan check passed.');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main();
}
