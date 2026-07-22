import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.resolve(currentDir, '../../../app/(tabs)/alerts.tsx'), 'utf8');

test('Alert filter sheet loads owner references and exposes floor, zone and canonical camera controls', () => {
  assert.match(source, /api\.getCameras\(session\.session, scope\.siteId\)/);
  assert.match(source, /api\.listZones\(session\.session\)/);
  assert.match(source, /buildAlertFilterReferences/);
  assert.match(source, /label="Floor"/);
  assert.match(source, /label="Zone"/);
  assert.match(source, /label="Camera"/);
  assert.match(source, /cameraResourceId/);
});

test('Alert filter sheet validates explicit from and to times before owner request', () => {
  assert.match(source, /label="From time"/);
  assert.match(source, /label="To time"/);
  assert.match(source, /updateFilterTime\(draft, 'from'/);
  assert.match(source, /next\.from > next\.to/);
  assert.match(source, /toOwnerAlertFilters\(filters\)/);
});
