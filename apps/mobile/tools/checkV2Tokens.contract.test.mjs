import assert from 'node:assert/strict';
import test from 'node:test';

import { findMissingFontFamily, findRawColours } from './checkV2Tokens.mjs';

test('flags hex colours in screen files', () => {
  const found = findRawColours("const s = { color: '#FF0000' };\n", 'home/HomeScreen.tsx');
  assert.equal(found.length, 1);
  assert.equal(found[0].value, '#FF0000');
  assert.equal(found[0].line, 1);
});

test('allows the token file itself to define colours', () => {
  assert.deepEqual(findRawColours("bg: '#F3F5F9',\n", 'design-system/tokens.ts'), []);
});

test('allows the token file itself to define colours on Windows-style paths', () => {
  assert.deepEqual(findRawColours("bg: '#F3F5F9',\n", 'design-system\\tokens.ts'), []);
});

test('does not flag ordinary code that merely contains a hash', () => {
  assert.deepEqual(findRawColours('// see issue #123\nconst a = 1;\n', 'home/HomeScreen.tsx'), []);
});

test('does not flag a hash-prefixed identifier that is not inside quotes', () => {
  assert.deepEqual(findRawColours('const ticket = #123;\n', 'home/HomeScreen.tsx'), []);
});

test('flags an rgba() colour literal', () => {
  const found = findRawColours("const s = { color: 'rgba(0,0,0,0.55)' };\n", 'home/HomeScreen.tsx');
  assert.equal(found.length, 1);
  assert.equal(found[0].value, 'rgba(0,0,0,0.55)');
});

test('flags an hsl() colour literal', () => {
  const found = findRawColours("const s = { color: 'hsl(0, 0%, 0%)' };\n", 'home/HomeScreen.tsx');
  assert.equal(found.length, 1);
  assert.equal(found[0].value, 'hsl(0, 0%, 0%)');
});

test('rgba() in the token file itself is still exempt', () => {
  assert.deepEqual(findRawColours("scrim: 'rgba(0,0,0,0.55)',\n", 'design-system/tokens.ts'), []);
});

test('reports the correct line number for a later match', () => {
  const found = findRawColours(
    "const a = 1;\nconst s = { color: '#00FF00' };\n",
    'home/HomeScreen.tsx',
  );
  assert.equal(found[0].line, 2);
});

test('flags a style object that sets fontSize with no sibling fontFamily', () => {
  const found = findMissingFontFamily(
    'const s = { fontSize: theme.fontSize.body, color: theme.color.text };\n',
    'home/HomeScreen.tsx',
  );
  assert.equal(found.length, 1);
  assert.equal(found[0].line, 1);
});

test('allows a style object that sets both fontSize and fontFamily', () => {
  const found = findMissingFontFamily(
    'const s = { fontSize: theme.fontSize.body, fontFamily: theme.fontFamily.regular };\n',
    'home/HomeScreen.tsx',
  );
  assert.deepEqual(found, []);
});

test('does not require fontFamily on the same line - only in the same object', () => {
  const found = findMissingFontFamily(
    'const s = {\n  fontSize: theme.fontSize.body,\n  fontFamily: theme.fontFamily.regular,\n};\n',
    'home/HomeScreen.tsx',
  );
  assert.deepEqual(found, []);
});

test('a fontFamily in a different, sibling style object does not excuse this one', () => {
  const found = findMissingFontFamily(
    'const a = { fontSize: theme.fontSize.body };\nconst b = { fontFamily: theme.fontFamily.regular };\n',
    'home/HomeScreen.tsx',
  );
  assert.equal(found.length, 1);
  assert.equal(found[0].line, 1);
});

test('the token file itself is exempt, since fontSize and fontFamily are separate token tables there', () => {
  assert.deepEqual(
    findMissingFontFamily('export const fontSize = { body: 15 };\n', 'design-system/tokens.ts'),
    [],
  );
});

test('the token font table is also exempt on Windows-style paths on every host', () => {
  assert.deepEqual(
    findMissingFontFamily('export const fontSize = { body: 15 };\n', 'design-system\\tokens.ts'),
    [],
  );
});
