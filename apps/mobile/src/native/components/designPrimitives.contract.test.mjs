import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

const componentDir = path.dirname(new URL(import.meta.url).pathname.replace(/^\/(.:)/, '$1'));
const themePath = path.join(componentDir, '..', 'theme.ts');

test('native primitives reference theme tokens instead of declaring colors', async () => {
  const names = (await readdir(componentDir)).filter((name) => name.endsWith('.tsx'));
  assert.ok(names.length >= 10, 'expected the shared native primitive set');

  for (const name of names) {
    const source = await readFile(path.join(componentDir, name), 'utf8');
    assert.doesNotMatch(source, /#[0-9a-f]{3,8}\b/i, `${name} contains a raw hex color`);
    assert.match(source, /export interface \w+Props/, `${name} must export a Props interface`);
    assert.match(source, /StyleSheet\.create\(/, `${name} must use StyleSheet`);
  }
});

test('theme preserves the Stitch navigation and control dimensions', async () => {
  const source = await readFile(themePath, 'utf8');
  assert.match(source, /appBarHeight:\s*56/);
  assert.match(source, /bottomNavHeight:\s*64/);
  assert.match(source, /controlHeight:\s*44/);
  assert.match(source, /actionHeight:\s*48/);
  assert.match(source, /gutterMobile:\s*16/);
});
