import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import plugin from './withAndroidSecurity.js';

const { applyScreenCaptureProtection } = plugin;

// A tracked copy of the template this project generates, not the generated file
// itself. android/ is gitignored, so reading it at module load meant this test
// - the only thing proving live camera feeds and number plates cannot be
// screenshotted - crashed before its first assertion on every clean checkout,
// which is every CI run. The previous version before that only grepped the
// plugin's own source for the string FLAG_SECURE, so it passed for months while
// the insertion never fired at all.
const mainActivity = fs.readFileSync(
  new URL('./fixtures/MainActivity.kt', import.meta.url),
  'utf8',
);

// The generated file when a machine happens to have prebuilt. Checked as well
// as the fixture, so drift between the two is caught, but never required.
const generatedPath = new URL(
  '../android/app/src/main/java/ai/veyviz/mobile/v1/MainActivity.kt',
  import.meta.url,
);
const generated = fs.existsSync(generatedPath) ? fs.readFileSync(generatedPath, 'utf8') : null;

test('screen capture is blocked in the MainActivity this repo generates', () => {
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

// Comments and indentation carry none of the meaning here and both differ
// freely between a hand-copied fixture and a freshly generated file. What must
// not drift is the code: a template that grows a new lifecycle method, moves
// the super call, or renames the activity is a template this fixture no longer
// stands in for, and the screenshot guard would then be proven against a file
// the build does not use.
function codeShape(source) {
  return source
    .split('\n')
    .map((line) => line.trim())
    .filter(
      (line) =>
        line !== '' && !line.startsWith('//') && !line.startsWith('*') && !line.startsWith('/*'),
    )
    .join('\n');
}

test('the tracked fixture still matches whatever this machine last generated', (t) => {
  if (generated === null) {
    t.skip('no android/ prebuild on this machine - the fixture above is the proof');
    return;
  }
  // The generated file may already carry the plugin's own edits from an earlier
  // prebuild, so compare what both sides look like once patched rather than raw.
  // Comparing them, rather than just re-checking the flag on the generated one,
  // is the whole point: the previous version of this test passed on any file
  // that happened to contain FLAG_SECURE and so proved nothing about drift.
  assert.equal(
    codeShape(applyScreenCaptureProtection(generated, 'kotlin')),
    codeShape(applyScreenCaptureProtection(mainActivity, 'kotlin')),
    'plugins/fixtures/MainActivity.kt has drifted from the template this machine generated - re-copy it (see the note at the top of the fixture) so the screenshot-guard proof is still about the file the build uses',
  );
});
