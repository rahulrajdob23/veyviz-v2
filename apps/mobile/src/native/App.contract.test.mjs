import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('app covers protected UI while inactive for task-switcher privacy', async () => {
  const source = await readFile(new URL('../../App.tsx', import.meta.url), 'utf8');
  assert.match(source, /AppState\.addEventListener\('change'/);
  assert.match(source, /!active \? \(/);
  assert.match(source, /Veyviz privacy shield/);
  assert.match(source, /StyleSheet\.absoluteFillObject/);
  assert.match(source, /accessibilityElementsHidden=\{!active\}/);
  assert.match(source, /importantForAccessibility=\{active \? 'auto' : 'no-hide-descendants'\}/);
  assert.match(source, /accessibilityViewIsModal/);
  assert.match(source, /accessibilityLiveRegion="polite"/);
  assert.match(source, /application: \{ flex: 1 \}/);
});
