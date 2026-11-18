import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nativeRoot = path.join(root, 'modules/veyviz-secure-session/android/src/main');
const source = fs.readFileSync(path.join(nativeRoot, 'java/ai/veyviz/securesession/VeyvizSecureSessionModule.kt'), 'utf8');

test('native biometric copy supports both app languages without changing the protected operation', () => {
  const read = (directory) => new Map([...fs.readFileSync(path.join(nativeRoot, 'res', directory, 'strings.xml'), 'utf8')
    .matchAll(/<string name="([^"]+)">([^<]+)<\/string>/g)].map((match) => [match[1], match[2]]));
  const en = read('values');
  const ar = read('values-ar');
  assert.deepEqual([...en.keys()].sort(), [...ar.keys()].sort());
  for (const key of ['veyviz_unlock_title', 'veyviz_unlock_subtitle', 'veyviz_use_password', 'veyviz_screen_lock_subtitle']) {
    assert.ok(en.get(key));
    assert.match(ar.get(key), /[\u0600-\u06ff]/);
    assert.ok(source.includes(`getString(R.string.${key})`));
  }
  const configuration = source.slice(source.indexOf('@ReactMethod fun configureLanguage'), source.indexOf('@ReactMethod fun hasSession'));
  assert.match(configuration, /if \(language == "ar"\) "ar" else "en"/);
  assert.doesNotMatch(configuration, /prefs\.|rsaKey|legacyKey|generation|active|cancelAuthentication/);
  assert.match(source, /setLocale\(Locale\(promptLanguage\)\)/);
  assert.match(source, /BiometricPrompt\.CryptoObject\(cipher\)/);
});

test('the native package advertises English and Arabic with optional RTL', () => {
  const config = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
  const entry = config.expo.plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === 'expo-localization');
  assert.deepEqual(entry[1].supportedLocales, ['en', 'ar']);
  assert.equal(entry[1].supportsRTL, true);
  assert.notEqual(entry[1].forcesRTL, true);
});
