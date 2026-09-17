import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ADR_PATH,
  BANNER_WINDOW_LINES,
  RETIRED_ARCHITECTURE_MARKERS,
  SCOPE_DIRECTORIES,
  collectScopedDocuments,
  evaluateSupersededPlans,
  findRetiredMarkers,
} from './check-superseded-architecture-plans.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// One sample per marker, keyed by id. A marker added to the gate without a sample here fails
// the coupling test below, which is deliberate: the marker table and its proof move together.
const SAMPLE_TEXT = {
  'google-public-stun': 'The phone falls back to stun.l.google.com when no relay answers.',
  'public-nodes-no-cloud-nat': 'A new account starts with public nodes and no NAT gateway.',
  'connector-ice-servers-config-string': 'Read direct_feed_ice_servers from the environment.',
};

// Pinned because `hits === 0` only protects a marker that has exactly one document. Without this,
// a marker with four documents keeps passing while three of them are quietly reworded out of its
// hit set and their plans go unlabelled. Changing an entry here is the deliberate, reviewable act
// the gate's header comment promises.
//
// FILES, not counts. A count was tried first and is not enough: measured on the real corpus,
// taking `public nodes` out of one document and adding it to a different bannered one held the
// count at exactly 4 and left the gate green, while a document had silently dropped out of the
// marker's reach. An equal substitution is invisible to a count and loud to a set.
const EXPECTED_MARKER_FILES = {
  'google-public-stun': [
    'docs/superpowers/plans/2026-08-04-app-direct-video-path.md',
    'docs/superpowers/specs/2026-08-02-video-path-direct-vs-relay-findings.md',
  ],
  'public-nodes-no-cloud-nat': [
    'docs/superpowers/plans/2026-07-29-c-infra-plan.md',
    'docs/superpowers/plans/2026-07-29-spec-review-findings.md',
    'docs/superpowers/specs/2026-07-29-cost-fit-program-design.md',
    'docs/superpowers/specs/2026-07-29-sd-on-demand-design.md',
  ],
  'connector-ice-servers-config-string': [
    'docs/superpowers/plans/2026-08-04-connector-direct-webrtc.md',
  ],
};

const EXPECTED_MARKER_HITS = Object.fromEntries(
  Object.entries(EXPECTED_MARKER_FILES).map(([id, files]) => [id, files.length]),
);

const BANNER = `> **SUPERSEDED — 2026-08-08.** Authority is \`${ADR_PATH}\`.`;

function bannered(body) {
  return `${BANNER}\n\n# Title\n\n${body}\n`;
}

// Baseline: every marker present and correctly labelled, so the dead-marker rule is satisfied
// and any failure in a case below is caused by the document under test, not by the fixture.
function documents(...extra) {
  return [
    ...Object.entries(SAMPLE_TEXT).map(([id, body]) => ({
      file: `docs/superpowers/plans/baseline-${id}.md`,
      text: bannered(body),
    })),
    ...extra,
  ];
}

const staleBody = SAMPLE_TEXT['public-nodes-no-cloud-nat'];
const stale = (text) => ({ file: 'docs/superpowers/plans/2099-01-01-stale.md', text });

test('a clean baseline passes', () => {
  const result = evaluateSupersededPlans(documents());

  assert.equal(result.failed, false);
  assert.deepEqual(result.violations, []);
  assert.deepEqual(result.deadMarkers, []);
});

test('a document with no retired-architecture marker is never flagged', () => {
  const result = evaluateSupersededPlans(
    documents(stale('# Title\n\nA plan about report scheduling.\n')),
  );

  assert.equal(result.failed, false);
});

test('a retired-architecture marker with no banner fails', () => {
  const result = evaluateSupersededPlans(documents(stale(`# Title\n\n${staleBody}\n`)));

  assert.equal(result.failed, true);
  assert.equal(result.violations.length, 1);
  assert.deepEqual(result.violations[0].markers, ['public-nodes-no-cloud-nat']);
});

test('a banner that does not name the ADR fails', () => {
  const text = `> **SUPERSEDED — 2026-08-08.** See the newer plan.\n\n# Title\n\n${staleBody}\n`;

  const result = evaluateSupersededPlans(documents(stale(text)));

  assert.equal(result.failed, true);
  assert.match(result.violations[0].defect, new RegExp(ADR_PATH.replace(/[.]/g, '\\.')));
});

test('a banner with no date fails - an undated label cannot be audited', () => {
  const text = `> **SUPERSEDED.** Authority is \`${ADR_PATH}\`.\n\n# Title\n\n${staleBody}\n`;

  const result = evaluateSupersededPlans(documents(stale(text)));

  assert.equal(result.failed, true);
  assert.match(result.violations[0].defect, /ISO date/);
});

test('the word must be capitals - lowercase prose does not count as a label', () => {
  const text = `> This plan was superseded on 2026-08-08 by \`${ADR_PATH}\`.\n\n# Title\n\n${staleBody}\n`;

  const result = evaluateSupersededPlans(documents(stale(text)));

  assert.equal(result.failed, true);
});

test('a head that declares the document NOT superseded does not satisfy the gate', () => {
  const text = `> **NOT SUPERSEDED — reviewed 2026-08-08.** Still current; see \`${ADR_PATH}\` for background.\n\n# Title\n\n${staleBody}\n`;

  const result = evaluateSupersededPlans(documents(stale(text)));

  assert.equal(result.failed, true);
});

test('a qualifier smuggled in after the keyword does not satisfy the gate', () => {
  // Both of these were MEASURED passing while the banner regexes were prefix-anchored with `\b`.
  // The first reverses the label; the second is worse, because the CURRENT ARCHITECTURE opt-out
  // skips the document from marker accounting entirely - so a stale plan went uncounted AND
  // unlabelled. Relaxing either regex back to `\b` turns both of these green.
  for (const banner of [
    `> **SUPERSEDED? NO — 2026-08-08.** Current authority is \`${ADR_PATH}\`.`,
    `> **CURRENT ARCHITECTURE NOT ADOPTED — 2026-08-08.** See \`${ADR_PATH}\`.`,
    `> **SUPERSEDED, PARTIALLY? — 2026-08-08.** \`${ADR_PATH}\`.`,
  ]) {
    const result = evaluateSupersededPlans(
      documents(stale(`${banner}\n\n# Title\n\n${staleBody}\n`)),
    );
    assert.equal(result.failed, true, banner);
    assert.equal(result.violations.length, 1, banner);
  }

  // The real banner shape, both spellings, still passes - the separator rule must not reject the
  // corpus it was written for.
  for (const banner of [
    `> **SUPERSEDED — 2026-08-08.** Authority is \`${ADR_PATH}\`.`,
    `> **SUPERSEDED IN PART — 2026-08-08.** Authority is \`${ADR_PATH}\`.`,
    `> **SUPERSEDED: 2026-08-08.** Authority is \`${ADR_PATH}\`.`,
  ]) {
    const result = evaluateSupersededPlans(
      documents(stale(`${banner}\n\n# Title\n\n${staleBody}\n`)),
    );
    assert.equal(result.failed, false, banner);
  }
});

test('a compound like SUPERSEDED-INDEX is not a banner', () => {
  const text = `# SUPERSEDED-INDEX 2026-08-08\n\nBackground: \`${ADR_PATH}\`.\n\n${staleBody}\n`;

  const result = evaluateSupersededPlans(documents(stale(text)));

  assert.equal(result.failed, true);
});

test('an HTML comment is not a banner - it renders as nothing a reader can see', () => {
  const text = `<!-- SUPERSEDED 2026-08-08 ${ADR_PATH} -->\n\n# Title\n\n${staleBody}\n`;

  const result = evaluateSupersededPlans(documents(stale(text)));

  assert.equal(result.failed, true);
});

test('a banner below the reading window fails', () => {
  const filler = Array.from({ length: BANNER_WINDOW_LINES + 4 }, (_, i) => `line ${i}`).join('\n');
  const text = `# Title\n\n${filler}\n\n${BANNER}\n\n${staleBody}\n`;

  const result = evaluateSupersededPlans(documents(stale(text)));

  assert.equal(result.failed, true);
});

test('the reading window stays small enough to mean "the reader sees it first"', () => {
  assert.ok(
    BANNER_WINDOW_LINES > 0 && BANNER_WINDOW_LINES <= 12,
    `BANNER_WINDOW_LINES is ${BANNER_WINDOW_LINES}; a large window lets the word SUPERSEDED anywhere in the preamble satisfy the gate`,
  );
});

test('a marker quoted only inside a document’s own banner does not keep that marker alive', () => {
  const bannerOnly =
    `> **SUPERSEDED — 2026-08-08.** Authority is \`${ADR_PATH}\`.\n` +
    '> No longer true: reading direct_feed_ice_servers from the environment.\n' +
    '\n# Title\n\nManifest V3 carries the viewer endpoints instead.\n';

  const result = evaluateSupersededPlans(
    documents({ file: 'docs/superpowers/plans/2099-01-01-banner-only.md', text: bannerOnly }),
  );

  assert.equal(result.failed, false);
  // 1, not 2: only the baseline document body mentions it. If the banner counted, a marker could
  // be narrowed to a phrase that exists only in banners and stay green over an unlabelled plan.
  assert.equal(result.markerHits['connector-ice-servers-config-string'], 1);
});

test('an unlabelled document cannot hide its marker in the first lines', () => {
  const headOnly = `> A note about public nodes.\n\n# Title\n\nNothing else here.\n`;

  const result = evaluateSupersededPlans(documents(stale(headOnly)));

  assert.equal(result.failed, true);
  assert.equal(result.violations.length, 1);
});

test('a new plan may name the retired thing in order to remove it', () => {
  const text =
    `> **CURRENT ARCHITECTURE — 2026-08-08.** Implements \`${ADR_PATH}\`.\n` +
    '\n# Pack A cluster shape\n\nRemove the "public nodes" assertion from the profile renderer.\n';

  const result = evaluateSupersededPlans(documents(stale(text)));

  assert.equal(result.failed, false);
  // The opt-out document is skipped entirely, so it neither violates nor pads a marker.
  assert.equal(result.markerHits['public-nodes-no-cloud-nat'], 1);
});

test('the opt-out must name the ADR, or it is just two words in a blockquote', () => {
  const text =
    '> **CURRENT ARCHITECTURE — 2026-08-08.** Implements the new decision.\n' +
    `\n# Title\n\n${staleBody}\n`;

  const result = evaluateSupersededPlans(documents(stale(text)));

  assert.equal(result.failed, true);
});

test('a marker that matches nothing fails the gate instead of rotting', () => {
  const [firstMarker] = RETIRED_ARCHITECTURE_MARKERS;
  const withoutOneMarker = documents().filter(
    (doc) => !doc.file.endsWith(`baseline-${firstMarker.id}.md`),
  );

  const result = evaluateSupersededPlans(withoutOneMarker);

  assert.equal(result.failed, true);
  assert.deepEqual(result.deadMarkers, [firstMarker.id]);
});

test('every declared marker is proved by a sample, and every sample matches its marker', () => {
  const declared = RETIRED_ARCHITECTURE_MARKERS.map((marker) => marker.id).sort();
  assert.deepEqual(Object.keys(SAMPLE_TEXT).sort(), declared);

  for (const marker of RETIRED_ARCHITECTURE_MARKERS) {
    assert.ok(marker.retiredBy, `marker ${marker.id} must say what replaced it`);
    assert.match(SAMPLE_TEXT[marker.id], marker.pattern);
  }
});

test('markers catch the spellings a new document is most likely to use', () => {
  assert.deepEqual(findRetiredMarkers('iceServers: ["stun:stun1.l.google.com:19302"]'), [
    'google-public-stun',
  ]);
  assert.deepEqual(findRetiredMarkers('stun4.l.google.com'), ['google-public-stun']);
  assert.deepEqual(findRetiredMarkers('const directFeedIceServers = readConfig();'), [
    'connector-ice-servers-config-string',
  ]);
  assert.deepEqual(findRetiredMarkers('DIRECT_FEED_ICE_SERVERS=stun:example'), [
    'connector-ice-servers-config-string',
  ]);
});

test('the gate points at the fixed-four-IP ADR, scans the plan corpus, and keeps its marker set', () => {
  assert.equal(ADR_PATH, 'docs/architecture/ADR-2026-08-fixed-four-ip-direct-media.md');
  assert.deepEqual(SCOPE_DIRECTORIES, ['docs/superpowers/plans', 'docs/superpowers/specs']);
  // Pinned so a marker cannot be deleted to silence a violation without an edit a reviewer sees.
  assert.deepEqual(RETIRED_ARCHITECTURE_MARKERS.map((marker) => marker.id).sort(), [
    'connector-ice-servers-config-string',
    'google-public-stun',
    'public-nodes-no-cloud-nat',
  ]);
});

test('the ADR every banner names resolves on this branch', () => {
  assert.ok(
    existsSync(path.join(repoRoot, ADR_PATH)),
    `${ADR_PATH} is missing, so every supersession banner is a dangling pointer`,
  );
});

test('the committed repository passes the gate, with every marker still holding its documents', () => {
  const result = spawnSync(
    process.execPath,
    ['tools/architecture/check-superseded-architecture-plans.mjs'],
    { cwd: repoRoot, encoding: 'utf8' },
  );

  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /Superseded architecture plan check passed/);

  const observed = Object.fromEntries(
    [...result.stdout.matchAll(/^- marker (\S+): (\d+) document/gm)].map(([, id, hits]) => [
      id,
      Number(hits),
    ]),
  );
  assert.deepEqual(observed, EXPECTED_MARKER_HITS, 'the gate reported an unexpected marker count');

  // The assertion that actually closes the bypass. The count above cannot see an equal
  // substitution - one document leaving a marker while another joins it - and that is precisely
  // the shape of a quiet reword. Deleting this line and rewording one document out of
  // `public-nodes-no-cloud-nat` while adding it to another leaves the suite green.
  const live = evaluateSupersededPlans(collectScopedDocuments(repoRoot));
  assert.deepEqual(
    live.markerFiles,
    EXPECTED_MARKER_FILES,
    'a document joined or dropped out of a marker; confirm it was relabelled deliberately, then' +
      ' update EXPECTED_MARKER_FILES',
  );
});
