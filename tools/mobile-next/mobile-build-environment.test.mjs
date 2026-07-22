import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveBuildEnvironment } from './build-android-candidate.mjs';

const head = 'a'.repeat(40);
const config = {
  build: {
    preview: {
      env: {
        EXPO_PUBLIC_API_BASE_URL: 'https://app.veyviz.com',
        EXPO_PUBLIC_MOBILE_OIDC_ALLOWED_CLIENT_IDS: 'hub-mobile',
      },
    },
  },
};

test('injects the profile API origin and immutable source provenance', () => {
  assert.deepEqual(resolveBuildEnvironment({ easConfig: config, profileName: 'preview', head }), {
    EXPO_PUBLIC_API_BASE_URL: 'https://app.veyviz.com',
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
