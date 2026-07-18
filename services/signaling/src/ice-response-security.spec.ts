import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

test('authenticated ICE credentials are explicitly non-cacheable', () => {
  const source = fs.readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
  const start = source.indexOf('app.get(\'/signaling/ice\'');
  const end = source.indexOf('app.post(\'/signaling/ws-ticket\'', start);
  assert.ok(start >= 0 && end > start, 'signaling ICE route must remain registered');
  const route = source.slice(start, end);
  assert.match(
    route,
    /res\.set\('Cache-Control', 'no-store'\)\.json\(\{ iceServers \}\)/,
  );
});
