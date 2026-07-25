import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const list = fs.readFileSync(path.join(currentDir, 'LnprListExperience.tsx'), 'utf8');
const detail = fs.readFileSync(path.join(currentDir, 'LnprDetailExperience.tsx'), 'utf8');
const tabRoute = fs.readFileSync(path.resolve(currentDir, '../../../app/(tabs)/lnpr.tsx'), 'utf8');
const detailRoute = fs.readFileSync(
  path.resolve(currentDir, '../../../app/lnpr/[visitId].tsx'),
  'utf8',
);

test('customer routes use the reconciled LNPR list and detail experiences', () => {
  assert.match(tabRoute, /LnprListExperience/);
  assert.match(detailRoute, /LnprDetailExperience/);
});

test('reconciled LNPR keeps typed filters and canonical exact navigation', () => {
  assert.match(list, /toOwnerLnprFilters\(filters\)/);
  assert.match(list, /cameraResourceId/);
  assert.match(list, /zoneId/);
  assert.match(list, /lnprVisitDestination\(item\.id\)/);
  assert.match(detail, /lnprVisitDestination\(item\.id\)/);
  assert.match(detail, /snapshot\.destination/);
  assert.match(detail, /relatedAlert/);
  assert.match(detail, /relatedRecording/);
});

test('list keeps cursor pagination bounded by the owner total', () => {
  assert.match(list, /load\(state\.page \+ 1, true\)/);
  assert.match(list, /rows\.length < total/);
});

test('triage remains permission-gated and idempotent', () => {
  assert.match(detail, /lpr\.visits\.annotate/);
  assert.match(detail, /idempotencyKeys\.current\.get\(decision\)/);
  assert.match(detail, /Decision already recorded\./);
  assert.match(detail, /state\.canTriage/);
});

test('customer LNPR has no export, public media, raw IDs, fabricated plates or tenant code', () => {
  const source = `${list}\n${detail}`;
  assert.doesNotMatch(
    source,
    /requestExport|>\s*EXPORT\s*<\/|signed[-_ ]?url|MediaMTX|gcs:\/\/|https:\/\//i,
  );
  assert.doesNotMatch(source, /ABC-1234|Front Door Cam|mock-token|pukalakkatt|kgf-studio/i);
  assert.doesNotMatch(source, /raw id|visit id|camera id/i);
  assert.match(source, /plateAvailable/);
  assert.match(source, /Not available/);
  assert.match(list, /No matching visits/);
  assert.match(detail, /Your account cannot make decisions/);
});
