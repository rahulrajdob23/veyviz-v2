import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveBuildEnvironment, resolveExecutionOptions } from './build-android-candidate.mjs';

const head = 'a'.repeat(40);
const config = {
  build: {
    preview: {
      env: {
        EXPO_PUBLIC_API_BASE_URL: 'https://hub.veyviz.com',
        EXPO_PUBLIC_MOBILE_OIDC_ALLOWED_CLIENT_IDS: 'hub-mobile',
      },
    },
  },
};

test('injects the profile API origin and immutable source provenance', () => {
  assert.deepEqual(resolveBuildEnvironment({ easConfig: config, profileName: 'preview', head }), {
    EXPO_PUBLIC_API_BASE_URL: 'https://hub.veyviz.com',
    EXPO_PUBLIC_MOBILE_OIDC_ALLOWED_CLIENT_IDS: 'hub-mobile',
    VEYVIZ_MOBILE_BUILD_COMMIT_SHA: head,
    VEYVIZ_MOBILE_BUILD_PROFILE: 'preview',
  });
});

test('fails before assembly when the endpoint or provenance is absent or unsafe', () => {
  assert.throws(
    () => resolveBuildEnvironment({ easConfig: config, profileName: 'missing', head }),
    /Unknown EAS build profile/u,
  );
  assert.throws(
    () =>
      resolveBuildEnvironment({
        easConfig: { build: { preview: { env: {} } } },
        profileName: 'preview',
        head,
      }),
    /absolute HTTPS API origin/u,
  );
  assert.throws(
    () =>
      resolveBuildEnvironment({
        easConfig: {
          build: {
            preview: { env: { EXPO_PUBLIC_API_BASE_URL: 'https://user:pass@example.test' } },
          },
        },
        profileName: 'preview',
        head: 'short',
      }),
    /absolute HTTPS API origin/u,
  );
});

test('uses the Windows command interpreter only for trusted script shims', () => {
  assert.deepEqual(
    resolveExecutionOptions({ command: 'pnpm.cmd', cwd: 'app', platform: 'win32' }),
    { cwd: 'app', shell: true },
  );
  assert.deepEqual(
    resolveExecutionOptions({ command: 'gradlew.bat', cwd: 'android', platform: 'win32' }),
    { cwd: 'android', shell: true },
  );
  assert.deepEqual(
    resolveExecutionOptions({ command: 'pnpm', cwd: 'app', platform: 'linux' }),
    { cwd: 'app', shell: false },
  );
});
