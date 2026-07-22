import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const workflow = fs.readFileSync(path.join(repoRoot, '.github/workflows/mobile-next.yml'), 'utf8');

test('mobile CI performs an actual ephemeral Android assemble gate', () => {
  assert.match(workflow, /actions\/setup-java@v4/);
  assert.match(workflow, /android-actions\/setup-android@v3/);
  assert.match(workflow, /sdkmanager 'platforms;android-35' 'build-tools;35\.0\.0'/);
  assert.match(workflow, /expo prebuild --platform android --clean --no-install/);
  assert.match(workflow, /:app:assembleDebug/);
});

test('compile gate is not represented as customer signing', () => {
  assert.match(workflow, /not customer signing/i);
  assert.doesNotMatch(workflow, /:app:assembleRelease|CUSTOMER_RELEASE_COMPLETE/);
});
