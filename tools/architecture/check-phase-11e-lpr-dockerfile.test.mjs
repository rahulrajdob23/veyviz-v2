import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('lpr Dockerfile starts the built HTTP runtime entrypoint', () => {
  const dockerfile = readFileSync('services/lpr/Dockerfile', 'utf8');
  assert.match(dockerfile, /CMD \["node", "dist\/main\.js"\]/);
});
