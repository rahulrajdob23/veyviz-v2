import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const config = JSON.parse(fs.readFileSync(new URL('./operator-label-cloudbuild.json', import.meta.url), 'utf8'));
const runner = fs.readFileSync(new URL('./operator-label-android-build.cjs', import.meta.url), 'utf8');

test('native Cloud build binds private inputs, signs through the existing init script and verifies update identity', () => {
  assert.equal(config.substitutions._VERSION_CODE, '29');
  assert.ok(config.steps[0].args.join(' ').includes('sha256sum -c'));
  assert.ok(config.steps[0].args.join(' ').includes('#[0-9]+'));
  assert.match(config.steps[1].name, /@sha256:[a-f0-9]{64}$/);
  for (const required of ['expo', 'prebuild', ':expo-video:compileReleaseKotlin', ':app:assembleRelease', ':app:bundleRelease', 'local-mobile-signing.init.gradle', 'apksigner', 'jarsigner', 'certificateSHA256', 'FLAG_SECURE']) assert.ok(runner.includes(required), required);
  assert.ok(runner.includes('7e137dec183946c830aaafe8f214a24cf58dd861ff9d8e025c0ad6cfb45a1000'));
  assert.equal(/gradlew\.bat|C:\\|adb install|--no-install.*--clean/s.test(runner), false);
  assert.ok(config.steps[2].args.join(' ').includes('/workspace/mobile-output/*'));
  assert.ok(config.steps[2].args.join(' ').includes('gs://veyviz-staging-native-private-labels-20261020/build-logs/'));
  assert.ok(config.steps[2].args.join(' ').includes('test -s /workspace/mobile-output/native-build-receipt.json'));
  assert.equal(config.steps[2].args.join(' ').includes('cp /private/mobile/*'), false);
});
