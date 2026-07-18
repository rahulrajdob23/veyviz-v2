import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

test('Android security plugin applies FLAG_SECURE and blocks cleartext and backups', () => {
  const source = fs.readFileSync(new URL('./withAndroidSecurity.js', import.meta.url), 'utf8');
  assert.match(source, /withMainActivity/);
  assert.match(source, /WindowManager\.LayoutParams\.FLAG_SECURE/);
  assert.match(source, /android:allowBackup'\] = 'false'/);
  assert.match(source, /android:usesCleartextTraffic'\] = 'false'/);
});
