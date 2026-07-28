import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import plugin from './withAndroidSecurity.js';

const { applyScreenCaptureProtection } = plugin;

// The real generated file, not a fixture. The previous version of this test
// only grepped the plugin's own source for the string FLAG_SECURE, so it passed
// for months while the insertion never fired against this exact file.
const mainActivity = fs.readFileSync(
  new URL('../android/app/src/main/java/ai/veyviz/mobile/v1/MainActivity.kt', import.meta.url),
  'utf8',
);

test('screen capture is blocked in the MainActivity this repo actually generates', () => {
  const patched = applyScreenCaptureProtection(mainActivity, 'kotlin');
  assert.match(
    patched,
    /window\.setFlags\(WindowManager\.LayoutParams\.FLAG_SECURE, WindowManager\.LayoutParams\.FLAG_SECURE\)/,
  );
  assert.match(patched, /import android\.view\.WindowManager/);
  // Inserted after the super call, not before it, or the flag is set on a
  // window that does not exist yet.
  assert.ok(patched.indexOf('super.onCreate') < patched.indexOf('FLAG_SECURE, WindowManager'));
});

test('a second prebuild does not set the flag twice', () => {
  const once = applyScreenCaptureProtection(mainActivity, 'kotlin');
  const twice = applyScreenCaptureProtection(once, 'kotlin');
  assert.equal(twice, once);
});

test('the Java form of the same activity gets the Java call', () => {
  const java = [
    'package ai.veyviz.mobile.v1;',
    '',
    'public class MainActivity extends ReactActivity {',
    '  @Override',
    '  protected void onCreate(Bundle savedInstanceState) {',
    '    super.onCreate(savedInstanceState);',
    '  }',
    '}',
  ].join('\n');
  const patched = applyScreenCaptureProtection(java, 'java');
  assert.match(
    patched,
    /getWindow\(\)\.setFlags\(WindowManager\.LayoutParams\.FLAG_SECURE, WindowManager\.LayoutParams\.FLAG_SECURE\);/,
  );
  assert.match(patched, /import android\.view\.WindowManager;/);
});

test('a MainActivity the plugin cannot patch fails the build instead of shipping unprotected', () => {
  const stripped = mainActivity.replace('super.onCreate(null)', '');
  assert.throws(
    () => applyScreenCaptureProtection(stripped, 'kotlin'),
    (error) => error.message.includes('screen-capture protection was not applied'),
  );
});
