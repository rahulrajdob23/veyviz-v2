import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(currentDir, 'check-no-release-mocks.mjs'), 'utf8');

test('no-release-mocks gate scans app and runtime source without test fixtures', () => {
  assert.match(source, /libs\/mobile-runtime\/src/);
  assert.match(source, /apps\/mobile-next\/app/);
  assert.match(source, /apps\/mobile-next\/src/);
  assert.match(source, /__tests__/);
  assert.equal(source.includes('(?:test|spec)'), true);
  assert.doesNotMatch(source, /execFileSync|git\s*grep/);
});

test('no-release-mocks gate keeps the permanent fabricated-data signatures', () => {
  for (const signature of ['mock-token', 'device-123', 'activeCameras: 5', 'alerts: 12']) {
    assert.match(source, new RegExp(signature.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
});
